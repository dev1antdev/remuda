package prstatus

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
)

const mrURL = "https://gitlab.gog.com/gog-backend/games-db/-/merge_requests/613"

// the API paths the fixtures answer, by the project's escaped path
const (
	gogEsc   = "gog-backend%2Fgames-db"
	mrPath   = "projects/gog-backend%2Fgames-db/merge_requests/613"
	jobsPath = "projects/gog-backend%2Fgames-db/pipelines/9001/jobs?per_page=100"

	failed9001   = "projects/gog-backend%2Fgames-db/pipelines/9001/jobs?scope[]=failed&per_page=100"
	canceled9001 = "projects/gog-backend%2Fgames-db/pipelines/9001/jobs?scope[]=canceled&per_page=100"
	bridges9001  = "projects/gog-backend%2Fgames-db/pipelines/9001/bridges?per_page=100"
	trigger9001  = "projects/gog-backend%2Fgames-db/pipelines/9001/trigger_jobs?per_page=100"

	trace77 = "projects/gog-backend%2Fgames-db/jobs/77/trace"
	trace79 = "projects/gog-backend%2Fgames-db/jobs/79/trace"
)

// the answers GitLab's API gives through glab api, trimmed to the fields remuda reads and a few it does not
const (
	mrOpen = `{"id":91,"iid":613,"project_id":44,"title":"Refresh the connection","state":"opened","draft":false,"work_in_progress":false,` +
		`"has_conflicts":false,"detailed_merge_status":"mergeable","merge_status":"can_be_merged","blocking_discussions_resolved":false,` +
		`"head_pipeline":{"id":9001,"iid":12,"project_id":44,"sha":"abc","ref":"fix/x","status":"failed","web_url":"https://gitlab.gog.com/gog-backend/games-db/-/pipelines/9001"},` +
		`"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/merge_requests/613"}`
	approvedByAnna = `{"id":91,"iid":613,"approved":true,"approvals_required":1,"approvals_left":0,"approved_by":[{"user":{"id":7,"username":"anna","name":"Anna"}}]}`
	discussions    = `[` +
		`{"id":"d1","individual_note":false,"notes":[` +
		`{"id":1,"type":"DiffNote","body":"This drops the error.","author":{"username":"anna"},"system":false,"resolvable":true,"resolved":false,` +
		`"position":{"base_sha":"a","start_sha":"b","head_sha":"c","old_path":"src/Sync.php","new_path":"src/Sync.php","position_type":"text","old_line":null,"new_line":42}},` +
		`{"id":2,"type":"DiffNote","body":"Agreed, keep it.","author":{"username":"bob"},"system":false,"resolvable":true,"resolved":false,` +
		`"position":{"old_path":"src/Sync.php","new_path":"src/Sync.php","old_line":null,"new_line":42}}]},` +
		`{"id":"d2","individual_note":false,"notes":[{"id":3,"type":"DiffNote","body":"Typo.","author":{"username":"anna"},"system":false,"resolvable":true,"resolved":true,` +
		`"position":{"old_path":"README.md","new_path":"README.md","old_line":3,"new_line":3}}]},` +
		`{"id":"d3","individual_note":true,"notes":[{"id":4,"type":null,"body":"Please add a test for the retry.","author":{"username":"carl"},"system":false,"resolvable":false,"resolved":false}]},` +
		`{"id":"d4","individual_note":true,"notes":[{"id":5,"type":null,"body":"added 1 commit","author":{"username":"bot"},"system":true,"resolvable":false,"resolved":false}]},` +
		`{"id":"d5","individual_note":false,"notes":[{"id":6,"type":"DiffNote","body":"Old line went where?","author":{"username":"dana"},"system":false,"resolvable":true,"resolved":false,` +
		`"position":{"old_path":"src/Old.php","new_path":"src/Old.php","old_line":17,"new_line":null}}]}` +
		`]`
	jobs = `[` +
		`{"id":71,"name":"lint","stage":"test","status":"success","allow_failure":false,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/71"},` +
		`{"id":77,"name":"unit","stage":"test","status":"failed","allow_failure":false,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/77"},` +
		`{"id":78,"name":"audit","stage":"test","status":"failed","allow_failure":true,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/78"},` +
		`{"id":79,"name":"e2e","stage":"test","status":"canceled","allow_failure":false,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/79"},` +
		`{"id":80,"name":"deploy-review","stage":"deploy","status":"manual","allow_failure":true,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/80"},` +
		`{"id":81,"name":"smoke","stage":"deploy","status":"running","allow_failure":false,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/81"}` +
		`]`
)

func sections(parts ...string) string { return strings.Join(parts, script.RS+"\n") }

func TestMergePartsReadsTheAddressOfEveryKind(t *testing.T) {
	for address, want := range map[string]Merge{
		mrURL: {Host: "gitlab.gog.com", Project: "gog-backend/games-db", IID: 613},
		"https://gitlab.com/group/sub/project/-/merge_requests/9#note_44": {Host: "gitlab.com", Project: "group/sub/project", IID: 9},
		"https://gitlab.example.org/team/app/merge_requests/3":            {Host: "gitlab.example.org", Project: "team/app", IID: 3},
	} {
		if got, ok := MergeParts(address); !ok || got != want {
			t.Fatalf("%s: %+v %v", address, got, want)
		}
	}
	if _, ok := MergeParts("https://github.com/o/r/pull/7"); ok {
		t.Fatal("a pull request taken for a merge request")
	}
	if Tool(mrURL) != "glab" || Tool("https://github.com/o/r/pull/7") != "gh" || !GitLab(mrURL) || GitHub(mrURL) {
		t.Fatal("tool")
	}
}

func TestMergeScriptAsksTheInstanceTheRequestIsOn(t *testing.T) {
	s := MergeScript(mrURL)
	for _, want := range []string{
		"glab api --hostname 'gitlab.gog.com' 'projects/gog-backend%2Fgames-db/merge_requests/613' 2>&1; printf '\\036\\n';",
		"'projects/gog-backend%2Fgames-db/merge_requests/613/approvals'",
		"'projects/gog-backend%2Fgames-db/merge_requests/613/discussions?per_page=100'",
	} {
		if !strings.Contains(s, want) || !strings.HasPrefix(s, "PATH=") {
			t.Fatalf("script lacks %q:\n%s", want, s)
		}
	}
	m, _ := MergeParts(mrURL)
	jobsScript := JobsScript(m, 9001)
	for _, want := range []string{
		"'projects/gog-backend%2Fgames-db/pipelines/9001/jobs?per_page=100'",
		"'projects/gog-backend%2Fgames-db/pipelines/9001/bridges?per_page=100'",
		`case "$b" in *"404"*)`,
		"'projects/gog-backend%2Fgames-db/pipelines/9001/trigger_jobs?per_page=100'",
	} {
		if !strings.Contains(jobsScript, want) {
			t.Fatalf("jobs script lacks %q:\n%s", want, jobsScript)
		}
	}
	if s := TraceScript(m.Host, m.Project, 77, TraceRead); !strings.Contains(s, "'projects/gog-backend%2Fgames-db/jobs/77/trace'") || !strings.Contains(s, "tail -c 61440") {
		t.Fatalf("trace = %q", s)
	}
}

func TestParseMergeSpeaksGhsWords(t *testing.T) {
	now := time.Date(2026, 11, 4, 12, 0, 0, 0, time.UTC)
	status, pipeline, err := ParseMerge(sections(mrOpen, approvedByAnna, discussions), now)
	if err != nil {
		t.Fatal(err)
	}
	want := Status{Title: "Refresh the connection", State: "OPEN", Mergeable: "MERGEABLE", MergeState: "CLEAN", Review: "APPROVED", Threads: 2, Checks: Checks{Total: 1, Fail: 1}, At: now}
	if !reflect.DeepEqual(status, want) || pipeline != 9001 {
		t.Fatalf("status = %+v, pipeline %d", status, pipeline)
	}

	merged := strings.Replace(mrOpen, `"state":"opened"`, `"state":"merged"`, 1)
	if s, _, _ := ParseMerge(sections(merged, approvedByAnna, "[]"), now); s.State != "MERGED" || s.Threads != 0 {
		t.Fatalf("merged = %+v", s)
	}
	closedDraft := strings.NewReplacer(`"state":"opened"`, `"state":"closed"`, `"draft":false`, `"draft":true`).Replace(mrOpen)
	if s, _, _ := ParseMerge(sections(closedDraft, approvedByAnna, "[]"), now); s.State != "CLOSED" || !s.Draft {
		t.Fatalf("closed draft = %+v", s)
	}
	conflicts := strings.NewReplacer(`"has_conflicts":false`, `"has_conflicts":true`, `"detailed_merge_status":"mergeable"`, `"detailed_merge_status":"broken_status"`).Replace(mrOpen)
	waiting := `{"approvals_required":2,"approvals_left":1,"approved_by":[{"user":{"username":"anna"}}]}`
	if s, _, _ := ParseMerge(sections(conflicts, waiting, "[]"), now); s.Mergeable != "CONFLICTING" || s.Review != "REVIEW_REQUIRED" {
		t.Fatalf("conflicts = %+v", s)
	}
	changes := strings.Replace(mrOpen, `"detailed_merge_status":"mergeable"`, `"detailed_merge_status":"requested_changes"`, 1)
	if s, _, _ := ParseMerge(sections(changes, approvedByAnna, "[]"), now); s.Review != "CHANGES_REQUESTED" {
		t.Fatalf("changes = %+v", s)
	}
	nobodyNeeded := `{"approved":true,"approvals_required":0,"approvals_left":0,"approved_by":[]}`
	noPipeline := strings.Replace(mrOpen, mrOpen[strings.Index(mrOpen, `"head_pipeline"`):strings.Index(mrOpen, `"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/merge_requests`)], `"head_pipeline":null,`, 1)
	s, pipeline, err := ParseMerge(sections(noPipeline, nobodyNeeded, "glab: 403 Forbidden"), now)
	if err != nil || s.Review != "" || s.Checks != (Checks{}) || pipeline != 0 || s.Threads != 0 {
		t.Fatalf("no approvals needed, no pipeline, discussions refused = %+v %d %v", s, pipeline, err)
	}
}

func TestParseMergeKeepsGlabsComplaint(t *testing.T) {
	for _, out := range []string{"sh: glab: command not found\n", "glab: 401 Unauthorized (HTTP 401)\n", "glab: 404 Project Not Found (HTTP 404)"} {
		_, _, err := ParseMerge(out, time.Now())
		if err == nil || err.Error() != strings.TrimSpace(strings.SplitN(out, "\n", 2)[0]) {
			t.Fatalf("%q: %v", out, err)
		}
	}
}

func TestJobsCountAsChecks(t *testing.T) {
	checks, err := ParseJobs(jobs)
	if err != nil {
		t.Fatal(err)
	}
	want := Checks{Total: 6, Pass: 1, Fail: 2, Pending: 1, Skipped: 2}
	if got := countChecks(checks); got != want {
		t.Fatalf("checks = %+v", got)
	}
	if !checks[1].Failed() || checks[2].Failed() || !checks[3].Failed() || checks[1].Job != 77 || checks[1].Workflow != "test" {
		t.Fatalf("checks = %+v", checks)
	}
}

// childDownstream is a downstream pipeline on the same host.
func childDownstream(id int64, status string) string {
	return fmt.Sprintf(`{"id":%d,"sha":"%08d","status":%q,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/pipelines/%d"}`, id, id, status, id)
}

// bridgeEntry is one trigger job of the head pipeline with its downstream pipeline (downstream is JSON or "null").
func bridgeEntry(name, status string, allowFailure bool, downstream string) string {
	return fmt.Sprintf(`{"id":82,"name":%q,"stage":"test","status":%q,"failure_reason":null,"allow_failure":%t,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/82","downstream_pipeline":%s}`, name, status, allowFailure, downstream)
}

// childBridge is one trigger job that succeeded and whose downstream pipeline failed: the child counts as a failed
// check, the graver of the trigger's own status and its downstream's.
const childBridge = `[{"id":82,"name":"suite","stage":"test","status":"success","allow_failure":false,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/82","downstream_pipeline":` +
	`{"id":9002,"sha":"def","status":"failed","web_url":"https://gitlab.gog.com/gog-backend/games-db/-/pipelines/9002"}}]`

func TestParseJobsCountsTriggerJobsByTheGraverOfTriggerAndChild(t *testing.T) {
	for _, r := range []struct {
		name         string
		trigger      string
		downstream   string
		allowFailure bool
		want         string
	}{
		{"success/failed", "success", "failed", false, "fail"},
		{"success/failed allowed", "success", "failed", true, "skipping"},
		{"failed/failed", "failed", "failed", false, "fail"},
		{"success/running", "success", "running", false, "pending"},
		{"success/success", "success", "success", false, "pass"},
		{"failed/no child", "failed", "", false, "fail"},
		{"manual/no child allowed", "manual", "", true, "skipping"},
		{"success/canceled", "success", "canceled", false, "cancel"},
		{"success/success allowed", "success", "success", true, "pass"},
		{"failed/no child allowed", "failed", "", true, "skipping"},
	} {
		down := "null"
		if r.downstream != "" {
			down = childDownstream(9002, r.downstream)
		}
		checks, err := ParseJobs(sections(`[]`, "["+bridgeEntry("suite", r.trigger, r.allowFailure, down)+"]"))
		if err != nil {
			t.Fatalf("%s: %v", r.name, err)
		}
		if len(checks) != 1 || checks[0].Bucket != r.want {
			t.Fatalf("%s: checks = %+v, want bucket %s", r.name, checks, r.want)
		}
	}
	checks, err := ParseJobs(sections(`[]`, childBridge))
	if err != nil {
		t.Fatal(err)
	}
	want := Check{Name: "suite", State: "FAILED", Bucket: "fail", Link: "https://gitlab.gog.com/gog-backend/games-db/-/pipelines/9002", Workflow: "test"}
	if len(checks) != 1 || !reflect.DeepEqual(checks[0], want) {
		t.Fatalf("a trigger job's check = %+v, want %+v", checks, want)
	}
}

func TestParseJobsFailsWhenTheTriggerListCannotBeRead(t *testing.T) {
	checks, err := ParseJobs(sections(jobs, "glab: 429 Too Many Requests (HTTP 429)"))
	if !errors.Is(err, errTriggersUnread) || !strings.Contains(err.Error(), "glab: 429 Too Many Requests") {
		t.Fatalf("err = %v", err)
	}
	if len(checks) != 6 {
		t.Fatalf("the jobs' checks are kept: %+v", checks)
	}
	if checks, err := ParseJobs(sections(jobs, `[]`)); err != nil || len(checks) != 6 {
		t.Fatalf("an empty trigger list: %+v %v", checks, err)
	}
}

var glabCall = regexp.MustCompile(`glab api --hostname '[^']*' '([^']*)'`)

// glabPaths lists the API paths a script's glab api calls ask for, in the script's order.
func glabPaths(s string) []string {
	var paths []string
	for _, m := range glabCall.FindAllStringSubmatch(s, -1) {
		paths = append(paths, m[1])
	}
	return paths
}

const glabNotFound = "glab: 404 Not Found (HTTP 404)"

// withAnswers is base with some API paths answered differently.
func withAnswers(base map[string]string, extra map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range base {
		out[k] = v
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

// bridgesAnswer is the bridge list as bridgesCall prints it: bridges, or trigger_jobs when bridges failed with a 404;
// a fixture holding a successful array answers bridges and any other fixture text fails it with no fallback.
func bridgesAnswer(answers map[string]string, bridgesPath, triggerPath string) string {
	b, ok := answers[bridgesPath]
	failed := !ok
	if !ok {
		b = glabNotFound
	}
	if ok && !strings.HasPrefix(strings.TrimSpace(b), "[") {
		failed = true
	}
	if failed && strings.Contains(b, "404") {
		if v, ok := answers[triggerPath]; ok {
			return v
		}
		return glabNotFound
	}
	return b
}

// glabAnswer answers a script's glab api calls by their API path, as GitLab would: each call in the script's order,
// joined as the script prints its sections; a path the fixture lacks is glab's 404 with a failed exit status. A
// bridges call falls back to trigger_jobs only when bridges failed with a 404, as the script's case does; a trace
// script's answer carries its exit status after the RS line.
func glabAnswer(answers map[string]string, s string) (string, error) {
	paths := glabPaths(s)
	if len(paths) == 0 {
		return glabNotFound, &shell.ExitError{Code: 1}
	}
	answer := func(path string) string {
		if v, ok := answers[path]; ok {
			return v
		}
		return glabNotFound
	}
	if strings.Contains(s, "log=$(mktemp)") {
		if v, ok := answers[paths[0]]; ok {
			return v + "\n" + script.RS + "\n0\n", nil
		}
		return glabNotFound + "\n" + script.RS + "\n1\n", &shell.ExitError{Code: 1}
	}
	for i, path := range paths {
		if strings.HasSuffix(path, "/bridges?per_page=100") && i+1 < len(paths) {
			var b strings.Builder
			for _, before := range paths[:i] {
				b.WriteString(answer(before) + script.RS + "\n")
			}
			b.WriteString(bridgesAnswer(answers, path, paths[i+1]) + "\n")
			return b.String(), nil
		}
	}
	parts := make([]string, 0, len(paths))
	for _, path := range paths {
		parts = append(parts, answer(path))
	}
	return strings.Join(parts, script.RS+"\n"), nil
}

// glabFake answers each glab call by the API path it asks for, as GitLab would.
func glabFake(answers map[string]string) *shell.Fake {
	return &shell.Fake{Name: "gog", Remote: true, Answer: func(s string) (string, error) {
		return glabAnswer(answers, s)
	}}
}

var gogAnswers = map[string]string{
	mrPath:                               mrOpen,
	mrPath + "/approvals":                approvedByAnna,
	mrPath + "/discussions?per_page=100": discussions,
	jobsPath:                             jobs,
	failed9001: `[` +
		`{"id":77,"name":"unit","stage":"test","status":"failed","failure_reason":"script_failure","allow_failure":false,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/77",` +
		`"commit":{"id":"abc","short_id":"abc","title":"Refresh the connection"}},` +
		`{"id":78,"name":"audit","stage":"test","status":"failed","failure_reason":"script_failure","allow_failure":true,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/78"}` +
		`]`,
	canceled9001: `[{"id":79,"name":"e2e","stage":"test","status":"canceled","failure_reason":"runner_system_failure","allow_failure":false,"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/jobs/79"}]`,
	bridges9001:  `[]`,
	trace77:      "\x1b[0KRunning tests\nFAIL: TestRefresh (0.01s)\n    sync_test.go:42: connection gone\n",
	trace79:      "",
}

func TestTrackerReadsAMergeRequestWithItsJobs(t *testing.T) {
	host := glabFake(withAnswers(gogAnswers, map[string]string{bridges9001: childBridge}))
	tr := New(func(id string) (shell.Shell, bool) { return host, id == "gog" })
	ref := events.PaneRef{Machine: "gog", Pane: "w1P:p1"}
	var heard []events.PullRequestState
	done := make(chan struct{}, 1)
	tr.OnState = func(ev events.PullRequestState) { heard = append(heard, ev); done <- struct{}{} }
	tr.OnNamed(events.PullRequestNamed{Pane: ref, URL: mrURL, Label: "MR !613"})
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("no read")
	}
	status, ok := tr.Status("gog", "w1P:p1")
	// the six jobs, and the trigger job that succeeded while its child failed: one more failed check
	if !ok || status.Checks != (Checks{Total: 7, Pass: 1, Fail: 3, Pending: 1, Skipped: 2}) || status.Review != "APPROVED" || status.Threads != 2 {
		t.Fatalf("status = %+v", status)
	}
	if len(heard) != 1 || heard[0].State != "OPEN" || heard[0].URL != mrURL {
		t.Fatalf("heard = %+v", heard)
	}
	if got := host.Scripts(); len(got) != 2 || !strings.Contains(got[1], "/pipelines/9001/jobs") {
		t.Fatalf("scripts = %q", got)
	}
}

// waitTracker waits until the pane's last read ended and predicate holds, or fails the test.
func waitTracker(t *testing.T, tr *Tracker, machine, pane string, when func(Seen) bool) Seen {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if seen, ok := tr.Seen(machine, pane); ok && !seen.Reading && when(seen) {
			return seen
		}
		time.Sleep(5 * time.Millisecond)
	}
	seen, _ := tr.Seen(machine, pane)
	t.Fatalf("the read never came to %+v", seen)
	return Seen{}
}

func TestTrackerKeepsTheStatusWhenTheTriggerListCannotBeRead(t *testing.T) {
	ref := events.PaneRef{Machine: "gog", Pane: "w1P:p1"}
	green := strings.Replace(mrOpen, `"status":"failed"`, `"status":"success"`, 1)
	refused := withAnswers(gogAnswers, map[string]string{
		mrPath:       green,
		failed9001:   `[{"id":71,"name":"lint","stage":"test","status":"success"}]`,
		canceled9001: `[]`,
		bridges9001:  "glab: 429 Too Many Requests (HTTP 429)",
	})

	// a first read whose trigger list is refused leaves no status, only the reason
	tr := New(func(id string) (shell.Shell, bool) { return glabFake(refused), id == "gog" })
	tr.OnNamed(events.PullRequestNamed{Pane: ref, URL: mrURL, Label: "MR !613"})
	seen := waitTracker(t, tr, "gog", "w1P:p1", func(s Seen) bool { return s.Reason != "" })
	if _, ok := tr.Status("gog", "w1P:p1"); ok {
		t.Fatalf("a refused trigger list gave a status: %+v", seen)
	}
	if want := "glab could not list the trigger jobs: glab: 429 Too Many Requests (HTTP 429)"; seen.Reason != want {
		t.Fatalf("reason = %q, want %q", seen.Reason, want)
	}

	// after a red read, the next read with the refused trigger list keeps the red status beside the reason
	var mu sync.Mutex
	answers := withAnswers(gogAnswers, map[string]string{bridges9001: childBridge})
	host := &shell.Fake{Name: "gog", Remote: true, Answer: func(s string) (string, error) {
		mu.Lock()
		a := answers
		mu.Unlock()
		return glabAnswer(a, s)
	}}
	tr = New(func(id string) (shell.Shell, bool) { return host, id == "gog" })
	tr.OnNamed(events.PullRequestNamed{Pane: ref, URL: mrURL, Label: "MR !613"})
	red := waitTracker(t, tr, "gog", "w1P:p1", func(s Seen) bool { return s.Status != nil })
	if red.Status.Checks != (Checks{Total: 7, Pass: 1, Fail: 3, Pending: 1, Skipped: 2}) || red.Reason != "" {
		t.Fatalf("first read = %+v", red)
	}
	mu.Lock()
	answers = refused
	mu.Unlock()
	was := Every
	Every = 0
	t.Cleanup(func() { Every = was })
	tr.TouchPane("gog", "w1P:p1")
	after := waitTracker(t, tr, "gog", "w1P:p1", func(s Seen) bool { return s.Reason != "" })
	if after.Status == nil || after.Status.Checks.Fail != 3 {
		t.Fatalf("the red status was lost beside the reason: %+v", after)
	}
	if !strings.Contains(after.Reason, "could not list the trigger jobs") || !strings.Contains(after.Reason, "429") {
		t.Fatalf("reason = %q", after.Reason)
	}
}

func TestFailureHandsThePipelinesFailedJobsToTheAgent(t *testing.T) {
	msg, err := Failure(glabFake(gogAnswers), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"CI failed on MR !613 (" + mrURL + ") at commit abc: unit, e2e.",
		"- unit: https://gitlab.gog.com/gog-backend/games-db/-/jobs/77",
		"Job unit (stage test), the end of its log:\n\n```\nRunning tests\nFAIL: TestRefresh (0.01s)\n    sync_test.go:42: connection gone\n```",
		"Find the cause and fix it on the branch, then say what you changed.\n\n" + GuardGitLab,
	} {
		if !strings.Contains(msg, want) {
			t.Fatalf("message lacks %q:\n%s", want, msg)
		}
	}
	if strings.Contains(msg, "audit") || strings.Contains(msg, "Job e2e") {
		t.Fatalf("a failure allowed to fail, or a job without a log, got a section:\n%s", msg)
	}

	green := withAnswers(gogAnswers, map[string]string{
		mrPath:       strings.Replace(mrOpen, `"status":"failed"`, `"status":"success"`, 1),
		failed9001:   `[]`,
		canceled9001: `[]`,
		bridges9001:  `[]`,
	})
	if _, err := Failure(glabFake(green), "MR !613", mrURL); !errors.Is(err, ErrNothingFailed) {
		t.Fatalf("green pipeline: %v", err)
	}
	if _, err := Failure(&shell.Fake{Name: "gog", Answer: func(string) (string, error) { return "sh: glab: command not found\n", &shell.ExitError{Code: 127} }}, "MR !613", mrURL); err == nil || err.Error() != "sh: glab: command not found" {
		t.Fatalf("no glab: %v", err)
	}
}

func TestReviewHandsTheOpenThreadsToTheAgent(t *testing.T) {
	msg, err := ReviewComments(glabFake(gogAnswers), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"Review of MR !613 (" + mrURL + "):",
		"carl wrote:\n   Please add a test for the retry.",
		"Comments (3):",
		"1. src/Sync.php:42 (anna)\n   This drops the error.",
		"2. src/Sync.php:42 (bob, in reply)\n   Agreed, keep it.",
		"3. src/Old.php:17 (dana)\n   Old line went where?",
	} {
		if !strings.Contains(msg, want) {
			t.Fatalf("message lacks %q:\n%s", want, msg)
		}
	}
	if strings.Contains(msg, "Typo") || strings.Contains(msg, "added 1 commit") {
		t.Fatalf("a resolved thread or GitLab's own note went to the agent:\n%s", msg)
	}
	if _, err := ReviewComments(glabFake(map[string]string{mrPath + "/discussions?per_page=100": "[]"}), "MR !613", mrURL); !errors.Is(err, ErrNoReview) {
		t.Fatalf("no threads: %v", err)
	}
}

func TestEveryGlabCallUnsetsTheEnvironmentTokens(t *testing.T) {
	m, _ := MergeParts(mrURL)
	scripts := map[string]string{
		"merge":       MergeScript(mrURL),
		"jobs":        JobsScript(m, 9001),
		"trace":       TraceScript(m.Host, m.Project, 77, 4096),
		"pipeline":    pipelineScript(m.Host, Pipeline{ID: 9001, Project: m.Project}),
		"discussions": DiscussionsScript(mrURL),
		"diffs":       DiffsScript(mrURL, 8388608),
	}
	for name, s := range scripts {
		at := 0
		calls := 0
		for {
			i := strings.Index(s[at:], "glab api")
			if i < 0 {
				break
			}
			calls++
			if head := s[:at+i]; !strings.HasSuffix(head, glabNoEnvToken) {
				t.Fatalf("%s: the glab call does not unset the environment tokens first:\n%s", name, s)
			}
			at += i + len("glab api")
		}
		if calls == 0 || strings.Count(s, glabNoEnvToken) != calls {
			t.Fatalf("%s: %d glab calls, %d unsets:\n%s", name, calls, strings.Count(s, glabNoEnvToken), s)
		}
	}
}

// TestNoEnvironmentTokenReachesGlab runs MergeScript under a real sh with a glab stand-in that prints its tokens.
func TestNoEnvironmentTokenReachesGlab(t *testing.T) {
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("no sh")
	}
	home := t.TempDir()
	bin := filepath.Join(home, ".local", "bin")
	if err := os.MkdirAll(bin, 0o755); err != nil {
		t.Fatal(err)
	}
	stand := "#!/bin/sh\nprintf '%s|%s\\n' \"${GITLAB_TOKEN:-none}\" \"${OAUTH_TOKEN:-none}\"\n"
	if err := os.WriteFile(filepath.Join(bin, "glab"), []byte(stand), 0o755); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(sh, "-c", MergeScript(mrURL))
	cmd.Env = []string{"HOME=" + home, "PATH=" + os.Getenv("PATH"), "GITLAB_TOKEN=secret", "OAUTH_TOKEN=secret", "TMPDIR=" + t.TempDir()}
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("sh: %v\n%s", err, out)
	}
	if strings.Contains(string(out), "secret") {
		t.Fatalf("an environment token reached glab:\n%s", out)
	}
	if got := strings.Count(string(out), "none|none"); got != 3 {
		t.Fatalf("the stand-in was not called three times, or saw a token:\n%s", out)
	}
}

func TestDiffsScriptBoundsItsStreamsAndKeepsTheExitStatus(t *testing.T) {
	s := DiffsScript(mrURL, 8388608)
	for _, want := range []string{
		"unset GITLAB_TOKEN GITLAB_ACCESS_TOKEN OAUTH_TOKEN JOB_TOKEN CI_JOB_TOKEN; glab api --hostname 'gitlab.gog.com' --paginate 'projects/gog-backend%2Fgames-db/merge_requests/613/diffs?per_page=100'",
		`| head -c 8388608`,
		`| head -c 65536 >"$err"`,
		"trap 'rm -f \"$err\" \"$code\"' EXIT",
		"trap 'exit 129' HUP",
		"trap 'exit 130' INT",
		"trap 'exit 143' TERM",
		"trap 'exit 141' PIPE",
		"printf '\\036\\n'",
		`printf '\036\n%s\n' "$(cat "$code" 2>/dev/null)"`,
	} {
		if !strings.Contains(s, want) {
			t.Fatalf("script lacks %q:\n%s", want, s)
		}
	}
	if strings.Contains(s, `2>"$err"`) {
		t.Fatalf("stderr is redirected straight to the file:\n%s", s)
	}
	if DiffsScript("https://github.com/o/r/pull/7", 1) != "" {
		t.Fatal("a pull request got a diff script")
	}
}
