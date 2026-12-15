import { EnvironmentId, ProjectId, SourceControlProviderKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentProject } from "./state/models.ts";
import type { ProjectGroupingSettings } from "./state/projectGrouping.ts";
import {
  countSidebarRowLayoutOverrides,
  hasSidebarRowLayoutOverrides,
  hasStoredSidebarRowLayout,
  insertSidebarRowSpacer,
  MOBILE_DEFAULT_STORED_LAYOUT,
  moveSidebarRowToken,
  resolveProjectSidebarRowLayout,
  resolveSidebarRowLayout,
  resolveSidebarRowLayoutsForProjects,
  serializeSidebarRowLayout,
  setSidebarRowLineKept,
  setSidebarRowTokenForm,
  SIDEBAR_ROW_ITEMS,
  storedSidebarRowLayout,
  withProjectSidebarRowLayoutOverride,
  withoutSidebarRowItem,
  type SidebarRowLayout,
  type StoredSidebarRowLayoutOverrides,
} from "./threadRowLayout.ts";

const ids = (tokens: ReadonlyArray<{ id: string }> | null) => tokens?.map((token) => token.id);
const LINES = ["top", "middle", "bottom", "hidden"] as const;
const VISIBLE_LINES = ["top", "middle", "bottom"] as const;

const repositoryIdentity = {
  canonicalKey: "github.com/acme/t3code",
  locator: {
    source: "git-remote" as const,
    remoteName: "origin",
    remoteUrl: "https://github.com/acme/t3code.git",
  },
  provider: SourceControlProviderKind.make("github"),
  owner: "acme",
  name: "t3code",
  displayName: "T3 Code",
};

function makeProject(
  id: string,
  workspaceRoot: string,
  overrides: Partial<EnvironmentProject> = {},
): EnvironmentProject {
  return {
    environmentId: EnvironmentId.make("environment-1"),
    id: ProjectId.make(id),
    title: id,
    workspaceRoot,
    repositoryIdentity,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-01T00:00:00.000Z",
    ...overrides,
  };
}

function groupingSettings(
  sidebarProjectGroupingMode: ProjectGroupingSettings["sidebarProjectGroupingMode"] = "repository",
  sidebarProjectGroupingOverrides: ProjectGroupingSettings["sidebarProjectGroupingOverrides"] = {},
): ProjectGroupingSettings {
  return { sidebarProjectGroupingMode, sidebarProjectGroupingOverrides };
}

describe("stored thread row layouts", () => {
  it.each([
    {
      name: "unknown ids, junk, and bad forms",
      stored: { top: ["", ":", "bogus", "branch:bogus"] },
    },
  ])("tolerates $name and fills in what it never mentions", ({ stored }) => {
    const layout = resolveSidebarRowLayout(stored);
    const placed = LINES.flatMap((line) => layout[line]).filter((token) => token.id !== "spacer");
    expect(placed.map((token) => token.id).toSorted()).toEqual(
      SIDEBAR_ROW_ITEMS.map((item) => item.id)
        .filter((id) => id !== "spacer")
        .toSorted(),
    );
    expect(layout.hidden.map((token) => token.id)).not.toContain("title");
    expect(layout.keepLines).toEqual([]);
    expect(resolveSidebarRowLayout(storedSidebarRowLayout(layout))).toEqual(layout);
  });
});

// Mulberry32: seeded, so a failure reproduces from its iteration.
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe.each([
  { name: "web", defaults: undefined },
  { name: "mobile", defaults: MOBILE_DEFAULT_STORED_LAYOUT },
])("$name layout edits", ({ defaults }) => {
  it("keep every item once, the title visible, and survive a save after any edit sequence", () => {
    const next = random(42);
    const pick = <T>(values: ReadonlyArray<T>) => values[Math.floor(next() * values.length)]!;
    for (let run = 0; run < 60; run++) {
      let layout: SidebarRowLayout = resolveSidebarRowLayout({}, defaults);
      for (let step = 0; step < 20; step++) {
        const keys = LINES.flatMap((line) => layout[line].map((token) => token.key));
        const index = pick([0, 1, 3, Number.POSITIVE_INFINITY]);
        layout = pick([
          () => moveSidebarRowToken(layout, pick(keys), pick(LINES), index),
          () => setSidebarRowTokenForm(layout, pick(keys), pick(["wide", "compact"] as const)),
          () => {
            // Both settings screens toggle both lines together.
            const kept = next() < 0.5;
            return setSidebarRowLineKept(
              setSidebarRowLineKept(layout, "middle", kept),
              "bottom",
              kept,
            );
          },
          () => insertSidebarRowSpacer(layout, pick(VISIBLE_LINES), index).layout,
          () => withoutSidebarRowItem(layout, pick(SIDEBAR_ROW_ITEMS).id),
        ])();
        const tokens = LINES.flatMap((line) => layout[line]);
        const keysAfter = tokens.map((token) => token.key);
        expect(new Set(keysAfter).size, `run ${run} step ${step}`).toBe(keysAfter.length);
        expect(tokens.filter((token) => token.id !== "spacer")).toHaveLength(
          SIDEBAR_ROW_ITEMS.length - 1,
        );
        expect(ids(layout.hidden)).not.toContain("title");
        expect(ids(layout.hidden)).not.toContain("spacer");
        const saved = storedSidebarRowLayout(layout, defaults);
        const reloaded = resolveSidebarRowLayout(saved, defaults);
        expect(storedSidebarRowLayout(reloaded, defaults), `run ${run} step ${step}`).toEqual(
          saved,
        );
      }
    }
  });
});

describe("project sidebar row layout overrides", () => {
  it("keeps a project reset to factory defaults instead of inheriting a customized global layout", () => {
    const customizedGlobal = moveSidebarRowToken(
      resolveSidebarRowLayout({}),
      "projectName",
      "hidden",
      Number.POSITIVE_INFINITY,
    );
    const globalStored = storedSidebarRowLayout(customizedGlobal);
    expect(hasStoredSidebarRowLayout(globalStored)).toBe(true);
    expect(ids(resolveSidebarRowLayout(globalStored).hidden)).toContain("projectName");

    const factoryDefault = resolveSidebarRowLayout({});
    const overrideStored = serializeSidebarRowLayout(factoryDefault);
    expect(hasStoredSidebarRowLayout(overrideStored)).toBe(true);
    expect(overrideStored).not.toEqual({});

    const resolved = resolveProjectSidebarRowLayout(globalStored, overrideStored);
    expect(resolved).toEqual(factoryDefault);
    expect(ids(resolved.hidden)).not.toContain("projectName");
  });

  it.each([
    { name: "web", defaults: undefined },
    { name: "mobile", defaults: MOBILE_DEFAULT_STORED_LAYOUT },
  ])(
    "falls back to the $name global layout for empty or invalid project overrides",
    ({ defaults }) => {
      const customizedGlobal = moveSidebarRowToken(
        resolveSidebarRowLayout({}, defaults),
        "projectName",
        "hidden",
        Number.POSITIVE_INFINITY,
      );
      const globalStored = storedSidebarRowLayout(customizedGlobal, defaults);
      const expected = resolveSidebarRowLayout(globalStored, defaults);
      const overrides: ReadonlyArray<StoredSidebarRowLayoutOverrides[string] | undefined> = [
        undefined,
        {},
        { top: [] },
        { top: [], bottom: [] },
        { top: ["unknown"] },
        { hidden: ["spacer"] },
      ];
      for (const override of overrides) {
        const resolved = resolveProjectSidebarRowLayout(globalStored, override, defaults);
        expect(resolved).toEqual(expected);
        expect(ids(resolved.hidden)).toContain("projectName");
        expect(resolved.keepLines).toEqual(expected.keepLines);
        expect(
          LINES.flatMap((line) =>
            resolved[line].filter((token) => token.id === "spacer").map((token) => token.key),
          ),
        ).toEqual(
          LINES.flatMap((line) =>
            expected[line].filter((token) => token.id === "spacer").map((token) => token.key),
          ),
        );
      }
      expect(LINES.flatMap((line) => expected[line]).some((token) => token.id === "spacer")).toBe(
        true,
      );
    },
  );

  it("fills an item missing from an older project override from the global layout's line", () => {
    const globalLayout = moveSidebarRowToken(
      resolveSidebarRowLayout({}),
      "subagents",
      "top",
      Number.POSITIVE_INFINITY,
    );
    const globalStored = storedSidebarRowLayout(globalLayout);
    const baseStored = serializeSidebarRowLayout(resolveSidebarRowLayout({}));
    const legacyStored = Object.fromEntries(
      LINES.map((line) => [line, baseStored[line]?.filter((value) => value !== "subagents") ?? []]),
    );

    const resolved = resolveProjectSidebarRowLayout(globalStored, legacyStored);
    expect(ids(resolved.top)).toContain("subagents");
    expect(ids(resolved.bottom)).not.toContain("subagents");
  });

  it("serializes full snapshots and adds, updates, or removes project overrides without mutating input", () => {
    const defaultLayout = resolveSidebarRowLayout({});
    const serialized = serializeSidebarRowLayout(defaultLayout);
    expect(serialized).not.toEqual({});
    expect(hasStoredSidebarRowLayout(serialized)).toBe(true);
    expect(Object.keys(serialized).toSorted()).toEqual([
      "bottom",
      "hidden",
      "keep",
      "middle",
      "top",
    ]);

    const customLayout = moveSidebarRowToken(
      defaultLayout,
      "projectName",
      "hidden",
      Number.POSITIVE_INFINITY,
    );
    const customStored = serializeSidebarRowLayout(customLayout);
    const added = withProjectSidebarRowLayoutOverride(
      undefined,
      "github.com/acme/t3code",
      customLayout,
    );
    expect(added).toEqual({ "github.com/acme/t3code": customStored });
    expect(hasSidebarRowLayoutOverrides(added)).toBe(true);
    expect(countSidebarRowLayoutOverrides(added)).toBe(1);

    const updated = withProjectSidebarRowLayoutOverride(
      added,
      "github.com/acme/t3code",
      defaultLayout,
    );
    expect(updated).toEqual({ "github.com/acme/t3code": serialized });
    expect(countSidebarRowLayoutOverrides(updated)).toBe(1);
    expect(added).toEqual({ "github.com/acme/t3code": customStored });

    const withSecond = withProjectSidebarRowLayoutOverride(
      updated,
      "github.com/acme/other",
      customLayout,
    );
    expect(countSidebarRowLayoutOverrides(withSecond)).toBe(2);
    const removed = withProjectSidebarRowLayoutOverride(withSecond, "github.com/acme/t3code", null);
    expect(countSidebarRowLayoutOverrides(removed)).toBe(1);
    expect(removed["github.com/acme/t3code"]).toBeUndefined();
    expect(countSidebarRowLayoutOverrides(withSecond)).toBe(2);

    const invalid: StoredSidebarRowLayoutOverrides = {
      empty: {},
      alsoEmpty: { top: [] },
      valid: serialized,
    };
    expect(countSidebarRowLayoutOverrides(invalid)).toBe(1);
    expect(hasSidebarRowLayoutOverrides({ empty: {} })).toBe(false);
    expect(countSidebarRowLayoutOverrides(undefined)).toBe(0);
  });

  it("shares one layout reference across same-repository checkouts and leaves uncovered projects out", () => {
    const localEnvironmentId = EnvironmentId.make("environment-1");
    const remoteEnvironmentId = EnvironmentId.make("environment-2");
    const localRepo = makeProject("repo-local", "/work/t3code", {
      environmentId: localEnvironmentId,
      repositoryIdentity: { ...repositoryIdentity, rootPath: "/work/t3code" },
    });
    const remoteRepo = makeProject("repo-remote", "/srv/t3code", {
      environmentId: remoteEnvironmentId,
      repositoryIdentity: { ...repositoryIdentity, rootPath: "/srv/t3code" },
    });
    const other = makeProject("other", "/work/other", {
      environmentId: localEnvironmentId,
      repositoryIdentity: {
        ...repositoryIdentity,
        canonicalKey: "github.com/acme/other",
        name: "other",
        rootPath: "/work/other",
      },
    });
    const globalCustom = moveSidebarRowToken(
      resolveSidebarRowLayout({}),
      "projectName",
      "hidden",
      Number.POSITIVE_INFINITY,
    );
    const storedLayout = storedSidebarRowLayout(globalCustom);
    const overrideLayout = moveSidebarRowToken(
      resolveSidebarRowLayout({}),
      "branch",
      "top",
      Number.POSITIVE_INFINITY,
    );
    const storedOverrides = {
      "github.com/acme/t3code": serializeSidebarRowLayout(overrideLayout),
    };
    const result = resolveSidebarRowLayoutsForProjects({
      projects: [localRepo, remoteRepo, other],
      groupingSettings: groupingSettings("repository"),
      storedLayout,
      storedOverrides,
    });
    expect(result.defaultLayout).toEqual(resolveSidebarRowLayout(storedLayout));
    const localKey = `${localEnvironmentId}:${localRepo.id}`;
    const remoteKey = `${remoteEnvironmentId}:${remoteRepo.id}`;
    const otherKey = `${localEnvironmentId}:${other.id}`;
    expect(result.layoutByScopedProjectKey.has(otherKey)).toBe(false);
    expect(result.layoutByScopedProjectKey.size).toBe(2);
    const localLayout = result.layoutByScopedProjectKey.get(localKey);
    expect(localLayout).toBeDefined();
    expect(localLayout).toBe(result.layoutByScopedProjectKey.get(remoteKey));
    expect(localLayout).toEqual(overrideLayout);

    const fastPath = resolveSidebarRowLayoutsForProjects({
      projects: [localRepo, remoteRepo, other],
      groupingSettings: groupingSettings("repository"),
      storedLayout,
      storedOverrides: { invalid: {}, alsoInvalid: { top: [] } },
    });
    expect(fastPath.defaultLayout).toEqual(resolveSidebarRowLayout(storedLayout));
    expect(fastPath.layoutByScopedProjectKey.size).toBe(0);

    let transformCalls = 0;
    const transformed = resolveSidebarRowLayoutsForProjects({
      projects: [localRepo, remoteRepo, other],
      groupingSettings: groupingSettings("repository"),
      storedLayout,
      storedOverrides,
      transform: (layout) => {
        transformCalls += 1;
        return setSidebarRowLineKept(layout, "middle", true);
      },
    });
    expect(transformCalls).toBe(2);
    expect(transformed.defaultLayout.keepLines).toEqual(["middle"]);
    expect(transformed.layoutByScopedProjectKey.get(localKey)?.keepLines).toEqual(["middle"]);
    expect(transformed.layoutByScopedProjectKey.get(localKey)).toBe(
      transformed.layoutByScopedProjectKey.get(remoteKey),
    );
  });

  it("keys scratch projects by their physical checkout instead of the grouped scratch scope", () => {
    const environmentId = EnvironmentId.make("environment-1");
    const scratch = makeProject("scratch", "/local/scratch", {
      environmentId,
      title: "No project",
      isScratch: true,
      repositoryIdentity: null,
    });
    const overrideLayout = moveSidebarRowToken(
      resolveSidebarRowLayout({}),
      "projectName",
      "hidden",
      Number.POSITIVE_INFINITY,
    );
    const overrideStored = serializeSidebarRowLayout(overrideLayout);
    const physicalKey = `${environmentId}:/local/scratch`;
    const result = resolveSidebarRowLayoutsForProjects({
      projects: [scratch],
      groupingSettings: groupingSettings("repository"),
      storedLayout: {},
      storedOverrides: {
        [physicalKey]: overrideStored,
        "\0no-project": serializeSidebarRowLayout(resolveSidebarRowLayout({})),
      },
    });
    expect(result.layoutByScopedProjectKey.get(`${environmentId}:${scratch.id}`)).toEqual(
      overrideLayout,
    );
    expect(result.layoutByScopedProjectKey.has("\0no-project")).toBe(false);

    const nulOnly = resolveSidebarRowLayoutsForProjects({
      projects: [scratch],
      groupingSettings: groupingSettings("repository"),
      storedLayout: {},
      storedOverrides: { "\0no-project": overrideStored },
    });
    expect(nulOnly.layoutByScopedProjectKey.size).toBe(0);
  });
});
