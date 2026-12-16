import { Link } from "@tanstack/react-router";
import type { Bot, BotThreadBinding, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useProject } from "~/state/entities";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { roleColors, roleIcons } from "./BotIcons";
import { botMemoryLabel, roleCopy } from "./copy";

export default function BotThreadBanner({
  refKey,
  bot,
  binding,
}: {
  refKey: ScopedThreadRef;
  bot: Bot;
  binding: BotThreadBinding;
}): React.ReactNode {
  const gt = useGT();
  const m = useMessages();
  const Icon = roleIcons[bot.role];
  const project = useProject(
    bot.boundProjectId
      ? { environmentId: refKey.environmentId, projectId: bot.boundProjectId }
      : null,
  );
  const search = { env: refKey.environmentId, bot: bot.id };
  const trust =
    binding.bindingKind === "home"
      ? gt`Direct chat · core memory is writable`
      : binding.bindingKind === "delegated_run"
        ? gt`Delegated task · core memory is read-only`
        : gt`Project task · core memory is read-only`;
  return (
    <section
      aria-label={gt`Bot thread identity`}
      className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-3 py-1 text-xs sm:px-4"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Icon className={roleColors[bot.role]} />
        <span className="max-w-48 truncate font-medium">{bot.name}</span>
        <Badge variant="outline">{m(roleCopy[bot.role])}</Badge>
        <span className="text-muted-foreground">{trust}</span>
        {binding.bindingKind === "project_task" && project && <span>{project.title}</span>}
      </div>
      <div className="flex flex-wrap gap-1">
        <Button size="xs" variant="ghost" render={<Link to="/bots" search={search} />}>
          <T>View Bot details</T>
        </Button>
        <Button
          size="xs"
          variant="ghost"
          render={<Link to="/bots" search={{ ...search, tab: "memory", file: "core_memory" }} />}
        >
          {m(botMemoryLabel)}
        </Button>
      </div>
    </section>
  );
}
