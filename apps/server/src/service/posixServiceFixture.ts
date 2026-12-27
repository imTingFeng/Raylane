import * as HostProcess from "@raylane/shared/HostProcess";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";

// A simulated POSIX PATH cannot contain a drive colon. A rooted path without a
// drive still names the same file on Windows when it lives on the cwd volume.
export function posixServiceDirectory(fs: FileSystem.FileSystem, prefix: string) {
  if (HostProcess.Platform.defaultValue() !== "win32")
    return fs.makeTempDirectoryScoped({ prefix });
  const directory = `${HostProcess.WorkingDirectory.defaultValue()}/node_modules`;
  return fs
    .makeTempDirectoryScoped({ directory, prefix })
    .pipe(Effect.map((root) => root.replace(/^[A-Za-z]:/, "").replaceAll("\\", "/")));
}
