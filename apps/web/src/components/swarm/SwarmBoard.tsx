import { useAtomValue } from "@effect/atom-react";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import type {
  ScopedThreadRef,
  SwarmMessage,
  SwarmMessageKind,
  SwarmSnapshot,
} from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import * as DateTime from "effect/DateTime";
import { msg, T, useGT, useMessages } from "gt-react";
import { BotIcon, FilterIcon, SendIcon, UserIcon, XIcon } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent } from "react";

import { useClientSettings } from "~/hooks/useSettings";
import { useLegendListRef } from "~/hooks/useLegendListRef";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatFullTimestamp, formatShortTimestamp } from "~/timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Textarea } from "../ui/textarea";
import { failureMessage, memberIndex, messageSender } from "./copy";
import { useSwarmWriteGuard, useSwarmOperationLock } from "./hooks";
import { mentionAtCaret, mentionChoices, messageSegments, parseMentions } from "./mentions";
import { CoordinatorBeeIcon, MemberBeeIcon } from "./SwarmIcons";
import { swarmMessages, swarmPost } from "./state";
import { readBoardPosition, swarmViewKey, useViewActions, useSwarmViewState } from "./viewState";

const kinds = {
  brief: msg("Brief"),
  chat: msg("Chat"),
  status: msg("Status"),
  system: msg("System"),
} satisfies Record<SwarmMessageKind, string>;
const specialSenders = {
  coordinator: msg("Coordinator"),
  user: msg("User"),
  system: kinds.system,
};
const keyExtractor = (message: SwarmMessage) => message.id;

type Sender = ReturnType<typeof messageSender>;

function senderKey(message: SwarmMessage, sender: Sender) {
  if (message.memberId !== null) return `member:${message.memberId}`;
  if (sender.kind !== "member") return sender.kind;
  return sender.member ? `member:${sender.member.id}` : null;
}

function MessageAvatar({ sender }: { sender: Sender }) {
  const style = "size-6 shrink-0";
  switch (sender.kind) {
    case "coordinator":
      return <CoordinatorBeeIcon size="md" />;
    case "user":
      return <UserIcon className={style} aria-hidden />;
    case "system":
      return <BotIcon className={style} aria-hidden />;
    case "member":
      return sender.member ? (
        <MemberBeeIcon size="md" name={sender.member.name} preset={sender.member.preset} />
      ) : null;
  }
}

function MessageRow({ message, sender }: { message: SwarmMessage; sender: Sender }) {
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const date = DateTime.formatIso(message.createdAt);
  const senderName =
    sender.kind === "member"
      ? (sender.member?.name ?? sender.name)
      : m(specialSenders[sender.kind]);

  return (
    <article
      className={
        sender.kind === "system"
          ? "border-b border-border bg-muted/35 px-3 py-2"
          : "border-b border-border px-3 py-2"
      }
    >
      <div className="grid min-w-0 grid-cols-[24px_minmax(0,1fr)] items-start gap-2">
        <MessageAvatar sender={sender} />
        <div className="col-start-2 min-w-0">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-2 gap-y-1 text-xs">
            <p className="min-w-0 basis-full font-medium wrap-anywhere @min-[520px]:basis-auto">
              {sender.kind === "user" || sender.kind === "system" ? senderName : `@${senderName}`}
              {message.mentions.length
                ? ` → ${message.mentions.map((name) => `@${name}`).join(", ")}`
                : null}
            </p>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <SharedTooltipTrigger
                render={
                  <time
                    tabIndex={0}
                    className="text-muted-foreground tabular-nums"
                    dateTime={date}
                  />
                }
                label={formatFullTimestamp(date, timestampFormat)}
              >
                #{message.seq} · {formatShortTimestamp(date, timestampFormat)}
              </SharedTooltipTrigger>
              <Badge size="sm" variant="secondary">
                {m(kinds[message.kind])}
              </Badge>
              {message.autoMirrored ? (
                <Badge size="sm" variant="outline">
                  <T>Auto-mirrored</T>
                </Badge>
              ) : null}
            </div>
          </div>
          <div dir="auto" className="mt-1 whitespace-pre-wrap text-sm wrap-anywhere">
            {messageSegments(message.body, message.mentions).map((segment) =>
              segment.mention ? (
                <mark key={segment.offset} className="rounded-sm bg-info/15 text-info-foreground">
                  {segment.text}
                </mark>
              ) : (
                <span key={segment.offset}>{segment.text}</span>
              ),
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

type BoardFilters = {
  sender?: string;
  kind?: SwarmMessageKind | "";
  mirrored?: boolean;
  boardQuery?: string;
};
const clearFilters = {
  sender: "",
  kind: "",
  mirrored: false,
  boardQuery: "",
} satisfies BoardFilters;

export function SwarmBoard({
  threadRef,
  snapshot,
  online,
  replayThrough,
  shown,
}: {
  threadRef: ScopedThreadRef;
  snapshot: SwarmSnapshot;
  online: boolean;
  replayThrough: number;
  shown: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const members = snapshot.members;
  const messages = useAtomValue(swarmMessages(threadRef, snapshot.swarm.id));
  const { updateSwarmView, saveBoardPosition } = useViewActions(threadRef);
  const viewKey = swarmViewKey(threadRef, snapshot.swarm.id);
  const sender = useSwarmViewState(viewKey, "sender");
  const kind = useSwarmViewState(viewKey, "kind");
  const mirrored = useSwarmViewState(viewKey, "mirrored");
  const boardQuery = useSwarmViewState(viewKey, "boardQuery");
  const revision = useSwarmViewState(viewKey, "boardFilterRevision");
  const [position] = useState(() => ({ revision, anchor: readBoardPosition(viewKey) }));
  const savedPosition = position.revision === revision ? position.anchor : undefined;
  const toolbar = useRef<HTMLDivElement>(null);
  const listRef = useRef<LegendListRef | null>(null);
  const mirrorId = useId();
  const [viewport, setViewport] = useState(480);
  const [atEnd, setAtEnd] = useState(savedPosition === undefined);
  const [readThrough, setReadThrough] = useState(replayThrough);
  const [lastRevision, setLastRevision] = useState(revision);
  const [listOpened, setListOpened] = useState(shown);
  if (shown && !listOpened) setListOpened(true);

  const indexedMembers = memberIndex(members);
  const query = boardQuery.trim().toLowerCase();
  const filterCount = Number(Boolean(sender)) + Number(Boolean(kind)) + Number(mirrored);
  const visible = messages.filter((message) => {
    const identity = messageSender(message, indexedMembers);
    if (sender && senderKey(message, identity) !== sender) return false;
    if (kind && message.kind !== kind) return false;
    if (mirrored && !message.autoMirrored) return false;
    if (!query) return true;
    const name =
      identity.kind === "member" ? (identity.member?.name ?? identity.name) : identity.name;
    return (
      message.body.toLowerCase().includes(query) ||
      `@${name.toLowerCase()}`.includes(query) ||
      `#${message.seq}`.includes(query) ||
      message.mentions.some((name) => `@${name.toLowerCase()}`.includes(query))
    );
  });
  const latest = visible.at(-1)?.seq ?? 0;
  const latestIncoming = messages.at(-1)?.seq ?? replayThrough;
  const [announcement, setAnnouncement] = useState({ through: replayThrough, count: 0 });
  if (revision !== lastRevision) {
    setLastRevision(revision);
    setReadThrough(latestIncoming);
    setAtEnd(true);
    setAnnouncement({ through: latestIncoming, count: 0 });
  } else if (replayThrough > announcement.through) {
    setAnnouncement({ through: replayThrough, count: 0 });
  } else if (latestIncoming > announcement.through) {
    setAnnouncement({
      through: latestIncoming,
      count: shown ? visible.filter((message) => message.seq > announcement.through).length : 0,
    });
  }

  const unread = visible.filter(
    (message) => message.seq > Math.max(readThrough, replayThrough),
  ).length;
  if (atEnd && latest > readThrough && revision === lastRevision) setReadThrough(latest);

  const readPosition = useStableCallback(() => {
    const scroller = listRef.current?.getScrollableNode();
    if (!scroller) return;
    if (scroller.clientHeight > 0) setViewport(scroller.clientHeight);
    if (scroller.clientHeight > 0)
      setAtEnd(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 48);
  });
  const attachList = useLegendListRef(listRef, readPosition);

  const senderItems = [
    { value: "", label: gt`All senders` },
    ...Object.entries(specialSenders).map(([value, label]) => ({ value, label: m(label) })),
    ...members.map((member) => ({ value: `member:${member.id}`, label: `@${member.name}` })),
  ];
  const kindItems = [
    { value: "" as const, label: gt`All types` },
    ...(["brief", "chat", "status", "system"] as const).map((value) => ({
      value,
      label: m(kinds[value]),
    })),
  ];

  function recordPosition() {
    readPosition();
    const list = listRef.current;
    if (!list || (list.getScrollableNode()?.clientHeight ?? 0) === 0) return;
    const position = list.getState();
    const anchor = visible[position.start];
    saveBoardPosition(
      viewKey,
      position.distanceFromEnd <= 48 || !anchor
        ? undefined
        : { id: anchor.id, offset: position.scroll - position.positionAtIndex(position.start) },
    );
  }

  const anchorIndex = savedPosition
    ? visible.findIndex((message) => message.id === savedPosition.id)
    : -1;

  function changeFilters(filters: BoardFilters) {
    saveBoardPosition(viewKey, undefined);
    updateSwarmView(viewKey, (view) => ({
      ...filters,
      boardFilterRevision: view.boardFilterRevision + 1,
    }));
  }

  const senderLabel =
    senderItems.find((item) => item.value === sender)?.label ?? m(msg("Unknown sender"));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="grid shrink-0 gap-2 border-b border-border p-3">
        <div ref={toolbar} className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">
            <Input
              size="sm"
              type="search"
              aria-label={gt`Search board messages`}
              placeholder={gt`Search board messages`}
              value={boardQuery}
              onChange={(event) => changeFilters({ boardQuery: event.currentTarget.value })}
            />
          </div>
          <Popover>
            <PopoverTrigger
              render={<Button variant="outline" size="sm" aria-label={gt`Filter messages`} />}
            >
              <FilterIcon />
              {filterCount > 0 ? (
                <Badge size="sm" variant="secondary">
                  {filterCount}
                </Badge>
              ) : null}
            </PopoverTrigger>
            <PopoverPopup padding="compact" align="end" anchor={toolbar}>
              <div className="grid w-[min(16rem,calc(var(--anchor-width)-48px))] min-w-0 gap-2">
                <PopoverTitle>
                  <T>Filter messages</T>
                </PopoverTitle>
                <Select
                  value={sender}
                  items={senderItems}
                  onValueChange={(value) => changeFilters({ sender: value ?? "" })}
                >
                  <SelectTrigger size="compact" aria-label={gt`Filter by sender`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {senderItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                <Select
                  value={kind}
                  items={kindItems}
                  onValueChange={(value) => changeFilters({ kind: value ?? "" })}
                >
                  <SelectTrigger size="compact" aria-label={gt`Filter by type`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {kindItems.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={mirrorId}
                    checked={mirrored}
                    onCheckedChange={(checked) => changeFilters({ mirrored: checked })}
                  />
                  <Label htmlFor={mirrorId}>
                    <T>Auto-mirrored only</T>
                  </Label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {gt`Matching ${{ matched: visible.length }} / ${{ total: messages.length }}`}
                  </p>
                  <Button variant="ghost" size="sm" onClick={() => changeFilters(clearFilters)}>
                    <T>Clear filters</T>
                  </Button>
                </div>
              </div>
            </PopoverPopup>
          </Popover>
        </div>
        {sender ? (
          <div className="min-w-0">
            <Button
              variant="outline"
              size="sm-pill"
              className="max-w-full"
              aria-label={gt`Remove sender filter for ${{ sender: senderLabel }}`}
              onClick={() => changeFilters({ sender: "" })}
            >
              <span className="truncate">{senderLabel}</span>
              <XIcon />
            </Button>
          </div>
        ) : null}
        {messages[0] && messages[0].seq > 1 ? (
          <p className="text-xs text-muted-foreground">
            <T>Showing recent messages only</T>
          </p>
        ) : null}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {!listOpened ? null : visible.length > 0 ? (
          <LegendList
            key={revision}
            ref={attachList}
            data={visible}
            renderItem={({ item }) => (
              <MessageRow message={item} sender={messageSender(item, indexedMembers)} />
            )}
            keyExtractor={keyExtractor}
            estimatedItemSize={72}
            recycleItems={false}
            className="min-h-0 flex-1 overflow-x-hidden overscroll-y-contain"
            showsHorizontalScrollIndicator={false}
            initialScrollAtEnd={anchorIndex < 0}
            {...(anchorIndex >= 0 && savedPosition
              ? { initialScrollIndex: { index: anchorIndex, viewOffset: -savedPosition.offset } }
              : {})}
            maintainVisibleContentPosition
            maintainScrollAtEnd={shown ? { animated: false } : false}
            maintainScrollAtEndThreshold={48 / viewport}
            onScroll={recordPosition}
            onMetricsChange={readPosition}
          />
        ) : (
          <div className="grid flex-1 place-content-center justify-items-center gap-2 p-3 text-sm text-muted-foreground">
            {messages.length === 0 ? (
              <T>No messages yet</T>
            ) : (
              <>
                <p>
                  <T>No matching messages</T>
                </p>
                <Button variant="ghost" size="sm" onClick={() => changeFilters(clearFilters)}>
                  <T>Clear filters</T>
                </Button>
              </>
            )}
          </div>
        )}
        {!atEnd && unread > 0 ? (
          <div className="absolute inset-x-0 bottom-2 flex justify-center">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void listRef.current?.scrollToEnd({ animated: false });
                setReadThrough(latest);
              }}
            >{gt`New messages: ${{ count: unread }}`}</Button>
          </div>
        ) : null}
        <span aria-live="polite" className="sr-only">
          {shown && announcement.count > 0 ? (
            <span
              key={announcement.through}
            >{gt`New messages: ${{ count: announcement.count }}`}</span>
          ) : null}
        </span>
      </div>
      <BoardComposer threadRef={threadRef} snapshot={snapshot} online={online} />
    </div>
  );
}

function mentionPopupPosition(node: HTMLTextAreaElement, caret: number) {
  const view = node.ownerDocument.defaultView;
  if (!view || !node.form) return null;
  const computed = view.getComputedStyle(node);
  const mirror = node.ownerDocument.createElement("div");
  const marker = node.ownerDocument.createElement("span");
  Object.assign(mirror.style, {
    position: "fixed",
    visibility: "hidden",
    boxSizing: "border-box",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    width: `${node.clientWidth}px`,
    padding: computed.padding,
    font: computed.font,
    letterSpacing: computed.letterSpacing,
    direction: computed.direction,
    textAlign: computed.textAlign,
  });
  marker.textContent = "\u200b";
  mirror.append(node.value.slice(0, caret), marker);
  node.ownerDocument.body.append(mirror);
  const offset = marker.getBoundingClientRect().left - mirror.getBoundingClientRect().left;
  mirror.remove();
  const form = node.form.getBoundingClientRect();
  const width = Math.min(260, Math.max(0, form.width - 24));
  const left = node.getBoundingClientRect().left - form.left + offset - node.scrollLeft;
  return { left: Math.max(12, Math.min(left, form.width - width - 12)), width };
}

function BoardComposer({
  threadRef,
  snapshot,
  online,
}: {
  threadRef: ScopedThreadRef;
  snapshot: SwarmSnapshot;
  online: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = threadRef;
  const permission = swarmPost.permissionAtom(environmentId);
  const allowed = useAtomValue(permission);
  const post = useAtomCommand(swarmPost, { reportFailure: false });
  const lock = useSwarmOperationLock();
  const canWriteNow = useSwarmWriteGuard(environmentId);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const { updateSwarmView } = useViewActions(threadRef);
  const suggestionsId = useId();
  const viewKey = swarmViewKey(threadRef, snapshot.swarm.id);
  const draft = useSwarmViewState(viewKey, "draft");
  const [caret, setCaret] = useState<{
    index: number;
    position: ReturnType<typeof mentionPopupPosition>;
  } | null>(null);
  const [selection, setSelection] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choices = mentionChoices(snapshot.members);
  const enabled = online && allowed && snapshot.swarm.status === "active";
  const mention = enabled && caret !== null ? mentionAtCaret(draft, caret.index) : null;
  const suggestions = mention ? choices.filter((name) => name.startsWith(mention.prefix)) : [];
  const chosen = suggestions[selection % Math.max(1, suggestions.length)];
  const parsed = parseMentions(draft, choices);
  const invalid = parsed.unknown;

  function updateCaret(node: HTMLTextAreaElement) {
    const index = node.selectionStart;
    const match = mentionAtCaret(node.value, index);
    setCaret(match ? { index, position: mentionPopupPosition(node, index) } : null);
    setSelection(0);
  }

  function selectMention(name: string) {
    if (!mention) return;
    const prefix = `${draft.slice(0, mention.from)}@${name} `;
    updateSwarmView(viewKey, () => ({ draft: prefix + draft.slice(mention.to).replace(/^ /, "") }));
    setCaret(null);
    const node = textarea.current;
    if (!node) return;
    node.focus();
    node.ownerDocument.defaultView?.requestAnimationFrame(() =>
      node.setSelectionRange(prefix.length, prefix.length),
    );
  }

  async function send() {
    const body = draft.trim();
    if (!enabled || !body || invalid || !canWriteNow(permission) || !lock.acquire()) return;
    setSending(true);
    setCaret(null);
    setError(null);
    const result = await post({
      environmentId,
      input: { swarmId: snapshot.swarm.id, body, mentions: parsed.mentions },
    });
    setSending(false);
    lock.release();
    if (result._tag === "Success") {
      updateSwarmView(viewKey, (current) => ({
        draft: current.draft.startsWith(draft) ? current.draft.slice(draft.length) : current.draft,
      }));
    } else if (!isAtomCommandInterrupted(result)) {
      setError(m(failureMessage(result.cause)));
    }
  }

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (chosen !== undefined) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setCaret(null);
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : suggestions.length - 1;
        const next = (selection + step) % suggestions.length;
        setSelection(next);
        event.currentTarget.ownerDocument
          .getElementById(`${suggestionsId}-${suggestions[next]}`)
          ?.scrollIntoView({ block: "nearest" });
        return;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        event.preventDefault();
        selectMention(chosen);
        return;
      }
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void send();
    }
  }

  return (
    <form
      className="relative grid shrink-0 gap-2 border-t border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {chosen !== undefined ? (
        <ul
          id={suggestionsId}
          role="listbox"
          aria-label={gt`Mention suggestions`}
          className="absolute inset-x-3 bottom-full z-10 max-h-44 overflow-auto rounded-md border border-border bg-popover p-1 shadow-sm"
          style={caret?.position ?? undefined}
        >
          {suggestions.map((name) => (
            <li
              key={name}
              id={`${suggestionsId}-${name}`}
              role="option"
              aria-selected={name === chosen}
              className={name === chosen ? "rounded-md bg-accent" : undefined}
            >
              <Button
                size="sm"
                variant="ghost"
                tabIndex={-1}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => selectMention(name)}
              >
                {`@${name}`}
                {name === "all" ? <T>All members and the coordinator</T> : null}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="[&_textarea]:max-h-[calc(6lh+1rem)]">
        <Textarea
          ref={textarea}
          size="sm"
          rows={2}
          aria-label={gt`Write a message and use @ to mention members`}
          placeholder={gt`Write a message and use @ to mention members`}
          aria-autocomplete="list"
          aria-controls={chosen === undefined ? undefined : suggestionsId}
          aria-activedescendant={chosen === undefined ? undefined : `${suggestionsId}-${chosen}`}
          aria-invalid={invalid !== undefined}
          disabled={!enabled}
          value={draft}
          onChange={(event) => {
            const value = event.currentTarget.value;
            updateSwarmView(viewKey, () => ({ draft: value }));
            updateCaret(event.currentTarget);
            setError(null);
          }}
          onClick={(event) => updateCaret(event.currentTarget)}
          onCompositionEnd={(event) => updateCaret(event.currentTarget)}
          onBlur={() => setCaret(null)}
          onKeyDown={onKey}
        />
      </div>
      {enabled && invalid ? (
        <p
          role="alert"
          className="text-xs text-destructive"
        >{gt`Cannot mention @${{ name: invalid }}.`}</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          <T>Could not send. Your draft was kept.</T> {error}
        </p>
      ) : null}
      {parsed.mentions.includes("all") ? (
        <p className="text-xs text-muted-foreground">
          <T>All members and the coordinator</T>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          <T>Enter to send, Shift+Enter for a new line</T>
        </p>
        <Button
          type="submit"
          size="sm-touch"
          disabled={!enabled || sending || !draft.trim() || invalid !== undefined}
        >
          <SendIcon />
          {sending ? <T>Sending…</T> : <T>Send</T>}
        </Button>
      </div>
    </form>
  );
}
