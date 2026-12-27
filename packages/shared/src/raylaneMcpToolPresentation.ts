export type RaylaneMcpToolLogo = "raylane";

export interface RaylaneMcpToolPresentation {
  readonly displayName: string;
  readonly logo: RaylaneMcpToolLogo;
}

export type RaylaneMcpToolSummaryAction =
  | "capabilities"
  | "delegate"
  | "task-status"
  | "task-cancel"
  | "schedule-run"
  | "schedule-create"
  | "schedule-list"
  | "schedule-update"
  | "schedule-delete"
  | "thread-create"
  | "thread-list"
  | "thread-read"
  | "thread-send"
  | "thread-wait"
  | "thread-interrupt"
  | "workflow-stop"
  | "background-wait"
  | "thread-configuration"
  | "thread-configure"
  | "thread-fork"
  | "thread-merge"
  | "thread-search"
  | "thread-transfers"
  | "thread-organize"
  | "thread-update"
  | "queue-list"
  | "queue-read"
  | "queue-edit"
  | "queue-cancel"
  | "queue-reorder"
  | "queue-steer"
  | "question-list"
  | "question-read"
  | "question-respond"
  | "task-list-read"
  | "task-list-update"
  | "secret-request"
  | "worktree-handoff"
  | "worktree-list"
  | "worktree-status"
  | "project-list"
  | "project-read"
  | "project-create"
  | "project-update"
  | "project-delete"
  | "project-clone"
  | "environment-read"
  | "environment-links"
  | "environment-link"
  | "environment-unlink"
  | "environment-update"
  | "theme-read"
  | "theme-set"
  | "attachment-prepare"
  | "attachment-discard"
  | "attachment-send"
  | "link-pr"
  | "unlink-pr"
  | "list-prs"
  | "watch-pr"
  | "unwatch-pr"
  | "write-pr-guides"
  | "read-pr-guide"
  | "list-issues"
  | "read-issue"
  | "create-issue"
  | "comment-issue"
  | "set-issue-state"
  | "link-issue"
  | "unlink-issue"
  | "list-thread-issues"
  | "read-pr"
  | "list-repo-prs"
  | "create-pr"
  | "update-pr"
  | "respond-pr"
  | "merge-pr"
  | "review-pr"
  | "ci-logs"
  | "ci-rerun"
  | "browser"
  | "device"
  | "html-preview"
  | "html-render"
  | "send-to-user";

export interface RaylaneMcpToolDefinition {
  readonly displayName: string;
  readonly labels: readonly [action: string, running: string, completed: string, detail: string];
  readonly icon: "raylane" | "browser" | "device" | "pull-request";
  readonly summaryAction: RaylaneMcpToolSummaryAction;
}

function tool(
  labels: RaylaneMcpToolDefinition["labels"],
  summaryAction: RaylaneMcpToolSummaryAction,
  icon: RaylaneMcpToolDefinition["icon"] = "raylane",
  displayName = `${labels[0]} ${labels[3]}`,
): RaylaneMcpToolDefinition {
  return { displayName, labels, icon, summaryAction };
}

// Codex registers "raylane-direct" for Raylane tools kept out of Code Mode.
const RAYLANE_MCP_SERVER_ALIASES = new Set(["raylane", "raylane-direct", "raylane_direct"]);

const RAYLANE_MCP_TOOLS: Readonly<Record<string, RaylaneMcpToolDefinition>> = {
  link_pull_request: tool(
    ["Link", "Linking", "Linked", "a pull request"],
    "link-pr",
    "pull-request",
  ),
  link_pull_requests: tool(
    ["Link", "Linking", "Linked", "pull requests"],
    "link-pr",
    "pull-request",
  ),
  unlink_pull_request: tool(
    ["Unlink", "Unlinking", "Unlinked", "a pull request"],
    "unlink-pr",
    "pull-request",
  ),
  unlink_pull_requests: tool(
    ["Unlink", "Unlinking", "Unlinked", "pull requests by state"],
    "unlink-pr",
    "pull-request",
  ),
  list_thread_pull_requests: tool(
    ["Check", "Checking", "Checked", "linked pull requests"],
    "list-prs",
    "pull-request",
  ),
  watch_pull_request: tool(
    ["Watch", "Watching", "Watching", "a pull request"],
    "watch-pr",
    "pull-request",
  ),
  unwatch_pull_request: tool(
    ["Stop watching", "Unwatching", "Stopped watching", "a pull request"],
    "unwatch-pr",
    "pull-request",
  ),
  write_pull_request_guides: tool(
    ["Write", "Writing", "Started writing", "review guides"],
    "write-pr-guides",
    "pull-request",
  ),
  read_pull_request_guide: tool(
    ["Read", "Reading", "Read", "a review guide"],
    "read-pr-guide",
    "pull-request",
  ),
  list_issues: tool(["List", "Listing", "Listed", "issues"], "list-issues"),
  read_issue: tool(["Read", "Reading", "Read", "an issue"], "read-issue"),
  create_issue: tool(["File", "Filing", "Filed", "an issue"], "create-issue"),
  comment_on_issue: tool(
    ["Comment on", "Commenting on", "Commented on", "an issue"],
    "comment-issue",
  ),
  set_issue_state: tool(["Change", "Changing", "Changed", "an issue's state"], "set-issue-state"),
  link_issue: tool(["Link", "Linking", "Linked", "an issue"], "link-issue"),
  unlink_issue: tool(["Unlink", "Unlinking", "Unlinked", "an issue"], "unlink-issue"),
  list_thread_issues: tool(["Check", "Checking", "Checked", "linked issues"], "list-thread-issues"),
  pull_request_read: tool(["Read", "Reading", "Read", "a pull request"], "read-pr", "pull-request"),
  pull_request_list: tool(
    ["List", "Listing", "Listed", "pull requests"],
    "list-repo-prs",
    "pull-request",
  ),
  pull_request_create: tool(
    ["Open", "Opening", "Opened", "a pull request"],
    "create-pr",
    "pull-request",
  ),
  pull_request_update: tool(
    ["Update", "Updating", "Updated", "a pull request"],
    "update-pr",
    "pull-request",
  ),
  pull_request_respond: tool(
    ["Respond", "Responding", "Responded", "on a pull request"],
    "respond-pr",
    "pull-request",
  ),
  pull_request_review: tool(
    ["Review", "Reviewing", "Reviewed", "a pull request"],
    "review-pr",
    "pull-request",
  ),
  ci_logs: tool(["Read", "Reading", "Read", "CI logs"], "ci-logs", "pull-request"),
  ci_rerun: tool(["Re-run", "Re-running", "Re-ran", "CI"], "ci-rerun", "pull-request"),
  pull_request_merge: tool(
    ["Merge", "Merging", "Merged", "a pull request"],
    "merge-pr",
    "pull-request",
  ),
  orchestrator_capabilities: tool(
    ["Get", "Getting", "Got", "orchestration capabilities"],
    "capabilities",
  ),
  delegate_task: tool(["Delegate", "Delegating", "Delegated", "a child task"], "delegate"),
  task_status: tool(["Get", "Getting", "Got", "delegated task status"], "task-status"),
  task_cancel: tool(
    ["Cancel", "Canceling", "Requested cancellation of", "a delegated task"],
    "task-cancel",
  ),
  schedule_task: tool(["Schedule", "Scheduling", "Scheduled", "a task"], "schedule-create"),
  list_scheduled_tasks: tool(["List", "Listing", "Listed", "scheduled tasks"], "schedule-list"),
  update_scheduled_task: tool(
    ["Update", "Updating", "Updated", "a scheduled task"],
    "schedule-update",
  ),
  delete_scheduled_task: tool(
    ["Delete", "Deleting", "Requested deletion of", "a scheduled task"],
    "schedule-delete",
  ),
  request_secret: tool(["Ask for", "Asking for", "Asked for", "a secret"], "secret-request"),
  create_threads: tool(["Create", "Creating", "Created", "Raylane threads"], "thread-create"),
  raylane_thread_start: tool(["Start", "Starting", "Started", "a Raylane thread"], "thread-create"),
  raylane_thread_list: tool(["List", "Listing", "Listed", "Raylane threads"], "thread-list"),
  raylane_thread_read: tool(["Read", "Reading", "Read", "a Raylane thread"], "thread-read"),
  raylane_thread_send: tool(["Send", "Sending", "Sent", "to a Raylane thread"], "thread-send"),
  raylane_thread_wait: tool(["Wait", "Waiting", "Waited", "for a Raylane thread"], "thread-wait"),
  raylane_workflow_stop: tool(
    ["Stop", "Stopping", "Requested a stop for", "a workflow"],
    "workflow-stop",
  ),
  raylane_background_wait: tool(
    ["Update", "Updating", "Updated", "background waits"],
    "background-wait",
  ),
  raylane_thread_interrupt: tool(
    ["Interrupt", "Interrupting", "Requested an interrupt of", "a Raylane thread"],
    "thread-interrupt",
  ),
  raylane_worktree_handoff: tool(
    ["Hand off", "Handing off", "Handed off", "thread to a git worktree"],
    "worktree-handoff",
  ),
  raylane_worktree_status: tool(
    ["Get", "Getting", "Got", "thread worktree status"],
    "worktree-status",
  ),
  preview_status: tool(["Get", "Getting", "Got", "preview browser status"], "browser", "browser"),
  preview_open: tool(
    ["Open", "Opening", "Opened", "a page in the preview browser"],
    "browser",
    "browser",
  ),
  preview_navigate: tool(
    ["Navigate", "Navigating", "Navigated", "the preview browser"],
    "browser",
    "browser",
  ),
  preview_dialog: tool(
    ["Respond", "Responding", "Responded", "to a preview browser dialog"],
    "browser",
    "browser",
  ),
  preview_snapshot: tool(
    ["Take a snapshot of", "Taking a snapshot of", "Took a snapshot of", "the preview page"],
    "browser",
    "browser",
    "Snapshot the preview page",
  ),
  preview_act: tool(["Use", "Using", "Used", "the preview browser"], "browser", "browser"),
  preview_click: tool(
    ["Click", "Clicking", "Clicked", "in the preview browser"],
    "browser",
    "browser",
  ),
  preview_press: tool(
    ["Press", "Pressing", "Pressed", "a key in the preview browser"],
    "browser",
    "browser",
  ),
  preview_type: tool(["Type", "Typing", "Typed", "in the preview browser"], "browser", "browser"),
  preview_hover: tool(
    ["Hover", "Hovering", "Hovered", "in the preview browser"],
    "browser",
    "browser",
  ),
  preview_select: tool(
    ["Choose", "Choosing", "Chose", "an option in the preview browser"],
    "browser",
    "browser",
  ),
  preview_drag: tool(
    ["Drag", "Dragging", "Dragged", "in the preview browser"],
    "browser",
    "browser",
  ),
  preview_upload: tool(
    ["Upload", "Uploading", "Uploaded", "files to the preview browser"],
    "browser",
    "browser",
  ),
  preview_scroll: tool(
    ["Scroll", "Scrolling", "Scrolled", "the preview browser"],
    "browser",
    "browser",
  ),
  preview_resize: tool(
    ["Resize", "Resizing", "Resized", "the preview browser"],
    "browser",
    "browser",
  ),
  preview_evaluate: tool(
    ["Evaluate", "Evaluating", "Evaluated", "script in the preview browser"],
    "browser",
    "browser",
  ),
  preview_wait_for: tool(
    ["Wait", "Waiting", "Waited", "for the preview page"],
    "browser",
    "browser",
  ),
  preview_set_appearance: tool(
    ["Set", "Setting", "Set", "preview browser appearance"],
    "browser",
    "browser",
  ),
  preview_recording_start: tool(
    ["Start", "Starting", "Started", "recording the preview browser"],
    "browser",
    "browser",
  ),
  preview_recording_stop: tool(
    ["Stop", "Stopping", "Stopped", "recording the preview browser"],
    "browser",
    "browser",
  ),
  device_list: tool(["List", "Listing", "Listed", "simulators and emulators"], "device", "device"),
  device_open: tool(
    ["Open", "Opening", "Opened", "a device in the Device panel"],
    "device",
    "device",
  ),
  device_screenshot: tool(
    ["Take a screenshot of", "Taking a screenshot of", "Took a screenshot of", "the device"],
    "device",
    "device",
  ),
  device_close: tool(["Close", "Closing", "Closed", "a device"], "device", "device"),
  run_scheduled_task_now: tool(
    ["Run", "Running", "Requested a run of", "a scheduled task"],
    "schedule-run",
  ),
  raylane_queue: tool(["Manage", "Managing", "Managed", "queued messages"], "queue-edit"),
  raylane_pending_request: tool(
    ["Handle", "Handling", "Handled", "pending questions"],
    "question-respond",
  ),
  raylane_workflow: tool(["Use", "Using", "Used", "workflow runs"], "thread-send"),
  raylane_submit_output: tool(["Submit", "Submitting", "Submitted", "the result"], "thread-send"),
  raylane_queue_list: tool(["List", "Listing", "Listed", "queued messages"], "queue-list"),
  raylane_queue_read: tool(["Read", "Reading", "Read", "a queued message"], "queue-read"),
  raylane_queue_edit: tool(["Edit", "Editing", "Edited", "a queued message"], "queue-edit"),
  raylane_queue_cancel: tool(
    ["Cancel", "Canceling", "Requested cancellation of", "a queued run"],
    "queue-cancel",
  ),
  raylane_queue_reorder: tool(
    ["Reorder", "Reordering", "Reordered", "a queued run"],
    "queue-reorder",
  ),
  raylane_queue_promote_to_steer: tool(
    ["Steer with", "Steering with", "Requested steering with", "a queued message"],
    "queue-steer",
  ),
  raylane_pending_request_list: tool(
    ["List", "Listing", "Listed", "pending questions"],
    "question-list",
  ),
  raylane_pending_request_read: tool(
    ["Read", "Reading", "Read", "pending questions"],
    "question-read",
  ),
  raylane_pending_request_respond: tool(
    ["Answer", "Answering", "Answered", "pending questions"],
    "question-respond",
  ),
  raylane_thread_configuration: tool(
    ["Read", "Reading", "Read", "thread configuration"],
    "thread-configuration",
  ),
  raylane_thread_configure: tool(
    ["Update", "Updating", "Updated", "thread configuration"],
    "thread-configure",
  ),
  raylane_thread_transfer: tool(["Use", "Using", "Used", "thread transfers"], "thread-fork"),
  raylane_thread_fork: tool(
    ["Fork", "Forking", "Requested a fork of", "this thread"],
    "thread-fork",
  ),
  raylane_thread_merge_back: tool(
    ["Merge", "Merging", "Requested a merge of", "thread context"],
    "thread-merge",
  ),
  raylane_thread_search: tool(
    ["Search", "Searching", "Searched", "thread content"],
    "thread-search",
  ),
  raylane_thread_transfers: tool(
    ["Read", "Reading", "Read", "thread transfers"],
    "thread-transfers",
  ),
  raylane_thread_organize: tool(
    ["Organize", "Organizing", "Organized", "a thread"],
    "thread-organize",
  ),
  raylane_thread_update: tool(
    ["Update", "Updating", "Updated", "Raylane thread metadata"],
    "thread-update",
  ),
  raylane_worktree_list: tool(["List", "Listing", "Listed", "workspace branches"], "worktree-list"),
  raylane_preview_list: tool(["List", "Listing", "Listed", "preview tabs"], "browser", "browser"),
  raylane_preview_close: tool(
    ["Close", "Closing", "Closed", "a preview tab"],
    "browser",
    "browser",
  ),
  raylane_environment_read: tool(
    ["Read", "Reading", "Read", "environment preferences"],
    "environment-read",
  ),
  raylane_environment_links: tool(
    ["List", "Listing", "Listed", "linked environments"],
    "environment-links",
  ),
  raylane_environment_link: tool(
    ["Ask to link", "Asking to link", "Asked to link", "an environment"],
    "environment-link",
  ),
  raylane_environment_unlink: tool(
    ["Forget", "Forgetting", "Forgot", "a linked environment"],
    "environment-unlink",
  ),
  raylane_environment_preferences_update: tool(
    ["Update", "Updating", "Updated", "environment preferences"],
    "environment-update",
  ),
  raylane_theme_read: tool(["Read", "Reading", "Read", "themes"], "theme-read"),
  raylane_theme_set: tool(["Set", "Setting", "Set", "the theme"], "theme-set"),
  raylane_thread_launch: tool(
    ["Launch", "Launching", "Launched", "a project thread"],
    "thread-create",
  ),
  raylane_project_list: tool(["List", "Listing", "Listed", "projects"], "project-list"),
  raylane_project_read: tool(["Read", "Reading", "Read", "a project"], "project-read"),
  raylane_project_create: tool(
    ["Register", "Registering", "Registered", "a project"],
    "project-create",
  ),
  raylane_project_update: tool(["Update", "Updating", "Updated", "a project"], "project-update"),
  raylane_project_delete: tool(["Delete", "Deleting", "Deleted", "a project"], "project-delete"),
  raylane_project_clone: tool(["Clone", "Cloning", "Cloned", "a repository"], "project-clone"),
  raylane_attachment_prepare_upload: tool(
    ["Prepare", "Preparing", "Prepared", "an attachment upload"],
    "attachment-prepare",
  ),
  raylane_attachment_discard: tool(
    ["Discard", "Discarding", "Discarded", "a pending attachment"],
    "attachment-discard",
  ),
  raylane_thread_send_attachments: tool(
    ["Send", "Sending", "Sent", "attachments"],
    "attachment-send",
  ),
  html_preview: tool(["Preview", "Previewing", "Previewed", "an HTML page"], "html-preview"),
  html_render: tool(["Render", "Rendering", "Rendered", "an HTML page"], "html-render"),
  send_to_user: tool(["Send", "Sending", "Sent", "a message"], "send-to-user"),
  raylane_task_list: tool(["Manage", "Managing", "Managed", "the task list"], "task-list-update"),
  raylane_task_list_read: tool(["Read", "Reading", "Read", "the task list"], "task-list-read"),
  raylane_task_list_add: tool(
    ["Add to", "Adding to", "Added to", "the task list"],
    "task-list-update",
  ),
  raylane_task_list_update: tool(
    ["Update", "Updating", "Updated", "the task list"],
    "task-list-update",
  ),
  raylane_task_list_replace: tool(
    ["Replace", "Replacing", "Replaced", "the task list"],
    "task-list-update",
  ),
  raylane_task_list_clear: tool(
    ["Clear", "Clearing", "Cleared", "the task list"],
    "task-list-update",
  ),
  raylane_subtask_escalate: tool(
    ["Escalate", "Escalating", "Escalated", "a subtask"],
    "thread-send",
  ),
  raylane_worktree_coordinate: tool(
    ["Coordinate", "Coordinating", "Coordinated", "shared worktree edits"],
    "worktree-status",
  ),
  raylane_thread_move_to_no_project: tool(
    ["Move", "Moving", "Moved", "thread out of project"],
    "thread-update",
  ),
  raylane_thread_move_to_project: tool(
    ["Move", "Moving", "Moved", "thread to a project"],
    "thread-update",
  ),
  raylane_config_read: tool(
    ["Read", "Reading", "Read", "Raylane plugin configuration"],
    "environment-read",
  ),
  raylane_plugin_set_enabled: tool(
    ["Toggle", "Toggling", "Toggled", "a Raylane plugin"],
    "environment-update",
  ),
  raylane_plugin_config_patch: tool(
    ["Update", "Updating", "Updated", "Raylane plugin configuration"],
    "environment-update",
  ),
  raylane_plugins_reload: tool(
    ["Reload", "Reloading", "Reloaded", "Raylane plugins"],
    "environment-update",
  ),
  raylane_capabilities_catalog: tool(
    ["List", "Listing", "Listed", "Raylane control capabilities"],
    "capabilities",
  ),
  raylane_settings_control: tool(
    ["Manage", "Managing", "Managed", "Raylane settings"],
    "environment-update",
  ),
  raylane_plugin_action: tool(
    ["Run", "Running", "Ran", "a Raylane plugin action"],
    "environment-update",
  ),
  raylane_ui_control: tool(
    ["Control", "Controlling", "Controlled", "the Raylane UI"],
    "environment-update",
  ),
  raylane_system_control: tool(
    ["Control", "Controlling", "Controlled", "Raylane host system"],
    "environment-update",
  ),
  raylane_coordinator_route: tool(
    ["Route", "Routing", "Routed", "coordinator execution"],
    "thread-configure",
  ),
};

export const RAYLANE_MCP_TOOL_NAMES: ReadonlySet<string> = new Set(Object.keys(RAYLANE_MCP_TOOLS));

function normalizeRaylaneMcpToolLabel(value: string): string {
  return value.replace(/\s+(?:complete|completed)\s*$/i, "").trim();
}

// Timelines resolve every work row's tool name on each update; names repeat across updates.
// ACP titles can carry whole commands, so long labels are parsed but not kept.
const toolNameCache = new Map<string, string | null>();
const TOOL_NAME_CACHE_LIMIT = 10_000;
const TOOL_NAME_CACHE_MAX_KEY_LENGTH = 256;

function resolveRaylaneMcpToolName(value: string): string | null {
  if (value.length > TOOL_NAME_CACHE_MAX_KEY_LENGTH) return parseRaylaneMcpToolName(value);
  const cached = toolNameCache.get(value);
  if (cached !== undefined) return cached;
  const name = parseRaylaneMcpToolName(value);
  if (toolNameCache.size >= TOOL_NAME_CACHE_LIMIT) toolNameCache.clear();
  toolNameCache.set(value, name);
  return name;
}

// ACP tool prefixes vary; match loosely but require a known display-name entry.
function parseRaylaneMcpToolName(value: string): string | null {
  const label = normalizeRaylaneMcpToolLabel(value);
  if (Object.hasOwn(RAYLANE_MCP_TOOLS, label)) return label;

  const mcpMatch = /^mcp__(?<server>.+?)__(?<tool>.+)$/i.exec(label);
  if (mcpMatch?.groups) {
    const { server, tool } = mcpMatch.groups;
    return server !== undefined &&
      tool !== undefined &&
      RAYLANE_MCP_SERVER_ALIASES.has(server.toLowerCase())
      ? tool
      : null;
  }

  const namespaceMatch = /^(?<server>raylane[-_]direct|raylane)(?:[.:/]|\s*·\s*)(?<tool>.+)$/i.exec(
    label,
  );
  if (namespaceMatch?.groups) {
    return namespaceMatch.groups.tool ?? null;
  }

  const prefixed = /^(?:mcp[-_]{1,2})?raylane(?:__|[-_.:/ ])(?<tool>.+)$/i.exec(label);
  const candidate = prefixed?.groups?.tool ?? label;
  if (Object.hasOwn(RAYLANE_MCP_TOOLS, candidate)) return candidate;
  // OpenCode 2 thread prefixes can contain underscores; choose the longest known tool-name suffix.
  if (!/^raylane-/i.test(label)) return null;
  let longest: string | null = null;
  for (const tool of Object.keys(RAYLANE_MCP_TOOLS)) {
    if (label.endsWith(`_${tool}`) && tool.length > (longest?.length ?? 0)) longest = tool;
  }
  return longest;
}

export function resolveRaylaneMcpToolId(toolName: string | null | undefined): string | null {
  const name = toolName == null ? null : resolveRaylaneMcpToolName(toolName);
  return name !== null && Object.hasOwn(RAYLANE_MCP_TOOLS, name) ? name : null;
}

type SummaryInput = Readonly<Record<string, unknown>>;

const asSummaryInput = (input: unknown): SummaryInput | undefined =>
  typeof input === "object" && input !== null && !Array.isArray(input)
    ? (input as SummaryInput)
    : undefined;

/** Action tools present each call as the single-purpose tool its action replaced. */
const ACTION_TOOLS: Readonly<Record<string, (action: string) => string | undefined>> = {
  preview_act: (action) => `preview_${action}`,
  raylane_queue: (action) => `raylane_queue_${action}`,
  raylane_pending_request: (action) => `raylane_pending_request_${action}`,
  raylane_task_list: (action) => `raylane_task_list_${action}`,
  raylane_thread_transfer: (action) =>
    ({
      fork: "raylane_thread_fork",
      merge_back: "raylane_thread_merge_back",
      status: "raylane_thread_transfers",
    })[action],
};

/** Tools whose presentation depends on which input fields a call sets. */
const INPUT_TOOLS: Readonly<Record<string, (input: SummaryInput) => string | undefined>> = {
  raylane_thread_configure: ({ modelSelection, coordinator }) =>
    modelSelection === undefined && coordinator === undefined
      ? "raylane_thread_configuration"
      : undefined,
};

/** Pass the call's input so an action tool resolves to the labels and summary of its action. */
export function resolveRaylaneMcpToolDefinition(
  toolName: string | null | undefined,
  input?: unknown,
): RaylaneMcpToolDefinition | null {
  const name = toolName == null ? null : resolveRaylaneMcpToolName(toolName);
  if (name === null || !Object.hasOwn(RAYLANE_MCP_TOOLS, name)) return null;
  const fields = asSummaryInput(input);
  const action = fields?.action;
  const actionTool =
    (typeof action === "string" ? ACTION_TOOLS[name]?.(action) : undefined) ??
    (fields ? INPUT_TOOLS[name]?.(fields) : undefined);
  return actionTool !== undefined && Object.hasOwn(RAYLANE_MCP_TOOLS, actionTool)
    ? RAYLANE_MCP_TOOLS[actionTool]!
    : RAYLANE_MCP_TOOLS[name]!;
}

/** Tools whose summary depends on which fields a call sets. */
const ACTION_SUMMARIES: Readonly<
  Record<string, (input: SummaryInput) => RaylaneMcpToolSummaryAction | undefined>
> = {
  schedule_task: ({ scheduledTaskId }) =>
    scheduledTaskId === undefined ? "schedule-create" : "schedule-update",
};

export function resolveRaylaneMcpSummaryAction(
  toolName: string | null | undefined,
  input: unknown,
): RaylaneMcpToolSummaryAction | null {
  const definition = resolveRaylaneMcpToolDefinition(toolName, input);
  if (definition === null) return null;
  const summarize = ACTION_SUMMARIES[resolveRaylaneMcpToolName(toolName!) ?? ""];
  const fields = asSummaryInput(input);
  return (fields && summarize?.(fields)) ?? definition.summaryAction;
}

export function resolveRaylaneMcpToolPresentation(
  toolName: string | null | undefined,
  input?: unknown,
): RaylaneMcpToolPresentation | null {
  const definition = resolveRaylaneMcpToolDefinition(toolName, input);
  return definition === null ? null : { displayName: definition.displayName, logo: "raylane" };
}
