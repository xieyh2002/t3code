import {
  AuthSettingsWriteScope,
  type ModelSelection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { Settings2Icon, PlusIcon, Trash2Icon } from "lucide-react";
import { useRef, useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import {
  getCustomModelOptionsByInstance,
  getTextGenerationModelOptionsByInstance,
} from "~/modelSelection";
import { providerInstanceEntriesFor, isProviderInstancePickerReady } from "~/providerInstances";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogTrigger,
  DialogPopup,
  DialogTitle,
  DialogHeader,
  DialogDescription,
  DialogPanel,
  DialogFooter,
  DialogClose,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { CrewModelField } from "./CrewModelPicker";

export function CrewSettings({
  threadRef,
  online,
}: {
  threadRef: ScopedThreadRef;
  online: boolean;
}) {
  const [open, setOpen] = useState(false);
  const allowed = useEnvironmentScope(threadRef.environmentId, AuthSettingsWriteScope);
  if (!allowed) return null;
  return (
    <div className="flex justify-end px-2 pt-1">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger render={<Button size="sm" variant="ghost" disabled={!online} />}>
          <Settings2Icon />
          <T>Crew settings</T>
        </DialogTrigger>
        {open ? (
          <SettingsForm threadRef={threadRef} online={online} close={() => setOpen(false)} />
        ) : null}
      </Dialog>
    </div>
  );
}

function SettingsForm({
  threadRef,
  online,
  close,
}: {
  threadRef: ScopedThreadRef;
  online: boolean;
  close: () => void;
}) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const settings = useEnvironmentSettings(environmentId);
  const update = useAtomCommand(serverEnvironment.updateSettings, "Crew settings");
  const thread = useQuietThreadShell(threadRef);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const entries = providerInstanceEntriesFor(providers, settings, thread?.projectId ?? null).filter(
    isProviderInstancePickerReady,
  );
  const members = {
    environmentId,
    entries,
    models: getCustomModelOptionsByInstance(settings, providers),
  };
  const supported = getTextGenerationModelOptionsByInstance(settings, providers);
  const judges = {
    environmentId,
    entries: entries.filter((entry) => supported.has(entry.instanceId)),
    models: supported,
    classifier: true,
  };
  const [fallback, setFallback] = useState(settings.crewRouting?.defaultModel ?? null);
  const [judge, setJudge] = useState(settings.crewRouting?.judge ?? null);
  const nextKey = useRef(0);
  const [rules, setRules] = useState<
    readonly { key: string; intent: string; selection: ModelSelection | null }[]
  >(
    () =>
      settings.crewRouting?.rules.map((rule) => ({ ...rule, key: "saved-" + rule.intent })) ?? [],
  );
  const [saving, setSaving] = useState(false);
  const intents = rules.map((rule) => rule.intent.trim());
  const duplicate = new Set(intents).size !== rules.length;
  const invalid =
    duplicate ||
    rules.some((rule) => !rule.selection || !rule.intent.trim()) ||
    (!fallback && (rules.length > 0 || judge !== null)) ||
    (judge !== null && !rules.length);
  async function save() {
    if (invalid || saving || !online) return;
    setSaving(true);
    const result = await update({
      environmentId,
      input: {
        patch: {
          crewRouting: fallback
            ? {
                defaultModel: fallback,
                judge,
                rules: rules.flatMap((rule) =>
                  rule.selection ? [{ intent: rule.intent.trim(), selection: rule.selection }] : [],
                ),
              }
            : null,
        },
      },
    });
    if (result._tag === "Success") close();
    else setSaving(false);
  }
  return (
    <DialogPopup>
      <DialogHeader>
        <DialogTitle>
          <T>Crew settings</T>
        </DialogTitle>
        <DialogDescription>
          <T>
            Applies to new members in this environment. Unmatched tasks use the default member
            model.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="grid gap-4">
          <CrewModelField
            label={gt`Default member model`}
            {...members}
            empty={gt`Use role presets`}
            value={fallback}
            onChange={setFallback}
          />
          <CrewModelField
            label={gt`Intent classifier`}
            {...judges}
            empty={gt`Use the main thread model`}
            value={judge}
            onChange={setJudge}
          />
          <p className="text-xs text-muted-foreground">
            <T>
              With rules, only the classifier chooses a match. It receives the task and intent
              descriptions.
            </T>
          </p>
          <div className="flex items-center justify-between border-t pt-3">
            <h3 className="text-sm font-medium">
              <T>Intent rules</T>
            </h3>
            <Button
              size="sm"
              variant="outline"
              disabled={rules.length >= 32}
              onClick={() =>
                setRules([
                  ...rules,
                  { key: String(nextKey.current++), intent: "", selection: null },
                ])
              }
            >
              <PlusIcon />
              <T>Add rule</T>
            </Button>
          </div>
          {rules.map((rule, i) => (
            <div key={rule.key} className="grid min-w-0 gap-2 rounded-lg border bg-muted/20 p-3">
              <div className="flex items-center gap-2">
                <Input
                  aria-label={gt`Task intent`}
                  placeholder={gt`Example: Review changes for regressions`}
                  maxLength={500}
                  value={rule.intent}
                  onChange={(e) =>
                    setRules(
                      rules.map((item, n) =>
                        i === n ? { ...item, intent: e.target.value } : item,
                      ),
                    )
                  }
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={gt`Remove rule`}
                  onClick={() => setRules(rules.filter((_, n) => i !== n))}
                >
                  <Trash2Icon />
                </Button>
              </div>
              <CrewModelField
                label={gt`Member model`}
                {...members}
                value={rule.selection}
                onChange={(selection) =>
                  setRules(rules.map((item, n) => (i === n ? { ...item, selection } : item)))
                }
              />
            </div>
          ))}
          {invalid ? (
            <p role="alert" className="text-xs text-destructive">
              <T>
                Select a default model and give each rule a unique intent and model. A dedicated
                classifier needs at least one rule.
              </T>
            </p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button
          variant="ghost"
          disabled={saving}
          onClick={() => {
            setFallback(null);
            setJudge(null);
            setRules([]);
          }}
        >
          <T>Reset</T>
        </Button>
        <DialogClose render={<Button variant="outline" />}>
          <T>Cancel</T>
        </DialogClose>
        <Button disabled={invalid || saving || !online} onClick={() => void save()}>
          <T>Save</T>
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}
