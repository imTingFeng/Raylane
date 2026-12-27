// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- A native file watcher owns a cancellable renderer startup deadline.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeTimers from "node:timers";
import * as Electron from "electron";

declare const __RAYLANE_LOCAL_UI_KEY__: string;

export function readLocalUi(data: Buffer, modulus: string, version: string) {
  const key = NodeCrypto.createPublicKey({
    format: "jwk",
    key: {
      kty: "RSA",
      e: "AQAB",
      n: Buffer.from(modulus, "base64").toString("base64url"),
    },
  });
  const body = data.subarray(256);
  if (!NodeCrypto.verify("sha256", body, key, data.subarray(0, 256)))
    throw new Error("Invalid UI signature.");
  const end = body.indexOf(10);
  if (end < 1 || end > 2_000_000) throw new Error("Invalid UI header.");
  const header = JSON.parse(body.toString("utf8", 0, end)) as {
    version: string;
    files: [string, number][];
  };
  if (header.version !== version) throw new Error("UI version mismatch.");
  let offset = end + 1;
  const files = new Map<string, Uint8Array>();
  for (const [name, size] of header.files) {
    if (
      typeof name !== "string" ||
      name.includes("\\") ||
      name.split("/").some((part) => !part || part === "." || part === "..") ||
      files.has(name) ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      offset + size > body.length
    )
      throw new Error("Invalid UI file.");
    files.set(name, body.subarray(offset, offset + size));
    offset += size;
  }
  if (offset !== body.length || !files.get("index.html")?.length) throw new Error("Incomplete UI.");
  return files;
}

export function watchLocalUi({ stateDir, version }: { stateDir: string; version: string }) {
  const modulus = typeof __RAYLANE_LOCAL_UI_KEY__ === "string" ? __RAYLANE_LOCAL_UI_KEY__ : "";
  if (!modulus || !/^\d+\.\d+\.\d+-local\.\d+$/.test(version)) return;
  const directory = NodePath.join(stateDir, "ui", version);
  const file = NodePath.join(directory, "current.ui");
  let current: ReturnType<typeof readLocalUi> | undefined;
  let lastSignature = "";
  let generation = 0;
  let closed = false;
  let awaitingReady = false;
  let deadline: ReturnType<typeof NodeTimers.setTimeout> | undefined;
  const origin = "raylane://app/";
  const reload = () => {
    for (const win of Electron.BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && win.webContents.getURL().startsWith(origin))
        win.webContents.reloadIgnoringCache();
    }
  };
  const ready = (event: Electron.IpcMainEvent, signature: unknown) => {
    if (
      awaitingReady &&
      signature === lastSignature &&
      event.senderFrame === event.sender.mainFrame &&
      event.sender.getURL().startsWith(origin)
    ) {
      awaitingReady = false;
      clearTimeout(deadline);
      deadline = undefined;
    }
  };
  const refresh = async (live: boolean) => {
    const revision = ++generation;
    try {
      const stat = await NodeFSP.stat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      if (stat && (!stat.isFile() || stat.size > 128 * 1024 * 1024))
        throw new Error("Invalid snapshot size.");
      const data = stat ? await NodeFSP.readFile(file) : null;
      if (closed || revision !== generation) return;
      const signature = data?.subarray(0, 256).toString("base64") ?? "";
      if (signature === lastSignature) return;
      const next = data ? readLocalUi(data, modulus, version) : undefined;
      const index = next?.get("index.html");
      if (next && index) {
        const html = Buffer.from(index).toString("utf8");
        if (!html.includes("<head>")) throw new Error("Missing HTML head.");
        next.set(
          "index.html",
          Buffer.from(
            html.replace("<head>", '<head><meta name="raylane-ui" content="' + signature + '">'),
          ),
        );
      }
      lastSignature = signature;
      clearTimeout(deadline);
      deadline = undefined;
      current = next;
      awaitingReady = next !== undefined;
      if (live) reload();
    } catch {
      // An interrupted or untrusted delivery must never displace the active renderer.
      NodeProcess.emitWarning("Local UI snapshot rejected.");
    }
  };
  let watcher: NodeFS.FSWatcher;
  try {
    NodeFS.mkdirSync(directory, { recursive: true });
    watcher = NodeFS.watch(directory, (_event, name) => {
      if (!name || name === "current.ui") void initial.then(() => refresh(true));
    });
    watcher.on("error", () => watcher.close());
  } catch {
    return;
  }
  Electron.ipcMain.on("raylane:ui-ready", ready);
  // Finish selecting the initial asset set before the first navigation can request HTML.
  const initial = refresh(false);
  return {
    initial,
    current: () => current,
    entryServed: (snapshot: ReadonlyMap<string, Uint8Array>) => {
      if (closed || snapshot !== current || !awaitingReady || deadline) return;
      deadline = NodeTimers.setTimeout(() => {
        deadline = undefined;
        awaitingReady = false;
        current = undefined;
        lastSignature = "";
        reload();
      }, 30000);
    },
    close: () => {
      closed = true;
      clearTimeout(deadline);
      watcher.close();
      Electron.ipcMain.removeListener("raylane:ui-ready", ready);
    },
  };
}
