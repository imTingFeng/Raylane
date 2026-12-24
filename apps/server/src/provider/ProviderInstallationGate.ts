import type { ProviderInstanceId } from "@raylane/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

// Executions share `room` and an update drains it. A Semaphore lets a smaller request overtake a
// waiting larger one, so an update first holds `turnstile` and new executions queue behind it.
interface InstanceGate {
  readonly turnstile: Semaphore.Semaphore;
  readonly room: Semaphore.Semaphore;
}

const ROOM_PERMITS = Number.MAX_SAFE_INTEGER;

export class ProviderInstallationGate extends Context.Service<
  ProviderInstallationGate,
  {
    /** Runs provider work once no update of the instance's installation is running or waiting. */
    readonly execute: <A, E, R>(
      instanceId: ProviderInstanceId,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    /** Runs an installation update after the instances' in-flight work, excluding new work. */
    readonly update: <A, E, R>(
      instanceIds: ReadonlyArray<ProviderInstanceId>,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
    /** Reports whether an installation update is actively replacing the instance's binaries. */
    readonly isUpdating: (instanceId: ProviderInstanceId) => Effect.Effect<boolean>;
  }
>()("raylane/provider/ProviderInstallationGate") {}

export const layer = Layer.sync(ProviderInstallationGate, () => {
  // Instances are few and configured, so their gates are kept for the server's lifetime.
  const gates = new Map<ProviderInstanceId, InstanceGate>();
  const activeUpdates = new Map<ProviderInstanceId, number>();
  const gateFor = (instanceId: ProviderInstanceId) =>
    Effect.sync(() => {
      const existing = gates.get(instanceId);
      if (existing) return existing;
      const gate = {
        turnstile: Semaphore.makeUnsafe(1),
        room: Semaphore.makeUnsafe(ROOM_PERMITS),
      };
      gates.set(instanceId, gate);
      return gate;
    });

  const execute = Effect.fn("ProviderInstallationGate.execute")(function* <A, E, R>(
    instanceId: ProviderInstanceId,
    effect: Effect.Effect<A, E, R>,
  ) {
    const gate = yield* gateFor(instanceId);
    yield* gate.turnstile.withPermits(1)(Effect.void);
    return yield* gate.room.withPermits(1)(effect);
  });

  const update = Effect.fn("ProviderInstallationGate.update")(function* <A, E, R>(
    instanceIds: ReadonlyArray<ProviderInstanceId>,
    effect: Effect.Effect<A, E, R>,
  ) {
    // A stable order keeps two updates that share instances from deadlocking.
    const uniqueIds = Array.from(new Set(instanceIds)).sort();
    const instanceGates = yield* Effect.forEach(uniqueIds, gateFor);
    const tracked = Effect.acquireUseRelease(
      Effect.sync(() => {
        for (const id of uniqueIds) {
          activeUpdates.set(id, (activeUpdates.get(id) ?? 0) + 1);
        }
      }),
      () => effect,
      () =>
        Effect.sync(() => {
          for (const id of uniqueIds) {
            const remaining = (activeUpdates.get(id) ?? 1) - 1;
            if (remaining <= 0) {
              activeUpdates.delete(id);
            } else {
              activeUpdates.set(id, remaining);
            }
          }
        }),
    );
    const drained = instanceGates.reduceRight(
      (inner, gate) => gate.room.withPermits(ROOM_PERMITS)(inner),
      tracked,
    );
    return yield* instanceGates.reduceRight(
      (inner, gate) => gate.turnstile.withPermits(1)(inner),
      drained,
    );
  });

  const isUpdating = (instanceId: ProviderInstanceId) =>
    Effect.sync(() => (activeUpdates.get(instanceId) ?? 0) > 0);

  return ProviderInstallationGate.of({ execute, update, isUpdating });
});
