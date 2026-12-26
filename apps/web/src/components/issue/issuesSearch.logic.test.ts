import { describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentProject } from "@raylane/client-runtime/state/models";
import { EnvironmentId, ProjectId } from "@raylane/contracts";

import { issueFilterProjects, issueListTargets, issuesSearchFromUrl } from "./issuesSearch.logic";
import { readIssueListPreferences, writeIssueListPreferences } from "./issueListPreferences";
import { createMemoryStorage } from "../../lib/storage";

it("reads older issue filters until the user saves Raylane preferences", () => {
  const localStorage = createMemoryStorage();
  const older = { who: "all", status: "open", q: "old filter" } as const;
  localStorage.setItem("t3.issues.preferences", JSON.stringify(older));
  vi.stubGlobal("window", { localStorage });
  try {
    expect(readIssueListPreferences()).toEqual(older);
    expect(localStorage.getItem("raylane.issues.preferences")).toBeNull();
    const current = { ...older, q: "new filter" };
    writeIssueListPreferences(current);
    expect(readIssueListPreferences()).toEqual(current);
    expect(localStorage.getItem("t3.issues.preferences")).toBe(JSON.stringify(older));
    localStorage.setItem("raylane.issues.preferences", "{bad json");
    expect(readIssueListPreferences()).toEqual({ who: "all", status: "open" });
  } finally {
    vi.unstubAllGlobals();
  }
});

describe("issuesSearchFromUrl", () => {
  it("replaces a malformed filter instead of letting the raw value through", () => {
    // The router lays the validated keys over the raw search, so a key left out keeps its raw value.
    const raw = { label: true, order: "oldest", assignee: "   ", host: true };
    const search = { ...raw, ...issuesSearchFromUrl(raw) };
    expect(search.host).toBeUndefined();
    expect(search.label).toBeUndefined();
    expect(search.assignee).toBeUndefined();
    expect(search.order).toBeUndefined();
    expect(issuesSearchFromUrl({ label: "bug" }).label).toEqual(["bug"]);
    expect(issuesSearchFromUrl({ label: ["bug", " ui "], order: "created" })).toMatchObject({
      label: ["bug", "ui"],
      order: "created",
    });
    expect(
      issuesSearchFromUrl({ hideProjects: [["env", "web"], ["env"], "api", ["env", 3]] })
        .hideProjects,
    ).toEqual([
      ["env", "web"],
      ["env", "3"],
    ]);
  });

  it("cuts a long search before an emoji the limit would split", () => {
    expect(issuesSearchFromUrl({ q: `${"a".repeat(199)}😀 rest` }).q).toBe("a".repeat(199));
  });
});

describe("issueListTargets", () => {
  it("leaves hidden projects out and skips an environment with every project hidden", () => {
    const laptop = EnvironmentId.make("laptop");
    const vps = EnvironmentId.make("vps");
    const projects = [
      { environmentId: laptop, id: ProjectId.make("web") },
      { environmentId: laptop, id: ProjectId.make("api") },
      { environmentId: vps, id: ProjectId.make("docs") },
    ];
    const input = { state: "open" } as const;
    const hidden = [
      [laptop, ProjectId.make("api")],
      [laptop, ProjectId.make("removed")],
      [vps, ProjectId.make("docs")],
    ] as const;
    expect(issueListTargets([laptop, vps], projects, hidden, input)).toEqual([
      { environmentId: laptop, input: { state: "open", excludeProjectIds: ["api"] } },
    ]);
    // Before the project list loads, the saved choice still leaves its projects out.
    expect(issueListTargets([laptop, vps], [], hidden, input)).toEqual([
      { environmentId: laptop, input: { state: "open", excludeProjectIds: ["api", "removed"] } },
      { environmentId: vps, input: { state: "open", excludeProjectIds: ["docs"] } },
    ]);
    expect(issueListTargets([laptop, vps], projects, undefined, input)).toEqual([
      { environmentId: laptop, input },
      { environmentId: vps, input },
    ]);
  });
});

describe("issueFilterProjects", () => {
  it("keeps every project, scratch ones too, as its own choice", () => {
    const environmentId = EnvironmentId.make("env");
    const project = (id: string, isScratch = false) =>
      ({
        id: ProjectId.make(id),
        environmentId,
        title: "raylane",
        workspaceRoot: `/work/${id}`,
        repositoryIdentity: { canonicalKey: "github.com/imTingFeng/Raylane" },
        isScratch,
      }) as unknown as EnvironmentProject;
    const choices = issueFilterProjects(
      [project("main"), project("worktree"), project("scratch", true)],
      new Map([[environmentId, "laptop"]]),
    );
    expect(choices.map((choice) => [choice.id, choice.title])).toEqual([
      ["main", "raylane · laptop · /work/main"],
      ["scratch", "raylane · laptop · /work/scratch"],
      ["worktree", "raylane · laptop · /work/worktree"],
    ]);
  });
});
