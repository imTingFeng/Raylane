// @effect-diagnostics nodeBuiltinImport:off -- Read immutable HTML attachments from the local store.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import type { RemoteHtmlImage } from "@raylane/contracts";
import { resolveAttachmentPathById } from "../attachmentStore.ts";

const MAX_PAGE_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_CACHED_BYTES = 24 * 1024 * 1024;
const MAX_IMAGES = 32;

interface ImageSpan extends Omit<RemoteHtmlImage, "id"> {
  readonly start: number;
  readonly end: number;
}

// Latin-1 keeps string indices identical to file byte offsets, including after CJK headings.
// Never execute the page or follow a path/URL supplied by markup.
function imageSpans(bytes: Buffer): ImageSpan[] {
  const spans: ImageSpan[] = [];
  for (const tag of bytes.toString("latin1").matchAll(/<img\s[^<>]*>/gi)) {
    const src =
      /\ssrc\s*=\s*["']?data:image\/(png|jpeg|webp|gif|avif);base64,([a-z0-9+/]+={0,2})(?=["'\s>])/di.exec(
        tag[0],
      );
    const range = src?.indices?.[2];
    if (!range || !src?.[1] || !src[2] || src[2].length % 4 !== 0) continue;
    const sizeBytes = Buffer.byteLength(src[2], "base64");
    if (!sizeBytes || sizeBytes > MAX_IMAGE_BYTES) continue;
    const format = src[1].toLowerCase();
    const alt = /\salt\s*=\s*["']([^"']{1,320})["']/i.exec(tag[0])?.[1];
    const name =
      alt && Buffer.from(alt, "latin1").toString("utf8").trim().replaceAll(/[\\/]/g, "-");
    spans.push({
      start: tag.index + range[0],
      end: tag.index + range[1],
      sizeBytes,
      mimeType: "image/" + format,
      name: name || `image-${spans.length + 1}.${format}`,
    });
    if (spans.length >= MAX_IMAGES) break;
  }
  return spans;
}

type Page = { html: string; spans: ImageSpan[] };

export class RemoteHtmlArtifacts {
  private readonly pages = new Map<string, Page>();
  private readonly originals = new Map<string, Buffer>();
  private cachedBytes = 0;

  private readonly attachmentsDir: string;

  constructor(attachmentsDir: string) {
    this.attachmentsDir = attachmentsDir;
  }

  private async lookup(attachmentId: string) {
    const path = resolveAttachmentPathById({ attachmentsDir: this.attachmentsDir, attachmentId });
    if (!path?.endsWith(".html")) return;
    const stat = await NodeFSP.lstat(path);
    if (!stat.isFile() || stat.size > MAX_PAGE_BYTES) return;
    const revision = [stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
    const key = JSON.stringify([attachmentId, revision]);
    let page = this.pages.get(key);
    if (!page) {
      const file = await NodeFS.openAsBlob(path);
      if (file.size !== stat.size) return;
      const bytes = Buffer.from(await file.arrayBuffer());
      const spans = imageSpans(bytes);
      // Preserve small interactive pages. Never truncate a data URI or ship large originals in sync.
      const content = bytes.length <= 512 * 1024 ? bytes.toString("utf8") : "";
      const html = content.length <= 256 * 1024 ? content : "";
      page = { html, spans };
      if (this.pages.size >= 64) this.pages.delete(this.pages.keys().next().value!);
      this.pages.set(key, page);
    }
    return { page, revision, path };
  }

  async project(threadId: string, itemId: string, attachmentId: string) {
    const result = await this.lookup(attachmentId).catch(() => undefined);
    if (!result) return { html: "", images: [] };
    const { page, revision } = result;
    const images = page.spans.map(({ name, mimeType, sizeBytes }, index): RemoteHtmlImage => ({
      id: JSON.stringify([threadId, itemId, attachmentId, revision, index]),
      name,
      mimeType,
      sizeBytes,
    }));
    return { html: page.html, images };
  }

  /** Called only after resolving the original tool output in its owning thread. */
  async read(attachmentId: string, revision: string, index: number) {
    const result = await this.lookup(attachmentId);
    const span = result?.page.spans[index];
    if (!result || result.revision !== revision || !span)
      throw new Error("Unknown artifact image.");
    const key = JSON.stringify([attachmentId, revision, index]);
    let bytes = this.originals.get(key);
    if (!bytes) {
      const file = await NodeFS.openAsBlob(result.path);
      bytes = Buffer.from(await file.slice(span.start, span.end).text(), "base64");
      if (bytes.length !== span.sizeBytes) throw new Error("Incomplete artifact image.");
      // media.chunk requests each 64 KiB separately. Decode once per active original.
      if (!this.originals.has(key)) {
        for (const [oldKey, oldBytes] of this.originals) {
          if (this.cachedBytes + bytes.length <= MAX_CACHED_BYTES && this.originals.size < 32)
            break;
          this.originals.delete(oldKey);
          this.cachedBytes -= oldBytes.length;
        }
        this.originals.set(key, bytes);
        this.cachedBytes += bytes.length;
      }
    }
    return { bytes, mimeType: span.mimeType, revision: key };
  }
}
