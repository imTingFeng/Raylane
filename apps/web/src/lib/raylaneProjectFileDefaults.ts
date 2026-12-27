import {
  RAYLANE_PROJECT_FILE_NAME,
  type EnvironmentId,
  type ProjectReadFileResult,
  type RaylaneProjectFile,
} from "@raylane/contracts";
import { parseRaylaneProjectFile } from "@raylane/shared/raylaneProjectFile";
import { executeAtomQuery } from "@raylane/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";

import {
  getProjectFileQueryAtom,
  resolveProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";

function toRaylaneProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  result: ProjectReadFileResult | null,
): RaylaneProjectFile | null {
  const data = resolveProjectFileQueryData(
    environmentId,
    workspaceRoot,
    RAYLANE_PROJECT_FILE_NAME,
    result,
  );
  if (data === null || data.exists === false || data.truncated) return null;
  return parseRaylaneProjectFile(data.contents);
}

export async function readRaylaneProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): Promise<RaylaneProjectFile | null> {
  const result = await executeAtomQuery(
    appAtomRegistry,
    getProjectFileQueryAtom(environmentId, workspaceRoot, RAYLANE_PROJECT_FILE_NAME),
    { reportDefect: false, reportFailure: false },
  );
  return toRaylaneProjectFile(
    environmentId,
    workspaceRoot,
    result._tag === "Success" ? result.value : null,
  );
}

/** The project's raylane.json from an earlier read, or `undefined` when none has loaded yet. */
export function peekRaylaneProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): RaylaneProjectFile | null | undefined {
  const result = appAtomRegistry.get(
    getProjectFileQueryAtom(environmentId, workspaceRoot, RAYLANE_PROJECT_FILE_NAME),
  );
  return AsyncResult.isSuccess(result)
    ? toRaylaneProjectFile(environmentId, workspaceRoot, result.value)
    : undefined;
}
