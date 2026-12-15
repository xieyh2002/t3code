import { ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import { classifyIntent, decodeJsonReply, fromRunner } from "./textGenerationOperations.ts";

const cleanupPromptSentBy = (options?: { readonly enforcesOutputSchema?: boolean }) => {
  let prompt = "";
  const textGeneration = fromRunner(
    "test",
    (request) => {
      prompt = request.prompt;
      return decodeJsonReply(request, "test", '{"transcription":"Hello world."}');
    },
    options,
  );
  return textGeneration
    .generateTranscriptionPostProcessing({
      cwd: "/",
      prompt: "Clean up the transcript.",
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    })
    .pipe(
      Effect.map(() => prompt),
      Effect.runPromise,
    );
};

describe("generateTranscriptionPostProcessing", () => {
  it("asks prompt-only runners for the JSON reply they decode", async () => {
    expect(await cleanupPromptSentBy()).toContain(
      'Return only a JSON object with a single "transcription"',
    );
  });

  it("does not ask for JSON when the runner enforces the output schema", async () => {
    expect(await cleanupPromptSentBy({ enforcesOutputSchema: true })).toBe(
      "Clean up the transcript.",
    );
  });
});

it("意图判断将任务视为数据，只接受整数编号", async () => {
  const input = {
    cwd: "/",
    projectId: ProjectId.make("test"),
    modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "judge" },
    task: '请审查 "登录" 改动',
    intents: ["文档", "代码审查"],
  };
  const invoke = (reply: string) =>
    classifyIntent(
      fromRunner("test", (request) => {
        expect(request.modelSelection).toEqual(input.modelSelection);
        expect(JSON.parse(request.prompt.split("\n").at(-1) ?? "")).toEqual({
          task: input.task,
          intents: input.intents,
        });
        return decodeJsonReply(request, "test", reply);
      }),
      input,
    ).pipe(Effect.runPromise);
  await expect(invoke('{"choice":2}')).resolves.toEqual({ choice: 2 });
  await expect(invoke('{"choice":"other-model"}')).rejects.toThrow();
});
