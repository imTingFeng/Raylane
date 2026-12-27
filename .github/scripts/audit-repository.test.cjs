const assert = require("node:assert/strict");
const { test } = require("node:test");
const { audit, checkIdentity, exitCode } = require("./audit-repository.cjs");

function settings() {
  const rules = [
    { type: "pull_request" },
    { type: "non_fast_forward" },
    { type: "deletion" },
    {
      type: "required_status_checks",
      parameters: { required_status_checks: [{ context: "Check" }] },
    },
  ];
  return {
    "": {
      default_branch: "main",
      allow_merge_commit: false,
      allow_rebase_merge: false,
      allow_squash_merge: true,
      has_issues: true,
      security_and_analysis: {
        secret_scanning: { status: "enabled" },
        secret_scanning_push_protection: { status: "enabled" },
      },
    },
    "/private-vulnerability-reporting": { enabled: true },
    "/labels?per_page=100": [
      "bug",
      "enhancement",
      "needs-triage",
      "via-triage",
      "needs more info",
    ].map((name) => ({ name })),
    "/branches/main": { protected: true },
    "/rules/branches/main": rules,
  };
}

test("checks the single main branch and the exact status name", () => {
  const snapshot = settings();
  const run = () => audit((key) => snapshot[key]);
  assert.ok(run().every(([key]) => !key.startsWith("develop:")));
  assert.equal(exitCode(run()), 0);
  snapshot["/rules/branches/main"] = [
    {
      type: "required_status_checks",
      parameters: { required_status_checks: [{ context: "Check extra" }] },
    },
  ];
  const results = Object.fromEntries(run());
  assert.equal(exitCode(run()), 1);
  assert.equal(results["main: require Check"], "MISSING");
  assert.equal(results["main: block force pushes"], "MISSING");
  assert.equal(results["main: prevent deletion"], "MISSING");
  assert.equal(results["main: require PR"], "MISSING");
});

test("recognizes squash-only main rules without restricting unrelated branches", () => {
  const snapshot = settings();
  snapshot[""].allow_rebase_merge = true;
  assert.equal(exitCode(audit((path) => snapshot[path])), 1);
  snapshot["/rules/branches/main"][0].parameters = { allowed_merge_methods: ["squash"] };
  assert.equal(exitCode(audit((path) => snapshot[path])), 0);
});

test("reports missing controls and never emits raw API errors or private metadata", () => {
  const snapshot = settings();
  snapshot[""].allow_rebase_merge = true;
  snapshot[""].security_and_analysis.secret_scanning.status = "disabled";
  snapshot["/labels?per_page=100"].pop();
  const rows = audit((path) => {
    if (path === "/private-vulnerability-reporting") throw new Error("private marker");
    if (path === "/rules/branches/main") return undefined;
    return snapshot[path];
  });
  const results = Object.fromEntries(rows);
  assert.equal(results["Squash is the only merge method"], "UNKNOWN");
  assert.equal(results["Label: needs more info"], "MISSING");
  assert.equal(results.secret_scanning, "MISSING");
  assert.equal(results["main: require PR"], "UNKNOWN");
  assert.equal(results["Private vulnerability reports"], "UNKNOWN");
  assert.equal(exitCode(rows), 2);
  assert.doesNotMatch(JSON.stringify(rows), /private marker/);
});

test("both effective Git identities must match, including environment overrides", () => {
  const ident = "Maintainer <personal@example.org> 1760000000 +0800";
  assert.equal(
    checkIdentity("personal@example.org", () => ident),
    true,
  );
  assert.equal(
    checkIdentity("personal@example.org", (_, [, key]) =>
      key === "GIT_AUTHOR_IDENT" ? ident : "Maintainer <other@example.org> 1760000000 +0800",
    ),
    false,
  );
});

test("the label sync workflow provisions the issue labels used by the audit", () => {
  const { readFileSync } = require("node:fs");
  const { join } = require("node:path");
  const workflow = readFileSync(join(__dirname, "../workflows/issue-labels.yml"), "utf8");
  const labels = Array.from(workflow.matchAll(/name: "([^"]+)",/g), ([, name]) => ({ name }));
  const snapshot = settings();
  snapshot["/labels?per_page=100"] = labels;
  assert.equal(exitCode(audit((path) => snapshot[path])), 0);
});
