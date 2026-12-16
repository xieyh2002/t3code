import type { Bot } from "@t3tools/contracts";
import { cn } from "~/lib/utils";

const accents = ["text-info", "text-success", "text-warning", "text-guest"] as const;

function avatarAccent(slug: string) {
  let hash = 2166136261;
  for (let index = 0; index < slug.length; index++) {
    hash = Math.imul(hash ^ slug.charCodeAt(index), 16777619) >>> 0;
  }
  return accents[hash % accents.length];
}

export function BotActivityMark({ kind }: { kind: "needs_you" | "working" }) {
  return (
    <svg aria-hidden="true" className="size-3.5 shrink-0" viewBox="0 0 16 16">
      {kind === "needs_you" ? (
        <>
          <circle cx="8" cy="8" r="5.5" className="text-warning" fill="currentColor" />
          <circle
            cx="8"
            cy="8"
            r="5.5"
            className="text-error"
            fill="currentColor"
            fillOpacity={0.35}
          />
          <circle
            cx="8"
            cy="8"
            r="6"
            className="text-warning-foreground"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </>
      ) : (
        <path
          d="M13 11 A6 6 0 1 1 11 3"
          className="text-warning-foreground"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

function Penguin() {
  return (
    <>
      <path
        d="M4 48c1-10 4-15 8-18C6 19 12 6 24 6c12-1 19 9 17 20-1 4-2 7-5 9 6 4 8 9 9 13Z"
        className="text-foreground dark:text-background"
      />
      <path
        d="M10 48c1-8 6-11 10-14C9 32 10 20 16 17c5-3 8 0 9 3 2-5 7-7 11-4 5 3 4 12-3 16 7 4 9 10 9 16Z"
        className="text-background dark:text-foreground"
      />
      <path d="m23 25 5-2 5 3-6 3Z" className="text-warning" />
      <circle cx="20" cy="22" r="2.3" className="text-foreground dark:text-background" />
      <circle cx="32" cy="21" r="2.3" className="text-foreground dark:text-background" />
      <path d="M20 35q-2 0-2 5l7-2 6 2q2-2 0-5l-6 2Z" />
      <path
        d="M16 12q5-6 14-4"
        className="text-background dark:text-foreground"
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.55}
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </>
  );
}

function Beaver() {
  return (
    <>
      <path
        d="M3 48q2-9 11-14c-4-2-6-7-6-12v-2a6 6 0 1 1 8-8h17a6 6 0 1 1 8 8v3q0 8-7 12c7 3 10 8 12 13Z"
        className="text-foreground dark:text-background"
      />
      <path d="M9 23q1-10 16-10t14 11q-1 10-14 12Q11 35 9 23Z" fillOpacity={0.8} />
      <path
        d="M6 18c0-3 3-4 6-4 0-5 6-9 13-9 8 0 13 4 13 9 3 0 6 2 5 5-11-1-25 2-37-1Z"
        className="text-warning"
      />
      <path
        d="M16 13c2-3 5-4 8-4m-12 6q12 2 26-1"
        className="text-background dark:text-foreground"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeOpacity={0.63}
        strokeLinecap="round"
      />
      <path
        d="M14 30q2-7 11-5 8-2 10 4-2 5-10 5-8 0-11-4Z"
        className="text-background dark:text-foreground"
      />
      <path d="M21 28q3-5 7-1l-3 3Zm2 3h4v4h-4Z" className="text-foreground dark:text-background" />
      <path d="M23 31h4v3h-4Z" className="text-background dark:text-foreground" />
      <circle cx="17" cy="23" r="1.8" className="text-background dark:text-foreground" />
      <circle cx="32" cy="22" r="1.8" className="text-background dark:text-foreground" />
      <path d="m13 38 6-2 14 12H21Z" />
    </>
  );
}

function Owl() {
  return (
    <>
      <path
        d="M5 48q1-9 8-14Q5 29 7 8l11 6a20 20 0 0 1 14 0l10-7q2 20-6 27 7 5 8 14Z"
        className="text-foreground dark:text-background"
      />
      <path d="M8 25q1-10 9-10 5 0 8 5 3-6 9-5 8 1 8 10-1 9-11 10l-6 5-6-5Q8 33 8 25Z" />
      <path d="M13 48q1-10 12-10t12 10Z" className="text-background dark:text-foreground" />
      <path
        d="M17 43l2 2 2-2m3-1 2 2 2-2m3 2 2 2 2-2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <circle cx="17" cy="24" r="6.2" className="text-background dark:text-foreground" />
      <circle cx="32" cy="23" r="6.2" className="text-background dark:text-foreground" />
      <path
        d="M11 24a6 6 0 1 0 12 0 6 6 0 0 0-12 0Zm15-1a6 6 0 1 0 12 0 6 6 0 0 0-12 0Zm-3 0h3"
        className="text-foreground dark:text-background"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <circle cx="18" cy="24" r="2.1" className="text-foreground dark:text-background" />
      <circle cx="33" cy="23" r="2.1" className="text-foreground dark:text-background" />
      <path d="M22 30h6l-3 5Z" className="text-warning" />
    </>
  );
}

const avatarSurfaces = {
  sidebar: "bg-sidebar",
  selected: "bg-sidebar-row-selected",
  background: "bg-background",
  popover: "bg-popover",
} as const;

export function BotAvatar({
  bot,
  state,
  size = "sidebar",
  surface,
}: {
  bot: Bot;
  state?: "needs_you" | "working" | undefined;
  size?: "sidebar" | "header";
  surface?: keyof typeof avatarSurfaces;
}) {
  const surfaceClass = avatarSurfaces[surface ?? (size === "sidebar" ? "sidebar" : "background")];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative block shrink-0",
        size === "sidebar"
          ? "size-8 @min-[240px]/bot-sidebar:size-9 @min-[300px]/bot-sidebar:size-11"
          : "size-6 @min-[680px]/bot-header:size-8",
      )}
    >
      <span
        className={cn("block overflow-hidden rounded-lg", !bot.enabled && "opacity-60 grayscale")}
      >
        <svg
          viewBox="0 0 48 48"
          fill="currentColor"
          className={cn("block size-full", avatarAccent(bot.slug))}
        >
          <rect width="48" height="48" opacity={0.28} />
          <circle cx="37" cy="10" r="16" opacity={0.26} />
          {bot.role === "secretary" ? <Penguin /> : bot.role === "project" ? <Beaver /> : <Owl />}
        </svg>
      </span>
      {state && (
        <span
          className={cn(
            "absolute -right-0.5 -bottom-0.5 grid size-4 place-items-center rounded-full",
            surfaceClass,
          )}
        >
          <BotActivityMark kind={state} />
        </span>
      )}
    </span>
  );
}
