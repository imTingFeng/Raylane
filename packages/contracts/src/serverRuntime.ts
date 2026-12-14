import * as Schema from "effect/Schema";
import { EnvironmentId } from "./baseSchemas.ts";

/** Describes the launcher. Authority to stop a process never follows from this value. */
export const ServerRuntimeMode = Schema.Literals(["standalone", "service", "desktop-managed"]);
export type ServerRuntimeMode = typeof ServerRuntimeMode.Type;

/** Public discovery data only. Older version 1 records predate environment identity. */
export const ServerRuntimeRecord = Schema.Struct({
  version: Schema.Literal(1),
  pid: Schema.Int,
  ownerId: Schema.optional(Schema.String),
  host: Schema.optional(Schema.String),
  privateNetworkOnly: Schema.optional(Schema.Boolean),
  port: Schema.Int,
  origin: Schema.String,
  devUrl: Schema.optional(Schema.String),
  startedAt: Schema.String,
  serviceManaged: Schema.optional(Schema.Boolean),
  desktopBackground: Schema.optionalKey(Schema.Boolean),
  serverVersion: Schema.optional(Schema.String),
  environmentId: Schema.optionalKey(EnvironmentId),
  orchestrationProtocolVersion: Schema.optionalKey(Schema.Int),
  runtimeMode: Schema.optionalKey(ServerRuntimeMode),
});
export type ServerRuntimeRecord = typeof ServerRuntimeRecord.Type;
