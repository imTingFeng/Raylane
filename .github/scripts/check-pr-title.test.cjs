const assert = require("node:assert/strict");
const { test } = require("node:test");
const { isConventionalTitle } = require("./check-pr-title.cjs");

test("accepts scoped and breaking changes, dependency updates and release PRs", () => {
  for (const title of [
    "fix: handle retries",
    "feat(web)!: change the default",
    "refactor!: split the API",
    "chore(deps-dev): update Vite",
    "chore(release): prepare v1.2.3",
  ]) {
    assert.ok(isConventionalTitle(title), title);
  }
});

test("rejects missing or malformed headers and empty or multiline subjects", () => {
  for (const title of [
    undefined,
    "Bug fix",
    "FIX: retry",
    "fix(): retry",
    "fix(web):retry",
    "fix:  ",
    "feat: one\ntwo",
  ]) {
    assert.equal(isConventionalTitle(title), false, title);
  }
});
