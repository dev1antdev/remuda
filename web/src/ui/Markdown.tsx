import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { findPaths } from "@/lib/paths";
import { highlightLines, langOf } from "@/lib/highlight";
import type { OpenFile } from "@/features/files/target";
import Icon from "@/ui/icons";
import { tokenNodes } from "@/ui/Tokens";
import { copyText, openUrl } from "@/lib/host";
import { t } from "@/lib/i18n";
import TableCell from "@/ui/TableCell";
import { INLINE } from "@/ui/cellText";
import { Mermaid } from "@/ui/Mermaid";
import { isMermaid } from "@/ui/mermaidLook";
import { LONG_LINE, parseBlocks, type Block } from "@/ui/markdownBlocks";

// links open in a new tab — never by navigating this page — unless the screen follows some itself (follow answers true:
// a pull request's address opens the pull request panel); ⌘ or Ctrl with the click always opens the tab
const link = (url: string, follow?: Follow | null) => (e: MouseEvent) => {
  e.preventDefault();
  if (follow && !e.metaKey && !e.ctrlKey && follow(url)) return;
  openUrl(url);
};
const anchor = (url: string, children: ReactNode, key: string, follow?: Follow | null) => (
  <a key={key} href={url} target="_blank" rel="noopener noreferrer" onClick={link(url, follow)}>
    {children}
  </a>
);

// Follow is a screen's own way with a link: true when it took the link
export type Follow = (url: string) => boolean;

// FollowLinks is set over a conversation whose links a screen follows itself (the chat lens: a pull request's panel)
export const FollowLinks = createContext<Follow | null>(null);

// A small Markdown renderer for agent answers: React nodes directly, no HTML
// string, nothing to sanitize. The blocks come from markdownBlocks.ts; this
// file draws them — headings, nested lists, fenced code, quotes, tables,
// rules — with inline marks and file paths as buttons.

// ---- inline ----


// renderInline; inside a link's text nothing else is clickable (links null): an interactive element inside another is invalid markup
function renderInline(text: string, links: Links | null, key = "i"): ReactNode[] {
  if (text.length > LONG_LINE) return [<Fragment key={key}>{text}</Fragment>];
  const out: ReactNode[] = [];
  let at = 0;
  let n = 0;
  for (const m of text.matchAll(INLINE)) {
    const idx = m.index ?? 0;
    if (idx > at) out.push(...plain(text.slice(at, idx), links, `${key}${n++}`));
    const k = `${key}${n++}`;
    if (m[2] !== undefined) out.push(<code key={k} className="md-code">{m[2]}</code>);
    else if (m[3] !== undefined) {
      if (links) out.push(anchor(m[4]!, renderInline(m[3], null, k), k, links.follow));
      else out.push(<Fragment key={k}>{m[0]}</Fragment>);
    } else if (m[5] !== undefined || m[6] !== undefined)
      out.push(<strong key={k}>{renderInline((m[5] ?? m[6])!, links, k)}</strong>);
    else if (m[7] !== undefined || m[8] !== undefined)
      out.push(<em key={k}>{renderInline((m[7] ?? m[8])!, links, k)}</em>);
    else if (m[9] !== undefined) out.push(<s key={k}>{renderInline(m[9], links, k)}</s>);
    else if (m[10] !== undefined) {
      const url = m[10].replace(/[.,;:!?]+$/, "");
      out.push(links ? anchor(url, url, k, links.follow) : <Fragment key={k}>{url}</Fragment>);
      if (url.length < m[10].length) out.push(m[10].slice(url.length));
    }
    at = idx + m[0].length;
  }
  if (at < text.length) out.push(...plain(text.slice(at), links, `${key}${n++}`));
  return out;
}

// Links is how a text's paths open: the file viewer, and whether the text is a Windows machine's (its paths by backslashes)
type Links = { open: OpenFile; windows: boolean; follow?: Follow | null };

// WindowsPaths is set over a Windows machine's conversation, so its answers' C:\…\Form1.cs and src\App.xaml.cs link
export const WindowsPaths = createContext(false);

// plain text: file paths become buttons (none inside a link's text)
function plain(text: string, links: Links | null, key: string): ReactNode[] {
  const matches = links ? findPaths(text, links.windows) : [];
  if (matches.length === 0) return [<Fragment key={key}>{text}</Fragment>];
  const out: ReactNode[] = [];
  let at = 0;
  matches.forEach((m, i) => {
    if (m.start > at) out.push(<Fragment key={`${key}t${i}`}>{text.slice(at, m.start)}</Fragment>);
    out.push(
      <button key={`${key}p${i}`} type="button" className="path-link" onClick={() => links!.open({ path: m.path, line: m.line })}>
        {m.text}
      </button>,
    );
    at = m.end;
  });
  if (at < text.length) out.push(<Fragment key={`${key}tail`}>{text.slice(at)}</Fragment>);
  return out;
}

// ---- blocks → React ----

// diagrams draws a mermaid fence as its diagram (the chat lens, the viewer, a task's comments); elsewhere it stays code
export function Markdown({ text, onOpenFile, diagrams = false }: { text: string; onOpenFile: OpenFile; diagrams?: boolean }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  const windows = useContext(WindowsPaths);
  const follow = useContext(FollowLinks);
  const links = useMemo(() => ({ open: onOpenFile, windows, follow }), [onOpenFile, windows, follow]);
  return <div className="md">{renderBlocks(blocks, links, "b", diagrams)}</div>;
}

function renderBlocks(blocks: Block[], links: Links, key: string, diagrams: boolean): ReactNode[] {
  return blocks.map((b, i) => {
    const k = `${key}${i}`;
    switch (b.t) {
      case "p":
        return (
          <p key={k}>
            {b.lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {renderInline(l, links, `${k}l${j}`)}
              </Fragment>
            ))}
          </p>
        );
      case "h": {
        const Tag = `h${Math.min(6, b.level + 2)}` as "h3" | "h4" | "h5" | "h6";
        return <Tag key={k} className={`md-h md-h${b.level}`}>{renderInline(b.text, links, k)}</Tag>;
      }
      case "code":
        return diagrams && isMermaid(b.lang) ? <MermaidBlock key={k} lang={b.lang} code={b.code} /> : <CodeBlock key={k} lang={b.lang} code={b.code} />;
      case "quote":
        return <blockquote key={k}>{renderBlocks(b.blocks, links, k, diagrams)}</blockquote>;
      case "hr":
        return <hr key={k} />;
      case "table":
        return (
          <div key={k} className="md-table-wrap">
            <table>
              <thead>
                <tr>
                  {b.head.map((c, j) => (
                    <TableCell key={j} as="th" source={c}>
                      {renderInline(c, links, `${k}h${j}`)}
                    </TableCell>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={ri}>
                    {b.head.map((_, j) => (
                      <TableCell key={j} as="td" source={r[j] ?? ""}>
                        {renderInline(r[j] ?? "", links, `${k}r${ri}c${j}`)}
                      </TableCell>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "list": {
        const Tag = b.ordered ? "ol" : "ul";
        return (
          <Tag key={k} start={b.ordered ? b.start : undefined}>
            {b.items.map(({ blocks, checked }, j) => (
              <li key={j} className={checked === null ? undefined : checked ? "task done" : "task"}>
                {checked !== null && <input type="checkbox" checked={checked} disabled />}
                {renderBlocks(blocks, links, `${k}i${j}`, diagrams)}
              </li>
            ))}
          </Tag>
        );
      }
    }
  });
}

// MermaidBlock is a mermaid fence drawn as its diagram, its source a press away; a source mermaid cannot read stays
// code, with the reason under the bar
function MermaidBlock({ lang, code }: { lang: string; code: string }) {
  const [source, setSource] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setError(""), [code]);
  const toggle = !error && (
    <button type="button" className="linkish md-pre-toggle" onClick={() => setSource((shown) => !shown)}>
      <Icon name={source ? "eye" : "code"} size={12} /> {source ? t("Diagram") : t("Source")}
    </button>
  );
  const note = error ? <div className="mermaid-error">{t("Mermaid could not read it: {error}", { error })}</div> : null;
  return <CodeBlock lang={lang} code={code} extra={toggle} note={note} body={source || error ? undefined : <Mermaid source={code} onError={setError} />} />;
}

// CodeBlock is a fence: its language in the bar, a copy button, the first 40 lines until unfolded, the code coloured
// by lib/highlight when the language is known (a fence without one, or a dump past the cap, stays one plain string);
// a body in the code's place draws it otherwise (a diagram), extra sits in the bar and a note under it
function CodeBlock({ lang, code, extra, note, body }: { lang: string; code: string; extra?: ReactNode; note?: ReactNode; body?: ReactNode }) {
  const lines = code.split("\n");
  const long = lines.length > 40;
  const [open, setOpen] = useState(!long);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  const language = langOf(lang);
  const coloured = useMemo(() => (language ? highlightLines(code, language) : null), [code, language]);
  const shown = open ? code : lines.slice(0, 40).join("\n");
  const shownLines = coloured && (open ? coloured : coloured.slice(0, 40));
  return (
    <div className={body ? "md-pre md-diagram" : "md-pre"}>
      <div className="md-pre-bar">
        <span>{lang || t("code")}</span>
        {extra}
        <button
          type="button"
          className="linkish"
          onClick={() => {
            void copyText(code).then((ok) => {
              if (!ok) return;
              setCopied(true);
              clearTimeout(copiedTimer.current);
              copiedTimer.current = setTimeout(() => setCopied(false), 1200);
            });
          }}
        >
          <Icon name={copied ? "check" : "copy"} size={12} /> {copied ? t("copied") : t("copy")}
        </button>
      </div>
      {note}
      {body ?? (
        <pre>
          <code>
            {shownLines
              ? shownLines.map((tokens, i) => (
                  <Fragment key={i}>
                    {i > 0 && "\n"}
                    {tokenNodes(tokens)}
                  </Fragment>
                ))
              : shown}
          </code>
        </pre>
      )}
      {!body && long && (
        <button type="button" className="linkish md-more" onClick={() => setOpen((o) => !o)}>
          {open ? t("Show less") : t("Show all {n} lines", { n: lines.length })}
        </button>
      )}
    </div>
  );
}
