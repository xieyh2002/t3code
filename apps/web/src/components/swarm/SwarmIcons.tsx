import type { SwarmMember, SwarmMemberStatus } from "@t3tools/contracts";
import type { ComponentPropsWithRef, ReactElement } from "react";

type SvgProps = ComponentPropsWithRef<"svg">;

export type BeeIconProps = Omit<SvgProps, "size" | "children"> & {
  readonly size?: "sm" | "md" | "lg";
};

export type MemberBeeIconProps = BeeIconProps & {
  readonly name: string;
  readonly preset: SwarmMember["preset"];
  readonly status?: SwarmMemberStatus;
};

const beeSize = { sm: 16, md: 24, lg: 32 };
const background = "var(--background,#fff)";
const gold = "#FBBF24";
const coordinatorColors = {
  edge: "#3F3F46",
  base: "#202124",
  outline: "#71717A",
  wings: "#FFF8E7",
};

const beeOutline =
  "m4 6h2v2h1v-2h2v1h1v2h1v-1h1v1h1v2h-1v1h-1v1h-1v1h-4v-1h-1v-1h-1v-1h-1v-1h1v-1h-1v-2h1z";
const beeWings = "m4 7h1v1h1v1h-2zm4 0h1v2h-1z";
const beeBelly = "m5 9h1v3h-1zm2 0h1v4h-1zm2 0h2v3h-1v1h-1z";
const memberWingTint = "color-mix(in srgb,currentColor 85%,var(--background,#fff))";

// 自定义成员的哈希索引依赖此处的颜色顺序。
const memberColors = {
  frontend: "text-[#0369A1] dark:text-[#7DD3FC]",
  backend: "text-[#047857] dark:text-[#6EE7B7]",
  "ui-design": "text-[#BE185D] dark:text-[#F9A8D4]",
  docs: "text-[#B45309] dark:text-[#FCD34D]",
  // oxlint-disable-next-line t3code/no-untranslated-copy -- 契约预设键对应的 Tailwind 类。
  summary: "text-[#6D28D9] dark:text-[#C4B5FD]",
  escalation: "text-[#B91C1C] dark:text-[#FCA5A5]",
} satisfies Record<NonNullable<SwarmMember["preset"]>, string>;
const customMemberColors = Object.values(memberColors);

const inactiveColor = "text-[#6B7280] dark:text-[#9CA3AF]";
const statusColors = {
  pending: inactiveColor,
  working: "text-[#2563EB] dark:text-[#3B82F6]",
  waiting: "text-[#16A34A] dark:text-[#22C55E]",
  stopped: "text-[#D97706] dark:text-[#F59E0B]",
  killed: inactiveColor,
} satisfies Record<SwarmMemberStatus, string>;

function customMemberColor(name: string) {
  let hash = 2166136261;
  for (let index = 0; index < name.length; index++) {
    hash = Math.imul(hash ^ name.charCodeAt(index), 16777619) >>> 0;
  }
  return customMemberColors[hash % customMemberColors.length];
}

function PixelBeeSvg({
  size,
  children,
  dangerouslySetInnerHTML: _html,
  "aria-label": label,
  "aria-labelledby": labelledBy,
  "aria-hidden": hidden,
  ...props
}: SvgProps & { size: number | string }) {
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

export function SwarmIcon({
  size = 16,
  ...props
}: SvgProps & { size?: number | string }): ReactElement {
  return (
    <PixelBeeSvg {...props} size={size}>
      <path
        fill="currentColor"
        d="m4 2h2v2h1v2h1v-3h1v-1h2v3h-1v1h3v-1h1v-1h1v2h-1v1h-1v1h1v2h-1v1h-1v1h-2v1h-4v-1h-2v-1h-1v-1h-2v-1h1v-1h1v-1h2v-1h-1v-1h-1v-2h1z"
      />
      <path fill={gold} d="m6 7h2v5h-2zm3 0h3v2h1v1h-1v1h-1v1h-2zm-6 1h2v3h-1v-1h-1z" />
      <path fill={background} d="m4 3h1v1h1v1h-2zm5 0h1v2h-1z" />
    </PixelBeeSvg>
  );
}

export function CoordinatorBeeIcon({ size = "sm", ...props }: BeeIconProps): ReactElement {
  return (
    <PixelBeeSvg {...props} size={beeSize[size]}>
      <path
        fill={coordinatorColors.edge}
        d="m4 0h8v1h1v1h1v1h1v1h1v8h-1v1h-1v1h-1v1h-1v1h-8v-1h-1v-1h-1v-1h-1v-1h-1v-8h1v-1h1v-1h1v-1h1z"
      />
      <path
        fill={coordinatorColors.base}
        d="m4 1h8v1h1v1h1v1h1v8h-1v1h-1v1h-1v1h-8v-1h-1v-1h-1v-1h-1v-8h1v-1h1v-1h1z"
      />
      <path fill={gold} d="m4 2h1v2h2v-2h1v1h1v1h2v-2h1v3h-1v1h-6v-1h-1z" />
      <path fill={coordinatorColors.outline} d={beeOutline} />
      <path fill={coordinatorColors.wings} d={beeWings} />
      <path fill={gold} d={beeBelly} />
    </PixelBeeSvg>
  );
}

export function MemberBeeIcon({
  size = "sm",
  name,
  preset,
  status,
  ...props
}: MemberBeeIconProps): ReactElement {
  const color = preset === null ? customMemberColor(name) : memberColors[preset];
  return (
    <PixelBeeSvg {...props} size={beeSize[size]}>
      <path fill="currentColor" d={beeOutline} />
      <g className={color}>
        <path fill={memberWingTint} d={beeWings} />
        <path fill="currentColor" d={beeBelly} />
      </g>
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
    </PixelBeeSvg>
  );
}

export function AllBeesIcon({ size = "sm", ...props }: BeeIconProps): ReactElement {
  return (
    <PixelBeeSvg {...props} size={beeSize[size]}>
      <path
        fill="currentColor"
        d="m2 1h1v2h1v-1h1v-1h1v3h1v-1h1v1h1v2h-1v1h-1v1h-1v1h-3v-1h-1v-1h-1v-1h-1v-1h2v-1h-1v-2h1zm7 6h1v2h1v-1h1v-1h1v3h1v-1h1v1h1v2h-1v1h-1v1h-1v1h-3v-1h-1v-1h-1v-1h-1v-1h2v-1h-1v-2h1z"
      />
      <path
        fill={gold}
        d="m3 4h1v4h-1v-1h-1v-2h1zm2 0h2v3h-1v1h-1zm5 6h1v4h-1v-1h-1v-2h1zm2 0h2v3h-1v1h-1z"
      />
      <path fill={background} d="m2 2h1v1h-1zm3 0h1v1h-1zm4 6h1v1h-1zm3 0h1v1h-1z" />
    </PixelBeeSvg>
  );
}
