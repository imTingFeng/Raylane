import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES, type ComposerContextKind } from "@raylane/contracts";
import { Dialog, DialogPopup } from "~/components/ui/dialog";
import { prepareImageForAttachment } from "~/lib/imageCompression";
import { useGT } from "gt-react";
import {
  memo,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent,
} from "react";

import {
  clearActiveV2ObjectDragPayload,
  encodeV2ObjectDragPayload,
  setActiveV2ObjectDragPayload,
  V2_OBJECT_DRAG_MIME,
  type V2ObjectDragPayload,
} from "~/lib/v2ComposerTwoLayerRefs";

export type V2ComposerSourceKind =
  | "image"
  | "file"
  | "preview"
  | "diff"
  | "quote"
  | "thread"
  | "environment";

/** Layer-1 source resource as rendered on the top compact shelf. */
export interface V2ComposerSource {
  readonly contextId: string;
  readonly kind: V2ComposerSourceKind;
  readonly inlineKind?: ComposerContextKind | undefined;
  readonly label: string;
  /** 38×38 thumb (image) or pill glyph (annotation kinds). */
  readonly thumbUrl?: string | undefined;
  /** High-res crop shown in the hover preview card. */
  readonly previewUrl?: string | undefined;
  /** `countInlineRefs(contextId)` — the `↳` badge lights at >= 1. */
  readonly refCount: number;
  readonly note?: string | undefined;
  readonly inAttachmentRow?: boolean;
}

/** Non-destructive vector markup ops, normalized to `[0, 1]`. */
export type V2MarkupOp =
  | {
      readonly kind: "box" | "arrow" | "mosaic";
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly color?: string | undefined;
    }
  | {
      readonly kind: "text";
      readonly x: number;
      readonly y: number;
      readonly text: string;
      readonly color?: string | undefined;
    };

type V2MarkupDraft = {
  readonly kind: "box" | "arrow" | "mosaic";
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly color?: string | undefined;
};

export interface V2ComposerTopShelfProps {
  readonly sources: ReadonlyArray<V2ComposerSource>;
  /** Identifies the originating composer draft so cross-composer drops can copy the real record. */
  readonly sourceDraftKey?: string | undefined;
  readonly sourceThreadId?: string | undefined;
  readonly sourceEnvironmentId?: string | undefined;
  /** Deletes the Layer-1 source and atomically strips all linked Layer-2 inline links. */
  readonly onRemoveSource: (contextId: string) => void;
  /** Inserts a Layer-2 `raylane-context://` inline node at the composer caret. */
  readonly onInsertAtCaret: (contextId: string) => void;
  readonly onSaveNote: (contextId: string, note: string) => void;
  readonly onSaveMarkup?: ((contextId: string, file: File) => void) | undefined;
  readonly renderAttachments?: (renderActions: (contextId: string) => ReactNode) => ReactNode;
}

const SOURCE_GLYPH: Record<V2ComposerSourceKind, string> = {
  image: "🖼",
  file: "📄",
  preview: "🧭",
  diff: "±",
  quote: "❝",
  thread: "💬",
  environment: "◎",
};

function defaultInlineKindForSourceKind(kind: V2ComposerSourceKind): ComposerContextKind {
  switch (kind) {
    case "image":
      return "image";
    case "file":
      return "file";
    case "preview":
      return "preview-annotation";
    case "diff":
    case "quote":
      return "review-comment";
    case "thread":
      return "thread";
    case "environment":
      return "environment";
  }
}

export const V2ComposerTopShelf = memo(function V2ComposerTopShelf({
  sources,
  sourceDraftKey,
  sourceThreadId,
  sourceEnvironmentId,
  onRemoveSource,
  onInsertAtCaret,
  renderAttachments,
  onSaveNote,
  onSaveMarkup,
}: V2ComposerTopShelfProps) {
  const gt = useGT();
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [markupFor, setMarkupFor] = useState<V2ComposerSource | null>(null);

  const startStructuredDrag = (event: DragEvent, source: V2ComposerSource) => {
    const dataTransfer = event.dataTransfer;
    if (!dataTransfer) return;
    const dragPayload: V2ObjectDragPayload = {
      objectKind: "composer-source",
      contextId: source.contextId,
      inlineKind: source.inlineKind ?? defaultInlineKindForSourceKind(source.kind),
      label: source.label,
      ...(sourceDraftKey ? { sourceDraftKey } : {}),
      ...(sourceThreadId ? { sourceThreadId } : {}),
      ...(sourceEnvironmentId ? { sourceEnvironmentId } : {}),
    };
    setActiveV2ObjectDragPayload(dragPayload);
    dataTransfer.setData(V2_OBJECT_DRAG_MIME, encodeV2ObjectDragPayload(dragPayload));
    dataTransfer.effectAllowed = "copy";
  };

  const endStructuredDrag = () => {
    clearActiveV2ObjectDragPayload();
  };

  const pills = sources.filter((source) => !source.inAttachmentRow);
  const renderActions = (contextId: string) => {
    const source = sources.find((candidate) => candidate.contextId === contextId);
    if (!source) return null;
    return (
      <>
        <button
          type="button"
          className="inline-flex size-5 items-center justify-center rounded bg-background/90 text-xs text-foreground shadow-xs hover:bg-accent"
          draggable
          onDragStart={(event) => startStructuredDrag(event, source)}
          onDragEnd={endStructuredDrag}
          onClick={() => onInsertAtCaret(contextId)}
          aria-label={gt("Insert at caret")}
          aria-description={gt("{count} inline references", { count: source.refCount })}
          data-count={source.refCount}
          data-context-id={contextId}
        >
          ↳
        </button>
        {onSaveMarkup && source.kind === "image" && source.previewUrl ? (
          <button
            type="button"
            className="inline-flex size-5 items-center justify-center rounded bg-background/90 text-xs text-foreground shadow-xs hover:bg-accent"
            onClick={() => setMarkupFor(source)}
            aria-label={gt("Open markup canvas for {label}", { label: source.label })}
          >
            ✎
          </button>
        ) : null}
      </>
    );
  };
  if (sources.length === 0 && !renderAttachments) return null;
  const noteSource = noteFor !== null ? sources.find((s) => s.contextId === noteFor) : null;

  return (
    <>
      {renderAttachments?.(renderActions)}
      {pills.length > 0 ? (
        <div
          className="v2-source-shelf"
          data-v2-source-shelf="true"
          role="list"
          aria-label={gt("Attached sources")}
        >
          {pills.map((source) => {
            const isImage =
              source.kind === "image" && source.thumbUrl !== undefined && !!onSaveMarkup;
            const editable = source.kind === "preview" || source.kind === "diff";
            return (
              <div
                key={source.contextId}
                className="v2-source-item"
                role="listitem"
                data-kind={source.kind}
                data-context-id={source.contextId}
              >
                {isImage ? (
                  <button
                    type="button"
                    className="v2-source-thumb"
                    draggable
                    onDragStart={(event) => startStructuredDrag(event, source)}
                    onDragEnd={endStructuredDrag}
                    onClick={() => setMarkupFor(source)}
                    aria-label={gt("Open markup canvas for {label}", { label: source.label })}
                  >
                    <img src={source.thumbUrl} alt={source.label} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="v2-source-pill"
                    draggable
                    onDragStart={(event) => startStructuredDrag(event, source)}
                    onDragEnd={endStructuredDrag}
                    onClick={() =>
                      editable ? setNoteFor(source.contextId) : onInsertAtCaret(source.contextId)
                    }
                    aria-label={
                      editable ? gt("Edit note for {label}", { label: source.label }) : source.label
                    }
                    aria-description={editable ? undefined : gt("Insert at caret")}
                  >
                    <span aria-hidden>{SOURCE_GLYPH[source.kind]}</span>
                    <span>{source.label}</span>
                  </button>
                )}
                <span
                  className="v2-source-ref-badge"
                  data-count={source.refCount}
                  aria-label={gt("{count} inline references", { count: source.refCount })}
                >
                  ↳
                </span>
                <button
                  type="button"
                  className="v2-source-remove"
                  onClick={(event) => {
                    event.stopPropagation();
                    onRemoveSource(source.contextId);
                  }}
                  aria-label={gt("Remove source and all its inline references")}
                >
                  ×
                </button>

                <div className="v2-source-hover-card">
                  {source.previewUrl ? (
                    <img className="v2-source-hover-card__preview" src={source.previewUrl} alt="" />
                  ) : null}
                  {source.note ? <p className="v2-source-hover-card__note">{source.note}</p> : null}
                  <div className="v2-source-hover-card__actions">
                    <button type="button" onClick={() => onInsertAtCaret(source.contextId)}>
                      ↳ {gt("Insert at caret")}
                    </button>
                    {isImage || editable ? (
                      <button
                        type="button"
                        onClick={() =>
                          isImage ? setMarkupFor(source) : setNoteFor(source.contextId)
                        }
                      >
                        ✎ {gt("Edit")}
                      </button>
                    ) : null}
                  </div>
                </div>

                {noteFor === source.contextId && noteSource ? (
                  <V2NoteEditor
                    initialNote={source.note ?? ""}
                    onCancel={() => setNoteFor(null)}
                    onSave={(note) => {
                      onSaveNote(source.contextId, note);
                      setNoteFor(null);
                    }}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}

      {markupFor &&
      sources.some(
        (source) =>
          source.contextId === markupFor.contextId && source.previewUrl === markupFor.previewUrl,
      ) ? (
        <V2MarkupCanvasModal
          source={markupFor}
          onClose={() => setMarkupFor(null)}
          onSave={(file) => {
            onSaveMarkup?.(markupFor.contextId, file);
            setMarkupFor(null);
          }}
        />
      ) : null}
    </>
  );
});

function V2NoteEditor({
  initialNote,
  onSave,
  onCancel,
}: {
  readonly initialNote: string;
  readonly onSave: (note: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const [value, setValue] = useState(initialNote);
  const ref = useRef<HTMLTextAreaElement>(null);
  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- focuses the inline note textarea on mount
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="v2-note-editor">
      <textarea
        ref={ref}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            if (value.trim()) onSave(value.trim());
          }
          if (event.key === "Escape") onCancel();
        }}
        aria-label={gt("Annotation note")}
      />
      <p className="v2-note-editor__hint">{gt("Enter saves · Esc cancels")}</p>
    </div>
  );
}

type MarkupTool = "select" | "box" | "arrow" | "text" | "mosaic";

// The exported image and its SVG preview need the same opaque mask in every theme.
const MASK_COLOR = "#161b26";
const SWATCHES = ["#2563eb", "#f7a23b", "#f45b5b", "#16a34a", MASK_COLOR] as const;

function V2MarkupCanvasModal({
  source,
  onSave,
  onClose,
}: {
  readonly source: V2ComposerSource;
  readonly onSave: (file: File) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tool, setTool] = useState<MarkupTool>("box");
  const [color, setColor] = useState<string>(SWATCHES[0]);
  const [ops, setOps] = useState<ReadonlyArray<V2MarkupOp>>([]);
  const [draft, setDraft] = useState<V2MarkupDraft | null>(null);
  const [textPos, setTextPos] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [textValue, setTextValue] = useState("");
  const canvasRef = useRef<HTMLDivElement>(null);
  const drawingPointer = useRef<number | null>(null);

  const toNorm = (event: PointerEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!event.isPrimary || event.button !== 0 || tool === "select") return;
    const p = toNorm(event);
    if (tool === "text") {
      // The browser's default pointer focus would immediately blur the new editor.
      event.preventDefault();
      if (textPos) commitText();
      setTextPos(p);
      setTextValue("");
      return;
    }
    drawingPointer.current = event.pointerId;
    setDraft({ kind: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, color });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (drawingPointer.current !== event.pointerId || !draft) return;
    const p = toNorm(event);
    setDraft({ ...draft, x2: p.x, y2: p.y });
  };

  const endDrawing = (event: PointerEvent) => {
    if (drawingPointer.current !== event.pointerId) return;
    drawingPointer.current = null;
    setDraft(null);
    if (!draft || event.type !== "pointerup") return;
    const p = toNorm(event);
    if (Math.abs(p.x - draft.x1) + Math.abs(p.y - draft.y1) > 0.005) {
      setOps((prev) => [...prev, { ...draft, x2: p.x, y2: p.y }]);
    }
  };

  const commitText = () => {
    if (textPos && textValue.trim() !== "") {
      setOps((prev) => [
        ...prev,
        { kind: "text", x: textPos.x, y: textPos.y, text: textValue.trim(), color },
      ]);
    }
    setTextPos(null);
    setTextValue("");
  };

  const undo = () => setOps((prev) => prev.slice(0, -1));

  const save = async () => {
    setSaving(true);
    setFailed(false);
    try {
      const image = canvasRef.current?.querySelector("img");
      if (!image?.naturalWidth) throw new Error("The image has not loaded.");
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Image editing is unavailable.");
      ctx.drawImage(image, 0, 0);
      for (const op of ops) {
        if (op.kind === "text") {
          ctx.font = `${Math.round(canvas.height * 0.03)}px sans-serif`;
          ctx.fillStyle = op.color ?? SWATCHES[0];
          ctx.fillText(op.text, op.x * canvas.width, op.y * canvas.height);
        } else if (op.kind === "mosaic") {
          ctx.fillStyle = MASK_COLOR;
          const left = Math.floor(Math.min(op.x1, op.x2) * canvas.width);
          const top = Math.floor(Math.min(op.y1, op.y2) * canvas.height);
          ctx.fillRect(
            left,
            top,
            Math.ceil(Math.max(op.x1, op.x2) * canvas.width) - left,
            Math.ceil(Math.max(op.y1, op.y2) * canvas.height) - top,
          );
        } else {
          ctx.strokeStyle = op.color ?? SWATCHES[0];
          ctx.lineWidth = Math.max(2, canvas.height * 0.004);
          const x1 = op.x1 * canvas.width;
          const y1 = op.y1 * canvas.height;
          const x2 = op.x2 * canvas.width;
          const y2 = op.y2 * canvas.height;
          if (op.kind === "box") {
            ctx.strokeRect(
              Math.min(x1, x2),
              Math.min(y1, y2),
              Math.abs(x2 - x1),
              Math.abs(y2 - y1),
            );
          } else {
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);
            ctx.stroke();
            const angle = Math.atan2(y2 - y1, x2 - x1);
            const head = Math.max(8, canvas.height * 0.016);
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(x2 - head * Math.cos(angle - 0.5), y2 - head * Math.sin(angle - 0.5));
            ctx.moveTo(x2, y2);
            ctx.lineTo(x2 - head * Math.cos(angle + 0.5), y2 - head * Math.sin(angle + 0.5));
            ctx.stroke();
          }
        }
      }
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!png) throw new Error("PNG encoding failed.");
      const file = new File([png], source.label.replace(/(?:\.[^.]+)?$/, ".png"), {
        type: "image/png",
      });
      if (file.size <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES) {
        onSave(file);
        return;
      }
      const compressed = await prepareImageForAttachment(file, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES);
      if (!compressed.ok) throw new Error("The marked image exceeds the upload limit.");
      onSave(compressed.file);
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };

  const renderOp = (op: V2MarkupOp, key: number) => {
    const stroke = {
      stroke: op.color ?? SWATCHES[0],
      strokeWidth: 1,
      fill: "none",
      vectorEffect: "non-scaling-stroke" as const,
    };
    if (op.kind === "box") {
      return (
        <rect
          key={key}
          x={Math.min(op.x1, op.x2) * 100}
          y={Math.min(op.y1, op.y2) * 100}
          width={Math.abs(op.x2 - op.x1) * 100}
          height={Math.abs(op.y2 - op.y1) * 100}
          {...stroke}
        />
      );
    }
    if (op.kind === "arrow") {
      const angle = Math.atan2((op.y2 - op.y1) * 100, (op.x2 - op.x1) * 100);
      const head = 4;
      return (
        <g key={key}>
          <line x1={op.x1 * 100} y1={op.y1 * 100} x2={op.x2 * 100} y2={op.y2 * 100} {...stroke} />
          <path
            d={`M ${op.x2 * 100} ${op.y2 * 100} L ${op.x2 * 100 - head * Math.cos(angle - 0.5)} ${
              op.y2 * 100 - head * Math.sin(angle - 0.5)
            } M ${op.x2 * 100} ${op.y2 * 100} L ${op.x2 * 100 - head * Math.cos(angle + 0.5)} ${
              op.y2 * 100 - head * Math.sin(angle + 0.5)
            }`}
            {...stroke}
          />
        </g>
      );
    }
    if (op.kind === "mosaic") {
      return (
        <rect
          key={key}
          x={Math.min(op.x1, op.x2) * 100}
          y={Math.min(op.y1, op.y2) * 100}
          width={Math.abs(op.x2 - op.x1) * 100}
          height={Math.abs(op.y2 - op.y1) * 100}
          fill={MASK_COLOR}
          stroke="none"
        />
      );
    }
    if (op.kind === "text") {
      return (
        <text
          key={key}
          x={op.x * 100}
          y={op.y * 100}
          fill={op.color ?? SWATCHES[0]}
          fontSize={3.2}
          fontFamily="sans-serif"
        >
          {op.text}
        </text>
      );
    }
    return null;
  };

  const visibleOps = draft ? [...ops, draft] : ops;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup showCloseButton={false} aria-label={gt("Markup canvas")}>
        <div className="v2-markup-modal__card">
          <div className="v2-markup-modal__tools">
            {(["select", "box", "arrow", "text", "mosaic"] as const).map((t) => (
              <button
                key={t}
                type="button"
                className="v2-markup-modal__tool"
                data-active={tool === t}
                onClick={() => setTool(t)}
                aria-label={gt("{tool} tool", { tool: t })}
              >
                {t === "select"
                  ? "⇱"
                  : t === "box"
                    ? "▭"
                    : t === "arrow"
                      ? "→"
                      : t === "text"
                        ? "T"
                        : "▦"}
              </button>
            ))}
            <span style={{ width: 8 }} aria-hidden />
            {SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                className="v2-markup-modal__swatch"
                data-active={color === swatch}
                style={{ background: swatch }}
                onClick={() => setColor(swatch)}
                aria-label={gt("Color {swatch}", { swatch })}
              />
            ))}
            <button
              type="button"
              className="v2-markup-modal__tool"
              onClick={undo}
              disabled={ops.length === 0}
              aria-label={gt("Undo last mark")}
            >
              ↶
            </button>
          </div>
          <div className="v2-markup-canvas" ref={canvasRef}>
            {(source.previewUrl ?? source.thumbUrl) ? (
              <img src={source.previewUrl ?? source.thumbUrl} alt={source.label} />
            ) : null}
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrawing}
              onPointerCancel={endDrawing}
              onLostPointerCapture={endDrawing}
              style={{ cursor: tool === "select" ? "default" : "crosshair" }}
            >
              {visibleOps.map(renderOp)}
            </svg>
            {textPos ? (
              <input
                className="v2-markup-text-edit"
                style={{ left: `${textPos.x * 100}%`, top: `${textPos.y * 100}%` }}
                value={textValue}
                autoFocus
                onChange={(event) => setTextValue(event.target.value)}
                onBlur={commitText}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setTextPos(null);
                    setTextValue("");
                  }
                }}
                aria-label={gt("Markup text")}
              />
            ) : null}
          </div>
          <div className="v2-markup-modal__footer">
            {failed ? <span role="alert">{gt("Could not save file")}</span> : null}
            <span className="spacer" />
            <button type="button" className="secondary" onClick={onClose} disabled={saving}>
              {gt("Cancel")}
            </button>
            <button
              type="button"
              disabled={saving || (ops.length === 0 && !textValue.trim())}
              onClick={() => void save()}
            >
              {gt("Save markup")}
            </button>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
