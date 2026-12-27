const { execFileSync } = require("node:child_process");

const repository = "imTingFeng/Raylane";
const labels = ["bug", "enhancement", "needs-triage", "via-triage", "needs more info"];

function read(path) {
  const data = execFileSync(
    "gh",
    [
      "api",
      "--hostname",
      "github.com",
      "--method",
      "GET",
      "--paginate",
      "--slurp",
      "repos/" + repository + path,
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const pages = JSON.parse(data);
  return Array.isArray(pages[0]) ? pages.flat() : pages[0];
}

function checkIdentity(email, run = execFileSync) {
  return ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"].every((key) => {
    const ident = run("git", ["var", key], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return ident.match(/<([^<>]+)> \d+ [+-]\d{4}\s*$/)?.[1] === email;
  });
}

function audit(request = read, report = () => {}) {
  const results = [];
  const check = (name, value) =>
    results.push([name, value === true ? "PASS" : value === false ? "MISSING" : "UNKNOWN"]);
  const get = (path) => {
    try {
      return request(path);
    } catch {
      // A missing scope or failed request is not evidence that a control is disabled.
      return undefined;
    }
  };
  const repo = get("");
  for (const key of ["has_discussions", "delete_branch_on_merge", "allow_auto_merge"]) {
    const value = repo?.[key];
    report(key, typeof value === "boolean" ? (value ? "enabled" : "disabled") : "unknown");
  }
  check(
    "Default branch is main",
    typeof repo?.default_branch === "string" ? repo.default_branch === "main" : undefined,
  );
  const mainRules = get("/rules/branches/main");
  const rules = Array.isArray(mainRules) ? mainRules : undefined;
  const squashOnly = rules?.some((rule) => {
    const methods = rule.parameters?.allowed_merge_methods;
    return rule.type === "pull_request" && methods?.length === 1 && methods[0] === "squash";
  });
  const methods = [repo?.allow_squash_merge, repo?.allow_merge_commit, repo?.allow_rebase_merge];
  check(
    "Squash is the only merge method",
    methods.every((v) => typeof v === "boolean")
      ? methods[0] && ((!methods[1] && !methods[2]) || squashOnly)
      : undefined,
  );
  check("Public issues", repo?.has_issues);
  check("Private vulnerability reports", get("/private-vulnerability-reporting")?.enabled);
  for (const key of ["secret_scanning", "secret_scanning_push_protection"]) {
    const status = repo?.security_and_analysis?.[key]?.status;
    check(key, status === "enabled" ? true : status === "disabled" ? false : undefined);
  }

  const names = get("/labels?per_page=100");
  for (const label of labels) {
    check(
      "Label: " + label,
      Array.isArray(names) ? names.some((entry) => entry.name === label) : undefined,
    );
  }

  const requires = (type) => rules?.some((rule) => rule.type === type);
  check("main: protected", get("/branches/main")?.protected);
  check("main: require PR", requires("pull_request"));
  check(
    "main: require Check",
    rules?.some(
      (rule) =>
        rule.type === "required_status_checks" &&
        rule.parameters?.required_status_checks?.some((entry) => entry.context === "Check"),
    ),
  );
  check("main: block force pushes", requires("non_fast_forward"));
  check("main: prevent deletion", requires("deletion"));
  return results;
}

function exitCode(rows) {
  if (rows.some(([, result]) => result === "UNKNOWN")) return 2;
  return rows.some(([, result]) => result === "MISSING") ? 1 : 0;
}

if (require.main === module) {
  console.log("Ruleset and repository settings for " + repository);
  const rows = audit(read, (key, value) => console.log("INFO    ", key, value));
  const email = process.env.RAYLANE_EXPECTED_GIT_EMAIL;
  if (email) {
    try {
      rows.push(["Local Git author and committer", checkIdentity(email) ? "PASS" : "MISSING"]);
    } catch {
      rows.push(["Local Git author and committer", "UNKNOWN"]);
    }
  } else console.log("SKIPPED  Local Git identity (set RAYLANE_EXPECTED_GIT_EMAIL to check)");
  for (const [name, result] of rows) console.log(result.padEnd(8), name);
  process.exitCode = exitCode(rows);
}

module.exports = { audit, checkIdentity, exitCode };
