package prstatus

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
)

// A GitLab merge request read as a GitHub pull request is: GitLab's own API through glab on the pane's machine, as the
// person, its answers put in the same Status, Check and Review the page and the hand-offs already speak. glab
// authenticates with its own per-host sign-in (glab auth login), never a token from the environment, since the host
// comes from an agent's text.

var mergeURL = regexp.MustCompile(`^https?://([^/\s]+)/(.+?)(?:/-)?/merge_requests/(\d+)`)

// Merge is a GitLab merge request's address taken apart: the instance, the project's path, the request's number.
type Merge struct {
	Host    string
	Project string
	IID     int
}

// MergeParts reads the host, the project and the number off a merge request's address, gitlab.com's or a company's own.
func MergeParts(address string) (Merge, bool) {
	m := mergeURL.FindStringSubmatch(address)
	if m == nil {
		return Merge{}, false
	}
	iid, _ := strconv.Atoi(m[3])
	return Merge{Host: m[1], Project: m[2], IID: iid}, true
}

// GitLab says whether the request is a GitLab merge request, read with glab.
func GitLab(address string) bool {
	_, ok := MergeParts(address)
	return ok
}

// Readable says whether remuda can read the request at all: a pull request with gh, a merge request with glab.
func Readable(address string) bool { return GitHub(address) || GitLab(address) }

// Tool names the command that reads the request on the machine.
func Tool(address string) string {
	if GitLab(address) {
		return "glab"
	}
	return "gh"
}

// path is the API path of the request, with what follows it
func (m Merge) path(rest string) string {
	return "projects/" + url.PathEscape(m.Project) + "/merge_requests/" + strconv.Itoa(m.IID) + rest
}

// glabNoEnvToken keeps glab from using a token from the environment for a host taken from a request's address;
// glab signs in with its own per-host `glab auth login` only (older glab versions sent an environment token to any
// --hostname).
const glabNoEnvToken = "unset GITLAB_TOKEN GITLAB_ACCESS_TOKEN OAUTH_TOKEN JOB_TOKEN CI_JOB_TOKEN; "

// glabInvocation is one `glab api` call with its arguments quoted and the environment token variables unset.
func glabInvocation(host string, flags []string, path string) string {
	args := []string{"glab", "api", "--hostname", script.Quote(host)}
	args = append(args, flags...)
	args = append(args, script.Quote(path))
	return glabNoEnvToken + strings.Join(args, " ")
}

// glabAPI is one call of GitLab's API through glab, signed in as the person on that instance
func glabAPI(host, path string) string {
	return glabInvocation(host, nil, path) + " 2>&1"
}

// MergeScript reads the request, its approvals and its discussions, in three sections.
func MergeScript(address string) string {
	m, ok := MergeParts(address)
	if !ok {
		return ""
	}
	return script.PATH + "\n" + glabAPI(m.Host, m.path("")) + "; printf '\\036\\n'; " +
		glabAPI(m.Host, m.path("/approvals")) + "; printf '\\036\\n'; " +
		glabAPI(m.Host, m.path("/discussions?per_page=100"))
}

// bridgesCall prints a pipeline's trigger jobs in one answer: the bridges endpoint, falling back to trigger_jobs only
// when bridges is not there (a 404), so a rate limit or a refusal keeps its own words. Its answer is a JSON array or
// glab's complaint — never read as an empty list unless it is [].
func bridgesCall(host, project string, pipeline int64) string {
	base := "projects/" + url.PathEscape(project) + "/pipelines/" + strconv.FormatInt(pipeline, 10)
	return "b=$(" + glabAPI(host, base+"/bridges?per_page=100") + `) || case "$b" in *"404"*) b=$(` + glabAPI(host, base+"/trigger_jobs?per_page=100") + `) ;; esac; printf '%s\n' "$b"`
}

// JobsScript lists the jobs of the request's pipeline, the latest try of each, then its trigger jobs in a second
// section (bridgesCall): a failed child pipeline hides behind a succeeded trigger job there.
func JobsScript(m Merge, pipeline int64) string {
	return script.PATH + "\n" + glabAPI(m.Host, "projects/"+url.PathEscape(m.Project)+"/pipelines/"+strconv.FormatInt(pipeline, 10)+"/jobs?per_page=100") +
		"; printf '\\036\\n'; " + bridgesCall(m.Host, m.Project, pipeline)
}

type glabMerge struct {
	Title               string `json:"title"`
	State               string `json:"state"` // opened, closed, locked, merged
	Draft               bool   `json:"draft"`
	WorkInProgress      bool   `json:"work_in_progress"`
	HasConflicts        bool   `json:"has_conflicts"`
	DetailedMergeStatus string `json:"detailed_merge_status"`
	MergeStatus         string `json:"merge_status"`
	SourceBranch        string `json:"source_branch"`
	SHA                 string `json:"sha"`
	HeadPipeline        *struct {
		ID     int64  `json:"id"`
		Status string `json:"status"`
		SHA    string `json:"sha"`
		WebURL string `json:"web_url"`
	} `json:"head_pipeline"`
}

type glabApprovals struct {
	ApprovalsLeft int `json:"approvals_left"`
	ApprovedBy    []struct {
		User struct {
			Username string `json:"username"`
		} `json:"user"`
	} `json:"approved_by"`
}

type glabNote struct {
	Body       string `json:"body"`
	System     bool   `json:"system"`
	Resolvable bool   `json:"resolvable"`
	Resolved   bool   `json:"resolved"`
	Author     struct {
		Username string `json:"username"`
	} `json:"author"`
	Position *struct {
		NewPath string `json:"new_path"`
		OldPath string `json:"old_path"`
		NewLine int    `json:"new_line"`
		OldLine int    `json:"old_line"`
	} `json:"position"`
}

type glabDiscussion struct {
	Notes []glabNote `json:"notes"`
}

// open says whether a discussion is a thread still waiting: a resolvable note in it not resolved
func (d glabDiscussion) open() bool {
	for _, n := range d.Notes {
		if n.Resolvable && !n.Resolved {
			return true
		}
	}
	return false
}

// settled says whether a discussion was a thread and is resolved now
func (d glabDiscussion) settled() bool {
	resolvable := false
	for _, n := range d.Notes {
		if n.Resolvable {
			resolvable = true
			if !n.Resolved {
				return false
			}
		}
	}
	return resolvable
}

type glabCommit struct {
	ID      string `json:"id"`
	ShortID string `json:"short_id"`
	Title   string `json:"title"`
}

type glabJob struct {
	ID            int64       `json:"id"`
	Name          string      `json:"name"`
	Stage         string      `json:"stage"`
	Status        string      `json:"status"` // created, pending, running, success, failed, canceled, skipped, manual, …
	FailureReason string      `json:"failure_reason"`
	AllowFailure  bool        `json:"allow_failure"`
	WebURL        string      `json:"web_url"`
	Commit        *glabCommit `json:"commit"`
}

type glabDownstream struct {
	ID     int64  `json:"id"`
	SHA    string `json:"sha"`
	Status string `json:"status"`
	WebURL string `json:"web_url"`
}

// glabBridge is a trigger job: a glabJob that may have started a downstream pipeline.
type glabBridge struct {
	glabJob
	Downstream *glabDownstream `json:"downstream_pipeline"`
}

// ParseMerge reads MergeScript's answer into the request's Status, and the id of its pipeline (0 for none). The
// request's own section must parse — glab missing, not signed in, a request it cannot see are its first line — while
// the approvals and the discussions only add what they can.
func ParseMerge(out string, now time.Time) (Status, int64, error) {
	sections := script.Sections(out)
	var mr glabMerge
	if err := jsonAt(sections[0], "{", &mr); err != nil {
		return Status{}, 0, err
	}
	status := Status{Title: mr.Title, State: mergeState(mr.State), Draft: mr.Draft || mr.WorkInProgress, Mergeable: "UNKNOWN", At: now, HeadBranch: mr.SourceBranch, HeadCommit: mr.SHA}
	switch {
	case mr.HasConflicts:
		status.Mergeable = "CONFLICTING"
	case mr.DetailedMergeStatus == "mergeable" || mr.MergeStatus == "can_be_merged":
		status.Mergeable = "MERGEABLE"
	}
	if mr.DetailedMergeStatus == "mergeable" {
		status.MergeState = "CLEAN" // GitLab's own word that nothing stands in the way, as GitHub's CLEAN is
	}
	var approvals glabApprovals
	approvalsRead := len(sections) > 1 && jsonAt(sections[1], "{", &approvals) == nil
	switch {
	case mr.DetailedMergeStatus == "requested_changes":
		status.Review = "CHANGES_REQUESTED"
	case approvalsRead && len(approvals.ApprovedBy) > 0 && approvals.ApprovalsLeft == 0:
		status.Review = "APPROVED"
	case approvalsRead && approvals.ApprovalsLeft > 0, mr.DetailedMergeStatus == "not_approved":
		status.Review = "REVIEW_REQUIRED"
	}
	var discussions []glabDiscussion
	if len(sections) > 2 && jsonAt(sections[2], "[", &discussions) == nil {
		for _, d := range discussions {
			if d.open() {
				status.Threads++
			}
		}
	}
	var pipeline int64
	if mr.HeadPipeline != nil {
		pipeline = mr.HeadPipeline.ID
		status.Checks = countChecks([]Check{{Name: "pipeline", Bucket: jobBucket(glabJob{Status: mr.HeadPipeline.Status})}})
	}
	return status, pipeline, nil
}

func mergeState(state string) string {
	switch state {
	case "merged":
		return "MERGED"
	case "closed":
		return "CLOSED"
	}
	return "OPEN"
}

// errTriggersUnread says a pipeline's trigger jobs could not be read — glab's words follow — so its downstream
// pipelines are unknown, never "none".
var errTriggersUnread = errors.New("glab could not list the trigger jobs")

// ParseJobs reads a pipeline's jobs as the request's checks: the jobs as gh pr checks names them, then the pipeline's
// trigger jobs in a second section, each counted by bridgeBucket. A trigger list that does not parse fails the read
// (errTriggersUnread) rather than counting as no trigger jobs; a single-section answer is the jobs alone.
func ParseJobs(out string) ([]Check, error) {
	sections := script.Sections(out)
	var jobs []glabJob
	if err := jsonAt(sections[0], "[", &jobs); err != nil {
		return nil, err
	}
	checks := make([]Check, 0, len(jobs))
	for _, j := range jobs {
		checks = append(checks, Check{Name: j.Name, State: strings.ToUpper(j.Status), Bucket: jobBucket(j), Link: j.WebURL, Workflow: j.Stage, Job: j.ID})
	}
	if len(sections) < 2 {
		return checks, nil
	}
	var bridges []glabBridge
	if err := jsonAt(sections[1], "[", &bridges); err != nil {
		return checks, fmt.Errorf("%w: %s", errTriggersUnread, firstLine(strings.TrimSpace(sections[1]), "glab answered nothing"))
	}
	for _, b := range bridges {
		status, link := b.Status, b.WebURL
		if b.Downstream != nil {
			status, link = b.Downstream.Status, b.Downstream.WebURL
		}
		checks = append(checks, Check{Name: b.Name, State: strings.ToUpper(status), Bucket: bridgeBucket(b), Link: link, Workflow: b.Stage})
	}
	return checks, nil
}

// bridgeBucket is a trigger job's standing in gh's words: the graver of the trigger job's own status and its
// downstream pipeline's (a failing child turns the chip red), with allow_failure applied last to a failed outcome.
func bridgeBucket(b glabBridge) string {
	rank := map[string]int{"fail": 4, "cancel": 3, "pending": 2, "pass": 1, "skipping": 0}
	worst := jobBucket(glabJob{Status: b.Status})
	if b.Downstream != nil {
		if down := jobBucket(glabJob{Status: b.Downstream.Status}); rank[down] > rank[worst] {
			worst = down
		}
	}
	if worst == "fail" && b.AllowFailure {
		return "skipping"
	}
	return worst
}

// jobBucket is a job's standing in gh's words: a failure allowed to fail is skipped, a cancel needs a hand as on GitHub
func jobBucket(j glabJob) string {
	switch j.Status {
	case "success":
		return "pass"
	case "failed":
		if j.AllowFailure {
			return "skipping"
		}
		return "fail"
	case "canceled", "canceling":
		return "cancel"
	case "skipped", "manual":
		return "skipping"
	}
	return "pending"
}

// countChecks adds the checks up by their bucket.
func countChecks(checks []Check) Checks {
	var c Checks
	for _, check := range checks {
		c.Total++
		switch check.Bucket {
		case "pass":
			c.Pass++
		case "fail", "cancel":
			c.Fail++
		case "skipping":
			c.Skipped++
		default:
			c.Pending++
		}
	}
	return c
}

// fetchMerge reads a merge request with glab: the request, its approvals and discussions, then its pipeline's jobs
// and trigger jobs as the checks; a pipeline whose jobs cannot be listed counts as its one state, while a trigger
// list that cannot be read fails the whole read so an unread trigger list never turns a red count green.
func fetchMerge(host shell.Shell, address string, now time.Time) (*Status, string) {
	out, err := shell.Text(host, MergeScript(address), Timeout)
	status, pipeline, perr := ParseMerge(out, now)
	if perr != nil {
		return nil, answerError(out, err, perr).Error()
	}
	if pipeline != 0 {
		m, _ := MergeParts(address)
		jobsOut, _ := shell.Text(host, JobsScript(m, pipeline), Timeout)
		checks, err := ParseJobs(jobsOut)
		if errors.Is(err, errTriggersUnread) {
			return nil, err.Error()
		}
		if err == nil && len(checks) > 0 {
			status.Checks = countChecks(checks)
		}
	}
	return &status, ""
}

// mergeFailure reads the request's pipelines and their failed jobs on the machine, the failed jobs' logs, and
// composes what the agent is told: each job of the head pipeline and of every same-host downstream pipeline, named by
// the trigger jobs that led to it, and the head pipeline's commit in the message.
func mergeFailure(host shell.Shell, label, address string) (string, error) {
	tree, err := ReadPipelines(host, label, address)
	if err != nil {
		return "", err
	}
	m, _ := MergeParts(address)
	var checks []Check
	var logs []runLog
	for _, p := range tree.Pipelines {
		contributed := false
		for _, j := range p.Failed {
			if j.AllowFailure {
				continue
			}
			bucket := "fail"
			if j.Status == "canceled" {
				bucket = "cancel"
			}
			checks = append(checks, Check{Name: qualified(p.Via, j.Name), State: strings.ToUpper(j.Status), Bucket: bucket, Link: j.WebURL, Workflow: j.Stage, Job: j.ID})
			contributed = true
			if j.Trigger || j.ID == 0 || len(logs) == MaxRuns {
				continue
			}
			text, perr := readTraceText(host, m.Host, p.Project, j.ID)
			if perr != nil {
				continue
			}
			logs = append(logs, runLog{heading: jobLogHeading(j, p), text: text})
		}
		if !contributed && (p.Status == "failed" || p.Status == "canceled") {
			checks = append(checks, Check{Name: qualified(p.Via, fmt.Sprintf("pipeline #%d", p.ID)), Bucket: "fail", Link: p.WebURL})
		}
	}
	if len(checks) == 0 {
		if reason, incomplete := treeIncomplete(tree); incomplete {
			return "", fmt.Errorf("could not read every pipeline of %s: %s", label, reason)
		}
		return "", ErrNothingFailed
	}
	commit := ""
	if len(tree.Pipelines) > 0 {
		commit = tree.Pipelines[0].Commit.Short
	}
	return failureMessage(label, address, commit, checks, logs)
}

// qualified names a job by the trigger jobs that led to it: "unit" in the head pipeline, "tests › unit" below it.
func qualified(via []string, name string) string {
	return strings.Join(append(append([]string{}, via...), name), " › ")
}

// jobLogHeading names one failed job's log in the hand-off, and the pipeline and trigger jobs it ran in below the
// head pipeline.
func jobLogHeading(j FailedJob, p Pipeline) string {
	where := ""
	if len(p.Via) > 0 {
		where = fmt.Sprintf(" in pipeline #%d (via %s)", p.ID, strings.Join(p.Via, " › "))
	}
	return fmt.Sprintf("Job %s (stage %s)%s, the end of its log:", j.Name, j.Stage, where)
}

// treeIncomplete says why nothing failed is not the whole story: a pipeline whose failed or trigger jobs could not be
// read, a list cut at 100, or a walk that stopped early left something unknown.
func treeIncomplete(tree Tree) (string, bool) {
	for _, p := range tree.Pipelines {
		if p.Error != "" {
			return p.Error, true
		}
		if p.TriggersError != "" {
			return p.TriggersError, true
		}
	}
	incomplete := tree.Cut
	for _, p := range tree.Pipelines {
		if p.More || p.Unread {
			incomplete = true
		}
	}
	if incomplete {
		return "too many jobs or downstream pipelines", true
	}
	return "", false
}

// DiscussionsScript reads the request's discussions.
func DiscussionsScript(address string) string {
	m, ok := MergeParts(address)
	if !ok {
		return ""
	}
	return script.PATH + "\n" + glabAPI(m.Host, m.path("/discussions?per_page=100"))
}

// diffsStderr is the most of glab's stderr DiffsScript keeps: bounded on the machine as it streams.
const diffsStderr = 65536

// DiffsScript lists the files the request changes with their diffs, every page: glab's stdout cut on the machine to
// its first limit bytes, then its stderr and its exit status, each after an RS line — the answer shape ghpr's
// parseAnswer reads.
func DiffsScript(address string, limit int) string {
	m, ok := MergeParts(address)
	if !ok {
		return ""
	}
	call := glabInvocation(m.Host, []string{"--paginate"}, m.path("/diffs?per_page=100"))
	return script.PATH + "\n" +
		`err=$(mktemp "${TMPDIR:-/tmp}/remuda-glab.XXXXXX") || exit 1` + "\n" +
		`code=$(mktemp "${TMPDIR:-/tmp}/remuda-glab.XXXXXX") || { rm -f "$err"; exit 1; }` + "\n" +
		`trap 'rm -f "$err" "$code"' EXIT` + "\n" +
		`trap 'exit 129' HUP` + "\n" +
		`trap 'exit 130' INT` + "\n" +
		`trap 'exit 143' TERM` + "\n" +
		`trap 'exit 141' PIPE` + "\n" +
		`{ { ` + call + `; echo "$?" >"$code"; } 2>&1 1>&3 3>&- | head -c ` + strconv.Itoa(diffsStderr) + ` >"$err"; } 3>&1 | head -c ` + strconv.Itoa(limit) + "\n" +
		`printf '\036\n'` + "\n" +
		`cat "$err"` + "\n" +
		`printf '\036\n%s\n' "$(cat "$code" 2>/dev/null)"`
}

// ParseDiscussions reads the threads still open and the comments outside threads as the reviewers' word: a thread on
// a line becomes line comments, its replies marked, anything else a note by its author. A thread resolved is done
// with and left out, and so is what GitLab itself wrote.
func ParseDiscussions(out string) (Review, error) {
	var discussions []glabDiscussion
	if err := jsonAt(out, "[", &discussions); err != nil {
		return Review{}, err
	}
	var review Review
	for _, d := range discussions {
		if d.settled() {
			continue
		}
		first := true
		for _, n := range d.Notes {
			body := strings.TrimSpace(n.Body)
			if n.System || body == "" {
				continue
			}
			if n.Position == nil {
				review.Reviews = append(review.Reviews, ReviewNote{Author: n.Author.Username, State: "COMMENTED", Body: body})
				continue
			}
			path, line := n.Position.NewPath, n.Position.NewLine
			if line == 0 {
				path, line = n.Position.OldPath, n.Position.OldLine
			}
			comment := LineComment{Author: n.Author.Username, Path: path, Line: line, Body: body}
			if !first {
				comment.ReplyTo = 1
			}
			review.Comments = append(review.Comments, comment)
			first = false
		}
	}
	return review, nil
}

// mergeReview reads the request's open threads and comments on the machine and composes what the agent is told.
func mergeReview(host shell.Shell, label, address string) (string, error) {
	out, err := shell.Text(host, DiscussionsScript(address), Timeout)
	review, perr := ParseDiscussions(out)
	if perr != nil {
		return "", answerError(out, err, perr)
	}
	return ReviewMessage(label, address, review)
}
