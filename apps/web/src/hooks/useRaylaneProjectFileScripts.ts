import {
  RAYLANE_PROJECT_FILE_NAME,
  type EnvironmentId,
  type RaylaneProjectFile,
  type RaylaneProjectFileScript,
} from "@raylane/contracts";
import { parseRaylaneProjectFile } from "@raylane/shared/raylaneProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<RaylaneProjectFileScript> = [];

export interface RaylaneProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: RaylaneProjectFile | null;
  scripts: ReadonlyArray<RaylaneProjectFileScript>;
}

export function useRaylaneProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): RaylaneProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    RAYLANE_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
    } as const;
  }
  const file = parseRaylaneProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS } as const;
}

export function useRaylaneProjectFileScripts(
  environmentId: EnvironmentId,
  cwd: string | null,
): ReadonlyArray<RaylaneProjectFileScript> {
  return useRaylaneProjectFileState(environmentId, cwd).scripts;
}
