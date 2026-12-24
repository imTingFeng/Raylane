// @effect-diagnostics nodeBuiltinImport:off -- Verify signed local snapshots with a disposable key and directory.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";
import { serverLogic, watchServerLogic } from "./serverHot.ts";

it("updates existing references, retains the last valid snapshot on rejection and rolls back a runtime failure", async () => {
  const { privateKey, publicKey } = NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const modulus = publicKey.export({ format: "jwk" }).n!;
  const version = "0.1.0-local.32";
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "server-hot-"));
  const base = NodePath.join(dir, "hot", version);
  NodeFS.mkdirSync(base, { recursive: true });
  const file = NodePath.join(base, "current.server");
  const state = () =>
    JSON.parse(NodeFS.readFileSync(NodePath.join(base, "status.json"), "utf8")).state as string;
  const publish = (target = version, corrupt = false) => {
    const code =
      'var RaylaneLogic={quotaFamily(id){if(id==="invalid") throw Error();return "Updated"},renewalCooldownMs(){return 120000},defaultRouteForStrategy(){return "direct"}}';
    const body = Buffer.from(
      JSON.stringify({ kind: "raylane-server-logic-v1", version: target, code }),
    );
    const signature = NodeCrypto.sign("sha256", body, privateKey);
    if (corrupt) signature.fill(0);
    NodeFS.writeFileSync(file + ".tmp", Buffer.concat([signature, body]));
    NodeFS.renameSync(file + ".tmp", file);
  };
  const { quotaFamily, renewalCooldownMs } = serverLogic;
  publish("0.1.0-local.33");
  const stop = watchServerLogic(dir, { version, modulus });
  try {
    expect(state()).toBe("rejected");
    expect(quotaFamily("gemini-test")).toBe("Gemini");
    publish();
    await expect.poll(state, { timeout: 5000 }).toBe("applied");
    expect(renewalCooldownMs()).toBe(120000);
    expect(quotaFamily("gemini-test")).toBe("Updated");
    publish(version, true);
    await expect.poll(state, { timeout: 5000 }).toBe("rejected");
    expect(quotaFamily("gemini-test")).toBe("Updated");
    expect(quotaFamily("invalid")).toBe("invalid");
    expect(state()).toBe("rolled-back");
    expect(renewalCooldownMs()).toBe(300000);
    NodeFS.unlinkSync(file);
    await expect.poll(state, { timeout: 5000 }).toBe("bundled");
  } finally {
    stop();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});
