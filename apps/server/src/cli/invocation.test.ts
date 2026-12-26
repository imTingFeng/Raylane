import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@raylane/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import packageJson from "../../package.json" with { type: "json" };
import { posixLauncherScript } from "../service/pinnedRuntime.ts";
import {
  hostShellWord,
  resolveHostCliCommand,
  resolveRootCliCommand,
  resolveServerInstallation,
} from "./invocation.ts";

// Mocking HostProcess.Platform cannot change drive letters, file modes or symlinks.
const windowsHost = HostProcess.Platform.defaultValue() === "win32";

it.layer(NodeServices.layer)("root CLI commands", (it) => {
  const rootCommand = (input: {
    readonly node: string;
    readonly entry: string;
    readonly path?: string;
    readonly env?: Record<string, string>;
    readonly executable?: boolean;
    readonly args?: ReadonlyArray<string>;
  }) =>
    resolveRootCliCommand("browser setup", input.args).pipe(
      Effect.provideService(HostProcess.ExecutablePath, input.node),
      Effect.provideService(HostProcess.Arguments, [input.node, input.entry]),
      Effect.provideService(HostProcess.IsExecutable, input.executable ?? false),
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, { PATH: input.path ?? "", ...input.env }),
    );

  const pathWithRaylane = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    // A drive colon splits the simulated POSIX PATH. Root the fixture on the current drive.
    const bin = yield* fs.makeTempDirectoryScoped(
      windowsHost ? { directory: yield* HostProcess.WorkingDirectory } : {},
    );
    yield* fs.writeFileString(path.join(bin, "raylane"), "#!/bin/sh\n", { mode: 0o755 });
    return windowsHost ? bin.replace(/^[A-Za-z]:/, "").replaceAll("\\", "/") : bin;
  });

  it.effect("keeps a user-installed Node reachable when the command runs under sudo", () =>
    Effect.gen(function* () {
      const npx = "/home/theo/.npm/_npx/abc/node_modules/raylane/dist/bin.mjs";
      expect(yield* rootCommand({ node: "/usr/bin/node", entry: npx })).toBe(
        "sudo npx raylane browser setup",
      );
      expect(
        yield* rootCommand({ node: "/home/theo/.nvm/versions/node/v24/bin/node", entry: npx }),
      ).toBe('sudo env "PATH=$PATH" npx raylane browser setup');
      expect(
        yield* rootCommand({
          node: "/home/theo/.local/node/bin/node",
          entry: "/home/theo/.local/lib/node_modules/raylane/dist/bin.mjs",
          path: yield* pathWithRaylane,
        }),
      ).toBe('sudo env "PATH=$PATH" raylane browser setup');
    }),
  );

  it.effect("keeps the arguments, so root runs setup on the same Raylane home", () =>
    Effect.gen(function* () {
      const args = ["--base-dir", "/srv/raylane home"];
      expect(
        yield* rootCommand({
          node: "/home/theo/.local/node/bin/node",
          entry: "/home/theo/.local/lib/node_modules/raylane/dist/bin.mjs",
          path: yield* pathWithRaylane,
          args,
        }),
      ).toBe(`sudo env "PATH=$PATH" raylane browser setup --base-dir '/srv/raylane home'`);
      expect(
        yield* rootCommand({
          node: "/opt/raylane/raylane",
          entry: "/opt/raylane/raylane",
          executable: true,
          args,
        }),
      ).toBe("sudo /opt/raylane/raylane browser setup --base-dir '/srv/raylane home'");
    }),
  );

  it.effect("names this install's launcher when raylane is not on PATH", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const shim = path.join(home, ".local bin", "raylane");
      yield* fs.makeDirectory(path.dirname(shim), { recursive: true });
      yield* fs.writeFileString(shim, "#!/bin/sh\n", { mode: 0o755 });
      const desktop = {
        node: "/tmp/.mount_Raylane-abc/raylane",
        entry: "/tmp/.mount_Raylane-abc/resources/app.asar/apps/server/dist/bin.mjs",
        env: { RAYLANE_CLI_PATH: shim },
      };

      expect(yield* rootCommand(desktop)).toBe(`sudo '${shim}' browser setup`);

      // An unrelated `raylane` on PATH, such as an older npm global, is another install's CLI.
      expect(yield* rootCommand({ ...desktop, path: yield* pathWithRaylane })).toBe(
        `sudo '${shim}' browser setup`,
      );

      expect(
        yield* rootCommand({
          node: "/opt/raylane/raylane",
          entry: "/opt/raylane/raylane",
          executable: true,
        }),
      ).toBe("sudo /opt/raylane/raylane browser setup");

      // A standalone executable started directly (systemd, no launcher) is still this install.
      expect(
        yield* rootCommand({
          node: "/opt/raylane/raylane",
          entry: "/opt/raylane/raylane",
          executable: true,
          path: yield* pathWithRaylane,
        }),
      ).toBe("sudo /opt/raylane/raylane browser setup");

      expect(
        yield* rootCommand({ ...desktop, env: { RAYLANE_CLI_PATH: path.join(home, "gone") } }),
      ).toBe('sudo env "PATH=$PATH" raylane browser setup');
    }),
  );
  it.effect.skipIf(windowsHost)("uses the POSIX launcher when PATH links to this install", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const shim = path.join(home, "raylane");
      yield* fs.writeFileString(shim, "#!/bin/sh\n", { mode: 0o755 });
      const desktop = {
        node: "/tmp/.mount_Raylane-abc/raylane",
        entry: "/tmp/.mount_Raylane-abc/resources/app.asar/apps/server/dist/bin.mjs",
        env: { RAYLANE_CLI_PATH: shim },
      };
      // The link the app installs onto PATH leads to its own launcher, so plain `raylane` is right.
      const linked = yield* fs.makeTempDirectoryScoped();
      yield* fs.symlink(shim, path.join(linked, "raylane"));
      expect(yield* rootCommand({ ...desktop, path: linked })).toBe(
        'sudo env "PATH=$PATH" raylane browser setup',
      );

      // A global npm launcher runs the downloaded executable; PATH's `raylane` is that launcher.
      const prefix = path.join(home, "npm");
      const npmLauncher = path.join(prefix, "lib/node_modules/raylane/bin/raylane.mjs");
      yield* fs.makeDirectory(path.dirname(npmLauncher), { recursive: true });
      yield* fs.makeDirectory(path.join(prefix, "bin"));
      yield* fs.writeFileString(npmLauncher, "", { mode: 0o755 });
      yield* fs.writeFileString(
        path.join(prefix, "lib/node_modules/raylane/package.json"),
        `{"name":"raylane","version":"${packageJson.version}"}`,
      );
      yield* fs.symlink(npmLauncher, path.join(prefix, "bin/raylane"));
      expect(
        yield* rootCommand({
          node: "/home/theo/.raylane/runtime/versions/1.0.0/raylane",
          entry: "/home/theo/.raylane/runtime/versions/1.0.0/raylane",
          executable: true,
          path: path.join(prefix, "bin"),
          env: { RAYLANE_NPM_LAUNCHER_PATH: npmLauncher },
        }),
      ).toBe('sudo env "PATH=$PATH" raylane browser setup');
    }),
  );
});

it.layer(NodeServices.layer)("host CLI commands", (it) => {
  it.effect("renders a PowerShell command line on Windows", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const shim = path.join(home, "raylane.cmd");
      yield* fs.writeFileString(shim, "@echo off\r\n");
      const hostCommand = (platform: NodeJS.Platform, env: Record<string, string>) =>
        resolveHostCliCommand("doctor", ["--base-dir", "C:\\Users\\Jane Doe\\.raylane"]).pipe(
          Effect.provideService(
            HostProcess.ExecutablePath,
            "C:\\Program Files\\Raylane\\raylane.exe",
          ),
          Effect.provideService(HostProcess.Arguments, [
            "C:\\Program Files\\Raylane\\raylane.exe",
            "C:\\Program Files\\Raylane\\resources\\app.asar\\apps\\server\\dist\\bin.mjs",
          ]),
          Effect.provideService(HostProcess.IsExecutable, false),
          Effect.provideService(HostProcess.Platform, platform),
          Effect.provideService(HostProcess.Environment, { PATH: "", ...env }),
        );
      expect((yield* hostCommand("win32", { RAYLANE_CLI_PATH: shim })).command).toBe(
        `& "${shim}" doctor "--base-dir" "C:\\Users\\Jane Doe\\.raylane"`,
      );
      expect((yield* hostCommand("win32", {})).command).toBe(
        'raylane doctor "--base-dir" "C:\\Users\\Jane Doe\\.raylane"',
      );
      expect(
        (yield* resolveHostCliCommand("doctor", [
          "--base-dir",
          "C:\\Raylane\\\u201CArchive\u201D",
        ]).pipe(
          Effect.provideService(HostProcess.Platform, "win32"),
          Effect.provideService(HostProcess.Environment, { PATH: "" }),
          Effect.provideService(HostProcess.ExecutablePath, "C:\\raylane.exe"),
          Effect.provideService(HostProcess.Arguments, ["C:\\raylane.exe", "C:\\bin.mjs"]),
          Effect.provideService(HostProcess.IsExecutable, false),
        )).command,
      ).toBe('raylane doctor "--base-dir" "C:\\Raylane\\\u201C\u201CArchive\u201D\u201D"');
      expect((yield* hostCommand("linux", { RAYLANE_CLI_PATH: shim })).command).toMatch(
        / doctor --base-dir 'C:\\Users\\Jane Doe\\\.raylane'$/,
      );
    }),
  );

  it.effect.skipIf(!windowsHost)("uses PATH only for this installation's Windows shim", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const other = path.join(home, "other");
      const shim = path.join(home, "raylane.cmd");
      yield* fs.makeDirectory(other);
      yield* fs.writeFileString(shim, "@echo off\r\n");
      yield* fs.writeFileString(path.join(other, "raylane.cmd"), "@echo off\r\n");
      const resolve = (searchPath: string) =>
        resolveHostCliCommand("doctor").pipe(
          Effect.provideService(HostProcess.Arguments, ["node", "bin.mjs"]),
          Effect.provideService(HostProcess.IsExecutable, false),
          Effect.provideService(HostProcess.Environment, {
            PATH: searchPath,
            PATHEXT: ".CMD",
            RAYLANE_CLI_PATH: shim,
          }),
        );
      expect(yield* resolve([home, other].join(";"))).toEqual({
        command: "raylane doctor",
        launcher: false,
      });
      expect(yield* resolve([other, home].join(";"))).toEqual({
        command: '& "' + shim + '" doctor',
        launcher: true,
      });
    }),
  );

  it.effect.skipIf(windowsHost)(
    "names the absolute path of a raylane found through a relative PATH entry",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const bin = yield* fs.makeTempDirectoryScoped();
        yield* fs.writeFileString(path.join(bin, "raylane"), "#!/bin/sh\n", { mode: 0o755 });
        const hostCommand = (searchPath: string) =>
          resolveHostCliCommand("doctor").pipe(
            Effect.provideService(HostProcess.ExecutablePath, "/usr/bin/node"),
            Effect.provideService(HostProcess.Arguments, [
              "/usr/bin/node",
              "/opt/raylane/lib/node_modules/raylane/dist/bin.mjs",
            ]),
            Effect.provideService(HostProcess.IsExecutable, false),
            Effect.provideService(HostProcess.Platform, "linux"),
            Effect.provideService(HostProcess.Environment, { PATH: searchPath }),
          );

        // A relative entry was searched from this process's directory, unlike the user's shell.
        expect(yield* hostCommand(path.relative(process.cwd(), bin))).toEqual({
          command: `${hostShellWord("linux", path.join(bin, "raylane"))} doctor`,
          launcher: false,
        });
        // An empty entry makes the shell search its own directory first, wherever that is.
        expect(yield* hostCommand(`:${bin}`)).toEqual({
          command: `${hostShellWord("linux", path.join(bin, "raylane"))} doctor`,
          launcher: false,
        });
        expect(yield* hostCommand(bin)).toEqual({ command: "raylane doctor", launcher: false });
      }),
  );
});

it.layer(NodeServices.layer)("manual server installation ownership", (it) => {
  it.effect("recognizes runner caches for script packages and the npm launcher", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const executable = path.join(root, ".raylane/runtime/versions/1.0.0/raylane");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.writeFileString(executable, "");
      for (const [relative, kind] of [
        ["npm/_npx/hash/node_modules/raylane/dist/bin.mjs", "npx"],
        ["npm/_npx/hash/node_modules/raylane/bin/raylane.mjs", "npx"],
        ["pnpm/dlx/hash/node_modules/raylane/dist/bin.mjs", "pnpm-dlx"],
        [".bun/install/cache/raylane/dist/bin.mjs", "bunx"],
      ] as const) {
        const entry = path.join(root, relative);
        yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
        yield* fs.writeFileString(entry, "");
        yield* fs.writeFileString(
          path.join(path.dirname(entry), "../package.json"),
          `{"name":"raylane","version":"${packageJson.version}","bin":{"raylane":"./bin/raylane.mjs"}}`,
        );
        const launchedBy = entry.endsWith("raylane.mjs");
        const installation = yield* resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.Arguments, [launchedBy ? executable : "node", entry]),
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, launchedBy),
          Effect.provideService(
            HostProcess.Environment,
            launchedBy ? { RAYLANE_NPM_LAUNCHER_PATH: entry } : {},
          ),
        );
        expect(installation).toEqual({ kind });
      }
    }),
  );

  it.effect("does not infer a bunx runner from a Windows npm prefix named bunx-tools", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      const entry = path.join(root, "bunx-tools/lib/node_modules/raylane/dist/bin.mjs");
      yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
      yield* fs.writeFileString(entry, "");
      expect(
        yield* resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.Arguments, ["node", entry]),
          Effect.provideService(HostProcess.IsExecutable, false),
          Effect.provideService(HostProcess.Platform, "win32"),
          Effect.provideService(HostProcess.Environment, {}),
        ),
      ).toBeNull();
    }),
  );

  it.effect.skipIf(windowsHost)(
    "requires the npm prefix's bin to point to the running package",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped();
        const prefix = path.join(root, "bunx-tools");
        const packageRoot = path.join(prefix, "lib/node_modules/raylane");
        const entry = path.join(packageRoot, "dist/bin.mjs");
        const globalBin = path.join(prefix, "bin/raylane");
        yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
        yield* fs.makeDirectory(path.dirname(globalBin), { recursive: true });
        yield* fs.writeFileString(entry, "");
        yield* fs.writeFileString(
          path.join(packageRoot, "package.json"),
          '{"name":"raylane","version":"0.0.45","bin":{"raylane":"./dist/bin.mjs"}}',
        );
        const resolve = resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.Arguments, ["node", entry]),
          Effect.provideService(HostProcess.IsExecutable, false),
          Effect.provideService(HostProcess.Platform, "linux"),
        );
        expect(yield* resolve).toBeNull();
        yield* fs.symlink(entry, globalBin);
        expect(yield* resolve).toEqual({ kind: "npm-global", prefix });
        yield* fs.remove(globalBin);
        yield* fs.writeFileString(globalBin, "an unrelated raylane command");
        expect(yield* resolve).toBeNull();
        expect(
          yield* resolve.pipe(Effect.provideService(HostProcess.Platform, "win32")),
        ).toBeNull();
      }),
  );

  it.effect.skipIf(windowsHost)(
    "proves the downloaded executable was started by a global npm launcher",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped();
        const prefix = path.join(root, "bunx-tools");
        const packageRoot = path.join(prefix, "lib/node_modules/raylane");
        const launcher = path.join(packageRoot, "bin/raylane.mjs");
        const executable = path.join(root, ".raylane/runtime/versions/1.0.0/raylane");
        yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
        yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
        yield* fs.makeDirectory(path.join(prefix, "bin"));
        yield* fs.writeFileString(launcher, "");
        yield* fs.writeFileString(executable, "");
        yield* fs.symlink(launcher, path.join(prefix, "bin/raylane"));
        const resolve = resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.Arguments, [executable, executable]),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.Platform, "linux"),
          Effect.provideService(HostProcess.Environment, { RAYLANE_NPM_LAUNCHER_PATH: launcher }),
        );
        for (const [version, expected] of [
          ["0.0.1", null],
          [packageJson.version, { kind: "npm-global", prefix }],
        ] as const) {
          yield* fs.writeFileString(
            path.join(packageRoot, "package.json"),
            `{"name":"raylane","version":"${version}","bin":{"raylane":"./bin/raylane.mjs"}}`,
          );
          expect(yield* resolve).toEqual(expected);
        }
      }),
  );

  it.effect.skipIf(windowsHost)("names the launcher that started a downloaded runtime", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      // The install script's launcher names ~/.raylane, which here links to a home elsewhere.
      const executable = path.join(root, "data/raylane/runtime/versions/1.0.0/raylane");
      const launcher = path.join(root, "bin/raylane");
      const copy = path.join(root, "bin/raylane-copy");
      yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(executable, "", { mode: 0o755 });
      yield* fs.writeFileString(copy, "", { mode: 0o755 });
      yield* fs.symlink(path.join(root, "data/raylane"), path.join(root, ".raylane"));
      yield* fs.symlink(path.join(root, ".raylane/runtime/versions/1.0.0/raylane"), launcher);
      // Earlier PATH entries hold a directory and a non-executable file named raylane.
      yield* fs.makeDirectory(path.join(root, "shadow-dir/raylane"), { recursive: true });
      yield* fs.makeDirectory(path.join(root, "shadow-file"));
      yield* fs.writeFileString(path.join(root, "shadow-file/raylane"), "");
      const resolve = (invokedAs: string, PATH = "shadow-dir:shadow-file:bin") =>
        resolveServerInstallation.pipe(
          Effect.provideService(HostProcess.ExecutablePath, executable),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.InvokedAs, invokedAs),
          Effect.provideService(HostProcess.WorkingDirectory, root),
          Effect.provideService(HostProcess.Environment, { PATH }),
          Effect.provideService(HostProcess.HomeDirectory, root),
          Effect.provideService(HostProcess.Platform, "linux"),
        );
      const baseDir = path.join(root, ".raylane");

      expect(yield* resolve("raylane")).toEqual({ kind: "raylane-launcher", launcher, baseDir });
      expect(yield* resolve(launcher)).toEqual({ kind: "raylane-launcher", launcher, baseDir });
      expect(yield* resolve(executable)).toBeNull();
      expect(yield* resolve(copy)).toBeNull();

      // The script launcher execs the runtime by absolute path, so argv0 names the runtime.
      yield* fs.remove(launcher);
      yield* fs.writeFileString(
        launcher,
        posixLauncherScript(path.join(root, ".raylane/runtime/versions/1.0.0/raylane")),
        { mode: 0o755 },
      );
      expect(yield* resolve(executable, path.join(root, "bin"))).toEqual({
        kind: "raylane-launcher",
        launcher,
        baseDir,
      });
    }),
  );

  it.effect("leaves local, standalone, missing and unreadable installs unknown", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped();
      for (const relative of [
        "project/node_modules/raylane/dist/bin.mjs",
        "project/apps/server/dist/bin.mjs",
        ".raylane/runtime/0.0.45/raylane",
        "missing/dist/bin.mjs",
      ]) {
        const entry = path.join(root, relative);
        if (!relative.startsWith("missing")) {
          yield* fs.makeDirectory(path.dirname(entry), { recursive: true });
          yield* fs.writeFileString(entry, "");
        }
        expect(
          yield* resolveServerInstallation.pipe(
            Effect.provideService(HostProcess.Arguments, ["node", entry]),
            Effect.provideService(HostProcess.IsExecutable, false),
          ),
        ).toBeNull();
      }
    }),
  );
});
