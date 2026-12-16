import type { BotRole } from "@t3tools/contracts";

type IconProps = { className?: string; label?: string };
const body =
  "M3 6H13V7H14V9H15V12H14V13H13V14H3V13H2V12H1V9H2V7H3ZM4 8H6V11H4ZM10 8H12V11H10ZM6 12H10V13H6Z";

function PixelBot({ path, className, label }: IconProps & { path: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      className={className}
      focusable="false"
      aria-hidden={label ? undefined : true}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      <path fill="currentColor" fillRule="evenodd" d={path} />
    </svg>
  );
}

export function BotOverviewIcon(props: IconProps) {
  return (
    <PixelBot
      {...props}
      path="M5 1H11V2H12V6H4V2H5ZM6 3H7V5H6ZM9 3H10V5H9ZM7 6H9V7H13V10H11V9H5V10H3V7H7ZM1 10H7V15H1ZM2 12H6V13H2ZM9 10H15V15H9ZM10 12H14V13H10Z"
    />
  );
}
export function SecretaryBotIcon(props: IconProps) {
  return <PixelBot {...props} path={body + " M3 1H5V3H7V1H9V3H11V1H13V5H3Z"} />;
}
export function ProjectBotIcon(props: IconProps) {
  return <PixelBot {...props} path={body + " M2 2H7V3H14V5H2Z"} />;
}
export function SpecialistBotIcon(props: IconProps) {
  return <PixelBot {...props} path={body + " M7 1H9V2H10V3H12V4H10V5H9V6H7V5H6V4H4V3H6V2H7Z"} />;
}

export const roleIcons = {
  secretary: SecretaryBotIcon,
  project: ProjectBotIcon,
  specialist: SpecialistBotIcon,
} satisfies Record<BotRole, typeof SecretaryBotIcon>;

export const roleColors = {
  secretary: "text-amber-800 dark:text-amber-300 forced-colors:text-[CanvasText]",
  project: "text-sky-800 dark:text-sky-300 forced-colors:text-[CanvasText]",
  specialist: "text-purple-800 dark:text-purple-200 forced-colors:text-[CanvasText]",
} satisfies Record<BotRole, string>;
