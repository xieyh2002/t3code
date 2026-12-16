import type { BotDetail, BotListEntry, BotMemoryFile, EnvironmentId } from "@t3tools/contracts";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { T, useGT, useMessages } from "gt-react";
import { lazy, Suspense, useId } from "react";
import { cn } from "~/lib/utils";
import { tabCopy } from "./copy";
import { botTabs, type BotTab, type BotWorkbench, useBotDrafts } from "./state";

const Config = lazy(() => import("./BotConfigTab"));
const Memory = lazy(() => import("./BotMemoryTab"));
const Runs = lazy(() => import("./BotRunsTab"));
export function BotWorkbenchTabs({
  environmentId,
  detail,
  entries,
  projects,
  tab,
  file,
  workbench,
  onTab,
  onDelete,
  onApproval,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  entries: readonly BotListEntry[];
  projects: readonly EnvironmentProject[];
  tab: BotTab;
  file: BotMemoryFile;
  workbench: BotWorkbench;
  onTab: (tab: BotTab, file?: BotMemoryFile) => void;
  onDelete: () => void;
  onApproval: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const prefix = useId();
  const { bot } = detail;
  const drafts = useBotDrafts(workbench);
  const dirtyFiles = Object.keys(drafts.state.memory);
  const dirtyConfig = Object.keys(drafts.state.config).length > 0;
  return (
    <>
      <div className="shrink-0 border-b px-3 @min-[760px]/bots:px-4">
        <div
          role="tablist"
          aria-label={gt`Bot details`}
          className="flex min-w-0 flex-wrap gap-x-2"
          onKeyDown={(event) => {
            const tabs = [...event.currentTarget.querySelectorAll("button")];
            const index = tabs.findIndex((node) => node === event.target);
            const end = tabs.length - 1;
            const next =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? end
                  : event.key === "ArrowRight"
                    ? (index + 1) % tabs.length
                    : event.key === "ArrowLeft"
                      ? (index + end) % tabs.length
                      : null;
            if (next === null) return;
            event.preventDefault();
            tabs[next]?.focus();
          }}
        >
          {botTabs.map((key) => (
            <button
              type="button"
              role="tab"
              key={key}
              id={prefix + "-tab-" + key}
              aria-controls={prefix + "-panel-" + key}
              aria-selected={tab === key}
              tabIndex={tab === key ? 0 : -1}
              aria-label={m(tabCopy[key].title)}
              className={cn(
                "min-h-9 rounded-t-sm border-b-2 px-1 text-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:min-h-11",
                tab === key
                  ? "border-primary font-medium"
                  : "border-transparent text-muted-foreground",
              )}
              onClick={() => onTab(key, key === "memory" ? file : undefined)}
            >
              <span className="@min-[520px]/bots:hidden">{m(tabCopy[key].short)}</span>
              <span className="hidden @min-[520px]/bots:inline">{m(tabCopy[key].title)}</span>
              {((key === "memory" && dirtyFiles.length > 0) ||
                (key === "config" && dirtyConfig)) && (
                <span
                  aria-label={gt`Unsaved`}
                  className="ms-1 inline-block size-1.5 rounded-full bg-current"
                />
              )}
            </button>
          ))}
        </div>
      </div>
      {botTabs.map((key) => (
        <section
          role="tabpanel"
          key={key}
          id={prefix + "-panel-" + key}
          aria-labelledby={prefix + "-tab-" + key}
          hidden={tab !== key}
          tabIndex={0}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {tab === key && (
            <Suspense
              fallback={
                <p role="status" className="p-4">
                  <T>Loading Bot details…</T>
                </p>
              }
            >
              {key === "config" ? (
                <Config
                  environmentId={environmentId}
                  detail={detail}
                  entries={entries}
                  projects={projects}
                  workbench={workbench}
                  onDelete={onDelete}
                  onApproval={onApproval}
                />
              ) : key === "memory" ? (
                <Memory
                  environmentId={environmentId}
                  bot={bot}
                  file={file}
                  workbench={workbench}
                  onFile={(next) => onTab("memory", next)}
                />
              ) : (
                <Runs
                  environmentId={environmentId}
                  bot={bot}
                  entries={entries}
                  workbench={workbench}
                />
              )}
            </Suspense>
          )}
        </section>
      ))}
    </>
  );
}
