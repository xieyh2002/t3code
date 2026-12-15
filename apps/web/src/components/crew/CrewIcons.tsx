import type { CrewMember, CrewMemberStatus } from "@t3tools/contracts";
import type { ComponentPropsWithRef, ReactElement, ReactNode } from "react";

type SvgProps = Omit<ComponentPropsWithRef<"svg">, "size" | "children" | "dangerouslySetInnerHTML">;

type CrewIconProps = SvgProps & {
  readonly size?: "sm" | "md" | "lg";
};

type MemberCrewIconProps = CrewIconProps & {
  readonly name: string;
  readonly preset: CrewMember["preset"];
  readonly status?: CrewMemberStatus;
};

const iconSizes = { sm: 16, md: 24, lg: 32 };
const background = "var(--background,#fff)";
const ink = "#202124";
const gold = "#FBBF24";
const badgeColors = { rim: "#71717A", border: "#3F3F46", visor: "#FFF8E7" };
const helmetShell =
  "m5 2h6v1h2v1h1v1h1v5h-1v1h-2v1h1v1h1v1h-12v-1h1v-1h1v-1h-2v-1h-1v-5h1v-1h1v-1h2z";
const visorFrame = "m4 4h8v1h2v4h-2v1h-8v-1h-2v-4h2z";
const visor = "m4 5h8v1h1v2h-1v1h-8v-1h-1v-2h1zm1 1v1h2v-1z";

// 自定义成员的哈希索引依赖这里的预设顺序。
const memberColors = {
  frontend: "text-[#0369A1] dark:text-[#7DD3FC]",
  backend: "text-[#047857] dark:text-[#6EE7B7]",
  "ui-design": "text-[#BE185D] dark:text-[#F9A8D4]",
  docs: "text-[#B45309] dark:text-[#FCD34D]",
  // oxlint-disable-next-line t3code/no-untranslated-copy -- 契约预设键。
  summary: "text-[#6D28D9] dark:text-[#C4B5FD]",
  escalation: "text-[#B91C1C] dark:text-[#FCA5A5]",
} satisfies Record<NonNullable<CrewMember["preset"]>, string>;
const customMemberColors = Object.values(memberColors);

const inactiveColor = "text-[#6B7280] dark:text-[#9CA3AF]";
const statusColors = {
  pending: inactiveColor,
  working: "text-[#2563EB] dark:text-[#3B82F6]",
  waiting: "text-[#16A34A] dark:text-[#22C55E]",
  stopped: "text-[#B45309] dark:text-[#F59E0B]",
  killed: inactiveColor,
} satisfies Record<CrewMemberStatus, string>;

function customMemberColor(name: string) {
  let hash = 2166136261;
  for (let index = 0; index < name.length; index++) {
    hash = Math.imul(hash ^ name.charCodeAt(index), 16777619) >>> 0;
  }
  return customMemberColors[hash % customMemberColors.length];
}

function PixelCrewSvg({
  size,
  children,
  dangerouslySetInnerHTML: _html,
  "aria-label": label,
  "aria-labelledby": labelledBy,
  "aria-hidden": hidden,
  ...props
}: SvgProps & { size: number | string; children: ReactNode; dangerouslySetInnerHTML?: never }) {
  return (
    <svg
      width={size}
      height={size}
      {...props}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-hidden={hidden ?? (label === undefined && labelledBy === undefined ? true : undefined)}
    >
      {children}
    </svg>
  );
}

export function CrewIcon({
  size = 16,
  ...props
}: SvgProps & { size?: number | string }): ReactElement {
  return (
    <PixelCrewSvg {...props} size={size}>
      <path fill="currentColor" d={helmetShell} />
      <path fill={ink} d={visorFrame} />
      <path fill={gold} d={visor} />
    </PixelCrewSvg>
  );
}

export function CoordinatorCrewIcon({ size = "sm", ...props }: CrewIconProps): ReactElement {
  return (
    <PixelCrewSvg {...props} size={iconSizes[size]}>
      <path
        fill={badgeColors.rim}
        d="m4 0h8v1h1v1h1v1h1v2h1v6h-1v2h-1v1h-2v1h-2v1h-4v-1h-2v-1h-2v-1h-1v-2h-1v-6h1v-2h1v-1h1v-1h1z"
      />
      <path
        fill={badgeColors.border}
        d="m4 1h8v1h1v1h1v2h1v6h-1v2h-2v1h-2v1h-4v-1h-2v-1h-2v-2h-1v-6h1v-2h1v-1h1z"
      />
      <path fill={ink} d="m4 2h8v1h1v2h1v6h-1v1h-1v1h-2v1h-4v-1h-2v-1h-1v-1h-1v-6h1v-2h1z" />
      <path fill={gold} d="m4 3h1v1h2v-2h2v2h2v-1h1v3h-1v1h-6v-1h-1z" />
      <path fill={badgeColors.visor} d="m5 8h6v1h1v2h-2v1h-4v-1h-2v-2h1zm1 1v1h2v-1zm0 4h4v1h-4z" />
    </PixelCrewSvg>
  );
}

export function MemberCrewIcon({
  size = "sm",
  name,
  preset,
  status,
  ...props
}: MemberCrewIconProps): ReactElement {
  const color = preset === null ? customMemberColor(name) : memberColors[preset];
  return (
    <PixelCrewSvg {...props} size={iconSizes[size]}>
      <path fill="currentColor" d={helmetShell} />
      <path fill={background} d={visorFrame} />
      <path className={color} fill="currentColor" d={visor} />
      {status !== undefined && (
        <>
          <path fill={background} d="m12 0h2v1h1v1h1v2h-1v1h-1v1h-2v-1h-1v-1h-1v-2h1v-1h1z" />
          <path
            className={statusColors[status]}
            fill="currentColor"
            d="m12 1h2v1h1v2h-1v1h-2v-1h-1v-2h1z"
          />
        </>
      )}
    </PixelCrewSvg>
  );
}

export function AllCrewIcon({ size = "sm", ...props }: CrewIconProps): ReactElement {
  return (
    <PixelCrewSvg {...props} size={iconSizes[size]}>
      <path
        fill="currentColor"
        d="m3 1h4v1h1v1h1v5h-1v1h-1v1h-5v-1h1v-1h-1v-1h-1v-4h1v-1h1zm7 6h4v1h1v1h1v3h-1v1h-1v1h1v1h-7v-1h1v-1h-1v-1h-1v-2h1v-1h1v-1h1z"
      />
      <path fill={ink} d="m2 3h6v4h-6zm7 6h6v3h-1v1h-5z" />
      <path fill={gold} d="m3 4h4v2h-4zm7 6h4v2h-4z" />
    </PixelCrewSvg>
  );
}
