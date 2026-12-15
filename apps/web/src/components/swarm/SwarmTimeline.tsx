import {
  AuthOrchestrationReadScope,
  isSwarmArtifactPath,
  type AssetResource,
  type EnvironmentId,
  type SwarmSnapshot,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg, T, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { useClientSettings } from "~/hooks/useSettings";
import { observeResize } from "~/lib/observeResize";
import { useEnvironmentScope } from "~/state/session";
import { formatFullTimestamp } from "~/timestampFormat";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const PAGE_SIZE = 20;

export function SwarmTimeline({
  environmentId,
  snapshot,
  visible,
}: {
  environmentId: EnvironmentId;
  snapshot: SwarmSnapshot;
  visible: boolean;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const [layoutVisible, setLayoutVisible] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 宿主可通过隐藏祖先元素切换面板，需按实际布局订阅资产。
  useEffect(() => {
    const node = details.current;
    if (!expanded || !visible || !node) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      setLayoutVisible(rect.width > 0 || rect.height > 0);
    };
    measure();
    const stop = observeResize(node, measure);
    return () => {
      stop();
      setLayoutVisible(false);
    };
  }, [expanded, visible]);
  const [page, setPage] = useState(0);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { timeline } = snapshot.overview;
  const pages = Math.ceil(timeline.length / PAGE_SIZE);
  const currentPage = Math.max(0, Math.min(page, pages - 1));
  const members = new Map(snapshot.members.map((member) => [member.name, member.childThreadId]));
  const start = currentPage * PAGE_SIZE;
  return (
    <details ref={details} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium">
        <T>Timeline</T>
      </summary>
      {expanded && visible && layoutVisible ? (
        <>
          <ul className="mt-2 divide-y divide-border">
            {timeline.slice(start, start + PAGE_SIZE).map((entry, index) => {
              const at = DateTime.formatIso(entry.at);
              const valid = isSwarmArtifactPath(entry.path, entry.kind);
              const threadId =
                (entry.memberName === undefined ? null : members.get(entry.memberName)) ??
                snapshot.swarm.parentThreadId;
              return (
                <li
                  key={JSON.stringify([start + index, at, entry.kind, entry.path])}
                  className="py-2 text-xs"
                >
                  <time dateTime={at} className="text-muted-foreground">
                    {formatFullTimestamp(at, timestampFormat)}
                  </time>
                  {entry.caption ? <p className="wrap-anywhere">{entry.caption}</p> : null}
                  {entry.kind === "note" ? null : canRead && valid ? (
                    <TimelineAsset
                      key={threadId}
                      environmentId={environmentId}
                      caption={entry.caption}
                      resource={{
                        _tag: "media-file",
                        threadId,
                        path: entry.path,
                        ...(entry.kind === "artifact" ? { disposition: "attachment" } : {}),
                      }}
                    />
                  ) : (
                    <TimelinePath path={entry.path} />
                  )}
                </li>
              );
            })}
          </ul>
          {pages > 1 ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={currentPage === 0}
                onClick={() => setPage(currentPage - 1)}
              >
                <T>Previous</T>
              </Button>
              <span className="text-xs tabular-nums">{gt`Page ${{ current: currentPage + 1 }} of ${{ total: pages }}`}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={currentPage + 1 === pages}
                onClick={() => setPage(currentPage + 1)}
              >
                <T>Next</T>
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </details>
  );
}

function TimelinePath({ path }: { path: string }) {
  return (
    <SharedTooltipTrigger
      render={<p className="truncate font-mono text-muted-foreground" />}
      label={path}
    >
      {path}
    </SharedTooltipTrigger>
  );
}

function TimelineAsset({
  environmentId,
  resource,
  caption,
}: {
  environmentId: EnvironmentId;
  resource: Extract<AssetResource, { _tag: "media-file" }>;
  caption: string | undefined;
}) {
  const state = useAssetUrlState(environmentId, resource);
  if (state._tag !== "Success") return <TimelinePath path={resource.path} />;
  return <TimelineAssetLink key={state.url} resource={resource} caption={caption} asset={state} />;
}

function TimelineAssetLink({
  resource,
  caption,
  asset,
}: {
  resource: Extract<AssetResource, { _tag: "media-file" }>;
  caption: string | undefined;
  asset: Extract<ReturnType<typeof useAssetUrlState>, { _tag: "Success" }>;
}) {
  const m = useMessages();
  const [failed, setFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [retry, setRetry] = useState(false);
  const probe = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- 链接以 URL 为键，卸载时取消未完成的文件探测。
  useEffect(() => () => probe.current?.abort(), []);
  const name = resource.path.split(/[\\/]/u).at(-1) || resource.path;

  if (failed) return <TimelinePath path={resource.path} />;
  if (resource.disposition === "attachment") {
    return (
      <>
        <a
          className="text-primary underline wrap-anywhere"
          href={asset.url}
          download={name}
          aria-busy={checking}
          onClick={async (event) => {
            event.preventDefault();
            if (probe.current) return;
            const controller = new AbortController();
            probe.current = controller;
            setChecking(true);
            setRetry(false);
            const response = await fetch(asset.url, {
              method: "HEAD",
              credentials: "omit",
              signal: controller.signal,
            }).catch((error: unknown) =>
              error instanceof Error && error.name === "AbortError" ? null : undefined,
            );
            probe.current = null;
            if (controller.signal.aborted) return;
            setChecking(false);
            if (response === null) return;
            if (response?.ok) {
              const download = document.createElement("a");
              download.href = asset.url;
              download.download = name;
              download.click();
            } else if (response?.status === 404 || response?.status === 410) {
              setFailed(true);
            } else {
              setRetry(true);
            }
          }}
        >
          {name}
        </a>
        {retry ? (
          <p role="status">
            <T>Could not reach the file. Click again to retry.</T>
          </p>
        ) : null}
      </>
    );
  }
  return (
    <a className="mt-1 block w-fit" href={asset.url} target="_blank" rel="noopener noreferrer">
      <img
        src={asset.url}
        alt={caption || m(msg("Swarm screenshot"))}
        loading="lazy"
        width={asset.imageDimensions?.width}
        height={asset.imageDimensions?.height}
        className="h-auto max-h-56 max-w-full rounded-md object-contain"
        onError={() => setFailed(true)}
      />
    </a>
  );
}
