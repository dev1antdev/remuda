// The Russian dictionary against the page's source: an entry nothing reaches fails, and so does a string the page hands
// t(), tn() or tc() with no Russian entry, but for the few kept English on purpose.

import { describe, expect, it } from "vitest";
import { setLang, type Dictionary } from "../i18n";
import { ACCENTS, accentName } from "../theme";
import { ru } from "./ru";

const areas = import.meta.glob<Record<string, Dictionary>>("./ru/*.ts", { eager: true });
const sources = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

// A string the page hands t() that stays English in every language, and why.
const ENGLISH: { key: string; why: string }[] = [
  ...["Claude Code", "Codex", "Gemini CLI", "Kimi Code"].map((key) => ({ key, why: "an agent's product name" })),
  ...["Opus", "Sonnet", "Haiku"].map((key) => ({ key, why: "a model's name" })),
  ...["Ctrl", "Alt", "End"].map((key) => ({ key, why: "a key's name on the key bar, as printed on the keyboard" })),
  { key: "--permission-mode plan", why: "a command-line flag" },
  { key: "remuda code", why: "the command the person types" },
  ...["Fetch", "Pull", "Push"].map((key) => ({ key, why: "git's own verbs, which the Russian page keeps in English as everywhere else in the dictionary" })),
  { key: "Language: English", why: "each language's palette row names itself in its own language" },
];

// A key no source holds whole, since a helper builds it from pieces, and which one.
const BUILT_AT_RUNTIME: { key: string; why: string }[] = [
  { key: "{n} more lines above", why: "Hunk.tsx's UnfoldStep builds {n} more lines ${side}" },
  { key: "{n} more lines below", why: "Hunk.tsx's UnfoldStep builds {n} more lines ${side}" },
];

const LITERAL = String.raw`("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')`;
const TC_PAIR = new RegExp(String.raw`(?<![\w.$])tc\(\s*${LITERAL}\s*,\s*${LITERAL}`, "g");
const TC_CONTEXT = new RegExp(String.raw`(?<![\w.$])tc\(\s*${LITERAL}\s*,`, "g");
const TN_MANY = new RegExp(String.raw`(?<![\w.$])tn\([^"'\x60;]*?,\s*${LITERAL}\s*,\s*${LITERAL}`, "gs");
const T_KEY = new RegExp(String.raw`(?<![\w.$])tr?\(\s*${LITERAL}`, "g");
const PLURAL_WORD = /\bplural\([^;]*?,\s*"([^"]+)"\)/g;

// unquote is a string literal's value, its quotes double (JSON's own) or single (ops.ts's t('… "-" …'))
const unquote = (literal: string): string => {
  const body = literal.slice(1, -1);
  const json = literal.startsWith("'") ? body.replace(/\\.|"/g, (piece) => (piece === '"' ? '\\"' : piece === "\\'" ? "'" : piece)) : body;
  return JSON.parse(`"${json}"`) as string;
};
const withoutComments = (source: string): string =>
  source
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/\*|\*)/.test(line))
    .join("\n");
const translated = (key: string): boolean => Object.hasOwn(ru, key);

// What the page's source names: the keys of its literal calls, the tc pairs, the contexts tc is handed a variable
// under, the plural() words, and the code left once those calls are cut out of it.
const named: { path: string; key: string }[] = [];
const pairs: { path: string; context: string; text: string }[] = [];
const dynamicContexts = new Set<string>();
const pluralKeys = new Set<string>();
const remainders: string[] = [];
for (const [path, source] of Object.entries(sources)) {
  if (/\.test\.tsx?$/.test(path) || /^\/src\/lib\/i18n(\.ts$|\/)/.test(path)) continue;
  let code = withoutComments(source);
  for (const match of code.matchAll(PLURAL_WORD)) pluralKeys.add(`{n} ${match[1]}s`);
  code = code.replace(TC_PAIR, (_call, context: string, text: string) => {
    pairs.push({ path, context: unquote(context), text: unquote(text) });
    return "";
  });
  code = code.replace(TC_CONTEXT, (_call, context: string) => {
    dynamicContexts.add(unquote(context));
    return "";
  });
  code = code.replace(TN_MANY, (_call, _one: string, many: string) => {
    named.push({ path, key: unquote(many) });
    return "";
  });
  code = code.replace(T_KEY, (_call, key: string) => {
    named.push({ path, key: unquote(key) });
    return "";
  });
  remainders.push(code);
}

const rest = remainders.join("\n");
const quoted = (word: string): boolean => rest.includes(JSON.stringify(word));
const sourceKeys = new Set([...named.map(({ key }) => key), ...pairs.flatMap(({ context, text }) => [`${context}|${text}`, text])]);
setLang("en");
const builtKeys = new Set([...ACCENTS.map(accentName), ...pluralKeys, ...BUILT_AT_RUNTIME.map(({ key }) => key)]);

function reached(key: string): boolean {
  if (sourceKeys.has(key) || builtKeys.has(key)) return true;
  const bar = key.indexOf("|");
  if (bar < 0) return quoted(key);
  return dynamicContexts.has(key.slice(0, bar)) && quoted(key.slice(bar + 1));
}

describe("the Russian dictionary against the page's source", () => {
  it("keeps no entry that no source reaches", () => {
    const orphans: string[] = [];
    for (const [file, area] of Object.entries(areas)) {
      for (const dict of Object.values(area)) {
        for (const key of Object.keys(dict)) if (!reached(key)) orphans.push(`${file}: ${JSON.stringify(key)}`);
      }
    }
    expect(orphans).toEqual([]);
  });

  it("translates every string the page hands t(), tn() or tc(), but the ones kept English", () => {
    const english = new Set(ENGLISH.map(({ key }) => key));
    const missing = new Set<string>();
    for (const { path, key } of named) if (!translated(key) && !english.has(key)) missing.add(`${path}: ${JSON.stringify(key)}`);
    for (const { path, context, text } of pairs) {
      if (!translated(`${context}|${text}`) && !translated(text)) missing.add(`${path}: ${JSON.stringify(`${context}|${text}`)}`);
    }
    expect([...missing]).toEqual([]);
  });

  it("keeps its allow-lists true: an English string named and untranslated, a built key translated", () => {
    const namedKeys = new Set(named.map(({ key }) => key));
    const wrong = [
      ...ENGLISH.filter(({ key }) => !namedKeys.has(key)).map(({ key }) => `ENGLISH ${JSON.stringify(key)}: no source names it`),
      ...ENGLISH.filter(({ key }) => translated(key)).map(({ key }) => `ENGLISH ${JSON.stringify(key)}: has a Russian entry`),
      ...BUILT_AT_RUNTIME.filter(({ key }) => !translated(key)).map(({ key }) => `BUILT_AT_RUNTIME ${JSON.stringify(key)}: has no Russian entry`),
    ];
    expect(wrong).toEqual([]);
  });
});
