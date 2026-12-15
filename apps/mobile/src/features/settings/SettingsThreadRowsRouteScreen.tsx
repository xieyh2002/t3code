import {
  changeThreadSwipe,
  hasDefaultThreadSwipes,
  DEFAULT_THREAD_SWIPES,
  THREAD_SWIPE_ACTIONS,
} from "@t3tools/client-runtime/state/thread-list";
import { Menu } from "../../components/ui/Menu";
import { SettingsRow } from "./components/SettingsRow";
import { useAtomValue } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  MOBILE_DEFAULT_STORED_LAYOUT,
  SIDEBAR_ROW_ITEMS,
  findSidebarRowToken,
  hasStoredSidebarRowLayout,
  insertSidebarRowSpacer,
  isDefaultSidebarRowLayout,
  moveSidebarRowToken,
  resolveProjectSidebarRowLayout,
  serializeSidebarRowLayout,
  setSidebarRowLineKept,
  setSidebarRowTokenForm,
  sidebarRowItemForms,
  storedSidebarRowLayout,
  withoutSidebarRowItem,
  withProjectSidebarRowLayoutOverride,
  type SidebarRowItemForm,
  type SidebarRowLayout,
  type SidebarRowToken,
} from "@t3tools/client-runtime/thread-row-layout";
import {
  previewThreads,
  seededPreviewRandom,
} from "@t3tools/client-runtime/thread-row-preview-threads";
import { EnvironmentId, ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import { groupBy } from "effect/Array";
import { AsyncResult } from "effect/reactivity";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { cn } from "../../lib/cn";
import { relativeTime } from "../../lib/time";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { presentThreadPr } from "../../state/thread-pr-presentation";
import type { ThreadListProvider } from "../../state/thread-list-environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import {
  ThreadListV2Row,
  threadRowItemNode,
  useThreadRowMetrics,
  type ThreadRowItemContent,
} from "../threads/thread-list-v2-items";
import { resolveThreadProviderInstance } from "../threads/thread-provider-instance";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { ThreadRowLayoutLanes } from "./ThreadRowLayoutLanes";

const SAMPLE_ENVIRONMENT_ID = EnvironmentId.make("thread-rows-sample");
const SAMPLE_NOW = Date.parse("2026-01-02T12:00:00Z");
const HOUR = 3_600_000;
const FALLBACK_PROVIDER_INSTANCE_ID = ProviderInstanceId.make("codex");
const FALLBACK_PROVIDER: ThreadListProvider = {
  instanceId: FALLBACK_PROVIDER_INSTANCE_ID,
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  displayName: "Codex",
  accentColor: undefined,
  iconUrl: undefined,
};
const FALLBACK_PROVIDERS: ReadonlyArray<ThreadListProvider> = [FALLBACK_PROVIDER];

const noop = () => {};
const noopAsync = async () => false;

/** Sample item content for the lane chips and the item-form sheet. */
function useSampleChipContent(): ThreadRowItemContent {
  const gt = useGT();
  const m = useMessages();
  const metrics = useThreadRowMetrics();
  const title = gt({ context: "sample thread title" })`Add dynamic workflows to mobile`;
  return {
    environmentId: SAMPLE_ENVIRONMENT_ID,
    title,
    titleClassName: "text-base font-t3-medium text-foreground",
    project: {
      title: "t3code",
      projectIcon: { kind: "monogram", text: "T3", color: "blue" },
      workspaceRoot: null,
      faviconPath: null,
    },
    branch: "t3/mobile-workflows",
    isWorktree: true,
    issues: [{ displayKey: "#41" }, { displayKey: "#42" }],
    pr: presentThreadPr(
      {
        number: 18642,
        title,
        url: "https://example.com/pull/18642",
        baseRef: "main",
        headRef: "t3/mobile-workflows",
        state: "merged",
      },
      null,
      m,
    ),
    environmentLabel: gt({ context: "sample machine name" })`Studio Mac`,
    environmentMachine: "laptop",
    agents: {
      instance: {
        driverKind: ProviderDriverKind.make("codex"),
        displayName: "Codex",
        showBadge: false,
      },
      iconUrl: null,
      nameLabel: null,
    },
    subagents: 2,
    timeLabel: relativeTime(new Date(SAMPLE_NOW - 3 * HOUR).toISOString(), SAMPLE_NOW, m),
    metrics,
    tone: {
      text: "text-foreground-tertiary",
      icon: "accent-foreground-tertiary",
      mutedIcon: "accent-foreground-muted",
      time: "text-foreground-tertiary",
      providerSurfaceColor: undefined,
    },
  };
}

/** A pictured choice card, used for Row height and for an item's forms. */
function PictureChoice(props: {
  readonly label: string;
  readonly picture: ReactNode;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.selected, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "flex-1 justify-between gap-3 rounded-[22px] border-2 bg-grouped-card p-3 active:opacity-70",
        props.selected ? "border-primary" : "border-transparent",
      )}
    >
      {props.picture}
      <View className="flex-row items-center gap-2 px-0.5">
        {props.selected ? (
          <View className="size-5 items-center justify-center rounded-full bg-primary">
            <SymbolView name="checkmark" size={12} tintColorClassName="accent-primary-foreground" />
          </View>
        ) : (
          <View className="size-5 rounded-full border-[1.5px] border-foreground-tertiary" />
        )}
        <Text
          className={cn(
            "shrink",
            props.selected
              ? "font-t3-bold text-foreground"
              : "font-t3-medium text-foreground-muted",
          )}
        >
          {props.label}
        </Text>
      </View>
    </Pressable>
  );
}

// Lines each sketched thread has: one full, one with only a title, one without a last line.
const SKETCH_ROWS = [
  { key: "full", lines: [true, true, true] },
  { key: "title-only", lines: [false, true, false] },
  { key: "no-last-line", lines: [true, true, false] },
] as const;
const SKETCH_LINES = ["project", "title", "details"] as const;
const SKETCH_LINE_WIDTHS = [40, 80, 60] as const;

function HeightSketch(props: { readonly sameHeight: boolean }) {
  // Fit each thread drops a thread's empty lines; Same height keeps them as blank space.
  return (
    <View className="gap-1 rounded-xl bg-screen p-2">
      {SKETCH_ROWS.map(({ key, lines }) => (
        <View key={key} className="gap-1 rounded-md bg-subtle px-2 py-[7px]">
          {SKETCH_LINES.map((name, line) =>
            lines[line] || props.sameHeight ? (
              <View
                key={name}
                className={cn(
                  "h-1 rounded-sm",
                  lines[line] &&
                    (line === 1 ? "bg-foreground-secondary" : "bg-foreground-tertiary"),
                )}
                style={{ width: `${SKETCH_LINE_WIDTHS[line]}%` }}
              />
            ) : null,
          )}
        </View>
      ))}
    </View>
  );
}

const DEFAULT_SCOPE_ID = "default";
const projectScopeId = (key: string) => `project:${key}`;

export function SettingsThreadRowsRouteScreen({
  route,
}: StaticScreenProps<{ readonly projectKey?: string } | undefined>) {
  const projectKey = route.params?.projectKey ?? null;
  return (
    <ThreadRowsEditor
      key={projectKey === null ? DEFAULT_SCOPE_ID : projectScopeId(projectKey)}
      initialProjectKey={projectKey}
    />
  );
}

function ThreadRowsEditor({ initialProjectKey }: { readonly initialProjectKey: string | null }) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const ready = AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const save = useAtomCommand(saveMobilePreferences);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const { projectGroups } = useSettingsEnvironmentFilter();
  const sampleChipContent = useSampleChipContent();
  const [dragging, setDragging] = useState(false);
  const [formKey, setFormKey] = useState<string | null>(null);
  const [several, setSeveral] = useState<boolean | null>(null);
  const [seed, setSeed] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewNow] = useState(() => Date.now());
  const [selectedProjectKey, setSelectedProjectKey] = useState(initialProjectKey);

  const overrides = AsyncResult.isSuccess(preferences)
    ? preferences.value.threadRowLayoutOverrides
    : undefined;
  const selectedGroup = projectGroups.find((group) => group.key === selectedProjectKey);
  const selectedProject = selectedGroup?.representative;
  const projectOverride = selectedProjectKey === null ? undefined : overrides?.[selectedProjectKey];
  const hasOverride = hasStoredSidebarRowLayout(projectOverride);
  const unavailable = selectedProjectKey !== null && selectedGroup === undefined;
  const canEdit = ready && !unavailable;
  const defaultScope = gt`Default (all projects)`;
  const unavailableLabel = gt`Unavailable project`;
  const scopeStatus = unavailable
    ? unavailableLabel
    : selectedProjectKey === null
      ? gt`Projects without a custom layout use this layout.`
      : hasOverride
        ? gt`Customized`
        : gt`Using default`;
  const scopeGroups = projectGroups
    .filter(
      (group) =>
        !group.archived ||
        hasStoredSidebarRowLayout(overrides?.[group.key]) ||
        group.key === selectedProjectKey,
    )
    .sort(
      (left, right) =>
        Number(right.pinned) - Number(left.pinned) || left.label.localeCompare(right.label, locale),
    );
  const scopeNames = new Map<string, string>();
  for (const [label, groups] of Object.entries(groupBy(scopeGroups, (group) => group.label))) {
    if (groups.length === 1) {
      scopeNames.set(groups[0].key, label);
      continue;
    }
    const byEnvironment = groupBy(groups, (group) =>
      [
        ...new Set(
          group.memberProjectRefs
            .map(({ environmentId }) =>
              savedConnectionsById[environmentId]?.environmentLabel.trim(),
            )
            .filter(Boolean),
        ),
      ]
        .sort()
        .join(", "),
    );
    for (const [environments, matchingGroups] of Object.entries(byEnvironment)) {
      for (const group of matchingGroups) {
        const path =
          environments && matchingGroups.length === 1 ? null : group.representative.workspaceRoot;
        scopeNames.set(group.key, [label, environments, path].filter(Boolean).join(" · "));
      }
    }
  }
  const scopeName =
    selectedProjectKey === null
      ? defaultScope
      : (scopeNames.get(selectedProjectKey) ?? unavailableLabel);
  const scopeRow = (
    <SettingsRow
      disabled={dragging}
      icon="folder"
      label={gt`Project`}
      valuePosition="trailing"
      value={scopeName}
    />
  );
  const connectionList = Object.values(savedConnectionsById);
  const primaryConnection = selectedProject
    ? savedConnectionsById[selectedProject.environmentId]
    : connectionList[0];
  const primaryEnvironmentId =
    selectedProject?.environmentId ?? primaryConnection?.environmentId ?? SAMPLE_ENVIRONMENT_ID;
  const primaryProviders = listEnvironments.providersByEnvironmentId.get(primaryEnvironmentId);
  const previewProviders =
    primaryProviders && primaryProviders.length > 0 ? primaryProviders : FALLBACK_PROVIDERS;
  const previewProviderInstanceId =
    previewProviders[0]?.instanceId ?? FALLBACK_PROVIDER_INSTANCE_ID;
  const localMachine =
    listEnvironments.machineByEnvironmentId.get(primaryEnvironmentId) ?? "server";
  const localLabel =
    primaryConnection?.environmentLabel ?? gt({ context: "sample machine name" })`Workstation`;
  const showsEnvironments = several ?? connectionList.length > 1;
  const remoteLabel = gt({ context: "sample machine name" })`Studio Mac`;

  const samples = previewThreads({
    environmentId: selectedProject?.environmentId ?? SAMPLE_ENVIRONMENT_ID,
    project: selectedProject ?? null,
    providerInstanceId: previewProviderInstanceId,
    resolve: m,
    now: previewNow,
    random: seed === null ? null : seededPreviewRandom(seed),
  });

  const swipes = (ready ? preferences.value.threadSwipes : undefined) ?? DEFAULT_THREAD_SWIPES;
  const swipeLabels = {
    settle: gt({ context: "verb, thread action" })`Settle`,
    pin: gt({ context: "verb, thread action" })`Pin`,
    "copy-thread": gt`Copy thread`,
    "mark-unread": gt`Mark unread`,
    snooze: gt({ context: "verb, thread action" })`Snooze`,
  };
  const swipeRows = [
    { slot: "full", title: gt`Full swipe`, choices: THREAD_SWIPE_ACTIONS },
    {
      slot: "secondary",
      title: gt`Second button`,
      choices: THREAD_SWIPE_ACTIONS.filter((id) => id !== swipes.full),
    },
  ] as const;
  const layout = resolveProjectSidebarRowLayout(
    AsyncResult.isSuccess(preferences) ? (preferences.value.threadRowLayout ?? {}) : {},
    projectOverride,
    MOBILE_DEFAULT_STORED_LAYOUT,
  );
  // The thread list does not track terminals, so the preview leaves them out as the list does.
  const rowLayout = withoutSidebarRowItem(layout, "terminals");
  // Each edit reads the newest saved layout, so quick changes never undo one another.
  const edit = (change: (current: SidebarRowLayout) => SidebarRowLayout) => {
    if (!canEdit) return;
    void save({
      transform: (current) => {
        const currentLayout = resolveProjectSidebarRowLayout(
          current.threadRowLayout ?? {},
          selectedProjectKey === null
            ? undefined
            : current.threadRowLayoutOverrides?.[selectedProjectKey],
          MOBILE_DEFAULT_STORED_LAYOUT,
        );
        const next = change(currentLayout);
        if (selectedProjectKey === null) {
          return { threadRowLayout: storedSidebarRowLayout(next, MOBILE_DEFAULT_STORED_LAYOUT) };
        }
        if (
          JSON.stringify(serializeSidebarRowLayout(next)) ===
          JSON.stringify(serializeSidebarRowLayout(currentLayout))
        )
          return {};
        return {
          threadRowLayoutOverrides: withProjectSidebarRowLayoutOverride(
            current.threadRowLayoutOverrides,
            selectedProjectKey,
            next,
          ),
        };
      },
    });
  };
  const canReset =
    canEdit &&
    (selectedProjectKey === null
      ? !isDefaultSidebarRowLayout(layout, MOBILE_DEFAULT_STORED_LAYOUT)
      : hasOverride);
  const reset = () => {
    if (!canReset) return;
    if (selectedProjectKey === null) {
      void save({ threadRowLayout: {} });
    } else {
      void save({
        transform: (current) => ({
          threadRowLayoutOverrides: withProjectSidebarRowLayoutOverride(
            current.threadRowLayoutOverrides,
            selectedProjectKey,
            null,
          ),
        }),
      });
    }
  };
  const sameHeight = layout.keepLines.length > 0;
  const formItem = formKey ? findSidebarRowToken(layout, formKey) : null;
  const formToken = formItem?.token;
  const setSameHeight = (value: boolean) =>
    edit((current) =>
      setSidebarRowLineKept(setSidebarRowLineKept(current, "middle", value), "bottom", value),
    );

  return (
    <SettingsScreen title={gt`Thread rows`}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        scrollEnabled={!dragging}
      >
        <SettingsSection footer={scopeStatus}>
          {dragging ? (
            scopeRow
          ) : (
            <Menu
              accessibilityLabel={gt`Project scope: ${{ name: scopeName }}`}
              actions={[
                {
                  id: DEFAULT_SCOPE_ID,
                  title: defaultScope,
                  state: selectedProjectKey === null ? "on" : "off",
                },
                ...scopeGroups.map((group) => {
                  const projectName = scopeNames.get(group.key) ?? group.label;
                  const name = group.archived
                    ? gt`${{ name: projectName }} (archived)`
                    : projectName;
                  return {
                    id: projectScopeId(group.key),
                    title: hasStoredSidebarRowLayout(overrides?.[group.key])
                      ? gt`${{ name }} (customized)`
                      : name,
                    state: group.key === selectedProjectKey ? ("on" as const) : ("off" as const),
                  };
                }),
              ]}
              onPressAction={({ nativeEvent: { event } }) => {
                if (dragging) return;
                const next =
                  event === DEFAULT_SCOPE_ID
                    ? null
                    : scopeGroups.find((group) => projectScopeId(group.key) === event)?.key;
                if (next === undefined || next === selectedProjectKey) return;
                setFormKey(null);
                setSelectedId(null);
                setSelectedProjectKey(next);
              }}
            >
              {scopeRow}
            </Menu>
          )}
        </SettingsSection>
        <View className="gap-2">
          <View className="flex-row items-center justify-between gap-2 px-2">
            <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
              {gt({ context: "sample of how thread rows look" })`Preview`}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt({
                context: "make a new random set of sample threads",
              })`Randomize`}
              onPress={() => setSeed(Math.floor(Math.random() * 2 ** 32))}
              className="-my-3 flex-row items-center gap-1 px-2 py-3 active:opacity-60"
            >
              <SymbolView
                name="arrow.clockwise"
                size={13}
                tintColorClassName="accent-primary-text"
              />
              <Text className="text-sm font-t3-medium text-primary-text">
                {gt({ context: "make a new random set of sample threads" })`Randomize`}
              </Text>
            </Pressable>
          </View>
          <View className="flex-row gap-2 px-0.5">
            {([false, true] as const).map((value) => {
              const active = showsEnvironments === value;
              const label = value ? gt`Multiple environments` : gt`One environment`;
              return (
                <Pressable
                  key={String(value)}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ selected: active }}
                  onPress={() => setSeveral(value)}
                  className={cn(
                    "flex-1 items-center rounded-full border px-3 py-1.5 active:opacity-70",
                    active
                      ? "border-primary bg-grouped-card"
                      : "border-transparent bg-grouped-card/60",
                  )}
                >
                  <Text
                    numberOfLines={1}
                    className={cn(
                      "text-xs",
                      active
                        ? "font-t3-bold text-foreground"
                        : "font-t3-medium text-foreground-muted",
                    )}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <SettingsSection>
            <ScrollView
              nestedScrollEnabled
              scrollEnabled={!dragging}
              contentContainerStyle={Platform.OS === "android" ? { paddingVertical: 6 } : undefined}
              style={{ maxHeight: 320 }}
              showsVerticalScrollIndicator
            >
              {samples.map((sample, index) => (
                <ThreadListV2Row
                  key={sample.thread.id}
                  preview
                  thread={sample.thread}
                  variant="card"
                  pinned={sample.pinned}
                  wokeAt={sample.wokeAt}
                  timeLabel={relativeTime(
                    resolveThreadActivityTimestamp(sample.thread) ?? sample.thread.createdAt,
                    previewNow,
                    m,
                  )}
                  snoozePresetMinute={undefined}
                  resolvedSnoozePresets={undefined}
                  project={sample.project}
                  projectIconFallbacks={undefined}
                  providers={previewProviders}
                  providerInstance={resolveThreadProviderInstance(previewProviders, sample.thread)}
                  environmentLabel={
                    showsEnvironments ? (sample.remote ? remoteLabel : localLabel) : null
                  }
                  environmentMachine={showsEnvironments && sample.remote ? "laptop" : localMachine}
                  rowLayout={rowLayout}
                  selected={sample.thread.id === selectedId}
                  showTrailingDivider={index < samples.length - 1}
                  onSelectThread={(selectedThread) =>
                    setSelectedId((current) =>
                      current === selectedThread.id ? null : selectedThread.id,
                    )
                  }
                  onOpenThreadPullRequests={noop}
                  onDeleteThread={noop}
                  onNewThreadOnBranch={noop}
                  onRenameThread={noop}
                  onRegenerateThreadTitle={noop}
                  onSettleThread={noopAsync}
                  onSnoozeThread={noop}
                  onUnsnoozeThread={noop}
                  onUnsettleThread={noop}
                  onArchiveThread={noop}
                  onPinThread={noop}
                  onUnpinThread={noop}
                  onSetThreadAutoSettle={noop}
                  settlementSupported={false}
                  snoozeSupported={false}
                  snoozePresets={undefined}
                  pinningSupported={false}
                  autoSettleOptOutSupported={false}
                  titleRegenerationSupported={false}
                  canOperateThread={false}
                  triageOnly={false}
                  canShareWithGuest={false}
                  canMoveThreads={false}
                  onSwipeableWillOpen={noop}
                  onSwipeableClose={noop}
                />
              ))}
            </ScrollView>
          </SettingsSection>
        </View>
        <SettingsSection
          title={gt({ context: "arrangement of items in a thread row" })`Layout`}
          trailing={
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Add spacer`}
              disabled={!canEdit}
              onPress={() =>
                edit(
                  (current) =>
                    insertSidebarRowSpacer(current, "bottom", Number.POSITIVE_INFINITY).layout,
                )
              }
              className="-my-4 flex-row items-center gap-1 px-2 py-4 active:opacity-60"
              style={{ opacity: canEdit ? 1 : 0.4 }}
            >
              <SymbolView name="plus" size={14} tintColorClassName="accent-primary-text" />
              <Text className="font-t3-medium text-primary-text">
                {gt({ context: "flexible empty space in a layout" })`Spacer`}
              </Text>
            </Pressable>
          }
          footer={gt`Touch and hold an item to drag it to another line, or to Hidden to hide it. Tap the title, Branch or Environment to change how it shows. A thread's status, such as Working or Done, shows in place of its time. With the time hidden, the status stays at the end of the top line.`}
        >
          <ThreadRowLayoutLanes
            layout={layout}
            disabled={!canEdit}
            edit={edit}
            sample={sampleChipContent}
            onDragActiveChange={setDragging}
            onChooseForm={(token) => setFormKey(token.key)}
          />
        </SettingsSection>
        <View className="gap-2">
          <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
            {gt`Row height`}
          </Text>
          <View className="flex-row gap-2.5">
            <PictureChoice
              label={gt`Fit each thread`}
              picture={<HeightSketch sameHeight={false} />}
              selected={!sameHeight}
              disabled={!canEdit}
              onPress={() => setSameHeight(false)}
            />
            <PictureChoice
              label={gt({ context: "every thread row has the same height" })`Same height`}
              picture={<HeightSketch sameHeight />}
              selected={sameHeight}
              disabled={!canEdit}
              onPress={() => setSameHeight(true)}
            />
          </View>
        </View>
        <View className="rounded-full bg-grouped-card">
          <Button
            label={
              selectedProjectKey === null
                ? gt`Reset to default`
                : gt({ context: "thread row layout" })`Use default`
            }
            tone="text"
            fullWidth
            disabled={!canReset || dragging}
            onPress={reset}
          />
        </View>
        {selectedProjectKey === null ? (
          <SettingsSection
            title={gt`Swipe actions`}
            footer={gt`A full swipe runs the first button. Snooze opens a time picker.`}
          >
            {swipeRows.map(({ slot, title, choices }) => (
              <Menu
                key={slot}
                title={title}
                actions={choices.map((id) => ({
                  id,
                  title: swipeLabels[id],
                  state: id === swipes[slot] ? ("on" as const) : ("off" as const),
                }))}
                onPressAction={({ nativeEvent }) => {
                  const id = nativeEvent.event;
                  void save({
                    transform: (current) => ({
                      threadSwipes: changeThreadSwipe(
                        current.threadSwipes ?? DEFAULT_THREAD_SWIPES,
                        slot,
                        id,
                      ),
                    }),
                  });
                }}
              >
                <SettingsRow
                  disabled={!ready}
                  icon={slot === "full" ? "arrow.left" : "ellipsis"}
                  label={title}
                  valuePosition="trailing"
                  value={swipeLabels[swipes[slot]]}
                />
              </Menu>
            ))}
            {!hasDefaultThreadSwipes(swipes) ? (
              <Button
                label={gt`Reset swipe actions`}
                tone="text"
                fullWidth
                onPress={() => void save({ threadSwipes: DEFAULT_THREAD_SWIPES })}
              />
            ) : null}
          </SettingsSection>
        ) : null}
      </ScreenScrollView>
      {canEdit && formToken?.form ? (
        <ItemFormSheet
          token={formToken}
          form={formToken.form}
          content={sampleChipContent}
          disabled={!canEdit}
          onChoose={(form) =>
            edit((current) => setSidebarRowTokenForm(current, formToken.key, form))
          }
          onHide={
            // Every row needs its title, so it cannot be hidden.
            formItem?.line === "hidden" || formToken.id === "title"
              ? null
              : () => {
                  edit((current) =>
                    moveSidebarRowToken(current, formToken.key, "hidden", Number.POSITIVE_INFINITY),
                  );
                  setFormKey(null);
                }
          }
          onClose={() => setFormKey(null)}
        />
      ) : null}
    </SettingsScreen>
  );
}

// Icon only comes first, as it is the reason to open the sheet.
const FORM_ORDER: ReadonlyArray<SidebarRowItemForm> = ["compact", "wide", "truncate", "wrap"];

/** Icon only keeps a name, such as a computer's, off the thread list; Title can wrap or not. */
function ItemFormSheet(props: {
  readonly token: SidebarRowToken;
  readonly form: SidebarRowItemForm;
  readonly content: ThreadRowItemContent;
  readonly disabled: boolean;
  readonly onChoose: (form: SidebarRowItemForm) => void;
  /** Null when the item is already hidden. */
  readonly onHide: (() => void) | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const forms = FORM_ORDER.filter((form) => sidebarRowItemForms(props.token.id).includes(form));
  const formLabel = (form: SidebarRowItemForm) => {
    switch (form) {
      case "compact":
        return gt`Icon only`;
      case "wide":
        return gt`Icon and name`;
      case "truncate":
        return gt({ context: "thread title stays on one line" })`One line`;
      case "wrap":
        return gt({ context: "thread title may wrap" })`Wrap to two lines`;
    }
  };
  const name = m(
    SIDEBAR_ROW_ITEMS.find((item) => item.id === props.token.id)?.label ??
      SIDEBAR_ROW_ITEMS[0].label,
  );
  return (
    <Sheet title={gt`Show ${{ item: name }} as`} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-4 px-5 pt-2 pb-8"
      >
        <View className="flex-row gap-2.5">
          {forms.map((form) => (
            <PictureChoice
              key={form}
              label={formLabel(form)}
              picture={
                <View className="h-16 items-center justify-center overflow-hidden rounded-xl bg-screen px-3">
                  <View
                    className={cn(
                      "max-w-full flex-row items-center",
                      props.token.id === "title" && "w-full",
                    )}
                  >
                    {props.token.id === "title" ? (
                      <View className="flex-1">
                        {threadRowItemNode({ ...props.token, form }, props.content)}
                      </View>
                    ) : (
                      threadRowItemNode({ ...props.token, form }, props.content)
                    )}
                  </View>
                </View>
              }
              selected={props.form === form}
              disabled={props.disabled}
              onPress={() => props.onChoose(form)}
            />
          ))}
        </View>
        {props.onHide ? (
          <View className="rounded-full bg-grouped-card">
            <Button
              label={gt`Hide ${{ item: name }}`}
              tone="text"
              fullWidth
              disabled={props.disabled}
              onPress={props.onHide}
            />
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
