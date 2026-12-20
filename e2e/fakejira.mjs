// A Jira of the run's own, for scripts/e2e.sh: a server-flavoured site (127.0.0.1 is not atlassian.net, so remuda asks
// it over /rest/api/2) answering the GETs the Jira mode makes, with a personal access token "e2e". The person's own site
// is never reached. It answers key and text searches, a "down" site and an invalid project, and logs every request
// that is not a GET ("WRITE <method> <path>") so the run can fail on one. Nothing is written.
// It listens on E2E_JIRA_PORT, or a free port the OS picks when that is unset or 0, and names the port it took in
// its log line "fake jira on http://127.0.0.1:<port>" — scripts/e2e.sh reads the port from that line.
import { createServer } from "node:http";

const port = Number(process.env.E2E_JIRA_PORT || 0);
const token = "e2e";

const description = "h2. Context\n\nremuda keeps its own task list, and the person keeps their tasks in Jira.\n\n* read the list\n* open one issue";
const longDescription = ["h2. Scope", "", ...Array.from({ length: 70 }, (_, i) => `* line ${i + 1} of a description longer than any screen is tall`)].join("\n");
const issue = (key, summary, status, category, type, assignee, text) => ({
  key,
  fields: {
    summary,
    status: { name: status, statusCategory: { key: category } },
    assignee: assignee ? { displayName: assignee } : null,
    issuetype: { name: type },
    reporter: { displayName: "Ann" },
    labels: ["refactor"],
    description: text,
  },
});
const issues = [
  issue("REM-1", "Replace remuda's own task list with a read-only Jira mode", "In Progress", "indeterminate", "Task", "Sergii", description),
  issue("REM-2", "Move the Markdown parser out of Markdown.tsx", "To Do", "new", "Task", null, description),
  issue(
    "REM-3",
    "Keep the rendered description readable when it runs past the bottom of the issue panel on a phone and at a desk",
    "In Progress",
    "indeterminate",
    "Story",
    "Ann",
    longDescription,
  ),
];
const unescapeText = (text) => text.replace(/\\(.)/g, "$1");

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const send = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method !== "GET") {
    console.log(`WRITE ${req.method} ${url.pathname}`);
    return send(405, { errorMessages: ["this Jira is read only"] });
  }
  if (req.headers.authorization !== `Bearer ${token}`) return send(401, { errorMessages: ["unauthorized"] });
  const path = url.pathname.replace(/^\/jira/, "");
  if (path === "/rest/api/2/myself") return send(200, { name: "e2e", displayName: "e2e" });
  if (path === "/rest/api/2/project") return send(200, [{ key: "REM" }]);
  if (path === "/rest/api/2/search") {
    const jql = url.searchParams.get("jql") ?? "";
    if (/\bNOPE\b/.test(jql)) return send(400, { errorMessages: ["Value 'NOPE' does not exist for field 'project'."] });
    if (/\bDOWN\b/.test(jql)) return send(503, { errorMessages: ["down for maintenance"] });
    const key = /key = "([A-Z]+-\d+)"/.exec(jql)?.[1];
    if (key) {
      const found = issues.filter((i) => i.key === key);
      return send(200, { issues: found, total: found.length });
    }
    const text = /text ~ "((?:[^"\\]|\\.)*)"/.exec(jql)?.[1];
    if (text !== undefined) {
      const needle = unescapeText(text).toLowerCase();
      const found = issues.filter((i) => `${i.fields.summary}\n${i.fields.description}`.toLowerCase().includes(needle));
      return send(200, { issues: found, total: found.length });
    }
    return send(200, { issues, total: issues.length });
  }
  const full = /^\/rest\/api\/2\/issue\/([A-Z]+-\d+)$/.exec(path);
  if (full) {
    const i = issues.find((x) => x.key === full[1]);
    if (!i) return send(404, { errorMessages: ["no such issue"] });
    return send(200, i);
  }
  send(404, { errorMessages: [`nothing at ${path}`] });
});

server.listen(port, "127.0.0.1", () => console.log(`fake jira on http://127.0.0.1:${server.address().port}`));
