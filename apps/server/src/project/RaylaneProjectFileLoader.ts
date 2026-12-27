import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { RAYLANE_PROJECT_FILE_NAME, type RaylaneProjectFile } from "@raylane/contracts";
import { RaylaneProjectFileFromJson } from "@raylane/shared/raylaneProjectFile";

const decodeRaylaneProjectFileJson = Schema.decodeEffect(RaylaneProjectFileFromJson);

export class RaylaneProjectFileLoadError extends Schema.TaggedError<RaylaneProjectFileLoadError>()(
  "RaylaneProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} ${RAYLANE_PROJECT_FILE_NAME} at ${this.filePath}.`;
  }
}

export class RaylaneProjectFileLoader extends Context.Service<
  RaylaneProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<RaylaneProjectFile>>;
  }
>()("raylane/project/RaylaneProjectFileLoader") {}

const logRaylaneProjectFileLoadError = (error: RaylaneProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const load: RaylaneProjectFileLoader["Service"]["load"] = Effect.fn(
    "RaylaneProjectFileLoader.load",
  )(function* (workspaceRoot) {
    const filePath = path.join(workspaceRoot, RAYLANE_PROJECT_FILE_NAME);
    const raw = yield* fileSystem.readFileString(filePath).pipe(
      Effect.asSome,
      Effect.catchTags({
        PlatformError: (error) =>
          error.reason._tag === "NotFound"
            ? Effect.succeed(Option.none<string>())
            : logRaylaneProjectFileLoadError(
                new RaylaneProjectFileLoadError({
                  operation: "read",
                  workspaceRoot,
                  filePath,
                  cause: error,
                }),
              ).pipe(Effect.as(Option.none<string>())),
      }),
    );
    if (Option.isNone(raw)) {
      return Option.none<RaylaneProjectFile>();
    }
    return yield* decodeRaylaneProjectFileJson(raw.value).pipe(
      Effect.asSome,
      Effect.catchTags({
        SchemaError: (error) =>
          logRaylaneProjectFileLoadError(
            new RaylaneProjectFileLoadError({
              operation: "decode",
              workspaceRoot,
              filePath,
              cause: error,
            }),
          ).pipe(Effect.as(Option.none<RaylaneProjectFile>())),
      }),
    );
  });

  return RaylaneProjectFileLoader.of({ load });
});

export const layer = Layer.effect(RaylaneProjectFileLoader, make);
