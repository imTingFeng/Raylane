const header =
  /^(?:build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test)(?:\([a-zA-Z0-9@._*/-]+\))?!?: \S[^\r\n]*$/;

function isConventionalTitle(title) {
  return typeof title === "string" && header.test(title);
}

if (require.main === module && !isConventionalTitle(process.env.PR_TITLE)) {
  console.error(
    'Use an English Conventional Commit title such as "fix(web): restore thread selection".',
  );
  process.exitCode = 1;
}

module.exports = { isConventionalTitle };
