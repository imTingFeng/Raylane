const assert = require("node:assert/strict");
const { test } = require("node:test");
const { decide, readWorkspace } = require("./ci-changes.cjs");

const packages = readWorkspace();
const gates = (paths) => decide(paths, packages, false).outputs;

test("docs may skip builds except for the guide exercised by the server", () => {
  assert.ok(Object.values(gates(["README.md", "docs/user/install.md"])).every((value) => !value));
  assert.ok(gates(["docs/user/raylane-connect-troubleshooting.md"]).test_server);
});

test("web and server select their own shards, combined changes require both", () => {
  const web = "apps/web/src/raylane/RaylaneSidebar.tsx";
  const server = "apps/server/src/server.ts";
  assert.ok(gates([web]).desktop_launch);
  assert.equal(gates([web]).test_server, false);
  assert.equal(gates([server]).test_web, false);
  const both = gates([web, server]);
  assert.ok(both.build && both.typecheck && both.test_web && both.test_server);
});

test("an unavailable diff or an unknown path requires every gate", () => {
  const full = decide([], packages, true).outputs;
  for (const [name, value] of Object.entries(full)) {
    assert.equal(value, name === "test_packages" ? "" : true, name);
  }
  for (const paths of [
    null,
    ["new-root/input"],
    [".github/workflows/ci.yml"],
    ["pnpm-lock.yaml"],
  ]) {
    assert.deepEqual(gates(paths), full);
  }
});
