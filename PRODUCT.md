# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

A power user running several AI coding agents (Claude Code, Codex, Gemini CLI, Kimi Code, opencode) across their own machines: a Mac, a Raspberry Pi that serves the cockpit, a Windows PC, other PCs reached over SSH. They work from a desk all day and from a phone away from it. The job: see which agent needs them, answer it, read what an agent changed, and decide what lands, without walking to each machine. Built for the owner's own fleet and a few developers like them; others can self-host it, but decisions are made for one person's workflow, not a team.

## Product Purpose

A self-hosted web and phone cockpit for the AI coding agents on the person's machines. It shows each agent's state, its conversation, its live terminal, its changes and git history, pull requests, Jira issues, schedules, and each machine's vitals and updates. Success is that the person never has to check on an agent by hand and is never surprised by something the tool did on its own.

## Positioning

The agents run in remuda-core, and the page is only a window onto them. remuda keeps no session state, so restarting it never touches a running agent. It is one auditable Go binary with the UI embedded, self-hosted, with nothing phoning home. A neighbouring tool that owns the agents' processes or relays through a third party could not truthfully claim this.

## Operating Context

- remuda serves from a machine on the person's tailnet (currently a Pi) and reaches each other machine over one OpenSSH ControlMaster, using the person's own keys and `~/.ssh/config`.
- Used all day on a desk, and in short phone sessions, often to answer an agent that is waiting.
- English and Russian interfaces.
- The person's repositories, worktrees and agents' own session folders are read; they are written only at the person's press.

## Capabilities and Constraints

Evidence from the repository's own rules (`CLAUDE.md`, `AGENTS.md`), to be preserved:

- remuda-core owns every process and status; remuda never spawns, kills or tracks an agent itself.
- Transcripts and `~/.claude` are read-only. Input reaches an agent only through the core, and what a person typed is never queued, retried or auto-sent.
- Writes to a working tree, git and GitHub happen only when the person presses the button on the page and, where something is lost or rewritten, confirms it. Never from a schedule, a queue, a trigger, an agent's key or a viewer link.
- Every route except health and login requires the token. A viewer link and an agent key are narrower still.
- Nothing phones home beyond the version checks and the few lookups the person asks for.
- Dependencies are kept to a minimum; a new one needs a reason that survives review.
- Terminology: workspace, tab, pane, worktree, lens (Chat, Terminal, Changes, Git), machine, core.

## Brand Commitments

The name is remuda (formerly herdr-ui, before that drover): the herd of spare horses on a cattle drive, from which the person picks one each morning. The app icon is an orange square with cut corners on near black. Agents' logos are third parties' marks and imply no affiliation. `docs/design.md` is the standing design book for voice (verbs on buttons, no exclamation marks, no emoji) and look.

## Evidence on Hand

- `README.md`: the user story and every feature.
- `docs/design.md`: the design book. `docs/architecture.md`: the map of the code.
- `CLAUDE.md` at the root and in each folder: what lives where and why.
- `e2e/`: display checks across twenty-two themes, desk and phone widths, English and Russian, held to 4.5:1 contrast and no overflow.
- No users, testimonials or usage numbers are on hand; none are to be invented.

## Product Principles

1. **The person decides.** The tool reads freely and writes only at a press; it never acts on its own.
2. **The core owns the work; the page is a window.** Nothing the page does may endanger a running agent.
3. **What needs the person stands out; everything else is quiet.** An agent asking, something blocked and work done are the only things that call for attention.
4. **Dense and driven from the keyboard, usable under a finger.** A desk and a phone are both first-class.
5. **Auditable and local.** Few dependencies, no third parties, every byte on hardware the person controls.

## Accessibility & Inclusion

WCAG 2.2 AA is the required standard: 4.5:1 text, 3:1 focus indicators, a minimum 24 px target, and reduced motion honoured. A status never rests on colour alone. English and Russian are both supported.
