// Windows counterpart of the POSIX npm and uv fixtures. No packages are downloaded or executed.
const fs = require("node:fs");
const path = require("node:path");

const [manager, ...args] = process.argv.slice(2);
const env = process.env;
const npm = manager === "npm";
const log = npm ? env.FAKE_NPM_LOG : env.FAKE_UV_LOG;
const prefix = npm
  ? (env.npm_config_prefix ?? env.FAKE_NPM_PREFIX)
  : (env.UV_TOOL_BIN_DIR ?? env.FAKE_UV_BIN);
const directory = path.relative(path.dirname(log), prefix);
if (!directory || path.isAbsolute(directory) || directory.split(path.sep).includes("..")) {
  throw new Error("Expected the package prefix inside the test directory.");
}

const command = args.join(" ");
fs.appendFileSync(log, command + "\n");
if (npm) {
  const root = path.join(prefix, "node_modules");
  if (command === "root --global") console.log(root);
  else if (command === "prefix --global") console.log(prefix);
  else if (command.startsWith("install --global ")) {
    if (env.FAKE_NPM_INSTALL_FAILURE_LINES) {
      process.stderr.write(
        "npm notice resolving example dependency\n".repeat(
          Number(env.FAKE_NPM_INSTALL_FAILURE_LINES),
        ),
      );
      console.error("npm error see the complete log for details");
      process.exitCode = 1;
    } else {
      const packageDir = path.join(root, "@example", "acp");
      fs.mkdirSync(packageDir, { recursive: true });
      fs.writeFileSync(path.join(packageDir, "package.json"), env.FAKE_NPM_MANIFEST);
      if (env.npm_config_bin_links !== "false")
        fs.writeFileSync(path.join(prefix, "example-agent.CMD"), "@exit /b 0\r\n");
    }
  } else process.exitCode = 64;
} else if (manager === "uv") {
  const executable = path.join(prefix, "fast-agent.EXE");
  if (command === "tool dir --bin") console.log(prefix);
  else if (command === "tool list") {
    if (fs.existsSync(executable)) console.log("fast-agent-acp v0.10.1\n- fast-agent");
  } else if (command.startsWith("tool install --force ")) {
    fs.mkdirSync(prefix, { recursive: true });
    fs.writeFileSync(executable, "");
  } else process.exitCode = 64;
} else process.exitCode = 64;
