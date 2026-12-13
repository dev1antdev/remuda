// A Jira of the run's own, for scripts/e2e.sh: a server-flavoured site (127.0.0.1 is not atlassian.net, so remuda asks
// it over /rest/api/2) answering the GETs the Jira mode makes, with a personal access token "e2e". The person's own site
// is never reached.
import { createServer } from "node:http";

const port = Number(process.env.E2E_JIRA_PORT || 7441);
const token = "e2e";

const issue = (key, summary, status, category, type, assignee) => ({ key, fields: { summary, status: { name: status, statusCategory: { key: category } }, assignee: assignee ? { displayName: assignee } : null, issuetype: { name: type } } });
const issueFields = [
  issue("REM-1", "Replace remuda's own task list with a read-only Jira mode", "In Progress", "indeterminate", "Task", "Sergii"),
  issue("REM-2", "Move the Markdown parser out of Markdown.tsx", "To Do", "new", "Task", null),
];

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const send = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.headers.authorization !== `Bearer ${token}`) return send(401, { errorMessages: ["unauthorized"] });
  const path = url.pathname.replace(/^\/jira/, "");
  if (path === "/rest/api/2/myself") return send(200, { name: "e2e", displayName: "e2e" });
  if (path === "/rest/api/2/project") return send(200, [{ key: "REM" }]);
  if (path === "/rest/api/2/search") {
    const jql = url.searchParams.get("jql") ?? "";
    if (/\bNOPE\b/.test(jql)) return send(400, { errorMessages: ["Value 'NOPE' does not exist for field 'project'."] });
    const key = /^key = "([A-Z]+-\d+)"$/.exec(jql.trim())?.[1];
    const found = key ? issueFields.filter((i) => i.key === key) : issueFields;
    return send(200, { issues: found, total: found.length });
  }
  const full = /^\/rest\/api\/2\/issue\/([A-Z]+-\d+)$/.exec(path);
  if (full) {
    const i = issueFields.find((x) => x.key === full[1]);
    if (!i) return send(404, { errorMessages: ["no such issue"] });
    return send(200, { ...i, fields: { ...i.fields, reporter: { displayName: "Ann" }, labels: ["refactor"], description: "h2. Context\n\nremuda keeps its own task list, and the person keeps their tasks in Jira.\n\n* read the list\n* open one issue" } });
  }
  send(404, { errorMessages: [`nothing at ${path}`] });
});

server.listen(port, "127.0.0.1", () => console.log(`fake jira on http://127.0.0.1:${port}`));
