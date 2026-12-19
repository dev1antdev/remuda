// The Changes lens's risk strip above the diff: the Claude Code settings warning in one line with How to fix that
// unfolds today's words, and a disclosure each for the collisions and the second opinion — the panels closed until
// asked for. Never the value that looks like a secret.

import { useId, useState } from "react";
import type { Collision } from "@/features/roster/api";
import { t, tn } from "@/lib/i18n";
import { Icon, Logo, Notice } from "@/ui";
import { CollisionNotice } from "./CollisionNotice";
import { OpinionBlock } from "./OpinionBlock";
import { headWords, type Opinion, type OpinionComment } from "./opinion";
import { settingsNotes, type SettingsAudit } from "./secrets";

export function RiskStrip({ machineId, settings, collisions, opinion, reviewer, asking, apart, moved, onAdopt, onAdoptAll, onDismiss, onDismissAll }: {
  machineId: string;
  settings: SettingsAudit[] | undefined;
  collisions: Collision[];
  opinion: Opinion | null;
  reviewer: string;
  asking: boolean; // the reviewer waits for the person in its tab
  apart: OpinionComment[]; // on files the lens does not list
  moved: OpinionComment[]; // on files changed since it was asked
  onAdopt: (comment: OpinionComment) => void;
  onAdoptAll: () => void;
  onDismiss: (id: number) => void;
  onDismissAll: () => void;
}) {
  const baseId = useId();
  const [dismissed, setDismissed] = useState(""); // what the person set aside: the notes come back once they say something else
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set()); // the notes whose How to fix is open
  const [collisionsOpen, setCollisionsOpen] = useState(false);
  const [opinionOpen, setOpinionOpen] = useState(false);
  const notes = settingsNotes(settings);
  const shown = notes.map((note) => note.text).join("\n");
  const visible = dismissed === shown ? [] : notes;
  if (visible.length === 0 && collisions.length === 0 && !opinion) return null;
  const collisionsId = `${baseId}-collisions`;
  const opinionId = `${baseId}-opinion`;
  const toggleFix = (path: string) =>
    setUnfolded((before) => {
      const next = new Set(before);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  return (
    <div className="review-risks">
      {visible.map((note, index) => {
        const detailId = `${baseId}-note-${index}`;
        const open = unfolded.has(note.path);
        return (
          <Notice key={note.path} tone={note.tone} icon="alert-triangle" className="review-secret" onDismiss={() => setDismissed(shown)}>
            <strong className="review-secret-title">{note.title}</strong>
            <code className="review-secret-where">{note.where}</code>
            <button type="button" className="linkish review-secret-fix" aria-expanded={open} aria-controls={detailId} onClick={() => toggleFix(note.path)}>
              {t("How to fix")}
            </button>
            {open && (
              <span id={detailId} className="review-secret-details">
                {note.text} {note.fix}
              </span>
            )}
          </Notice>
        );
      })}
      {(collisions.length > 0 || opinion) && (
        <div className="review-risk-row">
          {collisions.length > 0 && (
            <button type="button" className={`linkish review-risk-toggle is-collisions${collisions.some((collision) => collision.lines) ? " is-lines" : ""}`} aria-expanded={collisionsOpen} aria-controls={collisionsId} onClick={() => setCollisionsOpen((open) => !open)}>
              <Icon name="zap" size={12} /> {tn(collisions.length, "{n} collision", "{n} collisions")}
            </button>
          )}
          {opinion && (
            <button type="button" className={`linkish review-risk-toggle is-opinion${opinion.state === "running" ? " running" : ""}`} aria-expanded={opinionOpen} aria-controls={opinionId} onClick={() => setOpinionOpen((open) => !open)}>
              <Logo agent={opinion.agent} />
              <span className="review-risk-opinion-title">
                <span className="review-risk-opinion-lead">{t("Second opinion ·")} </span>
                {reviewer}
              </span>{" "}
              · <span className="review-risk-opinion-words">{headWords(opinion, reviewer, asking)}</span>
            </button>
          )}
        </div>
      )}
      {collisions.length > 0 && (
        <div className="review-risk-panel" id={collisionsId} hidden={!collisionsOpen}>
          <CollisionNotice machineId={machineId} collisions={collisions} />
        </div>
      )}
      {opinion && (
        <div className="review-risk-panel" id={opinionId} hidden={!opinionOpen}>
          <OpinionBlock opinion={opinion} reviewer={reviewer} asking={asking} apart={apart} moved={moved} onAdopt={onAdopt} onAdoptAll={onAdoptAll} onDismiss={onDismiss} onDismissAll={onDismissAll} />
        </div>
      )}
    </div>
  );
}
