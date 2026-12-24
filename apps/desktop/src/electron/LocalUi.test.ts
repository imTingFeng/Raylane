// @effect-diagnostics nodeBuiltinImport:off -- Tests sign an ephemeral renderer in memory.
import * as NodeCrypto from "node:crypto";
import { describe, expect, it, vi } from "vite-plus/test";
import { readLocalUi } from "./LocalUi.ts";

vi.mock("electron", () => ({}));

const { publicKey, privateKey } = NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const modulus = publicKey.export({ format: "jwk" }).n ?? "";
function snapshot(name = "index.html", size = 4) {
  const body = Buffer.from(JSON.stringify({ version: "local", files: [[name, size]] }) + "\npage");
  return Buffer.concat([NodeCrypto.sign("sha256", body, privateKey), body]);
}

describe("local renderer delivery", () => {
  it("only accepts complete snapshots signed for this shell", () => {
    const data = snapshot();
    expect(
      Buffer.from(readLocalUi(data, modulus, "local").get("index.html") ?? []).toString(),
    ).toBe("page");
    expect(() => readLocalUi(data, modulus, "other")).toThrow("version");
    data[data.length - 1] = 0;
    expect(() => readLocalUi(data, modulus, "local")).toThrow("signature");
  });
  it("rejects traversal, incomplete content and missing entry points", () => {
    expect(() => readLocalUi(snapshot("../index.html"), modulus, "local")).toThrow("file");
    expect(() => readLocalUi(snapshot("index.html", 5), modulus, "local")).toThrow("file");
    expect(() => readLocalUi(snapshot("other.html"), modulus, "local")).toThrow("Incomplete");
  });
});
