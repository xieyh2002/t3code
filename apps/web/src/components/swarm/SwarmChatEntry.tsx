import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef, SwarmId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { useContext, useLayoutEffect, useRef, useState } from "react";

import { selectActiveRightPanel, useRightPanelStore } from "~/rightPanelStore";
import { Button } from "../ui/button";
import { statusCopy } from "./copy";
import { openSwarm } from "./entry";
import { useFreshSwarmSnapshot, useSwarmOnline } from "./hooks";
import { snapshotToken, swarmEntrySummary, swarmLive } from "./state";
import { SwarmIcon } from "./SwarmIcons";
import { swarmViewKey } from "./viewState";

const footerPresence = Atom.family((_key: string) =>
  Atom.make<{
    readonly generation: symbol;
    readonly visibility: "pending" | "visible" | "offscreen";
  } | null>(null).pipe(Atom.setIdleTTL(0)),
);

type EntryProps = {
  threadRef: ScopedThreadRef;
  swarmId: SwarmId;
  placement: "footer" | "bar";
};

export default function SwarmChatEntry({ threadRef, swarmId, placement }: EntryProps) {
  const live = swarmLive(threadRef, swarmId);
  const online = useSwarmOnline(threadRef.environmentId);
  const token = useAtomValue(live, snapshotToken);
  const fresh = useFreshSwarmSnapshot(online, token);
  const swarm = useAtomValue(swarmEntrySummary(threadRef, swarmId));
  if (!fresh || swarm === null) return null;
  const viewKey = swarmViewKey(threadRef, swarmId);
  const props = { threadRef, swarm, viewKey };
  return placement === "footer" ? (
    <FooterEntry key={viewKey} {...props} />
  ) : (
    <ComposerEntry key={viewKey} {...props} />
  );
}

type ButtonProps = {
  threadRef: ScopedThreadRef;
  swarm: NonNullable<Atom.Type<ReturnType<typeof swarmEntrySummary>>>;
  viewKey: string;
};

function FooterEntry({ threadRef, swarm, viewKey }: ButtonProps) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const button = useRef<HTMLButtonElement>(null);
  const presence = footerPresence(viewKey);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observe the committed timeline button and discard its visibility when it leaves the list
  useLayoutEffect(() => {
    const node = button.current;
    if (!node) return;
    const generation = Symbol();
    const release = registry.mount(presence);
    registry.set(presence, { generation, visibility: "pending" });
    const stop = observeFooter(node, (visible) => {
      const current = registry.get(presence);
      const visibility = visible ? "visible" : "offscreen";
      if (current?.generation === generation && current.visibility !== visibility) {
        registry.set(presence, { generation, visibility });
      }
    });
    return () => {
      stop?.();
      if (registry.get(presence)?.generation === generation) registry.set(presence, null);
      release();
    };
  }, [presence, registry]);

  const { title, total, working } = swarm;
  return (
    <div className="chat-content-lane py-1">
      <div className="mx-auto max-w-(--chat-content-max-width)">
        <Button
          ref={button}
          variant="outline"
          size="sm"
          className="max-w-full min-w-0"
          aria-label={gt`Open the Swarm UI · ${{ title }} · Working ${{ working }} / ${{ total }}`}
          onClick={() => openSwarm(threadRef)}
        >
          <SwarmIcon />
          <span>{gt`Open the Swarm UI`}</span>
          <span aria-hidden>·</span>
          <span className="min-w-0 truncate">{title}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0 tabular-nums">{gt`Working ${{ working }} / ${{ total }}`}</span>
        </Button>
      </div>
    </div>
  );
}

function ComposerEntry({ threadRef, swarm, viewKey }: ButtonProps) {
  const gt = useGT();
  const m = useMessages();
  const active = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, threadRef) === "swarm",
  );
  const footer = useAtomValue(footerPresence(viewKey));
  const [committed, setCommitted] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wait for the timeline's commit to register a footer before treating it as absent
  useLayoutEffect(() => {
    let disposed = false;
    queueMicrotask(() => {
      if (!disposed) setCommitted(true);
    });
    return () => {
      disposed = true;
    };
  }, []);
  if (!committed || active || (footer !== null && footer.visibility !== "offscreen")) return null;

  const { title, status, total, working } = swarm;
  const summary =
    status === "active" && working > 0
      ? gt`Working ${{ working }} / ${{ total }}`
      : m(statusCopy[status]);
  return (
    <div
      data-composer-banner-surface="attached"
      data-swarm-entry-bar
      className="w-fit max-w-full pb-1"
    >
      <Button
        variant="outline"
        size="sm-pill"
        className="max-w-full min-w-0"
        aria-label={gt`Open the Swarm UI · ${{ title }} · ${{ summary }}`}
        onClick={() => openSwarm(threadRef)}
      >
        <SwarmIcon />
        <span className="min-w-0 truncate">{title}</span>
        <span aria-hidden>·</span>
        <span className="shrink-0 tabular-nums">{summary}</span>
        <span aria-hidden>·</span>
        <span>{gt({ context: "verb, opens the Swarm panel" })`Open`}</span>
      </Button>
    </div>
  );
}

const composerSelector = "[data-chat-composer-overlay]";

function observeFooter(node: HTMLElement, publish: (visible: boolean) => void) {
  const view = node.ownerDocument.defaultView;
  if (!view?.IntersectionObserver) return;
  const clippers: { node: HTMLElement; x: boolean; y: boolean }[] = [];
  let composer: HTMLElement | null = null;
  for (let parent = node.parentElement; parent !== null; parent = parent.parentElement) {
    const { overflowX, overflowY } = view.getComputedStyle(parent);
    if (overflowX !== "visible" || overflowY !== "visible") {
      clippers.push({ node: parent, x: overflowX !== "visible", y: overflowY !== "visible" });
    }
    composer ??= parent.querySelector<HTMLElement>(composerSelector);
  }
  let disposed = false;
  function measure() {
    if (disposed || !view || !node.isConnected) return;
    const bounds = node.getBoundingClientRect();
    let left = Math.max(0, bounds.left);
    let top = Math.max(0, bounds.top);
    let right = Math.min(view.innerWidth, bounds.right);
    let bottom = Math.min(view.innerHeight, bounds.bottom);
    for (const clip of clippers) {
      const rect = clip.node.getBoundingClientRect();
      if (clip.x) {
        const edge = rect.left + clip.node.clientLeft;
        left = Math.max(left, edge);
        right = Math.min(right, edge + clip.node.clientWidth);
      }
      if (clip.y) {
        const edge = rect.top + clip.node.clientTop;
        top = Math.max(top, edge);
        bottom = Math.min(bottom, edge + clip.node.clientHeight);
      }
    }
    if (composer !== null) {
      const overlay = composer.getBoundingClientRect();
      if (overlay.height > 0 && overlay.left < right && overlay.right > left) {
        const pillHeight =
          composer.querySelector<HTMLElement>("[data-swarm-entry-bar]")?.offsetHeight ?? 0;
        bottom = Math.min(bottom, overlay.top + pillHeight);
      }
    }
    publish(right > left && bottom > top);
  }

  const observer = new view.IntersectionObserver(measure);
  observer.observe(node);
  const resize = view.ResizeObserver ? new view.ResizeObserver(measure) : null;
  resize?.observe(node);
  if (composer) resize?.observe(composer);
  for (const clip of clippers) resize?.observe(clip.node);
  node.ownerDocument.addEventListener("scroll", measure, { capture: true, passive: true });
  view.addEventListener("resize", measure);
  return () => {
    disposed = true;
    observer.disconnect();
    resize?.disconnect();
    node.ownerDocument.removeEventListener("scroll", measure, true);
    view.removeEventListener("resize", measure);
  };
}
