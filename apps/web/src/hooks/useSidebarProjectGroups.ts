import { useAtomValue } from "@effect/atom-react";
import { useMessages } from "gt-react";

import { orderItemsByPreferredIds, sortSidebarV2ProjectGroups } from "../components/Sidebar.logic";
import {
  getProjectOrderKey,
  selectProjectGroupingSettings,
} from "@raylane/client-runtime/state/project-grouping";
import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectSelection,
  type SidebarProjectSnapshot,
} from "../sidebarProjectGrouping";
import { useEnvironmentIdentities, usePrimaryEnvironmentId } from "../state/environments";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentProjects } from "../state/projects";
import { allEnvironmentProjectSnapshotsReadyAtom } from "../state/shell";
import {
  readProjects,
  useAllEnvironmentProjectSnapshotsReady,
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
} from "../state/entities";
import { legacyProjectCwdPreferenceKey, useUiStateStore } from "../uiStateStore";
import { getClientSettings, useClientSettings } from "./useSettings";

// Commands read the current filter at invocation, including after a change in another panel.
export function readSidebarProjectGroups() {
  return buildSidebarProjectSnapshots({
    projects: readProjects(),
    groupScratchProjects: true,
    settings: selectProjectGroupingSettings(getClientSettings()),
    primaryEnvironmentId: appAtomRegistry.get(primaryEnvironmentIdAtom),
    resolveEnvironmentLabel: () => null,
  });
}

export function readSidebarProjectSelection() {
  const keys = useUiStateStore.getState().sidebarProjectScopeKeys;
  if (keys.length === 0) return null;
  return resolveSidebarProjectSelection({
    groups: readSidebarProjectGroups(),
    keys,
    settings: selectProjectGroupingSettings(getClientSettings()),
    canClearMissingScope:
      appAtomRegistry.get(allEnvironmentProjectSnapshotsReadyAtom) &&
      appAtomRegistry.get(environmentProjects.projectConfigsReadyAtom),
  });
}

export function useSidebarProjectSelection(groups: readonly SidebarProjectSnapshot[]) {
  const keys = useUiStateStore((store) => store.sidebarProjectScopeKeys);
  const settings = useClientSettings(selectProjectGroupingSettings);
  const snapshotsReady = useAllEnvironmentProjectSnapshotsReady();
  const configsReady = useAtomValue(environmentProjects.projectConfigsReadyAtom);
  return resolveSidebarProjectSelection({
    groups,
    keys,
    settings,
    canClearMissingScope: snapshotsReady && configsReady,
  });
}

export function useSidebarProjectGroups() {
  const projects = useProjects();
  // Activity order lags a running thread's streaming ticks until its next
  // real change; reading every tick re-rendered the whole sidebar with it.
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const projectOrder = useUiStateStore((store) => store.projectOrder);
  const sortOrder = useClientSettings((s) => s.sidebarProjectSortOrder);
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const environments = useEnvironmentIdentities();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const resolve = useMessages();
  const orderedProjects = orderItemsByPreferredIds({
    items: projects,
    preferredIds: projectOrder,
    getId: getProjectOrderKey,
    getPreferenceIds: (project) => [
      getProjectOrderKey(project),
      legacyProjectCwdPreferenceKey(project.workspaceRoot),
    ],
  });
  const labels = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const unsortedGroups = buildSidebarProjectSnapshots(
    {
      projects: sortOrder === "manual" ? orderedProjects : projects,
      groupScratchProjects: true,
      settings: groupingSettings,
      primaryEnvironmentId,
      resolveEnvironmentLabel: (environmentId) => labels.get(environmentId) ?? null,
    },
    resolve,
  );
  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  return sortSidebarV2ProjectGroups(
    unsortedGroups,
    threads,
    sortOrder,
    delegatedUnderParent,
    projectByKey,
  );
}
