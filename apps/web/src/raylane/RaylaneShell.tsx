import type { ReactNode } from "react";
import { WorkspaceDockShell } from "~/components/workspace/WorkspaceDockShell";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import type { ThreadRouteTarget } from "~/threadRoutes";
import { RaylaneSidebar } from "./RaylaneSidebar";
import { RaylaneStatusBar } from "./RaylaneStatusBar";

export function RaylaneShell({
  target,
  background = false,
  renderMain,
}: {
  readonly target: ThreadRouteTarget;
  readonly background?: boolean;
  readonly renderMain: (context: { readonly isActive: boolean }) => ReactNode;
}) {
  const narrow = useMediaQuery("max-md");
  return (
    <div className="rl-shell" inert={background}>
      <div className="rl-body">
        {!narrow && <RaylaneSidebar />}
        <main className="rl-stage">
          <WorkspaceDockShell
            raylane
            target={target}
            background={background}
            renderMain={renderMain}
          />
        </main>
      </div>
      {!narrow && <RaylaneStatusBar />}
    </div>
  );
}
