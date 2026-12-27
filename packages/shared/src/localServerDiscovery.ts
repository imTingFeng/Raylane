import {
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_VERSION,
  type ServerRuntimeRecord,
} from "@raylane/contracts";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

/** Never forward credentials, follow redirects, or use a hostname from the discovery file. */
export const probeLocalServer = Effect.fn("localServerDiscovery.probe")(function* (
  record: ServerRuntimeRecord,
) {
  if (
    !record.environmentId ||
    !record.runtimeMode ||
    !Number.isInteger(record.port) ||
    record.port < 1 ||
    record.port > 65535 ||
    record.orchestrationProtocolVersion !== ORCHESTRATION_PROTOCOL_VERSION
  )
    return null;
  const host = record.host === "::1" ? "[::1]" : "127.0.0.1";
  const origin = `http://${host}:${record.port}`;
  const descriptor = yield* HttpClient.get(`${origin}/.well-known/raylane/environment`).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpClientResponse.schemaBodyJson(ExecutionEnvironmentDescriptor)),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error", credentials: "omit" }),
    Effect.timeout("2 seconds"),
    Effect.orElseSucceed(() => null),
  );
  if (
    descriptor === null ||
    descriptor.environmentId !== record.environmentId ||
    descriptor.runtimeMode !== record.runtimeMode ||
    descriptor.orchestrationProtocolVersion !== record.orchestrationProtocolVersion ||
    (record.serverVersion !== undefined && descriptor.serverVersion !== record.serverVersion)
  )
    return null;
  return { origin, descriptor };
});
