import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

export const pauseMessage =
  "The local server is waiting to stop. Cancel the pending stop in the Server tray to start new work.";

export type Activity = {
  readonly running: number;
  readonly queued: number;
  readonly approvals: number;
  readonly questions: number;
  readonly background: number;
  readonly delegated: number;
  readonly scheduled: number;
  readonly terminals: number;
};

// Use the writer's current projections. Do not inspect thread titles or count one
// waiting run twice when showing the number of tasks and its approval badges.
export const readActivity = (sql: SqlClient.SqlClient) =>
  sql<Omit<Activity, "terminals">>`
    SELECT
      (SELECT count(*) FROM orchestration_v2_projection_runs WHERE status IN ('preparing','starting','running','waiting')) AS running,
      (SELECT count(*) FROM orchestration_v2_projection_runs WHERE status = 'queued') AS queued,
      (SELECT count(*) FROM orchestration_v2_projection_runtime_requests WHERE status = 'pending' AND kind <> 'user_input') AS approvals,
      (SELECT count(*) FROM orchestration_v2_projection_runtime_requests WHERE status = 'pending' AND kind = 'user_input') +
      (SELECT count(*) FROM orchestration_v2_projection_turn_items WHERE type = 'link_request' AND status = 'waiting') AS questions,
      (SELECT coalesce(sum(json_array_length(payload_json, '$.pendingBackgroundTasks')),0) FROM orchestration_v2_projection_provider_threads) +
      (SELECT count(*) FROM orchestration_v2_projection_turn_items WHERE type IN ('command_execution','dynamic_tool','subagent') AND status IN ('pending','running','waiting')) AS background,
      (SELECT count(*) FROM orchestration_v2_projection_subagents WHERE status IN ('pending','running','waiting')) AS delegated,
      (SELECT count(*) FROM scheduled_tasks WHERE last_run_status = 'running') AS scheduled
  `.pipe(Effect.map((rows) => rows[0]!));

export const workAdmission = Context.Reference<WorkAdmission | undefined>(
  "raylane/localHost/WorkAdmission",
  {
    defaultValue: () => undefined,
  },
);

export class WorkAdmission {
  private readonly now: () => number;
  constructor(now: () => number) {
    this.now = now;
  }
  private changes = 0;
  private operations = 0;
  private deadline = 0;
  private committed = false;
  private checking = false;

  terminals: Effect.Effect<number> = Effect.succeed(0);
  clients: Effect.Effect<number> = Effect.succeed(0);

  get blocked() {
    return this.committed || this.checking || this.deadline > this.now();
  }

  track<A, E, R, E2>(
    task: Effect.Effect<A, E, R>,
    reject: () => E2,
    continuation = false,
  ): Effect.Effect<A, E | E2, R> {
    return Effect.suspend<A, E | E2, R>(() => {
      if (this.committed || (!continuation && this.blocked)) return Effect.fail(reject());
      this.changes++;
      this.operations++;
      return task.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            this.changes++;
            this.operations--;
          }),
        ),
      );
    });
  }

  // Called serially on the management pipe. The check spans the snapshot read.
  // Existing work may still settle, so also check the epoch after the read.
  readonly inspect = Effect.fn("localHost.inspect")(
    { self: this },
    function* <E>(this: WorkAdmission, action: HostAction, snapshot: Effect.Effect<Activity, E>) {
      if (this.committed) return { state: "stopping" };
      if (action === "cancel") this.deadline = 0;
      if (action === "defer" || (action === "poll" && this.blocked))
        this.deadline = this.now() + 30_000;
      const stop =
        action === "stop" ||
        action === "interrupt" ||
        action === "defer" ||
        (action === "poll" && this.blocked);
      this.checking = stop;
      const before = this.changes;
      const result = yield* snapshot.pipe(Effect.timeout("4 seconds"), Effect.result);
      if (result._tag === "Failure") return { state: "unknown" };
      const activity = result.success;
      const changing = this.operations !== 0 || this.changes !== before;
      const busy = changing || Object.values(activity).some((value) => value !== 0);
      if (stop && (!busy || action === "interrupt")) {
        this.committed = true;
        return { state: "stopping", ...activity };
      }
      return {
        state: this.deadline > this.now() ? "waiting" : busy ? "busy" : "ready",
        ...activity,
      };
    },
    Effect.ensuring(
      Effect.sync(() => {
        this.checking = false;
      }),
    ),
  );
}

export const hostActions = ["status", "stop", "interrupt", "defer", "poll", "cancel"] as const;
export type HostAction = (typeof hostActions)[number];
