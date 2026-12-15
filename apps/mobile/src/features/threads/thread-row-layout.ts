import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  MOBILE_DEFAULT_STORED_LAYOUT,
  resolveSidebarRowLayoutsForProjects,
  withoutSidebarRowItem,
} from "@t3tools/client-runtime/thread-row-layout";
import { DEFAULT_THREAD_SWIPES } from "@t3tools/client-runtime/state/thread-list";
import type { SidebarProjectGroupingMode } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom } from "../../state/preferences";

const EMPTY_LAYOUT = {};

export function useThreadRowLayouts(
  projects: ReadonlyArray<EnvironmentProject>,
  projectGroupingMode: SidebarProjectGroupingMode,
) {
  const storedLayout = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? (preferences.value.threadRowLayout ?? EMPTY_LAYOUT)
      : EMPTY_LAYOUT,
  );
  const storedOverrides = useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences) ? preferences.value.threadRowLayoutOverrides : undefined,
  );
  return useMemo(
    () =>
      resolveSidebarRowLayoutsForProjects({
        projects,
        groupingSettings: {
          sidebarProjectGroupingMode: projectGroupingMode,
          sidebarProjectGroupingOverrides: {},
        },
        storedLayout,
        storedOverrides,
        defaults: MOBILE_DEFAULT_STORED_LAYOUT,
        transform: (layout) => withoutSidebarRowItem(layout, "terminals"),
      }),
    [projects, projectGroupingMode, storedLayout, storedOverrides],
  );
}

export function useThreadSwipes() {
  return useAtomValue(mobilePreferencesAtom, (preferences) =>
    AsyncResult.isSuccess(preferences)
      ? (preferences.value.threadSwipes ?? DEFAULT_THREAD_SWIPES)
      : DEFAULT_THREAD_SWIPES,
  );
}
