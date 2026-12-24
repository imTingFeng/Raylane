# Specialist roles in automatic collaboration

A single template can cover implementation, visual direction and verification. Start in **Settings → Threads → Coordinator role templates** and edit a conditional route. The role selector is also available on the thread's route editor. Keep free-text conditions on **Prompt only** for the existing behavior. Saving a template does not rewrite existing thread overrides.

## Import the Astra, Carbon and Neon preset

The [Chinese daily collaboration preset](templates/auto-astra-carbon-neon.zh-CN.json) is a portable settings bundle. It keeps the original template ID `gemini-fable-gpt` so an import updates that entry. It sets the default collaboration template, three model profiles and the single-turn and deep review defaults. It does not enable collaboration in existing conversations. Review any local customizations to those entries before importing.

On a Server with specialist routing, open **Settings → Bots & Remote → Portable Git Config Sync → Import JSON File**. Map `codex` to the local Codex instance and `gemini_ultra` to an Antigravity instance with Carbon and Neon access. Check both mappings before applying. New provider stubs stay disabled until configured locally. The bundle contains no account identifiers or credentials.

Choose **Collaboration → Auto** in a thread. Astra leads and handles advanced reasoning, Carbon evaluates visual evidence and performs deep reviews, and Neon handles independent engineering work. Single-turn reviews use Astra. Check the resolved models in the collaboration panel before delegating.

## Choose the owner of each deliverable

| Role in the editor | Local delegation                             | Intended use                                                                  |
| ------------------ | -------------------------------------------- | ----------------------------------------------------------------------------- |
| Prompt only        | Existing tier defaults or an explicit target | Primary implementation, coupled changes and other work                        |
| Visual critique    | `role: "visual"`                             | Read-only art direction, layout, gameplay experience and inspection           |
| Visual critique    | `role: "compare"`                            | Independent, anonymous comparison of two images with an optional reference    |
| Engineering        | `role: "engineering"`                        | Independently verifiable features, tools, tests and measurements              |
| Expert reasoning   | `role: "reasoning"`                          | A second analysis after normal investigation leaves a difficult question open |

In Auto the main agent normally decides whether to delegate. It should keep a small edit local and separate a mixed request into independently verifiable outputs. For example, keep one writer for a character mesh, source scripts and editor, invite a critique of matched renders, and assign a separate tool for deformation checks.

The host resolves a requested role using the first enabled binding in the active routes, including its model options. It rejects absent roles and conflicting explicit targets. When an Auto brief has no explicit target, the host can recognize narrowly scoped visual analysis or engineering work from that brief. Ambiguous production work keeps its tier. Expert reasoning requires an explicit request. The mechanism does not interpret arbitrary condition text as executable code.

A role is stored as a reserved prefix in the route condition. Supported prefixes are `[raylane:visual]`, `[raylane:engineering]` and `[raylane:reasoning]`. Prefixes count toward the existing condition limit. This preserves the stored format and makes conditions legible on older servers. Upgrade the server and client together for enforced dispatch. The template's model pool consists of its saved tiers, enabled routes, reviewer and fallback. Check that these include the intended local models and any AI Review bindings before enabling roles. Use a dedicated visual model distinct from the creator. Assign **Prompt only** to remove a role without deleting the condition.

## Resume a complex task

With **Prefer delegation** on, a tiered Auto template can start one read-only engineering check when a user types a standalone continuation such as `继续` or `continue`, or presses Resume. Bind **Engineering** to the same independent model and options as L2. Turning off the preference disables this automatic check.

The server checks the immediately preceding direct run for at least seven completed reconnaissance, command or edit operations. It skips short runs, turns with delegated work, explicit direct routing, new contexts and non-user wakes. For consecutive continuations it uses the original task to select domain guidance and checks for requests to work alone, including instructions sent during a turn. An unavailable or incompatible specialist leaves the main turn in control.

The check uses authored domain guidance and the shared project under a read-only sandbox with network access disabled. Chat text, command output and images are excluded from the brief. Visual critique still requires explicit evidence selection.

Look for the child task in the parent timeline and check its returned evidence. If an earlier child is still active, the server skips the automatic check. Once the check starts, typing a standalone continuation keeps the same task and split route, just like pressing Resume. A later independent request returns to normal Auto selection. The engineering check grants no review approval and never takes over editing.

## Record a delayed review

A server wake for completed work keeps the original coordinator task ID. It leaves any newer task active. After an upgrade, a review that finished before the fix may still show as pending.

To finish that review from the original main thread, use `raylane_coordinator_route` with `get_review_state` to locate the pending receipt. Check the reviewed artifact against the current version. Call `record_review` with the original task node's `reviewRunId`, phase, artifact version, verified current fingerprint and matching verdict. A child thread ID alone cannot identify a round when several reviews share a session.

The host checks the completed child, reviewer binding and the identifiers echoed in its structured reply. Only the original run's completed attempt can prove provider delivery. A retry or a different round in the same child thread cannot supply missing evidence. The result stays with the original task. A different version is marked stale, and a newer review card is preserved.

## Choose the evidence

The optional `delegate_task.images` field accepts one to eight **image** positions from the active message, counted from one, or the pending IDs of uploads prepared by the same thread. Use string selectors, for example `["2","1"]`. File attachments do not count. Only selected images travel. Parent history and other attachments remain behind.

For an image on disk, call `raylane_attachment_prepare_upload` with its exact name, MIME type and size, POST the bytes to the returned local upload URL, and use its `attachmentId`. Discard the pending upload with `raylane_attachment_discard` after all intended tasks have accepted their copies. Pending IDs are local to the server process, expire and cannot be reused after a send has claimed the file. A path or an arbitrary stored attachment ID is rejected. Remote delegation cannot carry these selectors or specialist roles.

Use still PNG, JPEG or WebP within the standard attachment limits. The server checks ownership, size and format, applies orientation, removes metadata, and stores lossless WebP copies under neutral names in the child thread. Animated files and raster inputs above 40 million pixels are unsupported. Visual review on ACP requires native image blocks. When a connection cannot deliver them, the task reports missing evidence. A text-only quota retry cannot replace the requested assessment.

## Run an independent comparison

Produce comparable views with matched camera, pose, lighting, resolution and framing. Remove identifying labels from the pixels. Shuffle the candidates and keep the mapping in the parent. For example, if the first image is the reference and the parent chooses the third image as A, call `delegate_task` with this input.

```json
{
  "task": "Compare the candidates.",
  "role": "compare",
  "images": ["1", "3", "2"]
}
```

Two selectors mean A and B. Three mean reference, A and B. The server creates a fresh task with a fixed title and question. It drops the caller's free text and title. Comparisons receive only the ordered copies and neutral labels as task evidence. Use **visual** for a custom question. Visual tasks use plan mode and a read-only sandbox, reject worktrees and planned writes, and cannot delegate more tasks.

The reviewer supplies separate observations for each image and a choice of A, B, tie or neither. The parent receives `visualEvaluation.evidence` as `pending`, `advice`, `observations` or `needs_evidence`. The host checks label coverage and the choice. It cannot certify that an observation is true. Confirm the executed model, compare the observations with the actual output and disclose missing evidence. Static frames cannot establish animation timing. Use continuous playback for that judgment. Visual feedback never grants a formal AI Review receipt. The plan and delivery review settings still govern sign-off.

## Domain guidance and limits

On templates with active specialist roles, Auto and background split add bounded checks for modeling, reference fidelity, motion, materials, engines, art direction, interfaces, gameplay, debugging, performance, architecture, development and testing. Matching uses English and Chinese terms in the current task. It evaluates a child brief separately and selects checks appropriate to its role. A blind comparison uses a fixed neutral brief.

At most six matching checks are added. The coordinator's 6,200-byte UTF-8 budget gives routing and template instructions priority, followed by complete lines of domain guidance. The template editor estimates the Auto prompt before task-specific checks. It warns about truncated conditions or guidance. Session overrides, plan mode, billing rules and runtime advisories can change the result. Keep project-specific requirements in the task or project instructions.
