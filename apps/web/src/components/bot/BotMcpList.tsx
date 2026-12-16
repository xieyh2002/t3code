import type { BotId, BotListEntry, BotRole, EnvironmentId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useId } from "react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { type BotForm, mountedMcp } from "./state";

export function BotMcpList({
  environmentId,
  role,
  botId,
  entries,
  value,
  onChange,
  disabled,
  original,
}: {
  environmentId: EnvironmentId;
  role: BotRole;
  botId?: BotId;
  entries: readonly BotListEntry[];
  value: BotForm;
  disabled: boolean;
  original: readonly string[];
  onChange: (patch: Partial<BotForm>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const prefix = useId();
  const query = useEnvironmentQuery(
    serverEnvironment.mcpGatewayServers({ environmentId, input: {} }),
    m,
  );
  const names = [
    ...new Set([...(query.data?.servers.map((server) => server.name) ?? []), ...value.mcpServers]),
  ].toSorted();
  const changes = [...new Set([...value.exclusiveMcpServers, ...original])].filter(
    (name) => original.includes(name) !== value.exclusiveMcpServers.includes(name),
  );
  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className="mb-2 text-sm font-medium">
        <T>MCP attachments</T>
      </legend>
      <p className="text-xs text-muted-foreground">
        <T>
          Exclusive servers are hidden by default in regular project chats. This specialist can use
          them, and users can explicitly enable them in a thread.
        </T>
      </p>
      {query.error ? (
        <div className="flex flex-wrap items-center gap-2 text-sm" role="alert">
          {query.error}
          <Button size="sm" variant="outline" onClick={query.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      ) : query.data === null ? (
        <p role="status">
          <T>Loading MCP servers…</T>
        </p>
      ) : (
        !names.length && (
          <p className="text-sm text-muted-foreground">
            <T>No MCP servers in this environment.</T>
          </p>
        )
      )}
      {names.map((name, index) => {
        const server = query.data?.servers.find((item) => item.name === name);
        const mounted = value.mcpServers.includes(name);
        const exclusive = value.exclusiveMcpServers.includes(name);
        const owner = entries.find(
          ({ bot }) => bot.id !== botId && bot.enabled && bot.exclusiveMcpServers.includes(name),
        )?.bot;
        const off = disabled || query.data === null;
        const mountId = `${prefix}-mount-${index}`;
        const exclusiveId = `${prefix}-exclusive-${index}`;
        return (
          <div key={name} className="grid gap-1 border-t py-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Checkbox
                id={mountId}
                checked={mounted}
                disabled={off || (!server && !mounted)}
                onCheckedChange={(checked) => {
                  const next = mountedMcp(
                    value,
                    checked
                      ? [...value.mcpServers, name]
                      : value.mcpServers.filter((item) => item !== name),
                  );
                  onChange({
                    mcpServers: next.mcpServers,
                    exclusiveMcpServers: next.exclusiveMcpServers,
                  });
                }}
              />
              <label htmlFor={mountId} className="break-all">
                {name}
              </label>
              <Badge variant={server ? "secondary" : "outline"}>
                {!server
                  ? gt`Unavailable`
                  : server.signIn === "unreachable"
                    ? gt`Unreachable`
                    : server.signIn === "signed-out"
                      ? gt`Sign-in needed`
                      : gt`Available`}
              </Badge>
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id={exclusiveId}
                checked={exclusive}
                disabled={off || role !== "specialist" || !mounted || (!!owner && !exclusive)}
                onCheckedChange={(checked) =>
                  onChange({
                    exclusiveMcpServers: checked
                      ? [...value.exclusiveMcpServers, name]
                      : value.exclusiveMcpServers.filter((item) => item !== name),
                  })
                }
              />
              <label htmlFor={exclusiveId}>
                <T>Exclusive mode (hidden in regular project chats)</T>
              </label>
            </div>
            {owner ? (
              <p className="text-xs text-muted-foreground">{gt`Exclusive to ${{ name: owner.name }}`}</p>
            ) : role !== "specialist" || !mounted ? (
              <p className="text-xs text-muted-foreground">
                <T>Attach the server to a specialist to enable exclusive mode.</T>
              </p>
            ) : null}
          </div>
        );
      })}
      {changes.length > 0 && (
        <p className="text-sm">{gt`Visibility changes for: ${{ servers: changes.join(", ") }}`}</p>
      )}
    </fieldset>
  );
}
