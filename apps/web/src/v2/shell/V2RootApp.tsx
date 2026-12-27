import { CommandPalette } from "~/components/CommandPalette";
import { V2AppShellFrame, type V2AppShellFrameProps } from "~/components/workspace/V2AppShellFrame";

/** Welcome and the workspace keep one command host across route and draft transitions. */
export function V2RootApp({ children, showSidebar }: V2AppShellFrameProps) {
  return (
    <CommandPalette>
      <V2AppShellFrame showSidebar={showSidebar ?? true}>{children}</V2AppShellFrame>
    </CommandPalette>
  );
}
