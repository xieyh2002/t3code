import { foldSearchText } from "@t3tools/shared/path";
import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useEnvironments } from "../../state/environments";
import { textDirection } from "../../textDirection";
import { ProjectFavicon } from "../ProjectFavicon";
import { useVirtualizedCombobox, VirtualizedComboboxList } from "../VirtualizedComboboxList";
import { Badge } from "../ui/badge";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import {
  Select,
  SelectButton,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import {
  hasStoredSidebarRowLayout,
  type StoredSidebarRowLayoutOverrides,
} from "../sidebar/sidebarRowLayout";
import { countProjectDisplayNames, settingsScopeProjectMachines } from "./settingsScopeAxis";

const DEFAULT_SCOPE = "default";
const projectValue = (key: string) => `project:${key}`;

type ProjectOption = {
  group: SidebarProjectSnapshot;
  location: string;
  customized: boolean;
  searchText: string;
};

function ProjectScopeLabel(props: {
  group: SidebarProjectSnapshot | null;
  name: string;
  defer: boolean;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {props.group && (
        <ProjectFavicon project={props.group} className="size-3.5 shrink-0" defer={props.defer} />
      )}
      <span className="min-w-0 truncate" dir={textDirection(props.name)}>
        {props.name}
      </span>
    </span>
  );
}

function ProjectScopeOption({ option, defer }: { option: ProjectOption; defer: boolean }) {
  const { group, location, customized } = option;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="min-w-0 flex-1">
        <ProjectScopeLabel group={group} name={group.displayName} defer={defer} />
        {location && (
          <span className="block truncate text-xs text-muted-foreground">{location}</span>
        )}
      </span>
      {group.archived && (
        <span className="shrink-0 text-xs text-muted-foreground">
          <T context="project state">Archived</T>
        </span>
      )}
      {customized && (
        <Badge size="sm" variant="secondary">
          <T>Customized</T>
        </Badge>
      )}
    </span>
  );
}

export function SidebarRowLayoutScope(props: {
  groups: readonly SidebarProjectSnapshot[];
  overrides: StoredSidebarRowLayoutOverrides;
  selectedProject: SidebarProjectSnapshot | null;
  selectedProjectKey: string | null;
  onChange: (projectKey: string | null) => void;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const { groups, overrides, selectedProject, selectedProjectKey, onChange } = props;
  const eligibleGroups = groups
    .filter(
      (group) =>
        !group.archived ||
        hasStoredSidebarRowLayout(overrides[group.projectKey]) ||
        group.projectKey === selectedProjectKey,
    )
    .toSorted((a, b) => Number(b.pinned) - Number(a.pinned));
  if (eligibleGroups.length === 0 && selectedProjectKey === null) return null;

  const nameCounts = countProjectDisplayNames(eligibleGroups);
  const nameEnvironmentCounts = new Map<string, number>();
  const projects = eligibleGroups.map((group) => {
    const machines = settingsScopeProjectMachines(group, environments, true).join(", ");
    const nameEnvironmentKey = `${group.displayName}\0${machines}`;
    nameEnvironmentCounts.set(
      nameEnvironmentKey,
      (nameEnvironmentCounts.get(nameEnvironmentKey) ?? 0) + 1,
    );
    return { group, machines, nameEnvironmentKey };
  });
  const options = new Map(
    projects.map(({ group, machines, nameEnvironmentKey }): [string, ProjectOption] => {
      const sameName = (nameCounts.get(group.displayName) ?? 0) > 1;
      const sameEnvironment = (nameEnvironmentCounts.get(nameEnvironmentKey) ?? 0) > 1;
      const location = sameName
        ? sameEnvironment
          ? `${machines} · ${group.workspaceRoot}`
          : machines
        : "";
      return [
        projectValue(group.projectKey),
        {
          group,
          location,
          customized: hasStoredSidebarRowLayout(overrides[group.projectKey]),
          searchText: foldSearchText(
            [
              group.displayName,
              machines,
              ...group.memberProjects.map((member) => member.workspaceRoot),
            ].join(" "),
          ),
        },
      ];
    }),
  );
  const defaultLabel = gt`Default (all projects)`;
  const name =
    selectedProject?.displayName ??
    (selectedProjectKey === null
      ? defaultLabel
      : gt({ context: "sidebar row layout scope" })`Unavailable project`);
  const value = selectedProjectKey === null ? DEFAULT_SCOPE : projectValue(selectedProjectKey);
  const values = [DEFAULT_SCOPE, ...options.keys()];
  const searchable = eligibleGroups.length > 6;
  const label = <ProjectScopeLabel group={selectedProject} name={name} defer={searchable} />;
  const ariaLabel = gt`Project scope: ${{ name }}`;
  const choose = (next: string | null) => {
    if (next === DEFAULT_SCOPE) onChange(null);
    else if (next !== null) {
      const option = options.get(next);
      if (option) onChange(option.group.projectKey);
    }
  };
  const optionLabel = (option: ProjectOption) => {
    const name = [
      option.group.displayName,
      option.location,
      option.group.archived ? gt({ context: "project state" })`Archived` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return option.customized ? gt`${{ name }} (customized)` : name;
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <div className="flex min-w-0 max-w-full items-center gap-2">
        <span className="shrink-0 text-xs text-muted-foreground">
          <T>Project</T>
        </span>
        <div className="min-w-36 max-w-72 flex-1">
          {searchable ? (
            <SearchableProjectScope
              ariaLabel={ariaLabel}
              label={label}
              defaultLabel={defaultLabel}
              value={value}
              values={values}
              options={options}
              onChange={choose}
              optionLabel={optionLabel}
            />
          ) : (
            <Select value={value} onValueChange={choose}>
              <SelectTrigger size="sm" aria-label={ariaLabel}>
                <SelectValue>{label}</SelectValue>
              </SelectTrigger>
              <SelectPopup
                align="start"
                alignItemWithTrigger={false}
                className="max-w-[min(20rem,var(--available-width))]"
              >
                <SelectItem value={DEFAULT_SCOPE}>{defaultLabel}</SelectItem>
                {options.size > 0 && <SelectSeparator />}
                {Array.from(options, ([value, option]) => (
                  <SelectItem
                    key={value}
                    value={value}
                    label={option.group.displayName}
                    aria-label={optionLabel(option)}
                  >
                    <ProjectScopeOption option={option} defer={false} />
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
        </div>
      </div>
      <span aria-live="polite" className="text-xs text-muted-foreground">
        {selectedProjectKey === null ? (
          <T>Projects without a custom layout use this layout.</T>
        ) : selectedProject !== null ? (
          hasStoredSidebarRowLayout(overrides[selectedProjectKey]) ? (
            <T>Customized</T>
          ) : (
            <T>Using default</T>
          )
        ) : null}
      </span>
    </div>
  );
}

function SearchableProjectScope(props: {
  ariaLabel: string;
  label: ReactNode;
  defaultLabel: string;
  value: string;
  values: readonly string[];
  options: ReadonlyMap<string, ProjectOption>;
  onChange: (next: string | null) => void;
  optionLabel: (option: ProjectOption) => string;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const combobox = useVirtualizedCombobox();
  const needle = foldSearchText(query.trim());
  const filteredValues = needle
    ? props.values.filter((value) => {
        const searchText =
          value === DEFAULT_SCOPE
            ? foldSearchText(props.defaultLabel)
            : (props.options.get(value)?.searchText ?? "");
        return searchText.includes(needle);
      })
    : props.values;
  const showSeparator = filteredValues[0] === DEFAULT_SCOPE && filteredValues.length > 1;
  const initialSelectedIndex = props.values.indexOf(props.value);
  return (
    <Combobox
      items={props.values}
      filteredItems={filteredValues}
      filter={null}
      autoHighlight
      virtualized
      open={open}
      value={initialSelectedIndex >= 0 ? props.value : null}
      itemToStringLabel={(value) =>
        props.options.get(value)?.group.displayName ?? props.defaultLabel
      }
      onItemHighlighted={(value, details) => combobox.onItemHighlighted(open, value, details)}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setQuery("");
          combobox.clearHighlight();
        }
      }}
      onValueChange={props.onChange}
    >
      <ComboboxTrigger aria-label={props.ariaLabel} render={<SelectButton size="sm" />}>
        {props.label}
      </ComboboxTrigger>
      <ComboboxPopup align="start" className="w-80">
        <ComboboxSearchInput
          placeholder={gt`Search projects`}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ComboboxEmpty>
          <T context="sidebar row layout scope">No matches found.</T>
        </ComboboxEmpty>
        <VirtualizedComboboxList
          items={filteredValues}
          controller={combobox}
          getItemType={(_value, index) => (showSeparator && index === 1 ? "after-default" : "row")}
          extraData={props.options}
          initialSelectedIndex={initialSelectedIndex}
          searchQuery={query}
          renderItem={(value, index) => {
            const option = props.options.get(value);
            return (
              <>
                {showSeparator && index === 1 && (
                  <div aria-hidden="true" className="mx-2 my-1 h-px bg-border" />
                )}
                <ComboboxItem
                  index={index}
                  value={value}
                  aria-label={option ? props.optionLabel(option) : undefined}
                  aria-posinset={index + 1}
                  aria-setsize={filteredValues.length}
                >
                  {option ? <ProjectScopeOption option={option} defer /> : props.defaultLabel}
                </ComboboxItem>
              </>
            );
          }}
        />
      </ComboboxPopup>
    </Combobox>
  );
}
