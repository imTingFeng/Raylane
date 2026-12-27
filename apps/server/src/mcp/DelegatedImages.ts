// @effect-diagnostics nodeBuiltinImport:off -- Exclusive child-owned copies and bounded raster decoding.
import * as NodeFSP from "node:fs/promises";
import {
  ATTACHMENT_UPLOAD_URL_TTL_MS,
  type AttachmentCreateUploadUrlInput,
  type ChatAttachment,
  type ChatImageAttachment,
  type CommandId,
  type ThreadId,
  OrchestratorMcpFailure,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  getProviderAttachmentLimitError,
} from "@raylane/contracts";
import { derive } from "@raylane/provider-core/server/IdAllocator";
import { visualLabels } from "@raylane/shared/coordinatorSpecialists";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { loadSharp } from "../assets/MediaPreviewCache.ts";
import {
  createAttachmentId,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPath,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import type { OrchestratorV2DispatchResult } from "../orchestration-v2/Orchestrator.ts";

interface Upload {
  readonly owner: string;
  readonly issuedAt: number;
  readonly upload: AttachmentCreateUploadUrlInput;
}

export class PendingUploads extends Context.Service<PendingUploads, Map<string, Upload>>()(
  "raylane/mcp/DelegatedImages/PendingUploads",
) {}

export const pendingUploadsLayer = Layer.sync(PendingUploads, () => new Map<string, Upload>());

/** The sweep starts at upload completion, at most one URL lifetime after issue. */
export const UPLOAD_OWNER_TTL_MS = 24 * 60 * 60 * 1000 + ATTACHMENT_UPLOAD_URL_TTL_MS;

interface Selection {
  readonly owner: ThreadId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly images: ReadonlyArray<number | string>;
  readonly uploads: ReadonlyMap<string, Upload>;
  readonly directory: string;
  readonly now: number;
  readonly commandId: CommandId;
  readonly comparison: boolean;
}

function selectImages(input: Selection) {
  const attached = input.attachments.filter((item) => item.type === "image");
  const selected = input.images.map((key): ChatImageAttachment => {
    if (typeof key === "number" || /^[1-9]\d*$/.test(key)) {
      const item = attached[Number(key) - 1];
      if (
        !item ||
        parseThreadSegmentFromAttachmentId(item.id) !== toSafeThreadAttachmentSegment(input.owner)
      ) {
        throw new Error("Select an image from the current message.");
      }
      return {
        type: "image",
        id: item.id,
        name: item.name,
        sizeBytes: item.sizeBytes,
        mimeType: item.mimeType,
      };
    }
    const entry = input.uploads.get(key);
    if (
      entry?.owner !== input.owner ||
      input.now - entry.issuedAt > UPLOAD_OWNER_TTL_MS ||
      entry.upload.type === "file" ||
      parseThreadSegmentFromAttachmentId(key) !== PENDING_ATTACHMENT_THREAD_SEGMENT
    ) {
      throw new Error("Select an image upload prepared by this thread.");
    }
    return { ...entry.upload, type: "image", id: key };
  });
  if (
    selected.length < 1 ||
    selected.length > 8 ||
    (input.comparison && selected.length !== 2 && selected.length !== 3) ||
    new Set(selected.map((image) => image.id)).size !== selected.length
  ) {
    throw new Error(
      "Select distinct images. A comparison requires A and B, optionally preceded by one reference.",
    );
  }
  return selected;
}

async function normalizeImage(directory: string, source: ChatImageAttachment) {
  const path = resolveAttachmentPath({ attachmentsDir: directory, attachment: source });
  if (!path || source.sizeBytes <= 0 || source.sizeBytes > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
    throw new Error("Image is missing or too large.");
  }
  const stat = await NodeFSP.lstat(path);
  if (!stat.isFile() || stat.size !== source.sizeBytes) throw new Error("Image size mismatch.");
  const bytes = await NodeFSP.readFile(path);
  const format = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    ? "png"
    : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      ? "jpeg"
      : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP"
        ? "webp"
        : null;
  if (
    !format ||
    source.mimeType.toLowerCase() !== "image/" + format ||
    bytes.length !== source.sizeBytes
  ) {
    throw new Error("Invalid raster image.");
  }
  const sharp = await loadSharp();
  if (!sharp) throw new Error("Image decoder unavailable.");
  const raster = sharp(bytes, { limitInputPixels: 40_000_000, failOn: "error" });
  const meta = await raster.metadata();
  if (meta.format !== format || (meta.pages ?? 1) !== 1) throw new Error("Select still images.");
  // Strip source metadata and apply orientation before sending the same pixels under neutral labels.
  const result = await raster.autoOrient().webp({ lossless: true, effort: 3 }).toBuffer();
  if (result.length > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES)
    throw new Error("Normalized image too large.");
  return result;
}

async function removeCopies(paths: ReadonlyArray<string>) {
  await Promise.all(paths.map((path) => NodeFSP.rm(path, { force: true })));
}

async function copyImages(input: Selection) {
  const selected = selectImages(input);
  const labels = visualLabels({
    kind: input.comparison ? "compare" : "visual",
    imageCount: selected.length,
  });
  const child = derive.delegatedTaskThread({ commandId: input.commandId });
  const copies: Array<{ attachment: ChatImageAttachment; path: string }> = [];
  try {
    for (const [index, source] of selected.entries()) {
      const data = await normalizeImage(input.directory, source);
      const id = createAttachmentId(child);
      if (!id) throw new Error("Invalid child thread.");
      const attachment: ChatImageAttachment = {
        type: "image",
        id,
        name: labels[index] + ".webp",
        mimeType: "image/webp",
        sizeBytes: data.length,
      };
      const path = resolveAttachmentPath({ attachmentsDir: input.directory, attachment });
      if (!path) throw new Error("Invalid attachment path.");
      const file = await NodeFSP.open(path, "wx");
      copies.push({ attachment, path });
      try {
        await file.writeFile(data);
      } finally {
        await file.close();
      }
    }
    const limit = getProviderAttachmentLimitError(copies.map((copy) => copy.attachment));
    if (limit) throw new Error(limit);
    return copies;
  } catch (error) {
    await removeCopies(copies.map((copy) => copy.path));
    throw error;
  }
}

export function withDelegatedImages(
  selection: Selection,
  hasAcceptedReceipt: (commandId: CommandId) => Effect.Effect<boolean>,
  dispatch: (
    images: ReadonlyArray<ChatImageAttachment>,
  ) => Effect.Effect<OrchestratorV2DispatchResult, OrchestratorMcpFailure>,
) {
  return Effect.acquireUseRelease(
    Effect.tryPromise({
      try: () => copyImages(selection),
      catch: () =>
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "Visual evidence unavailable. Select distinct current images or your own completed uploads (still PNG, JPEG or WebP within the image limit).",
        }),
    }),
    (copies) => dispatch(copies.map((copy) => copy.attachment)),
    (copies, exit) =>
      Effect.gen(function* () {
        // An interrupted send may have committed. Replayed receipts keep only the original files.
        if (Exit.isFailure(exit) && (yield* hasAcceptedReceipt(selection.commandId))) return;
        const retained = new Set(
          Exit.isSuccess(exit)
            ? exit.value.storedEvents.flatMap(({ event }) =>
                event.type === "message.updated"
                  ? event.payload.attachments.map((attachment) => attachment.id)
                  : [],
              )
            : [],
        );
        const unused = copies.filter((copy) => !retained.has(copy.attachment.id));
        if (unused.length) {
          yield* Effect.tryPromise({
            try: () => removeCopies(unused.map((copy) => copy.path)),
            catch: () => "Unable to remove unclaimed delegated images.",
          }).pipe(Effect.catch((message) => Effect.logWarning(message)));
        }
      }),
  );
}
