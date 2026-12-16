import { expect, it } from "@effect/vitest";
import {
  BOT_WS_METHODS,
  BotApprovalId,
  type BotFailure,
  BotId,
  type BotSlug,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as BotWsHandlers from "./wsHandlers.ts";

const botId = BotId.make("bot-1");
const provider = ProviderInstanceId.make("claude");

it.effect("未提供 Bot.layer 时 13 个 WS 方法全部优雅返回 not_available", () =>
  Effect.gen(function* () {
    const handlers = yield* BotWsHandlers.make;

    const cases: ReadonlyArray<readonly [string, () => Effect.Effect<unknown, BotFailure>]> = [
      [BOT_WS_METHODS.list, () => handlers[BOT_WS_METHODS.list]({})],
      [
        BOT_WS_METHODS.get,
        () => handlers[BOT_WS_METHODS.get]({ kind: "thread", threadId: ThreadId.make("t-1") }),
      ],
      [BOT_WS_METHODS.ensureSecretary, () => handlers[BOT_WS_METHODS.ensureSecretary]()],
      [
        BOT_WS_METHODS.create,
        () =>
          handlers[BOT_WS_METHODS.create]({
            role: "specialist",
            slug: "colab" as BotSlug,
            name: "Colab",
            providerInstanceId: provider,
            model: "claude-sonnet-5-5",
          }),
      ],
      [BOT_WS_METHODS.update, () => handlers[BOT_WS_METHODS.update]({ botId })],
      [BOT_WS_METHODS.delete, () => handlers[BOT_WS_METHODS.delete]({ botId })],
      [BOT_WS_METHODS.memoryRead, () => handlers[BOT_WS_METHODS.memoryRead]({ botId })],
      [
        BOT_WS_METHODS.memoryWrite,
        () => handlers[BOT_WS_METHODS.memoryWrite]({ botId, file: "soul", content: "x" }),
      ],
      [BOT_WS_METHODS.openHomeThread, () => handlers[BOT_WS_METHODS.openHomeThread]({ botId })],
      [BOT_WS_METHODS.listRuns, () => handlers[BOT_WS_METHODS.listRuns]({})],
      [BOT_WS_METHODS.listDeleteApprovals, () => handlers[BOT_WS_METHODS.listDeleteApprovals]({})],
      [
        BOT_WS_METHODS.resolveDeleteApproval,
        () =>
          handlers[BOT_WS_METHODS.resolveDeleteApproval]({
            approvalId: BotApprovalId.make("approval-1"),
            decision: "reject",
          }),
      ],
    ];

    for (const [method, invoke] of cases) {
      const result = yield* invoke().pipe(Effect.result);
      expect(result._tag, method).toBe("Failure");
      if (result._tag === "Failure") {
        expect(result.failure.code, method).toBe("not_available");
      }
    }

    const subscribeResult = yield* Stream.runCollect(handlers[BOT_WS_METHODS.subscribe]()).pipe(
      Effect.result,
    );
    expect(subscribeResult._tag).toBe("Failure");
    if (subscribeResult._tag === "Failure") {
      expect(subscribeResult.failure.code).toBe("not_available");
    }
  }),
);
