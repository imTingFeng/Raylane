import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Scope from "effect/Scope";
import { afterAll } from "vite-plus/test";

// Seed once per suite. Copy the whole repository before creating worktrees so
// linked checkouts, refs and indexes never point into a different test's tree.
export function repositoryTemplate<E, R>(initialize: (root: string) => Effect.Effect<void, E, R>) {
  const scope = Scope.makeUnsafe();
  afterAll(() => Effect.runPromise(Scope.close(scope, Exit.void)));
  const seed = Effect.runSync(
    Effect.cached(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "raylane-git-template-" });
        yield* initialize(root);
        return root;
      }).pipe(Scope.provide(scope)),
    ),
  );
  return Effect.fnUntraced(function* (target: string) {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.copy(yield* seed, target);
  });
}
