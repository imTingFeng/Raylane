import * as Schema from "effect/Schema";
import { ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerIds.ts";

const Revision = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
export const LocalImportSelection = Schema.Struct({
  revision: Revision,
  providers: Schema.Array(
    Schema.Struct({
      sourceId: ProviderInstanceId,
      targetId: Schema.NullOr(ProviderInstanceId),
    }),
  ).check(Schema.isMaxLength(256)),
  projects: Schema.Array(ProjectId).check(Schema.isMaxLength(2000)),
});
export type LocalImportSelection = typeof LocalImportSelection.Type;

export const LocalImportRequest = Schema.Union([
  Schema.Struct({ action: Schema.Literal("preview") }),
  Schema.Struct({ action: Schema.Literal("review"), selection: LocalImportSelection }),
  Schema.Struct({
    action: Schema.Literal("approve"),
    requestId: TrimmedNonEmptyString,
    selection: LocalImportSelection,
  }),
  Schema.Struct({ action: Schema.Literal("reject"), requestId: TrimmedNonEmptyString }),
]);
export type LocalImportRequest = typeof LocalImportRequest.Type;

export const LocalImportPreview = Schema.Struct({
  source: Schema.String,
  destination: Schema.String,
  revision: Revision,
  providerIssue: Schema.Boolean,
  projectIssue: Schema.Boolean,
  providers: Schema.Array(
    Schema.Struct({
      id: ProviderInstanceId,
      label: Schema.String,
      driver: Schema.String,
      status: Schema.Literals(["existing", "available", "setup", "disabled", "conflict"]),
      targets: Schema.Array(Schema.Struct({ id: ProviderInstanceId, label: Schema.String })),
      defaultModel: Schema.optionalKey(Schema.String),
      context: Schema.Literals(["native", "separate", "unknown"]),
    }),
  ),
  projects: Schema.Array(
    Schema.Struct({
      id: ProjectId,
      title: Schema.String,
      root: Schema.String,
      parent: Schema.NullOr(ProjectId),
      status: Schema.Literals(["available", "existing", "missing", "scratch", "archived"]),
      folders: Schema.Int,
      skippedFolders: Schema.Int,
    }),
  ),
});
export type LocalImportPreview = typeof LocalImportPreview.Type;

export const LocalImportReview = Schema.Struct({
  requestId: Schema.String,
  expiresAt: Schema.String,
});
export const LocalImportItemResult = Schema.Struct({
  id: Schema.String,
  targetId: Schema.optionalKey(Schema.String),
  memorySummary: Schema.optionalKey(Schema.Boolean),
  skillCount: Schema.optionalKey(Schema.Int),
  shadowProfile: Schema.optionalKey(Schema.Boolean),
  status: Schema.Literals(["created", "existing", "setup", "disabled", "skipped", "failed"]),
  reason: Schema.optionalKey(
    Schema.Literals([
      "auth",
      "unavailable",
      "parent",
      "conflict",
      "provider",
      "invalid",
      "incomplete",
    ]),
  ),
});
export type LocalImportItemResult = typeof LocalImportItemResult.Type;
export const LocalImportResult = Schema.Struct({
  providers: Schema.Array(LocalImportItemResult),
  projects: Schema.Array(LocalImportItemResult),
});
export type LocalImportResult = typeof LocalImportResult.Type;
