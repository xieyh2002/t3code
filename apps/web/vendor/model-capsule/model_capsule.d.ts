import type { BridgeHost } from "../../src/components/chat/capsule/adapter";

type Host = BridgeHost & { modelPickerOpen: boolean };
interface Capsule {
  sync(host: Host): void;
  dispose(): void;
}
export function createModelCapsule(container: HTMLElement, host: Host): Capsule;
