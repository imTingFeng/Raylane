import {
  CommandId,
  isCoordinatorEligibleThread,
  resolveThreadCoordinatorStrategy,
  type OrchestrationV2AppThread,
  type OrchestrationV2Command,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type ResolvedCoordinatorConfiguration,
  type ServerProvider,
} from "@raylane/contracts";
import { supportsDeepReviewSandboxEnforcement } from "@raylane/shared/aiReview";
import {
  AUTO_ROUTING_RECON_READ_THRESHOLD,
  countDirectExecutionOps,
  countReconReadItems,
} from "@raylane/shared/coordinator";
import { domainChecks } from "@raylane/shared/coordinatorDomains";
import {
  hasVisualBinding,
  sameSpecialistModel,
  specialistRole,
} from "@raylane/shared/coordinatorSpecialists";
import { modelSelectionsEqual } from "@raylane/shared/model";

type Delegate = Extract<OrchestrationV2Command, { type: "delegated_task.request" }>;
type Dispatch = Extract<OrchestrationV2Command, { type: "message.dispatch" }>;

export const RESUME_SPLIT_REASON = "Read-only engineering check on a heavy task continuation.";
export const RESUME_SPLIT_SKIPPED =
  "Continuation changed or delegated work is already in progress.";

const directOnly = [
  /(?:不要|禁止|不得|无需|别|不用|不允许|不准|不使用|停止|取消|关闭|禁用|不想).{0,30}(?:委派|代理|子任务|协作|并行|外发|分派|分工|拆分|转发|分享|其他模型|gemini|neon)/isu,
  /(?:仅|只用|只在|只让|就用|只要|只需)\s*(?:主会话|主模型|主线程|gpt|codex|你自己)|(?:单独|独自)(?:完成|处理)/iu,
  /\b(?:no|never|without|do not|don't|avoid|disable|stop)\b.{0,40}\b(?:delegat\w*|sub.?agents?|agents?|collaborat\w*|parallel\w*|sharing|gemini|neon)\b/isu,
  /\b(?:work alone|solo|gpt only|main thread only|only (?:use )?(?:gpt|codex))\b/iu,
];

const continuationText =
  /^(?:继续(?:处理|执行|工作)?|接着做|continue|resume|keep going)[。！.!]?$/iu;

type UserItem = Extract<OrchestrationV2TurnItem, { type: "user_message" }>;

export function resumeCommandId(run: OrchestrationV2Run) {
  return CommandId.make(`command:auto-resume:${run.id}`);
}

function localUser(message: OrchestrationV2ConversationMessage | UserItem | Dispatch) {
  return (
    (!("role" in message) || (message.role === "user" && !message.delegatedCompletion)) &&
    message.createdBy === "user" &&
    (message.creationSource === "web" || message.creationSource === "mobile") &&
    !message.senderThreadId &&
    !message.scheduledTaskId &&
    !message.linkedSender &&
    !("workflowScript" in message && message.workflowScript)
  );
}

export function canResumeSplit(thread: OrchestrationV2AppThread) {
  const mode = thread.coordinatorMode;
  return (
    mode?.enabled === true &&
    isCoordinatorEligibleThread(thread) &&
    !thread.linkOrigin &&
    !thread.workflowRun &&
    thread.interactionMode === "default" &&
    mode.instructionsOverride == null &&
    resolveThreadCoordinatorStrategy(mode) === "auto" &&
    (mode.activeRoute ?? "direct") === "direct" &&
    mode.activeRouteRationale == null
  );
}

export function isUserResume(
  input: Dispatch | { message: OrchestrationV2ConversationMessage; run: OrchestrationV2Run },
) {
  const { message, run } = "message" in input ? input : { message: input, run: input };
  if (
    !localUser(message) ||
    message.attachments.length ||
    message.context ||
    run.freshContext ||
    ("delegatedTaskId" in run && run.delegatedTaskId) ||
    run.restartContinuationOfRunId ||
    run.midTurnCompactionContinuation ||
    run.usageLimitContinuationOfRunId ||
    run.delegatedCompletion ||
    run.outputSchema
  )
    return false;
  const text = message.text.trim();
  return (
    (run.manualContinuationOfRunId !== undefined && text === "") || continuationText.test(text)
  );
}

// Only follow consecutive continuations back to their task. A steer can restrict
// delegation even when the original turn-start message allowed it.
function taskScope(
  previous: OrchestrationV2Run,
  source: OrchestrationV2ConversationMessage,
  directRuns: ReadonlyArray<OrchestrationV2Run>,
  history: ReadonlyArray<OrchestrationV2TurnItem>,
) {
  const messages = new Map<OrchestrationV2Run["id"], UserItem[]>();
  for (const item of history) {
    if (item.type !== "user_message" || !item.runId) continue;
    const group = messages.get(item.runId);
    if (group) group.push(item);
    else messages.set(item.runId, [item]);
  }
  const runs = new Map(directRuns.map((run) => [run.ordinal, run]));
  let cursor: OrchestrationV2Run | undefined = previous;
  while (cursor) {
    const run = cursor;
    const inputs = messages.get(run.id) ?? [];
    const start = run === previous ? source : inputs.find((i) => i.messageId === run.userMessageId);
    if (start && !localUser(start)) return;
    if (
      directOnly.some((rule) => start && rule.test(start.text)) ||
      inputs.some((i) => localUser(i) && directOnly.some((rule) => rule.test(i.text)))
    )
      return { direct: true } as const;
    if (!run.manualContinuationOfRunId) {
      if (!start) return;
      if (!continuationText.test(start.text.trim()))
        return { direct: false, text: start.text } as const;
    }
    if (run.freshContext) return;
    cursor = runs.get(run.ordinal - 1);
    if (run.manualContinuationOfRunId && run.manualContinuationOfRunId !== cursor?.id) return;
  }
}

export function planResumeSplit(input: {
  thread: OrchestrationV2AppThread;
  run: OrchestrationV2Run;
  previous: OrchestrationV2Run;
  source: OrchestrationV2ConversationMessage;
  directRuns: ReadonlyArray<OrchestrationV2Run>;
  history: ReadonlyArray<OrchestrationV2TurnItem>;
  config: ResolvedCoordinatorConfiguration;
  providers: ReadonlyArray<ServerProvider>;
}): Delegate | "unavailable" | "direct" | undefined {
  const { thread, run, previous, source, config } = input;
  if (
    !canResumeSplit(thread) ||
    !run.rootNodeId ||
    !run.coordinatorTaskId ||
    previous.ordinal !== run.ordinal - 1 ||
    !previous.coordinatorTaskId ||
    (previous.status !== "interrupted" && previous.status !== "completed") ||
    (previous.coordinatorRoute ?? "direct") !== "direct" ||
    (run.manualContinuationOfRunId && run.manualContinuationOfRunId !== previous.id) ||
    !localUser(source) ||
    source.id !== previous.userMessageId ||
    config.templateFallbackUsed ||
    !config.template.preferDelegation ||
    config.template.delegationStrategy !== "tiered"
  )
    return;

  // Only the immediately preceding turn can justify a split. Thread totals are advisory.
  const items = input.history.filter((item) => item.runId === previous.id);
  if (items.some((item) => item.type === "subagent")) return;
  const completed = items.filter((item) => item.status === "completed");
  if (
    countDirectExecutionOps(completed) + countReconReadItems(completed) <
    AUTO_ROUTING_RECON_READ_THRESHOLD
  )
    return;
  const scope = taskScope(previous, source, input.directRuns, input.history);
  if (!scope) return;
  if (scope.direct) return "direct";

  const route = config.conditionalRoutes.find(
    (r) => r.enabled && specialistRole(r.condition) === "engineering",
  );
  if (!route) return;
  const tier = config.tiers.L2;
  const target = tier.modelSelection;
  const provider = input.providers.find((p) => p.instanceId === target?.instanceId);
  if (
    !target ||
    !provider ||
    tier.source !== "template_configured" ||
    tier.fallbackUsed ||
    !modelSelectionsEqual(route.target, target) ||
    sameSpecialistModel(run.modelSelection, target) ||
    hasVisualBinding(config.conditionalRoutes, target) ||
    hasVisualBinding(config.template.conditionalRoutes ?? [], target) ||
    !supportsDeepReviewSandboxEnforcement(provider.driver, false)
  )
    return "unavailable";

  // Derive authored checks locally. Never forward chat history, tool output or attachments.
  const progress = completed
    .filter((item) => item.type === "assistant_message")
    .slice(-3)
    .map((item) => item.text.slice(-1200))
    .join("\n");
  const checks = domainChecks(scope.text.slice(0, 6000) + "\n" + progress, "engineering");
  return {
    type: "delegated_task.request",
    commandId: resumeCommandId(run),
    createdBy: "system",
    creationSource: "server",
    parentThreadId: thread.id,
    parentRunId: run.id,
    parentNodeId: run.rootNodeId,
    title: "Resume · Independent engineering check",
    task: [
      "Independently inspect the current project's recent changes and existing verification artifacts, read-only. Identify one concrete regression risk and the smallest useful validation for the resumed work.",
      ...checks,
      "Use only relevant project files. Do not edit, run builds or scripts, open editors, render, contact other sessions or delegate. Cite a file and evidence. If the scope is ambiguous, report missing evidence. Keep the result under 200 words.",
    ].join("\n"),
    modelSelection: target,
    expectedTarget: target,
    expectedTargetSource: "template_configured",
    runtimeMode: "approval-required",
    interactionMode: "plan",
    sandboxPolicy: { type: "readOnly", networkAccess: false },
    approvalPolicy: "never",
    coordinatorTaskId: run.coordinatorTaskId,
    coordinatorRoute: "background_split",
    coordinatorStepKind: "delegate",
    completionWake: "always",
  };
}
