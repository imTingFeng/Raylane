import { assert, describe, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { WorkAdmission, readActivity, type Activity } from "./workAdmission.ts";

const idle: Activity = {
  running: 0,
  queued: 0,
  approvals: 0,
  questions: 0,
  background: 0,
  delegated: 0,
  scheduled: 0,
  terminals: 0,
};
const reject = () => "paused" as const;

describe("Local server admission", () => {
  it.effect("reports live work from the migrated projections and excludes settled history", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO orchestration_v2_projection_runs
        (run_id, thread_id, ordinal, provider, status, requested_at, payload_json) VALUES
        ('active','a',1,'devReplay','running','now','{}'),
        ('waiting','b',1,'devReplay','waiting','now','{}'),
        ('queued','a',2,'devReplay','queued','now','{}'),
        ('past','c',1,'devReplay','completed','now','{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests
        (runtime_request_id, thread_id, node_id, kind, status, created_at, payload_json) VALUES
        ('approval','a','n','approval','pending','now','{}'),
        ('answer','b','q','user_input','pending','now','{}'),
        ('previous','c','f','user_input','resolved','now','{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_provider_threads
        (provider_thread_id, provider, status, updated_at, payload_json) VALUES
        ('parent','devReplay','running','now','{"pendingBackgroundTasks":[{},{}]}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_subagents
        (subagent_id, thread_id, parent_node_id, provider, origin, status, updated_at, payload_json)
        VALUES ('delegated','a','n','devReplay','local','running','now','{}')`;
      yield* sql`INSERT INTO orchestration_v2_projection_turn_items
        (turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json) VALUES
        ('tool','a',1,'command_execution','running','now','{}'),
        ('link','b',1,'link_request','waiting','now','{}')`;
      yield* sql`INSERT INTO scheduled_tasks
        (task_id,title,prompt,enabled,schedule_json,project_id,workspace_strategy_json,model_selection_json,
         runtime_mode,interaction_mode,created_by,creation_source,created_at,updated_at,last_run_status,run_count)
        VALUES ('scheduled','example','test',1,'{}','project','{}','{}','default','default','owner','local','now','now','running',1)`;
      const activity = yield* readActivity(sql);
      assert.deepEqual(
        { ...activity },
        {
          running: 2,
          queued: 1,
          approvals: 1,
          questions: 2,
          background: 3,
          delegated: 1,
          scheduled: 1,
        },
      );
      const gate = new WorkAdmission(() => 0);
      const status = yield* gate.inspect("stop", Effect.succeed({ ...activity, terminals: 1 }));
      assert.equal(status.state, "busy");
    }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
  );

  it.effect.each(Object.keys(idle))("protects %s until work settles", (field) =>
    Effect.gen(function* () {
      const gate = new WorkAdmission(() => 0);
      const busy = Effect.succeed({ ...idle, [field]: 1 });
      assert.equal((yield* gate.inspect("stop", busy)).state, "busy");
      assert.isFalse(gate.blocked);
      assert.equal((yield* gate.inspect("defer", busy)).state, "waiting");
      assert.equal(yield* Effect.flip(gate.track(Effect.void, reject)), "paused");
      yield* gate.track(Effect.void, reject, true);
      assert.equal((yield* gate.inspect("poll", Effect.succeed(idle))).state, "stopping");
      assert.equal(yield* Effect.flip(gate.track(Effect.void, reject, true)), "paused");
    }),
  );

  it.effect("does not authorize shutdown from a failed snapshot, even on interrupt", () =>
    Effect.gen(function* () {
      const gate = new WorkAdmission(() => 0);
      const result = yield* gate.inspect("interrupt", Effect.fail("unavailable"));
      assert.deepEqual(result, { state: "unknown" });
      yield* gate.track(Effect.void, reject);
      assert.equal(
        (yield* gate.inspect("interrupt", Effect.succeed({ ...idle, running: 1 }))).state,
        "stopping",
      );
    }),
  );

  it.effect("cancels or expires a wait when the manager leaves", () =>
    Effect.gen(function* () {
      let time = 0;
      const gate = new WorkAdmission(() => time);
      const snapshot = Effect.succeed({ ...idle, approvals: 1 });
      yield* gate.inspect("defer", snapshot);
      yield* gate.inspect("cancel", snapshot);
      yield* gate.track(Effect.void, reject);
      yield* gate.inspect("defer", snapshot);
      time += 29_000;
      yield* gate.inspect("poll", snapshot);
      time += 1_000;
      assert.isTrue(gate.blocked);
      time += 31_000;
      assert.equal((yield* gate.inspect("poll", Effect.succeed(idle))).state, "ready");
      yield* gate.track(Effect.void, reject);
    }),
  );

  it.effect("holds admission while reading and rejects a stale idle snapshot", () =>
    Effect.gen(function* () {
      const gate = new WorkAdmission(() => 0);
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<Activity>();
      const check = yield* gate
        .inspect(
          "stop",
          Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release))),
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(started);
      assert.equal(yield* Effect.flip(gate.track(Effect.void, reject)), "paused");
      yield* gate.track(Effect.void, reject, true);
      yield* Deferred.succeed(release, idle);
      assert.equal((yield* Fiber.join(check)).state, "busy");
      assert.isFalse(gate.blocked);
    }),
  );

  it.effect("does not drop a dispatch accepted before a stop", () =>
    Effect.gen(function* () {
      const gate = new WorkAdmission(() => 0);
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const accepted = yield* gate
        .track(
          Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release))),
          reject,
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(started);
      assert.equal((yield* gate.inspect("stop", Effect.succeed(idle))).state, "busy");
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(accepted);
      assert.equal((yield* gate.inspect("stop", Effect.succeed(idle))).state, "stopping");
    }),
  );
});
