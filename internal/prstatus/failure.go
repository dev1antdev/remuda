package prstatus

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/dev1antdev/remuda/internal/script"
)

// A red check handed to the agent: the request's checks read with gh, the failed ones' run logs, one message; a merge
// request's failed jobs and their logs come through glab in the same shape (gitlab.go).

// LogTail is how much of a failed run's log goes to the agent: a short end, where the failure is; the message names the
// command that reads the rest.
const LogTail = 2 * 1024

// LogRead is how much of a log the machine sends at all, its end: a CI log runs to tens of megabytes, and LogTail is cut
// from what arrives.
const LogRead = 8 * LogTail

// lastOfLog keeps a log's command to the end it needs, on the machine: the log lands in a file first, since GNU tail -c
// on a pipe was seen handing over three times what it was asked for, and tail of a file seeks to the end exactly.
var lastOfLog = ` | { log=$(mktemp) && cat > "$log"; tail -c ` + strconv.Itoa(LogRead) + ` "$log"; rm -f "$log"; }`

// MaxRuns is how many failed runs' (or jobs') logs one message carries.
const MaxRuns = 3

// Check is one of a request's checks as gh pr checks lists it, or one of a merge request's pipeline jobs.
type Check struct {
	Name     string `json:"name"`
	State    string `json:"state"`
	Bucket   string `json:"bucket"` // pass, fail, pending, skipping, cancel
	Link     string `json:"link"`
	Workflow string `json:"workflow"` // a job's stage, for a merge request
	Job      int64  `json:"-"`        // a merge request's job, whose log glab reads
}

// Failed says whether the check needs a hand: failed or cancelled.
func (c Check) Failed() bool { return c.Bucket == "fail" || c.Bucket == "cancel" }

var (
	runLink = regexp.MustCompile(`/actions/runs/(\d+)`)
	jobLink = regexp.MustCompile(`/actions/runs/\d+/jobs?/(\d+)`)
	runRepo = regexp.MustCompile(`^https?://([^/\s]+)/([^/\s]+)/([^/\s]+)/actions/runs/\d+`)
)

// JobID is the Actions job a check's link points at, "" when it names none.
func (c Check) JobID() string {
	m := jobLink.FindStringSubmatch(c.Link)
	if m == nil {
		return ""
	}
	return m[1]
}

// ReadCommand is what the agent runs to read a failed Actions check's log itself, "" for a check from elsewhere.
func (c Check) ReadCommand() string {
	run := c.RunID()
	if run == "" {
		return ""
	}
	cmd := "gh run view " + run
	if job := c.JobID(); job != "" {
		cmd += " --job " + job
	}
	cmd += " --log-failed"
	if repo := c.RunRepo(); repo != "" {
		cmd += " -R " + script.Quote(repo)
	}
	return cmd
}

// RunID is the GitHub Actions run a check's link points into, "" for a check from elsewhere.
func (c Check) RunID() string {
	m := runLink.FindStringSubmatch(c.Link)
	if m == nil {
		return ""
	}
	return m[1]
}

// RunRepo is the repository that run lives in, HOST/OWNER/REPO as gh's -R takes it; "" when the link does not say.
func (c Check) RunRepo() string {
	m := runRepo.FindStringSubmatch(c.Link)
	if m == nil {
		return ""
	}
	return m[1] + "/" + m[2] + "/" + m[3]
}

// ChecksScript lists a request's checks on the pane's machine.
func ChecksScript(url string) string {
	return script.PATH + "\nexport GH_HOST=github.com\ngh pr checks " + script.Quote(url) + " --json name,state,link,bucket,workflow 2>&1"
}

// ParseChecks reads gh pr checks' JSON; anything else is the error's text.
func ParseChecks(out string) ([]Check, error) {
	trimmed := strings.TrimSpace(out)
	at := strings.Index(trimmed, "[")
	if at < 0 {
		return nil, errors.New(firstLine(trimmed, "gh answered nothing"))
	}
	var checks []Check
	if err := json.Unmarshal([]byte(trimmed[at:]), &checks); err != nil {
		return nil, errors.New(firstLine(trimmed, err.Error()))
	}
	return checks, nil
}

// FailedRuns is every GitHub Actions run a failed check points into, each once, in the checks' order, at most MaxRuns.
func FailedRuns(checks []Check) []string {
	var runs []string
	seen := map[string]bool{}
	for _, c := range checks {
		id := c.RunID()
		if !c.Failed() || id == "" || seen[id] {
			continue
		}
		seen[id] = true
		runs = append(runs, id)
		if len(runs) == MaxRuns {
			break
		}
	}
	return runs
}

// LogScript prints the log of a run's failed steps, the run found in its repository: the script runs in the home folder,
// where gh run view knows no repository of its own.
func LogScript(repo, runID string) string {
	where := ""
	if repo != "" {
		where = "-R " + script.Quote(repo) + " "
	}
	return script.PATH + "\nexport GH_HOST=github.com\ngh run view " + where + script.Quote(runID) + " --log-failed 2>&1" + lastOfLog
}

var ansi = regexp.MustCompile(`\x1b\[[0-9;?]*[ -/]*[@-~]`)

// Tail is the end of a log, at most LogTail bytes, starting at a line, the escapes stripped.
func Tail(log string) string {
	log = ansi.ReplaceAllString(log, "")
	log = strings.TrimRight(log, "\n")
	if len(log) <= LogTail {
		return log
	}
	cut := log[len(log)-LogTail:]
	if nl := strings.IndexByte(cut, '\n'); nl >= 0 {
		cut = cut[nl+1:]
	}
	return "…\n" + cut
}

// ErrNothingFailed says every check of the request passed or still runs.
var ErrNothingFailed = errors.New("no check of the request has failed")

// FailureMessage is what the agent is told: which checks failed, where, and the end of each failed run's log.
func FailureMessage(label, url string, checks []Check, logs map[string]string) (string, error) {
	runs := make([]string, 0, len(logs))
	for id := range logs {
		runs = append(runs, id)
	}
	sort.Strings(runs)
	ordered := make([]runLog, 0, len(runs))
	for _, id := range runs {
		ordered = append(ordered, runLog{heading: fmt.Sprintf("The failed steps of run %s, the end of their log:", id), text: logs[id]})
	}
	return failureMessage(label, url, "", checks, ordered)
}

// runLog is one failed run's or job's log under the words that say what it is.
type runLog struct {
	heading string
	text    string
}

// failureMessage names the failed checks with their links, then each log's end under its heading; a commit names the
// head pipeline's last commit beside a merge request.
func failureMessage(label, url, commit string, checks []Check, logs []runLog) (string, error) {
	var failed []Check
	for _, c := range checks {
		if c.Failed() {
			failed = append(failed, c)
		}
	}
	if len(failed) == 0 {
		return "", ErrNothingFailed
	}
	names := make([]string, 0, len(failed))
	for _, c := range failed {
		names = append(names, c.Name)
	}
	var b strings.Builder
	if commit == "" {
		fmt.Fprintf(&b, "CI failed on %s (%s): %s.\n", label, url, strings.Join(names, ", "))
	} else {
		fmt.Fprintf(&b, "CI failed on %s (%s) at commit %s: %s.\n", label, url, commit, strings.Join(names, ", "))
	}
	for _, c := range failed {
		if c.Link != "" {
			fmt.Fprintf(&b, "- %s: %s\n", c.Name, c.Link)
		}
		if cmd := c.ReadCommand(); cmd != "" {
			fmt.Fprintf(&b, "  Read its failed steps with: %s\n", cmd)
		}
	}
	for _, l := range logs {
		tail := Tail(l.text)
		if tail == "" {
			continue
		}
		fmt.Fprintf(&b, "\n%s\n\n```\n%s\n```\n", l.heading, tail)
	}
	b.WriteString("\nFind the cause and fix it on the branch, then say what you changed.\n\n" + GuardOf(url))
	return b.String(), nil
}
