import { BOT_WS_METHODS, BOT_WS_RPCS, BotFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import * as BotMcpFilter from "./BotMcpFilter.ts";
import * as BotService from "./BotService.ts";

const BotRpcGroup = RpcGroup.make(...BOT_WS_RPCS);

export const optionalLayer = Effect.all([
  Effect.serviceOption(BotService.BotService),
  Effect.serviceOption(BotMcpFilter.BotMcpFilter),
]).pipe(
  Effect.map(([service, filter]) =>
    Layer.merge(
      Option.match(service, {
        onNone: () => Layer.empty,
        onSome: (value) => Layer.succeed(BotService.BotService, value),
      }),
      Option.match(filter, {
        onNone: () => Layer.empty,
        onSome: (value) => Layer.succeed(BotMcpFilter.BotMcpFilter, value),
      }),
    ),
  ),
);

export const make = Effect.gen(function* () {
  const botOption = yield* Effect.serviceOption(BotService.BotService);
  const unavailable = () => new BotFailure({ code: "not_available", message: "Bot 服务未启用。" });
  const requireBot = () => Effect.fromOption(botOption).pipe(Effect.mapError(unavailable));

  return BotRpcGroup.of({
    [BOT_WS_METHODS.list]: (input) => requireBot().pipe(Effect.flatMap((bot) => bot.list(input))),
    [BOT_WS_METHODS.get]: (input) => requireBot().pipe(Effect.flatMap((bot) => bot.get(input))),
    [BOT_WS_METHODS.ensureSecretary]: (input = {}) =>
      requireBot().pipe(Effect.flatMap((bot) => bot.ensureSecretary(input))),
    [BOT_WS_METHODS.create]: (input) =>
      requireBot().pipe(Effect.flatMap((bot) => bot.create(input))),
    [BOT_WS_METHODS.update]: (input) =>
      requireBot().pipe(Effect.flatMap((bot) => bot.update(input))),
    [BOT_WS_METHODS.delete]: ({ botId }) =>
      requireBot().pipe(Effect.flatMap((bot) => bot.delete(botId))),
    [BOT_WS_METHODS.memoryRead]: ({ botId, file }) =>
      requireBot().pipe(
        Effect.flatMap((bot) =>
          bot.memoryRead({
            botId,
            ...(file === undefined ? {} : { file }),
          }),
        ),
      ),
    [BOT_WS_METHODS.memoryWrite]: ({ botId, file, content, baseRevision }) =>
      requireBot().pipe(
        Effect.flatMap((bot) =>
          bot.memoryWrite({
            botId,
            file,
            content,
            ...(baseRevision === undefined ? {} : { baseRevision }),
          }),
        ),
      ),
    [BOT_WS_METHODS.openHomeThread]: ({ botId }) =>
      requireBot().pipe(Effect.flatMap((bot) => bot.openHomeThread(botId))),
    [BOT_WS_METHODS.listRuns]: (input) =>
      requireBot().pipe(Effect.flatMap((bot) => bot.listRuns(input))),
    [BOT_WS_METHODS.listDeleteApprovals]: (input) =>
      requireBot().pipe(Effect.flatMap((bot) => bot.listDeleteApprovals(input))),
    [BOT_WS_METHODS.resolveDeleteApproval]: ({ approvalId, decision }) =>
      requireBot().pipe(
        Effect.flatMap((bot) => bot.resolveDeleteApproval({ approvalId, decision })),
      ),
    [BOT_WS_METHODS.subscribe]: () =>
      Stream.unwrap(requireBot().pipe(Effect.map((bot) => bot.subscribe()))),
  });
});
