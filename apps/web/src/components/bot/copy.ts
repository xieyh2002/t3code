import { msg } from "gt-react";

export const botTitle = msg("Bots");
export const botMemoryLabel = msg({ context: "persistent memory of a Bot" })`Memory`;
export const roleCopy = {
  secretary: msg("Secretary Bot"),
  project: msg("Project Bot"),
  specialist: msg("Specialist Bot"),
};
export const memoryCopy = {
  soul: msg("Identity boundaries"),
  core_memory: msg("Core memory"),
  learnings: msg("Practical learnings"),
};
export const tabCopy = {
  config: { title: msg("Configuration and chat"), short: msg("Configuration") },
  memory: { title: msg("Memory and personality"), short: botMemoryLabel },
  runs: { title: msg("Run and invocation audit"), short: msg("Audit") },
};

export function deleteNoticeCopy({ result, name }: import("./state").DeleteNotice) {
  switch (result) {
    case "rejected":
      return msg("Rejected. The Bot and its memory were kept.");
    case "deleted":
      return msg`Deleted “${{ name }}” and its memory.`;
    case "cleanup-unknown":
      return msg`Deleted “${{ name }}”. Memory directory cleanup could not be confirmed.`;
  }
}
