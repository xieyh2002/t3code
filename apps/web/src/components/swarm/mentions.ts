import type { SwarmMember, SwarmMention } from "@t3tools/contracts";

const mentionPattern = /(?<![\p{L}\p{N}_.@\\-])@([\p{L}\p{N}_-]+)/gu;
const codePattern =
  /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*(?=\r?$)|(?![\s\S]))|(`+)[^\n]*?\2(?!`)|`+[^\n]*/gm;

function codeFree(body: string) {
  return body.replace(codePattern, (code) => code.replace(/[^\n]/g, "\u0000"));
}

export function mentionChoices(members: readonly SwarmMember[]) {
  return [
    "all",
    "coordinator",
    ...members.filter((member) => member.status !== "killed").map((member) => member.name),
  ];
}

export function parseMentions(
  body: string,
  choices: readonly string[],
): {
  readonly mentions: readonly SwarmMention[];
  readonly unknown: string | undefined;
} {
  const names = new Set(Array.from(codeFree(body).matchAll(mentionPattern), (match) => match[1]!));
  const unknown = [...names].find((name) => !choices.includes(name));
  return { mentions: names.has("all") ? ["all"] : [...names], unknown };
}

export function mentionAtCaret(body: string, caret: number) {
  const prefix = codeFree(body.slice(0, caret)).match(/(?<![\p{L}\p{N}_.@\\-])@([a-z0-9_-]*)$/u);
  if (prefix?.index === undefined) return null;
  const suffix = body.slice(caret).match(/^[a-z0-9_-]*/i)?.[0] ?? "";
  return { from: prefix.index, to: caret + suffix.length, prefix: prefix[1] ?? "" };
}

export function messageSegments(body: string, mentions: readonly SwarmMention[]) {
  const segments: Array<{ text: string; mention: boolean; offset: number }> = [];
  const remaining = new Set(mentions);
  let offset = 0;
  for (const match of codeFree(body).matchAll(mentionPattern)) {
    if (!mentions.includes(match[1]!)) continue;
    const start = match.index;
    if (start > offset) segments.push({ text: body.slice(offset, start), mention: false, offset });
    segments.push({ text: match[0], mention: true, offset: start });
    remaining.delete(match[1]!);
    offset = start + match[0].length;
  }
  if (offset < body.length) segments.push({ text: body.slice(offset), mention: false, offset });
  for (const name of remaining)
    segments.push({ text: ` @${name}`, mention: true, offset: body.length + segments.length });
  return segments;
}
