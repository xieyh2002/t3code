import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { request } from "@t3tools/client-runtime/rpc";
import { assetUrlStateFromResult } from "@t3tools/client-runtime/state/assets";
import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationReadScope,
  BOT_AVATAR_DEFAULT,
  BotId,
  WS_METHODS,
  type AssetCreateUrlResult,
  type AssetResource,
  type BotAvatar,
  type BotAvatarWriteInput,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { useContext } from "react";
import { connectionAtomRuntime } from "~/connection/runtime";
import { environmentPresentations } from "~/state/presentation";
import { environmentSession, sessionHasScope } from "~/state/session";
import type { BotAvatarImage } from "./avatarImage";

export type BotAvatarChoice = BotAvatar | BotAvatarImage;

export function sameAvatar(a: BotAvatarChoice, b: BotAvatarChoice): boolean {
  if (a.kind === "default") return b.kind === "default";
  if (a.kind === "preset")
    return b.kind === "preset" && a.accent === b.accent && a.mascot === b.mascot;
  if (a.kind === "local") return b.kind === "local" && a.blob === b.blob;
  return b.kind === "custom" && a.revision === b.revision && a.mimeType === b.mimeType;
}

export function avatarWrite(avatar: BotAvatarChoice): BotAvatarWriteInput | undefined {
  if (avatar.kind === "custom") return undefined;
  if (avatar.kind === "local") return { kind: "custom", dataUrl: avatar.dataUrl };
  return avatar;
}

export function avatarReceipt(avatar: BotAvatarChoice): BotAvatar {
  return avatar.kind === "local"
    ? { kind: "custom", revision: avatar.revision, mimeType: avatar.mimeType }
    : avatar;
}

type AvatarResource = Extract<AssetResource, { _tag: "bot-avatar" }>;
const idle = Atom.make(AsyncResult.initial<AssetCreateUrlResult>());
const urlLifetime = 30 * 60_000;
const mintSlots = Semaphore.makeUnsafe(6);
const avatarUrl = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  label: "bot-avatar:url",
  execute: Effect.fn("BotAvatar.createUrl")(function* ({
    identity,
    resource,
  }: {
    identity: string;
    resource: AvatarResource;
  }) {
    const registry = yield* AtomRegistry.AtomRegistry;
    const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
    const session = environmentSession.sessionStateAtom(supervisor.target.environmentId);
    const sameIdentity = () => {
      const current = registry.get(session);
      return (
        sessionHasScope(current, AuthOrchestrationReadScope) &&
        AsyncResult.getOrElse(current, () => null)?.sessionId === identity
      );
    };
    if (!sameIdentity()) return yield* Effect.never;
    const result = yield* request(WS_METHODS.assetsCreateUrl, { resource }).pipe(
      mintSlots.withPermit,
    );
    return sameIdentity() ? result : yield* Effect.never;
  }),
  staleTimeMs: urlLifetime,
  idleTtlMs: urlLifetime,
});

const probeResource: AvatarResource = {
  _tag: "bot-avatar",
  botId: BotId.make("avatar-capability"),
  revision: "0000000000000000",
  mimeType: "image/png",
};

export function botAvatarCapability(environmentId: EnvironmentId, identity: string) {
  // The signer recognizes the resource kind without reading an image. Older hosts reject the RPC payload.
  return avatarUrl({ environmentId, input: { identity, resource: probeResource } });
}

const resolvedAvatar = Atom.family((key: string) => {
  const [environmentId, identity, botId, revision, mimeType] = JSON.parse(key) as [
    EnvironmentId,
    string,
    BotId,
    string,
    BotAvatarResourceMime,
  ];
  const resource: AvatarResource = { _tag: "bot-avatar", botId, revision, mimeType };
  const query = avatarUrl({ environmentId, input: { identity, resource } });
  const resolved = Atom.make((get) => {
    const result = get(query);
    const prepared = get(environmentSession.preparedConnectionValueAtom(environmentId));
    if (
      result._tag === "Failure" &&
      (result.waiting ||
        get(environmentPresentations.connectionPhaseAtom(environmentId)) !== "connected")
    ) {
      return { _tag: "Loading" as const };
    }
    return assetUrlStateFromResult(
      result,
      prepared._tag === "Some" ? prepared.value.httpBaseUrl : null,
    );
  }).pipe(Atom.setIdleTTL(urlLifetime));
  return { query, resolved };
});
type BotAvatarResourceMime = AvatarResource["mimeType"];

const avatarRetry = Atom.family((_key: string) => Atom.make(0).pipe(Atom.setIdleTTL(urlLifetime)));

export function useBotAvatarAsset(
  environmentId: EnvironmentId,
  identity: string,
  resource: AvatarResource,
) {
  const registry = useContext(RegistryContext);
  const key = [environmentId, identity, resource.botId, resource.revision];
  const { query, resolved } = resolvedAvatar(JSON.stringify([...key, resource.mimeType]));
  const sequence = avatarRetry(JSON.stringify(key));
  return {
    state: useAtomValue(resolved),
    retrySequence: useAtomValue(sequence),
    retry() {
      registry.update(sequence, (previous) => previous + 1);
      registry.refresh(query);
    },
  };
}

export function useBotAvatarCapability(environmentId: EnvironmentId, identity: string | null) {
  const probe = useAtomValue(
    identity === null ? idle : botAvatarCapability(environmentId, identity),
  );
  return probe._tag === "Success"
    ? "supported"
    : probe._tag === "Failure" && !probe.waiting
      ? "unsupported"
      : "checking";
}

export function botAvatarOrDefault(bot: { avatar?: BotAvatar }) {
  return bot.avatar ?? BOT_AVATAR_DEFAULT;
}
