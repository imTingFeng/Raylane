import { ProviderInstanceId } from "@raylane/contracts";
import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import * as ProviderInstallationGate from "./ProviderInstallationGate.ts";

const INSTANCE_ID = ProviderInstanceId.make("codex");

it.effect("queues work that starts while an update waits for in-flight work", () =>
  Effect.gen(function* () {
    const gate = yield* ProviderInstallationGate.ProviderInstallationGate;
    const inFlightStarted = yield* Deferred.make<void>();
    const releaseInFlight = yield* Deferred.make<void>();
    const log: Array<string> = [];

    const inFlight = yield* gate
      .execute(
        INSTANCE_ID,
        Deferred.succeed(inFlightStarted, undefined).pipe(
          Effect.andThen(Deferred.await(releaseInFlight)),
          Effect.andThen(Effect.sync(() => log.push("in-flight work finished"))),
        ),
      )
      .pipe(Effect.forkScoped);
    yield* Deferred.await(inFlightStarted);
    // Starting immediately runs each fiber until it blocks: the update while draining in-flight
    // work, by which point it holds the turnstile, and later work at the gate.
    const update = yield* gate
      .update(
        [INSTANCE_ID],
        Effect.sync(() => log.push("update ran")),
      )
      .pipe(Effect.forkScoped({ startImmediately: true }));
    const later = yield* gate
      .execute(
        INSTANCE_ID,
        Effect.sync(() => log.push("later work ran")),
      )
      .pipe(Effect.forkScoped({ startImmediately: true }));
    yield* Deferred.succeed(releaseInFlight, undefined);
    yield* Fiber.join(inFlight);
    yield* Fiber.join(update);
    yield* Fiber.join(later);

    assert.deepStrictEqual(log, ["in-flight work finished", "update ran", "later work ran"]);
  }).pipe(Effect.provide(ProviderInstallationGate.layer)),
);

it.effect("reports isUpdating only while an update body is actively running", () =>
  Effect.gen(function* () {
    const gate = yield* ProviderInstallationGate.ProviderInstallationGate;
    const otherInstance = ProviderInstanceId.make("claudeAgent");
    const entered = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();

    assert.strictEqual(yield* gate.isUpdating(INSTANCE_ID), false);
    assert.strictEqual(yield* gate.isUpdating(otherInstance), false);

    const fiber = yield* gate
      .update(
        [INSTANCE_ID],
        Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      .pipe(Effect.forkScoped);

    yield* Deferred.await(entered);
    assert.strictEqual(yield* gate.isUpdating(INSTANCE_ID), true);
    assert.strictEqual(yield* gate.isUpdating(otherInstance), false);

    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(fiber);

    assert.strictEqual(yield* gate.isUpdating(INSTANCE_ID), false);
  }).pipe(Effect.provide(ProviderInstallationGate.layer)),
);

it.effect("clears isUpdating when an update fails", () =>
  Effect.gen(function* () {
    const gate = yield* ProviderInstallationGate.ProviderInstallationGate;
    const exit = yield* gate.update([INSTANCE_ID], Effect.fail("boom")).pipe(Effect.exit);
    assert.strictEqual(exit._tag, "Failure");
    assert.strictEqual(yield* gate.isUpdating(INSTANCE_ID), false);
  }).pipe(Effect.provide(ProviderInstallationGate.layer)),
);
