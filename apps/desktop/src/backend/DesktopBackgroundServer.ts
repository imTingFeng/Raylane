import { writeFileStringAtomically } from "@raylane/shared/atomicWrite";
import {
  DESKTOP_READINESS_CHALLENGE_PARAM,
  DESKTOP_READINESS_PROOF_PATH,
  isValidDesktopReadinessProof,
} from "@raylane/shared/desktopReadinessProof";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";

export interface BackgroundSession {
  readonly bootstrapSecret: string;
  readonly readinessSecret: string;
  readonly attachPid?: number;
}

export class BackgroundServerUnavailable extends Schema.TaggedError<BackgroundServerUnavailable>()(
  "BackgroundServerUnavailable",
  { message: Schema.String },
) {}

const secureStorage = Effect.gen(function* () {
  const storage = yield* ElectronSafeStorage.ElectronSafeStorage;
  if (!(yield* storage.isEncryptionAvailable)) {
    return yield* new BackgroundServerUnavailable({
      message: "Windows secure storage is unavailable. Background hosting requires encryption.",
    });
  }
  return storage;
});

const keyFile = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  return environment.path.join(environment.stateDir, "desktop-background-key.enc");
});

const sessionKeys = (value: string) => ({
  bootstrapSecret: value.slice(0, 64),
  readinessSecret: value.slice(64),
});

/** Each new server gets separate keys for token rotation and challenge responses. */
export const createSession = Effect.fn("DesktopBackgroundServer.createSession")(function* () {
  const storage = yield* secureStorage;
  const random = yield* SecureRandom.SecureRandom;
  const key = Hex.encode(yield* random.randomBytes(64));
  const ciphertext = yield* storage.encryptString(key);
  yield* writeFileStringAtomically({ filePath: yield* keyFile, contents: Hex.encode(ciphertext) });
  return sessionKeys(key);
});

/** The credential used by the renderer is never sent during discovery. */
export const resumeSession = Effect.fn("DesktopBackgroundServer.resumeSession")(function* (
  origin: string,
  attachPid: number,
) {
  const storage = yield* secureStorage;
  const fs = yield* FileSystem.FileSystem;
  const ciphertext = yield* fs.readFileString(yield* keyFile);
  const decoded = Hex.decode(ciphertext);
  if (decoded._tag === "Failure") {
    return yield* new BackgroundServerUnavailable({
      message: "The background server key is invalid.",
    });
  }
  const value = yield* storage.decryptString(decoded.success);
  if (!/^[0-9a-f]{128}$/u.test(value)) {
    return yield* new BackgroundServerUnavailable({
      message: "The background server key is invalid.",
    });
  }
  const keys = sessionKeys(value);
  const challenge = Hex.encode(yield* (yield* SecureRandom.SecureRandom).randomBytes(32));
  const url = new URL(DESKTOP_READINESS_PROOF_PATH, origin);
  url.searchParams.set(DESKTOP_READINESS_CHALLENGE_PARAM, challenge);
  const proof = yield* HttpClient.get(url.href).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.text),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error", credentials: "omit" }),
    Effect.timeout("3 seconds"),
  );
  if (!(yield* isValidDesktopReadinessProof(keys.readinessSecret, challenge, proof))) {
    return yield* new BackgroundServerUnavailable({
      message:
        "The local server did not prove that it belongs to this desktop. It was left running.",
    });
  }
  return { ...keys, attachPid } satisfies BackgroundSession;
});
