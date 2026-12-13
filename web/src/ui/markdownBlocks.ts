// The Markdown parser behind ui/Markdown.tsx: a small, pure reader of agent answers — headings, paragraphs, nested
// lists (task lists too), fenced code, blockquotes, tables, rules. No React, no DOM; the renderer draws its blocks.

import { closesFence } from "@/lib/highlight";

export type Block =
  | { t: "p"; lines: string[] }
  | { t: "h"; level: number; text: string }
  | { t: "code"; lang: string; code: string }
  | { t: "quote"; blocks: Block[] }
  | { t: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "hr" };

// The fence's mark and the heading's hashes are matched alone and the rest of the line read in code: a pattern with two
// runs of \s around the info string or the closing hashes cost a line of sixty thousand spaces six seconds.
const FENCE_MARK = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING_MARK = /^\s{0,3}(#{1,6})\s+/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const LIST = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const TABLE_CELL = /^:?-{2,}:?$/;

// fenceOf is the mark and the info string of a line that opens a fence: the info one word, blanks around it allowed
function fenceOf(line: string): { marker: string; info: string } | null {
  const mark = line.match(FENCE_MARK);
  if (!mark) return null;
  const info = line.slice(mark[0].length).trim();
  return /\s/.test(info) ? null : { marker: mark[1]!, info };
}

// headingOf is a heading's level and text; a closing run of # counts only after a space: "## Rewriting in C#" keeps its C#
function headingOf(line: string): { level: number; text: string } | null {
  const mark = line.match(HEADING_MARK);
  if (!mark) return null;
  const text = line.slice(mark[0].length).trimEnd();
  let hashes = text.length;
  while (hashes > 0 && text[hashes - 1] === "#") hashes--;
  const closed = hashes > 0 && hashes < text.length && /\s/.test(text[hashes - 1]!);
  return { level: mark[1]!.length, text: closed ? text.slice(0, hashes).trimEnd() : text };
}

// tableRule says whether a line is the rule under a table's head: cells of two dashes or more, a colon at either end
// for the alignment, between pipes, the outer pipes optional
function tableRule(line: string): boolean {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split("|").every((cell) => TABLE_CELL.test(cell.trim()));
}

// A list item: its blocks, and for a task item ("[ ] …" / "[x] …") its state.
type ListItem = { blocks: Block[]; checked: boolean | null };

// Deeper than this, quotes and lists read as text: a line of three thousand ">" or "- " marks would otherwise recurse past the stack.
const MAX_NESTING = 16;
// A line this long is a paste, not prose: no marks, no links — the inline regex costs its square on a run of one character.
export const LONG_LINE = 10_000;

export function parseBlocks(src: string, depth = 0): Block[] {
  const lines = src.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let i = 0;

  const para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push({ t: "p", lines: para.splice(0) });
  };
  while (i < lines.length) {
    const line = lines[i]!;

    if (line.trim() === "") {
      flushPara();
      i++;
      continue;
    }

    const fence = fenceOf(line);
    // a backtick fence's info string holds no backtick: "```code```" on a line of its own is a code span, not a fence that swallows the rest
    if (fence && !(fence.marker.startsWith("`") && fence.info.includes("`"))) {
      flushPara();
      const { marker, info: lang } = fence;
      const code: string[] = [];
      i++;
      while (i < lines.length && !closesFence(lines[i]!, marker)) code.push(lines[i++]!);
      i++; // closing fence (or EOF)
      out.push({ t: "code", lang, code: code.join("\n") });
      continue;
    }

    const h = headingOf(line);
    if (h) {
      flushPara();
      out.push({ t: "h", ...h });
      i++;
      continue;
    }

    if (HR.test(line)) {
      flushPara();
      out.push({ t: "hr" });
      i++;
      continue;
    }

    if (depth < MAX_NESTING && QUOTE.test(line)) {
      flushPara();
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) inner.push(lines[i++]!.match(QUOTE)![1]!);
      out.push({ t: "quote", blocks: parseBlocks(inner.join("\n"), depth + 1) });
      continue;
    }

    if (depth < MAX_NESTING && LIST.test(line)) {
      flushPara();
      const first = line.match(LIST)!;
      const indent = first[1]!.length;
      const ordered = /\d/.test(first[2]!);
      const start = ordered ? parseInt(first[2]!, 10) : 1;
      const items: ListItem[] = [];
      while (i < lines.length) {
        const m = lines[i]!.match(LIST);
        if (!m || m[1]!.length !== indent || /\d/.test(m[2]!) !== ordered) break;
        // the item's own text plus every following line indented deeper, blank lines before deeper lines included
        const body: string[] = [m[3]!];
        i++;
        while (i < lines.length) {
          const l = lines[i]!;
          if (l.trim() === "") {
            if (i + 1 < lines.length && leading(lines[i + 1]!) > indent) {
              body.push("");
              i++;
              continue;
            }
            break;
          }
          if (leading(l) > indent) {
            body.push(l.slice(Math.min(leading(l), indent + 2)));
            i++;
            continue;
          }
          break;
        }
        let checked: boolean | null = null;
        const task = body[0]!.match(/^\[([ xX])\]\s+/);
        if (task) {
          checked = task[1] !== " ";
          body[0] = body[0]!.slice(task[0].length);
        }
        items.push({ blocks: parseBlocks(body.join("\n"), depth + 1), checked });
      }
      out.push({ t: "list", ordered, start, items });
      continue;
    }

    if (line.includes("|") && i + 1 < lines.length && tableRule(lines[i + 1]!)) {
      flushPara();
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim() !== "") rows.push(cells(lines[i++]!));
      out.push({ t: "table", head, rows });
      continue;
    }

    para.push(line);
    i++;
  }
  flushPara();
  return out;
}

function leading(l: string): number {
  return l.length - l.trimStart().length;
}

function cells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}
