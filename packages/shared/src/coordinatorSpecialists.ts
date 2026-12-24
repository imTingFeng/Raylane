import type {
  CoordinatorConditionalRoute,
  CoordinatorRoleTemplateConfig,
  CoordinatorVisualEvaluation,
  ModelSelection,
  OrchestratorMcpDelegateTaskInput,
  OrchestratorMcpTarget,
} from "@raylane/contracts";

export const SPECIALIST_ROLES = ["visual", "engineering", "reasoning"] as const;
export type SpecialistRole = (typeof SPECIALIST_ROLES)[number];

export function visualLabels(evaluation: CoordinatorVisualEvaluation): string[] {
  return evaluation.kind === "compare"
    ? evaluation.imageCount === 3
      ? ["Reference", "A", "B"]
      : ["A", "B"]
    : Array.from({ length: evaluation.imageCount }, (_, index) => "Image-" + (index + 1));
}

// This validates response coverage only. An observation is never a receipt or a quality verdict.
export function visualFeedback(evaluation: CoordinatorVisualEvaluation, text: string | null) {
  if (text === null) return { evidence: "pending" as const, text };
  if (/\bNEEDS_EVIDENCE\b/iu.test(text)) return { evidence: "needs_evidence" as const, text };
  if (evaluation.kind === "visual" && evaluation.imageCount === 0 && text.trim()) {
    return { evidence: "advice" as const, text };
  }
  const lines = text.split(/\r?\n/u).map((line) => line.trim());
  const labels = visualLabels(evaluation);
  const observations = labels.map((label) => {
    const prefix = "[" + label + "]";
    return lines
      .find((line) => line.startsWith(prefix))
      ?.slice(prefix.length)
      .trim();
  });
  const complete =
    labels.length > 0 &&
    observations.every(Boolean) &&
    new Set(observations).size === labels.length &&
    (evaluation.kind !== "compare" ||
      lines.some((line) => /^\[Choice\]\s+(?:A|B|tie|neither)$/iu.test(line)));
  if (complete) return { evidence: "observations" as const, text };
  return {
    evidence: "needs_evidence" as const,
    text:
      "NEEDS_EVIDENCE · incomplete visual feedback. Check each labeled observation and comparison choice before using it.\n\n" +
      text,
  };
}

export function specialistRole(condition: string): SpecialistRole | undefined {
  return SPECIALIST_ROLES.find((role) =>
    condition.trimStart().startsWith("[raylane:" + role + "]"),
  );
}

export function specialistCondition(condition: string, role?: SpecialistRole): string {
  const current = specialistRole(condition);
  const body = current
    ? condition
        .trimStart()
        .slice(current.length + "[raylane:]".length)
        .trimStart()
    : condition;
  return role ? "[raylane:" + role + "] " + body : body;
}

export function usesSpecialists(routes: ReadonlyArray<CoordinatorConditionalRoute> | undefined) {
  return (
    routes?.some((route) => route.enabled && specialistRole(route.condition) !== undefined) === true
  );
}

export function sameSpecialistModel(left: ModelSelection, right: ModelSelection) {
  return left.instanceId === right.instanceId && left.model === right.model;
}

export function hasVisualBinding(
  routes: ReadonlyArray<CoordinatorConditionalRoute>,
  selection: ModelSelection,
): boolean {
  return routes.some(
    (route) =>
      route.enabled &&
      specialistRole(route.condition) === "visual" &&
      sameSpecialistModel(route.target, selection),
  );
}

export function isReadOnlyDelegate(thread: {
  readonly sandboxPolicy?: unknown;
  readonly approvalPolicy?: unknown;
}): boolean {
  const policy = thread.sandboxPolicy;
  return (
    thread.approvalPolicy === "never" &&
    typeof policy === "object" &&
    policy !== null &&
    "type" in policy &&
    policy.type === "readOnly"
  );
}

/** Derive the local model pool from saved configuration before applying per-session choices. */
export function allowsSpecialistModel(
  template: CoordinatorRoleTemplateConfig,
  candidate: ModelSelection,
): boolean {
  if (!usesSpecialists(template.conditionalRoutes)) return true;
  return [
    ...Object.values(template.tierModels),
    ...(template.conditionalRoutes ?? [])
      .filter((route) => route.enabled)
      .map((route) => route.target),
    template.reviewSettings?.reviewModelSelection,
    template.fallbackModelSelection,
  ].some((entry) => entry != null && sameSpecialistModel(entry, candidate));
}

type Work = Pick<
  OrchestratorMcpDelegateTaskInput,
  "task" | "role" | "images" | "plannedPaths" | "isolation" | "target"
>;

function requestedSpecialist(role: Work["role"]): SpecialistRole | undefined {
  switch (role) {
    case "compare":
    case "visual":
      return "visual";
    case "engineering":
    case "reasoning":
      return role;
    default:
      return undefined;
  }
}

export function isSpecialistRequest(role: Work["role"]) {
  return requestedSpecialist(role) !== undefined;
}

// Decide only high-confidence work on the individual brief. Never escalate on complexity keywords.
function inferSpecialist(input: Work): SpecialistRole | undefined {
  if (input.role === "review") return undefined;
  const brief = input.task.slice(0, 2000);
  const writing =
    input.plannedPaths?.length ||
    input.isolation === "worktree" ||
    input.role === "implementation" ||
    /(?:编写|实施|实现|修复|重构|制作|修改|调整模型|重建|搭建|开发|增加|改造|创建|生成|\b(?:implement|build|write|fix|modify|create|refactor|edit|generate|rebuild)\b)/iu.test(
      brief,
    );
  if (
    !writing &&
    (input.role === "design" ||
      /评估|评审|评价|看图|对照|比较|盲评|审美|构图|观感|视觉差距|还原度|\b(?:critique|evaluate|assess|compare|review|feedback)\b/iu.test(
        brief,
      )) &&
    (input.images?.length ||
      /视觉|原画|截图|渲染图|效果图|设计稿|美术|造型|五官|动[作画]观感|构图|配色|交互体验|玩法体验|界面设计|界面布局|角色辨识度|用户体验|\b(?:ui|visual|artwork|composition|screenshot|appearance|aesthetic|ux|renders?|gameplay experience)\b/iu.test(
        brief,
      ))
  ) {
    return "visual";
  }
  if (
    /\b(?:core|architecture|shader|physics|rigging|skinning|topology|3d\s+model(?:ing)?)\b|核心|架构|建模|蒙皮|骨骼|拓扑|物理|着色器|动画曲线|跨模块/iu.test(
      brief,
    )
  )
    return undefined;
  if (
    input.role === "test" ||
    /独立功能|单元测试|回归测试|自动化测试|批处理|工具脚本|编辑器扩展|日志分析|性能采集|资源检查|文档整理|UI\s*(?:接线|实现)|\b(?:unit tests?|regression tests?|test suite|batch processing|log analysis|editor extension|profiling|benchmark|tooling|ui wiring|ui implementation)\b/iu.test(
      brief,
    )
  ) {
    return "engineering";
  }
  return undefined;
}

export type SpecialistDecision =
  | { readonly error: string }
  | {
      readonly target: OrchestratorMcpTarget | undefined;
      readonly role?: SpecialistRole;
      readonly routeId?: string;
    };

export function resolveSpecialist(
  input: Work,
  routes: ReadonlyArray<CoordinatorConditionalRoute>,
  auto: boolean,
): SpecialistDecision {
  const explicit = requestedSpecialist(input.role);
  const targeted =
    input.target?.providerInstanceId !== undefined ||
    input.target?.model !== undefined ||
    input.target?.driverKind !== undefined;
  const enabled = routes.filter((route) => route.enabled);
  const namedVisual =
    targeted &&
    input.role !== "review" &&
    enabled.some(
      (route) =>
        specialistRole(route.condition) === "visual" &&
        input.target?.providerInstanceId === route.target.instanceId &&
        input.target.model === route.target.model,
    );
  if (namedVisual && input.role === "implementation")
    return { error: "Visual specialists cannot implement a production brief." };
  const match =
    explicit ?? (namedVisual ? "visual" : auto && !targeted ? inferSpecialist(input) : undefined);
  const binding = match && enabled.find((route) => specialistRole(route.condition) === match);
  if (explicit && !binding) return { error: "No enabled specialist route for " + explicit + "." };
  if (!binding) return { target: input.target };
  if (
    targeted &&
    ((input.target?.providerInstanceId !== undefined &&
      input.target.providerInstanceId !== binding.target.instanceId) ||
      (input.target?.model !== undefined && input.target.model !== binding.target.model) ||
      input.target?.driverKind !== undefined)
  ) {
    return { error: "Explicit target conflicts with the configured " + match + " specialist." };
  }
  return {
    role: match,
    routeId: binding.id,
    target: {
      ...input.target,
      providerInstanceId: binding.target.instanceId,
      model: binding.target.model,
      options: binding.target.options ?? [],
    },
  };
}
