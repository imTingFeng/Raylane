/**
 * Raylane V2 Block 2 — 36px trough-free session header and pruned micro-menus.
 * Right hover cluster stays blank at rest and fades in on hover/focus.
 */
import {
  ChevronDownIcon,
  EllipsisIcon,
  PanelsTopLeftIcon,
  ScanIcon,
  SearchIcon,
  SquareArrowOutUpRightIcon,
  XIcon,
} from "lucide-react";
import { useGT } from "gt-react";
import React, { memo, useEffect, useRef, useState } from "react";

import { Kbd } from "~/components/ui/kbd";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { SessionTitleInput } from "./SessionTitleInput";
import { ReadingMode } from "../../workspace/readingMode";

export type V2SessionStatus = "idle" | "running" | "thinking" | "approval" | "error" | "unread";

export interface V2LiveBadge {
  readonly kind: "subagents" | "processes" | "sidechats";
  readonly count: number;
  /** Frosted hover preview card lines (3-line tail / status / preview). */
  readonly previewLines: ReadonlyArray<string>;
  readonly onOpen: () => void;
}

export interface V2BranchMenuState {
  readonly mode: "worktree" | "local";
  readonly path?: string | undefined;
  readonly onCopyPath: (path: string) => void;
  readonly dirty: {
    readonly files: number;
    readonly added: number;
    readonly removed: number;
  } | null;
  readonly onOpenDiff: () => void;
  readonly branches: ReadonlyArray<string>;
  readonly onSwitchBranch: (branch: string) => void;
  readonly onMoveToWorktree?: (() => void) | undefined;
  readonly canCommit?: boolean;
  readonly onCommit?: () => void;
  readonly pushCount?: number;
  readonly onPush?: () => void;
  readonly pr?:
    | { readonly number: number; readonly ciState?: "passing" | "failing" | "pending" }
    | undefined;
  readonly onOpenPr?: (() => void) | undefined;
}

export interface V2SessionHeaderSlots {
  /** Row 1 of the `⋯` menu: Open in Editor (V1 `OpenInPicker` submenu). */
  readonly openInEditor: {
    readonly label?: string | undefined;
    readonly onOpen: () => void;
    readonly menuSlot?: React.ReactNode;
  };
  /** Row 2 of the `⋯` menu: project scripts (`ProjectScriptsControl`). */
  readonly projectScripts: {
    readonly summary?: string | undefined;
    readonly onOpen: () => void;
    readonly menuSlot?: React.ReactNode;
  };
  /** Row 3 secondary flyout: Note · Servers · Automations (`ThreadDetailsPanel`). */
  readonly threadUtilities: {
    readonly onOpen: () => void;
    readonly flyoutSlot?: React.ReactNode;
  };
  /** Muted bottom footnote of the `⋯` menu (`TaskAccountingCard`). */
  readonly usageFootnote: { readonly text: string; readonly onOpen: () => void };
}

export interface V2SessionHeaderProps {
  readonly status: V2SessionStatus;
  readonly title: string;
  /** Unsent draft (Block 3): header shows `New Session · project ▾`, no branch trigger. */
  readonly isDraft: boolean;
  readonly draftProjectPicker?: React.ReactNode;
  readonly onRenameTitle?: ((title: string) => void) | undefined;
  readonly renderTitleButton?: ((startRename: () => void) => React.ReactNode) | undefined;
  readonly isSideChat: boolean;
  readonly parentTitle?: string | undefined;
  readonly onNavigateToParent?: (() => void) | undefined;
  /** Side Chat only: `[↩ Merge back]` pill. */
  readonly onMergeBack?: (() => void) | undefined;
  readonly merging?: boolean;
  readonly branch?: string | undefined;
  readonly prNumber?: number | undefined;
  /** Absent or null hides the `⑂ branch` trigger (drafts, deleted state). */
  readonly branchMenu: V2BranchMenuState | null;
  readonly slots: V2SessionHeaderSlots;
  readonly panelControls?: React.ReactNode;
  readonly badges: ReadonlyArray<V2LiveBadge>;
  readonly showFloatToggle: boolean;
  readonly isDocked: boolean;
  readonly onToggleFloat: () => void;
  readonly canClose: boolean;
  readonly onPark: () => void;
  readonly onFind?: (() => void) | undefined;
  readonly findShortcutLabel?: string | null;
}

type MenuState =
  | { readonly kind: "branch"; readonly sub: boolean }
  | { readonly kind: "more"; readonly sub: "openIn" | "scripts" | "utilities" | "usage" | null }
  | null;

const BADGE_GLYPH: Record<V2LiveBadge["kind"], string> = {
  subagents: "↳",
  processes: ">_",
  sidechats: "💬",
};

export const V2SessionHeader = memo(function V2SessionHeader({
  status,
  title,
  isDraft,
  draftProjectPicker,
  onRenameTitle,
  renderTitleButton,
  isSideChat,
  parentTitle,
  onNavigateToParent,
  onMergeBack,
  merging,
  branch,
  prNumber,
  branchMenu,
  slots,
  panelControls,
  badges,
  showFloatToggle,
  isDocked,
  onToggleFloat,
  canClose,
  onPark,
  onFind,
  findShortcutLabel,
}: V2SessionHeaderProps) {
  const gt = useGT();
  const [menu, setMenu] = useState<MenuState>(null);
  const [renaming, setRenaming] = useState(false);
  const headerRef = useRef<HTMLDivElement>(null);
  const checkoutPath = branchMenu?.path;

  // oxlint-disable-next-line raylane/no-unreasoned-state-sync -- attaches outside-click and Escape listeners while a header micro-menu is open
  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(event.target as Node)) {
        setMenu(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const startRename = () => {
    if (!onRenameTitle) return;
    setRenaming(true);
  };

  const visibleBadges = badges.filter((badge) => badge.count > 0);
  const mode = React.useContext(ReadingMode);
  const reading = mode?.showTools === false;

  return (
    <div
      ref={headerRef}
      className="v2-session-header"
      data-v2-session-header="true"
      data-side-chat={isSideChat || undefined}
    >
      <span
        className="v2-status-dot"
        data-status={status}
        aria-label={gt("Session status: {status}", { status })}
        role="status"
      />
      {parentTitle ? (
        <button
          type="button"
          className="v2-breadcrumb"
          onClick={() => onNavigateToParent?.()}
          aria-label={gt("Navigate to parent session {parentTitle}", { parentTitle })}
        >
          ← {parentTitle} ⁄
        </button>
      ) : null}
      {isSideChat ? <span className="v2-sidechat-mark">● {gt("Side Chat")} ·</span> : null}

      {isDraft ? (
        <>
          <span className="v2-session-title">{gt("New Session")}</span>
          {draftProjectPicker}
        </>
      ) : renaming ? (
        <SessionTitleInput
          className="v2-title-rename"
          title={title}
          onFinish={(next) => {
            setRenaming(false);
            if (next !== null) onRenameTitle?.(next);
          }}
        />
      ) : renderTitleButton ? (
        renderTitleButton(startRename)
      ) : (
        <button type="button" className="v2-session-title" onDoubleClick={startRename}>
          {title}
        </button>
      )}

      {isDraft || reading ? null : branchMenu && branch ? (
        <button
          type="button"
          className="v2-mono-trigger"
          data-v2-branch-trigger="true"
          aria-expanded={menu?.kind === "branch"}
          onClick={() => setMenu(menu?.kind === "branch" ? null : { kind: "branch", sub: false })}
        >
          <span aria-hidden>⑂</span> {branch}
          {prNumber ? <span className="v2-mono-trigger__pr">· #{prNumber}</span> : null}
          <ChevronDownIcon size={11} aria-hidden />
        </button>
      ) : null}

      <div className="v2-header-hover">
        {visibleBadges.map((badge) => (
          <button
            key={badge.kind}
            type="button"
            className="v2-header-badge"
            data-badge={badge.kind}
            onClick={badge.onOpen}
            aria-label={gt("{glyph} {count} live badge", {
              glyph: BADGE_GLYPH[badge.kind],
              count: badge.count,
            })}
          >
            <span aria-hidden>{BADGE_GLYPH[badge.kind]}</span> {badge.count}
            <span className="v2-badge-preview" role="tooltip">
              <span className="v2-badge-preview__lines">
                {badge.previewLines.slice(0, 3).join("\n") || "…"}
              </span>
              <span className="v2-badge-preview__hint">
                {badge.kind === "processes"
                  ? gt("Click to open Terminal")
                  : badge.kind === "sidechats"
                    ? gt("Click to restore Side Chat")
                    : gt("Click to open Subagents")}
              </span>
            </span>
          </button>
        ))}
        {isSideChat && onMergeBack ? (
          <button type="button" className="v2-merge-back" disabled={merging} onClick={onMergeBack}>
            <span aria-hidden>↩</span> {gt("Merge back")}
          </button>
        ) : null}
        {onFind && !reading ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="v2-header-ghost"
                  onClick={onFind}
                  aria-label={gt("Find in thread")}
                >
                  <SearchIcon size={14} aria-hidden />
                </button>
              }
            />
            <TooltipPopup side="bottom">
              {gt("Find in thread")}
              {findShortcutLabel ? (
                <>
                  {" "}
                  <Kbd>{findShortcutLabel}</Kbd>
                </>
              ) : null}
            </TooltipPopup>
          </Tooltip>
        ) : null}
        <button
          type="button"
          className="v2-header-ghost"
          data-v2-more-trigger="true"
          aria-expanded={menu?.kind === "more"}
          onClick={() => setMenu(menu?.kind === "more" ? null : { kind: "more", sub: null })}
          aria-label={gt("Session menu")}
        >
          <EllipsisIcon size={17} aria-hidden />
        </button>
        {showFloatToggle ? (
          <button
            type="button"
            className="v2-header-ghost"
            onClick={() => onToggleFloat()}
            aria-label={isDocked ? gt("Float column") : gt("Dock column")}
          >
            {isDocked ? <SquareArrowOutUpRightIcon size={14} aria-hidden /> : "↙"}
          </button>
        ) : null}
        {canClose ? (
          <button
            type="button"
            className="v2-header-ghost"
            onClick={() => onPark()}
            aria-label={gt("Park column (reversible)")}
          >
            <XIcon size={14} aria-hidden />
          </button>
        ) : null}
      </div>

      {panelControls}
      {mode?.showTools ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                className="raylane-tools-toggle"
                type="button"
                aria-label={gt("Focus")}
                onClick={() => mode.setShowTools(false)}
              >
                <ScanIcon size={15} aria-hidden />
              </button>
            }
          />
          <TooltipPopup side="bottom">{gt("Focus")}</TooltipPopup>
        </Tooltip>
      ) : null}

      {menu?.kind === "branch" && branchMenu ? (
        <div
          className="v2-micro-menu"
          data-v2-branch-menu="true"
          role="menu"
          style={{ right: 8 }}
          data-sub={menu.sub || undefined}
        >
          <button
            type="button"
            className="v2-micro-menu__row"
            disabled={!checkoutPath}
            onClick={() => {
              if (checkoutPath) branchMenu.onCopyPath(checkoutPath);
              setMenu(null);
            }}
          >
            <span className="v2-micro-menu__glyph" aria-hidden>
              {branchMenu.mode === "worktree" ? "⑂" : "🖥"}
            </span>
            <span className="v2-micro-menu__row-label">
              {branchMenu.mode === "worktree" ? gt("Worktree") : gt("Local")}
            </span>
            <span aria-hidden>·</span>
            {gt("Copy path")}
          </button>
          <button
            type="button"
            className="v2-micro-menu__row"
            onClick={() => {
              branchMenu.onOpenDiff();
              setMenu(null);
            }}
          >
            <span className="v2-micro-menu__row-label">
              {branchMenu.dirty ? (
                <>
                  {gt("{count} files", { count: branchMenu.dirty.files })}{" "}
                  <span
                    style={{ color: "var(--code-ok)", fontFamily: "var(--font-mono, monospace)" }}
                  >
                    +{branchMenu.dirty.added}
                  </span>{" "}
                  <span
                    style={{ color: "var(--code-bad)", fontFamily: "var(--font-mono, monospace)" }}
                  >
                    -{branchMenu.dirty.removed}
                  </span>{" "}
                  ·{" "}
                </>
              ) : null}
              {gt("Open Diff")}
            </span>
          </button>
          {branchMenu.branches.length > 0 || branchMenu.onMoveToWorktree ? (
            <div className="v2-micro-menu__row" role="none">
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center justify-between bg-transparent p-0 text-left text-inherit"
                onClick={() =>
                  setMenu(menu.sub ? { kind: "branch", sub: false } : { kind: "branch", sub: true })
                }
              >
                <span className="v2-micro-menu__row-label">{gt("Switch branch")}</span>
                <span aria-hidden>▸</span>
              </button>
              {menu.sub ? (
                <span className="v2-micro-menu__sub" role="menu">
                  {branchMenu.branches.map((name) => (
                    <button
                      key={name}
                      type="button"
                      className="v2-micro-menu__row"
                      onClick={(event) => {
                        event.stopPropagation();
                        branchMenu.onSwitchBranch(name);
                        setMenu(null);
                      }}
                    >
                      <span className="v2-micro-menu__row-label">{name}</span>
                    </button>
                  ))}
                  {branchMenu.mode === "local" && branchMenu.onMoveToWorktree ? (
                    <button
                      type="button"
                      className="v2-micro-menu__row"
                      onClick={(event) => {
                        event.stopPropagation();
                        branchMenu.onMoveToWorktree?.();
                        setMenu(null);
                      }}
                    >
                      <span className="v2-micro-menu__row-label">{gt("Move to Worktree")}</span>
                    </button>
                  ) : null}
                </span>
              ) : null}
            </div>
          ) : null}
          {branchMenu.onCommit && branchMenu.onPush ? (
            <div className="v2-micro-menu__duo">
              <button
                type="button"
                disabled={!branchMenu.canCommit}
                onClick={() => {
                  branchMenu.onCommit?.();
                  setMenu(null);
                }}
              >
                {gt("Commit")}
              </button>
              <button
                type="button"
                disabled={!branchMenu.pushCount}
                onClick={() => {
                  branchMenu.onPush?.();
                  setMenu(null);
                }}
              >
                {gt("Push")} {branchMenu.pushCount ? `↑${branchMenu.pushCount}` : ""}
              </button>
            </div>
          ) : null}
          {branchMenu.pr && branchMenu.onOpenPr ? (
            <button
              type="button"
              className="v2-micro-menu__row"
              onClick={() => {
                branchMenu.onOpenPr?.();
                setMenu(null);
              }}
            >
              {branchMenu.pr.ciState ? (
                <span
                  aria-hidden
                  style={{
                    color:
                      branchMenu.pr.ciState === "passing"
                        ? "var(--ok)"
                        : branchMenu.pr.ciState === "failing"
                          ? "var(--danger)"
                          : "var(--warn)",
                  }}
                >
                  ●
                </span>
              ) : null}
              <span className="v2-micro-menu__row-label">
                {gt("PR #{number}", { number: branchMenu.pr.number })} {branchMenu.pr.ciState}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}

      {menu?.kind === "more" ? (
        <div
          className="v2-micro-menu"
          data-v2-more-menu="true"
          role="menu"
          style={{ right: 8 }}
          data-sub={menu.sub || undefined}
        >
          {reading ? (
            <>
              <button
                type="button"
                className="v2-micro-menu__row"
                onClick={() => {
                  setMenu(null);
                  mode.setShowTools(true);
                }}
              >
                <PanelsTopLeftIcon size={14} aria-hidden />
                {gt("Quick Commands & Dock")}
              </button>
              {onFind ? (
                <button
                  type="button"
                  className="v2-micro-menu__row"
                  onClick={() => {
                    setMenu(null);
                    onFind();
                  }}
                >
                  <SearchIcon size={14} aria-hidden />
                  <span className="v2-micro-menu__row-label">{gt("Find in thread")}</span>
                  {findShortcutLabel ? <Kbd>{findShortcutLabel}</Kbd> : null}
                </button>
              ) : null}
              {!isDraft && branch && branchMenu ? (
                <button
                  type="button"
                  className="v2-micro-menu__row"
                  onClick={() => setMenu({ kind: "branch", sub: false })}
                >
                  <span aria-hidden>⑂</span>
                  <span className="v2-micro-menu__row-label">{branch}</span>
                  <span aria-hidden>▸</span>
                </button>
              ) : null}
            </>
          ) : null}
          <div className="v2-micro-menu__row" role="none">
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center justify-between bg-transparent p-0 text-left text-inherit"
              onClick={() => {
                setMenu({ kind: "more", sub: menu.sub === "openIn" ? null : "openIn" });
                slots.openInEditor.onOpen();
              }}
            >
              <span className="v2-micro-menu__row-label">
                {gt("Open in {editor}", { editor: slots.openInEditor.label ?? gt("Editor") })}
              </span>
              <span aria-hidden>▸</span>
            </button>
            {menu.sub === "openIn" ? (
              <span
                className="v2-micro-menu__sub"
                role="menu"
                onClick={(event) => event.stopPropagation()}
              >
                {slots.openInEditor.menuSlot ?? (
                  <span
                    className="v2-micro-menu__row v2-micro-menu__row--footnote"
                    style={{ cursor: "default" }}
                  >
                    <span className="v2-micro-menu__row-label">
                      {gt("No editors available on this machine")}
                    </span>
                  </span>
                )}
              </span>
            ) : null}
          </div>
          <div className="v2-micro-menu__row" role="none">
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center gap-1.5 bg-transparent p-0 text-left text-inherit"
              onClick={() => {
                setMenu({ kind: "more", sub: menu.sub === "scripts" ? null : "scripts" });
                slots.projectScripts.onOpen();
              }}
            >
              <span className="v2-micro-menu__glyph" aria-hidden>
                ●
              </span>
              <span className="v2-micro-menu__row-label">
                {slots.projectScripts.summary ?? gt("Project scripts")}
              </span>
              <span aria-hidden>▸</span>
            </button>
            {menu.sub === "scripts" ? (
              <span
                className="v2-micro-menu__sub"
                role="menu"
                onClick={(event) => event.stopPropagation()}
              >
                {slots.projectScripts.menuSlot ?? (
                  <span
                    className="v2-micro-menu__row v2-micro-menu__row--footnote"
                    style={{ cursor: "default" }}
                  >
                    <span className="v2-micro-menu__row-label">{gt("No project scripts yet")}</span>
                  </span>
                )}
              </span>
            ) : null}
          </div>
          <div className="v2-micro-menu__row" role="none">
            <button
              type="button"
              className="flex min-w-0 flex-1 items-center justify-between bg-transparent p-0 text-left text-inherit"
              onClick={() => {
                setMenu({ kind: "more", sub: menu.sub === "utilities" ? null : "utilities" });
                slots.threadUtilities.onOpen();
              }}
            >
              <span className="v2-micro-menu__row-label">{gt("Note · Servers · Automations")}</span>
              <span aria-hidden>▸</span>
            </button>
            {menu.sub === "utilities" ? (
              <span
                className="v2-micro-menu__sub"
                data-v2-utilities-flyout="true"
                role="menu"
                onClick={(event) => event.stopPropagation()}
              >
                {slots.threadUtilities.flyoutSlot ?? (
                  <span
                    className="v2-micro-menu__row v2-micro-menu__row--footnote"
                    style={{ cursor: "default" }}
                  >
                    <span className="v2-micro-menu__row-label">
                      {gt("Nothing pinned to this session yet")}
                    </span>
                  </span>
                )}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="v2-micro-menu__row v2-micro-menu__row--footnote"
            onClick={() => {
              slots.usageFootnote.onOpen();
              setMenu(null);
            }}
          >
            <span className="v2-micro-menu__row-label">
              {slots.usageFootnote.text} {gt("Usage details")}
            </span>
          </button>
        </div>
      ) : null}
    </div>
  );
});
