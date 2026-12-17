package prstatus

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
)

const (
	pipeBase = "https://gitlab.gog.com/gog-backend/games-db/-/pipelines/"
	jobBase  = "https://gitlab.gog.com/gog-backend/games-db/-/jobs/"
)

type testCommit struct {
	ID      string `json:"id"`
	ShortID string `json:"short_id"`
	Title   string `json:"title"`
}

type testJob struct {
	ID            int64       `json:"id"`
	Name          string      `json:"name"`
	Stage         string      `json:"stage"`
	Status        string      `json:"status"`
	FailureReason string      `json:"failure_reason,omitempty"`
	AllowFailure  bool        `json:"allow_failure"`
	WebURL        string      `json:"web_url"`
	Commit        *testCommit `json:"commit,omitempty"`
}

type testDownstream struct {
	ID     int64  `json:"id"`
	SHA    string `json:"sha"`
	Status string `json:"status"`
	WebURL string `json:"web_url"`
}

type testBridge struct {
	ID                 int64           `json:"id"`
	Name               string          `json:"name"`
	Stage              string          `json:"stage"`
	Status             string          `json:"status"`
	FailureReason      string          `json:"failure_reason,omitempty"`
	AllowFailure       bool            `json:"allow_failure"`
	WebURL             string          `json:"web_url"`
	DownstreamPipeline *testDownstream `json:"downstream_pipeline"`
}

func jobsJSON(jobs ...testJob) string {
	if jobs == nil {
		jobs = []testJob{}
	}
	b, _ := json.Marshal(jobs)
	return string(b)
}

func bridgesJSON(bridges ...testBridge) string {
	if bridges == nil {
		bridges = []testBridge{}
	}
	b, _ := json.Marshal(bridges)
	return string(b)
}

func pipelinePathOf(project string, id int64, rest string) string {
	return "projects/" + url.PathEscape(project) + "/pipelines/" + strconv.FormatInt(id, 10) + rest
}

func scopePath(project string, id int64, scope string) string {
	return pipelinePathOf(project, id, "/jobs?scope[]="+scope+"&per_page=100")
}

func bridgesPathOf(project string, id int64) string {
	return pipelinePathOf(project, id, "/bridges?per_page=100")
}
func triggerPathOf(project string, id int64) string {
	return pipelinePathOf(project, id, "/trigger_jobs?per_page=100")
}

// pipelineIDsIn lists the pipeline ids a script's glab api calls name, once each.
func pipelineIDsIn(s string) []string {
	re := regexp.MustCompile(`/pipelines/(\d+)/`)
	seen := map[string]bool{}
	var ids []string
	for _, p := range glabPaths(s) {
		if m := re.FindStringSubmatch(p); m != nil && !seen[m[1]] {
			seen[m[1]] = true
			ids = append(ids, m[1])
		}
	}
	return ids
}

func pipelinesByID(tree Tree) map[int64]Pipeline {
	out := map[int64]Pipeline{}
	for _, p := range tree.Pipelines {
		out[p.ID] = p
	}
	return out
}

func TestReadPipelinesWalksChildrenAndGrandchildren(t *testing.T) {
	head := strings.Replace(mrOpen, `"status":"failed"`, `"status":"success"`, 1)
	answers := withAnswers(gogAnswers, map[string]string{
		mrPath:       head,
		failed9001:   jobsJSON(testJob{ID: 77, Name: "unit", Stage: "test", Status: "failed", FailureReason: "script_failure", WebURL: jobBase + "77", Commit: &testCommit{ID: "abc1234567890", ShortID: "abc12345", Title: "Refresh the connection"}}),
		canceled9001: jobsJSON(),
		bridges9001: bridgesJSON(testBridge{ID: 101, Name: "tests", Stage: "test", Status: "success", WebURL: jobBase + "101",
			DownstreamPipeline: &testDownstream{ID: 9002, SHA: "def456789", Status: "success", WebURL: pipeBase + "9002"}}),
		scopePath("gog-backend/games-db", 9002, "failed"):   jobsJSON(),
		scopePath("gog-backend/games-db", 9002, "canceled"): jobsJSON(),
		bridgesPathOf("gog-backend/games-db", 9002): bridgesJSON(testBridge{ID: 102, Name: "unit-suite", Stage: "test", Status: "success", WebURL: jobBase + "102",
			DownstreamPipeline: &testDownstream{ID: 9003, SHA: "ghi789012", Status: "failed", WebURL: pipeBase + "9003"}}),
		scopePath("gog-backend/games-db", 9003, "failed"):   jobsJSON(testJob{ID: 301, Name: "e2e", Stage: "test", Status: "failed", FailureReason: "script_failure", WebURL: jobBase + "301"}),
		scopePath("gog-backend/games-db", 9003, "canceled"): jobsJSON(),
		bridgesPathOf("gog-backend/games-db", 9003):         bridgesJSON(),
	})
	host := glabFake(answers)
	tree, err := ReadPipelines(host, "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	if tree.Label != "MR !613" || tree.URL != mrURL || tree.Cut || len(tree.Pipelines) != 3 {
		t.Fatalf("tree = %+v", tree)
	}
	headPipe, child, grandchild := tree.Pipelines[0], tree.Pipelines[1], tree.Pipelines[2]
	if headPipe.ID != 9001 || headPipe.Project != "gog-backend/games-db" || headPipe.Status != "success" || len(headPipe.Via) != 0 ||
		headPipe.Commit.Short != "abc12345" || headPipe.Commit.Title != "Refresh the connection" ||
		len(headPipe.Failed) != 1 || headPipe.Failed[0].Name != "unit" || headPipe.Failed[0].Reason != "script_failure" {
		t.Fatalf("head = %+v", headPipe)
	}
	if child.ID != 9002 || !reflect.DeepEqual(child.Via, []string{"tests"}) || child.Status != "success" || child.Commit.Short != "def45678" || len(child.Failed) != 0 {
		t.Fatalf("child = %+v", child)
	}
	if grandchild.ID != 9003 || !reflect.DeepEqual(grandchild.Via, []string{"tests", "unit-suite"}) || grandchild.Status != "failed" || len(grandchild.Failed) != 1 || grandchild.Failed[0].ID != 301 {
		t.Fatalf("grandchild = %+v", grandchild)
	}
	// one script per pipeline (plus the merge request's), each naming one pipeline only
	scripts := host.Scripts()
	if len(scripts) != 4 {
		t.Fatalf("scripts = %d", len(scripts))
	}
	for _, s := range scripts[1:] {
		if ids := pipelineIDsIn(s); len(ids) != 1 {
			t.Fatalf("a pipeline script names %v: %q", ids, s)
		}
	}
}

func TestReadPipelinesReadsMultiProjectElsewhereAndAFailedTrigger(t *testing.T) {
	multi := "other-group/deploy-app"
	answers := withAnswers(gogAnswers, map[string]string{
		failed9001:   jobsJSON(),
		canceled9001: jobsJSON(),
		bridges9001: bridgesJSON(
			testBridge{ID: 110, Name: "deploy", Stage: "deploy", Status: "success", WebURL: jobBase + "110",
				DownstreamPipeline: &testDownstream{ID: 9100, SHA: "11111111", Status: "failed", WebURL: "https://gitlab.gog.com/other-group/deploy-app/-/pipelines/9100"}},
			testBridge{ID: 111, Name: "mirror", Stage: "deploy", Status: "success", WebURL: jobBase + "111",
				DownstreamPipeline: &testDownstream{ID: 9200, SHA: "22222222", Status: "failed", WebURL: "https://gitlab.example.org/team/other/-/pipelines/9200"}},
			testBridge{ID: 112, Name: "notify", Stage: "notify", Status: "failed", FailureReason: "script_failure", WebURL: jobBase + "112"},
		),
		scopePath(multi, 9100, "failed"):   jobsJSON(testJob{ID: 410, Name: "deploy", Stage: "deploy", Status: "failed", WebURL: "https://gitlab.gog.com/other-group/deploy-app/-/jobs/410"}),
		scopePath(multi, 9100, "canceled"): jobsJSON(),
		bridgesPathOf(multi, 9100):         bridgesJSON(),
	})
	host := glabFake(answers)
	tree, err := ReadPipelines(host, "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	if tree.Cut || len(tree.Pipelines) != 3 {
		t.Fatalf("tree = %+v", tree)
	}
	byID := pipelinesByID(tree)
	head := byID[9001]
	if head.TriggersError != "" || head.Error != "" {
		t.Fatalf("an empty trigger list is no error: %+v", head)
	}
	if len(head.Failed) != 1 || head.Failed[0].Name != "notify" || !head.Failed[0].Trigger || head.Failed[0].Reason != "script_failure" {
		t.Fatalf("a failed trigger job without a downstream pipeline = %+v", head.Failed)
	}
	child := byID[9100]
	if child.Project != multi || !reflect.DeepEqual(child.Via, []string{"deploy"}) || len(child.Failed) != 1 || child.Failed[0].Name != "deploy" {
		t.Fatalf("multi-project child = %+v", child)
	}
	other := byID[9200]
	if !other.Elsewhere || !reflect.DeepEqual(other.Via, []string{"mirror"}) || len(other.Failed) != 0 {
		t.Fatalf("a downstream on another host = %+v", other)
	}
	for _, s := range host.Scripts() {
		if strings.Contains(s, "gitlab.example.org") {
			t.Fatalf("another host was asked: %q", s)
		}
	}
	if len(host.Scripts()) != 3 {
		t.Fatalf("scripts = %d: the elsewhere pipeline is never read", len(host.Scripts()))
	}
	if b, _ := json.Marshal(other); !strings.Contains(string(b), `"failed":[]`) {
		t.Fatalf("a pipeline with no failed jobs omits failed: %s", b)
	}
}

func TestReadPipelinesKeepsTheLevelWhenOneScriptTimesOut(t *testing.T) {
	answers := withAnswers(gogAnswers, map[string]string{failed9001: jobsJSON(), canceled9001: jobsJSON()})
	var bridges []testBridge
	for i := 0; i < 5; i++ {
		id := int64(9002 + i)
		bridges = append(bridges, testBridge{ID: 200 + int64(i), Name: fmt.Sprintf("child%d", i), Stage: "test", Status: "success", WebURL: jobBase + strconv.Itoa(200+i),
			DownstreamPipeline: &testDownstream{ID: id, SHA: fmt.Sprintf("%08d", id), Status: "success", WebURL: pipeBase + strconv.FormatInt(id, 10)}})
		answers[scopePath("gog-backend/games-db", id, "failed")] = jobsJSON()
		answers[scopePath("gog-backend/games-db", id, "canceled")] = jobsJSON()
		answers[bridgesPathOf("gog-backend/games-db", id)] = bridgesJSON()
	}
	answers[bridges9001] = bridgesJSON(bridges...)
	// the third child's script answers nothing with an error, as the ssh transport does on a timeout
	host := &shell.Fake{Name: "gog", Remote: true, Answer: func(s string) (string, error) {
		if strings.Contains(s, "/pipelines/9004/") {
			return "", errors.New("ssh gog: no answer within 20s for \"sh -c 'PATH=…'\"")
		}
		return glabAnswer(answers, s)
	}}
	tree, err := ReadPipelines(host, "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	if tree.Cut || len(tree.Pipelines) != 6 {
		t.Fatalf("tree = %+v", tree)
	}
	byID := pipelinesByID(tree)
	if third := byID[9004]; third.Error == "" || !strings.Contains(third.Error, "no answer") || third.Unread {
		t.Fatalf("the timed-out child = %+v", third)
	}
	for _, id := range []int64{9002, 9003, 9005, 9006} {
		if p := byID[id]; p.Error != "" || p.Unread {
			t.Fatalf("child %d = %+v", id, p)
		}
	}
}

func TestReadPipelinesKeepsReadingABrokenChildsTriggers(t *testing.T) {
	answers := withAnswers(gogAnswers, map[string]string{
		failed9001:   jobsJSON(),
		canceled9001: jobsJSON(),
		bridges9001: bridgesJSON(testBridge{ID: 101, Name: "deploy", Stage: "test", Status: "success", WebURL: jobBase + "101",
			DownstreamPipeline: &testDownstream{ID: 9002, SHA: "11111111", Status: "success", WebURL: pipeBase + "9002"}}),
		scopePath("gog-backend/games-db", 9002, "failed"):   "glab: 403 Forbidden (HTTP 403)",
		scopePath("gog-backend/games-db", 9002, "canceled"): jobsJSON(),
		bridgesPathOf("gog-backend/games-db", 9002): bridgesJSON(testBridge{ID: 102, Name: "tests", Stage: "test", Status: "success", WebURL: jobBase + "102",
			DownstreamPipeline: &testDownstream{ID: 9003, SHA: "22222222", Status: "success", WebURL: pipeBase + "9003"}}),
		scopePath("gog-backend/games-db", 9003, "failed"):   jobsJSON(),
		scopePath("gog-backend/games-db", 9003, "canceled"): jobsJSON(),
		bridgesPathOf("gog-backend/games-db", 9003):         bridgesJSON(),
	})
	tree, err := ReadPipelines(glabFake(answers), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	byID := pipelinesByID(tree)
	broken := byID[9002]
	if broken.Error != "glab: 403 Forbidden (HTTP 403)" || broken.TriggersError != "" {
		t.Fatalf("the child whose jobs could not be read = %+v", broken)
	}
	if _, ok := byID[9003]; !ok {
		t.Fatalf("a broken child's trigger jobs were not read: %+v", tree.Pipelines)
	}
}

func TestReadPipelinesFallsBackToTriggerJobsOnlyOnA404(t *testing.T) {
	// a child whose bridges answer a 429: no fallback to its trigger_jobs fixture, though one would list a child
	answers := withAnswers(gogAnswers, map[string]string{
		failed9001:   jobsJSON(),
		canceled9001: jobsJSON(),
		bridges9001: bridgesJSON(testBridge{ID: 101, Name: "first", Stage: "test", Status: "success", WebURL: jobBase + "101",
			DownstreamPipeline: &testDownstream{ID: 9002, SHA: "11111111", Status: "success", WebURL: pipeBase + "9002"}}),
		scopePath("gog-backend/games-db", 9002, "failed"):   jobsJSON(),
		scopePath("gog-backend/games-db", 9002, "canceled"): jobsJSON(),
		bridgesPathOf("gog-backend/games-db", 9002):         "glab: 429 Too Many Requests (HTTP 429)",
		triggerPathOf("gog-backend/games-db", 9002): bridgesJSON(testBridge{ID: 102, Name: "fallback", Stage: "test", Status: "success", WebURL: jobBase + "102",
			DownstreamPipeline: &testDownstream{ID: 9099, SHA: "99999999", Status: "failed", WebURL: pipeBase + "9099"}}),
	})
	tree, err := ReadPipelines(glabFake(answers), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	byID := pipelinesByID(tree)
	if p := byID[9002]; !strings.Contains(p.TriggersError, "429") {
		t.Fatalf("a rate-limited trigger list = %+v", p)
	}
	if _, ok := byID[9099]; ok || len(tree.Pipelines) != 2 {
		t.Fatalf("a 429 fell back to trigger_jobs: %+v", tree.Pipelines)
	}

	// the head whose bridges are not there (a 404): trigger_jobs answers and its child is read
	old := withAnswers(gogAnswers, map[string]string{
		failed9001:   jobsJSON(),
		canceled9001: jobsJSON(),
		bridges9001:  glabNotFound,
		trigger9001: bridgesJSON(testBridge{ID: 103, Name: "legacy", Stage: "test", Status: "success", WebURL: jobBase + "103",
			DownstreamPipeline: &testDownstream{ID: 9003, SHA: "33333333", Status: "success", WebURL: pipeBase + "9003"}}),
		scopePath("gog-backend/games-db", 9003, "failed"):   jobsJSON(),
		scopePath("gog-backend/games-db", 9003, "canceled"): jobsJSON(),
		bridgesPathOf("gog-backend/games-db", 9003):         bridgesJSON(),
	})
	tree, err = ReadPipelines(glabFake(old), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	byID = pipelinesByID(tree)
	if p := byID[9001]; p.TriggersError != "" {
		t.Fatalf("a 404 fallback left an error: %+v", p)
	}
	if child, ok := byID[9003]; !ok || !reflect.DeepEqual(child.Via, []string{"legacy"}) {
		t.Fatalf("the fallback's child = %+v", tree.Pipelines)
	}
}

func TestReadPipelinesListsFailedBeforeCanceledAndSaysMoreAtAHundred(t *testing.T) {
	many := make([]testJob, 0, 100)
	for i := 0; i < 100; i++ {
		id := int64(1000 + i)
		many = append(many, testJob{ID: id, Name: fmt.Sprintf("c%d", i), Stage: "test", Status: "canceled", WebURL: jobBase + strconv.FormatInt(id, 10)})
	}
	answers := withAnswers(gogAnswers, map[string]string{
		failed9001:   jobsJSON(testJob{ID: 77, Name: "unit", Stage: "test", Status: "failed", WebURL: jobBase + "77"}),
		canceled9001: jobsJSON(many...),
		bridges9001:  bridgesJSON(),
	})
	tree, err := ReadPipelines(glabFake(answers), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	head := tree.Pipelines[0]
	if len(head.Failed) != 101 || head.Failed[0].Name != "unit" || head.Failed[1].Status != "canceled" {
		t.Fatalf("the failed job is not first: %d, %+v", len(head.Failed), head.Failed[0])
	}
	if !head.More || head.Error != "" || head.TriggersError != "" {
		t.Fatalf("a list of 100 did not say more: %+v", head)
	}

	triggers := make([]testBridge, 0, 100)
	for i := 0; i < 100; i++ {
		triggers = append(triggers, testBridge{ID: int64(500 + i), Name: fmt.Sprintf("t%d", i), Stage: "test", Status: "success", WebURL: jobBase + strconv.Itoa(500+i)})
	}
	tree, err = ReadPipelines(glabFake(withAnswers(gogAnswers, map[string]string{
		failed9001: jobsJSON(), canceled9001: jobsJSON(), bridges9001: bridgesJSON(triggers...),
	})), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	if len(tree.Pipelines) != 1 || !tree.Pipelines[0].More {
		t.Fatalf("a trigger list of 100 did not say more: %+v", tree.Pipelines)
	}
}

func TestReadPipelinesStopsAtDepthCountAndBudget(t *testing.T) {
	const proj = "gog-backend/games-db"
	// depth: a chain of five below the head; the child at depth 4 is not queued
	answers := withAnswers(gogAnswers, map[string]string{failed9001: jobsJSON(), canceled9001: jobsJSON()})
	for i := 0; i < 5; i++ {
		id := int64(9001 + i)
		next := &testDownstream{ID: id + 1, SHA: fmt.Sprintf("%08d", id+1), Status: "success", WebURL: pipeBase + strconv.FormatInt(id+1, 10)}
		answers[bridgesPathOf(proj, id)] = bridgesJSON(testBridge{ID: 400 + id, Name: "next", Stage: "test", Status: "success", WebURL: jobBase + strconv.FormatInt(400+id, 10), DownstreamPipeline: next})
		if id > 9001 {
			answers[scopePath(proj, id, "failed")] = jobsJSON()
			answers[scopePath(proj, id, "canceled")] = jobsJSON()
		}
	}
	host := glabFake(answers)
	tree, err := ReadPipelines(host, "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	if !tree.Cut || len(tree.Pipelines) != 4 {
		t.Fatalf("depth: cut=%v pipelines=%d", tree.Cut, len(tree.Pipelines))
	}
	if _, ok := pipelinesByID(tree)[9005]; ok {
		t.Fatalf("a child deeper than MaxDepth was queued: %+v", tree.Pipelines)
	}
	if len(host.Scripts()) != 5 {
		t.Fatalf("depth: scripts = %d, want the merge request's and four pipelines'", len(host.Scripts()))
	}

	// count: the head with 25 children reads 19 of them (20 pipelines read in all); the other 6 are listed unread
	wide := withAnswers(gogAnswers, map[string]string{failed9001: jobsJSON(), canceled9001: jobsJSON()})
	var bridges []testBridge
	for i := 0; i < 25; i++ {
		id := int64(9002 + i)
		bridges = append(bridges, testBridge{ID: 100 + int64(i), Name: fmt.Sprintf("c%d", i), Stage: "test", Status: "success", WebURL: jobBase + strconv.Itoa(100+i),
			DownstreamPipeline: &testDownstream{ID: id, SHA: fmt.Sprintf("%08d", id), Status: "success", WebURL: pipeBase + strconv.FormatInt(id, 10)}})
		wide[scopePath(proj, id, "failed")] = jobsJSON()
		wide[scopePath(proj, id, "canceled")] = jobsJSON()
		wide[bridgesPathOf(proj, id)] = bridgesJSON()
	}
	wide[bridges9001] = bridgesJSON(bridges...)
	wideHost := glabFake(wide)
	tree, err = ReadPipelines(wideHost, "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	if !tree.Cut || len(tree.Pipelines) != 26 || len(wideHost.Scripts()) != 21 {
		t.Fatalf("count: cut=%v pipelines=%d scripts=%d", tree.Cut, len(tree.Pipelines), len(wideHost.Scripts()))
	}
	unread := 0
	for _, p := range tree.Pipelines {
		if p.Unread {
			unread++
		}
	}
	if unread != 6 {
		t.Fatalf("count: unread = %d, want 6", unread)
	}

	// budget: with no time at all the head alone is read and its queued children are listed unread
	was := WalkBudget
	WalkBudget = 0
	t.Cleanup(func() { WalkBudget = was })
	budget := withAnswers(gogAnswers, map[string]string{
		failed9001:   jobsJSON(),
		canceled9001: jobsJSON(),
		bridges9001: bridgesJSON(
			testBridge{ID: 101, Name: "a", Stage: "test", Status: "success", WebURL: jobBase + "101", DownstreamPipeline: &testDownstream{ID: 9002, SHA: "11111111", Status: "success", WebURL: pipeBase + "9002"}},
			testBridge{ID: 102, Name: "b", Stage: "test", Status: "success", WebURL: jobBase + "102", DownstreamPipeline: &testDownstream{ID: 9003, SHA: "22222222", Status: "success", WebURL: pipeBase + "9003"}},
		),
	})
	budgetHost := glabFake(budget)
	tree, err = ReadPipelines(budgetHost, "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	if !tree.Cut || len(budgetHost.Scripts()) != 2 || len(tree.Pipelines) != 3 {
		t.Fatalf("budget: cut=%v scripts=%d pipelines=%d", tree.Cut, len(budgetHost.Scripts()), len(tree.Pipelines))
	}
	for _, p := range tree.Pipelines[1:] {
		if !p.Unread || p.Error != "" {
			t.Fatalf("a child past the budget is not unread: %+v", p)
		}
	}
}

func TestReadPipelinesSpeaksOfNoPipelineAndOfAFailedRead(t *testing.T) {
	noPipeline := strings.Replace(mrOpen, mrOpen[strings.Index(mrOpen, `"head_pipeline"`):strings.Index(mrOpen, `"web_url":"https://gitlab.gog.com/gog-backend/games-db/-/merge_requests`)], `"head_pipeline":null,`, 1)
	host := glabFake(map[string]string{mrPath: noPipeline})
	tree, err := ReadPipelines(host, "MR !613", mrURL)
	if err != nil || tree.Pipelines == nil || len(tree.Pipelines) != 0 || tree.Cut {
		t.Fatalf("no pipeline: tree = %+v %v", tree, err)
	}
	if b, _ := json.Marshal(tree); !strings.Contains(string(b), `"pipelines":[]`) {
		t.Fatalf("an empty tree omits pipelines: %s", b)
	}
	if len(host.Scripts()) != 1 {
		t.Fatalf("a merge request with no pipeline ran %d scripts", len(host.Scripts()))
	}
	if _, err := ReadPipelines(&shell.Fake{Name: "gog", Answer: func(string) (string, error) { return "sh: glab: command not found\n", &shell.ExitError{Code: 127} }}, "MR !613", mrURL); err == nil || err.Error() != "sh: glab: command not found" {
		t.Fatalf("no glab: %v", err)
	}
	if _, err := ReadPipelines(glabFake(map[string]string{mrPath: "glab: 401 Unauthorized (HTTP 401)"}), "MR !613", mrURL); err == nil || err.Error() != "glab: 401 Unauthorized (HTTP 401)" {
		t.Fatalf("a refused merge request: %v", err)
	}
	if _, err := ReadPipelines(glabFake(nil), "PR #15", "https://github.com/o/r/pull/15"); err == nil || err.Error() != "PR #15 is not a GitLab merge request" {
		t.Fatalf("a pull request: %v", err)
	}
}

func TestReadPipelinesTakesTheProjectFromThePipelineAddress(t *testing.T) {
	other := strings.Replace(mrOpen, pipeBase+"9001", "https://gitlab.gog.com/other-group/app/-/pipelines/9001", 1)
	answers := map[string]string{
		mrPath: other,
		scopePath("other-group/app", 9001, "failed"):   jobsJSON(),
		scopePath("other-group/app", 9001, "canceled"): jobsJSON(),
		bridgesPathOf("other-group/app", 9001):         bridgesJSON(),
	}
	tree, err := ReadPipelines(glabFake(answers), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	if len(tree.Pipelines) != 1 || tree.Pipelines[0].Project != "other-group/app" || tree.Pipelines[0].Status != "failed" {
		t.Fatalf("tree = %+v", tree)
	}
}

func TestTraceLinesCleansMarkersOverwritesAndEscapes(t *testing.T) {
	raw := "\uFEFFsection_start:1700000000:build_script\r\x1b[0K\n" +
		"$ go test ./...\n" +
		"prog 10%\rprog 50%\rprog 100%\r\n" +
		"pack\ttab\tkeep\n" +
		"\x1b[32mok\x1b[0m\n" +
		"section_start:1700000001:bare\n" +
		"section_end:1700000002:build_script\r\x1b[0K\n"
	clean := traceLines(raw)
	for _, bad := range []string{"section_start", "section_end", "\x1b", "\r", "prog 10%", "prog 50%"} {
		if strings.Contains(clean, bad) {
			t.Fatalf("trace still holds %q: %q", bad, clean)
		}
	}
	for _, want := range []string{"$ go test ./...", "prog 100%", "pack\ttab\tkeep", "ok"} {
		if !strings.Contains(clean, want) {
			t.Fatalf("trace lacks %q: %q", want, clean)
		}
	}
}

func TestCleanTraceKeepsTheShownEndFromALineStart(t *testing.T) {
	small := CleanTrace("line one\nline two\n")
	if small.Cut || small.Text != "line one\nline two" {
		t.Fatalf("small = %+v", small)
	}
	big := strings.Repeat("0123456789abcdef\n", 5000) // 85 KB
	got := CleanTrace(big)
	if !got.Cut || len(got.Text) > TraceShown || !strings.HasSuffix(got.Text, "0123456789abcdef") || !strings.HasPrefix(got.Text, "0123456789abcdef\n") {
		t.Fatalf("big: cut=%v len=%d start=%q", got.Cut, len(got.Text), got.Text[:20])
	}
	// a log the machine sent at its cap is cut even when cleaning leaves almost nothing
	if at := CleanTrace(strings.Repeat("\x1b[0K", TraceRead/4)); !at.Cut || at.Text != "" {
		t.Fatalf("a log of exactly TraceRead bytes: %+v", at)
	}
}

func TestReadTraceReadsTheLinkHostAndRefusesBadInput(t *testing.T) {
	for _, bad := range []struct {
		address, project string
		job              int64
	}{
		{"https://github.com/o/r/pull/15", "a/b", 1},
		{mrURL, "../x", 1},
		{mrURL, "a", 1},
		{mrURL, "", 1},
		{mrURL, "a/b", 0},
	} {
		if _, err := ReadTrace(glabFake(nil), bad.address, bad.project, bad.job); !errors.Is(err, ErrBadJob) {
			t.Fatalf("%+v: %v", bad, err)
		}
	}
	answers := map[string]string{"projects/other-group%2Fapp/jobs/7/trace": "\x1b[1mFAIL\x1b[0m one line\n"}
	host := glabFake(answers)
	got, err := ReadTrace(host, mrURL, "other-group/app", 7)
	if err != nil || got.Text != "FAIL one line" || got.Cut {
		t.Fatalf("trace = %+v %v", got, err)
	}
	scripts := host.Scripts()
	if len(scripts) != 1 {
		t.Fatalf("scripts = %q", scripts)
	}
	for _, want := range []string{"glab api --hostname 'gitlab.gog.com'", "'projects/other-group%2Fapp/jobs/7/trace'", "tail -c 61440"} {
		if !strings.Contains(scripts[0], want) {
			t.Fatalf("trace script lacks %q: %s", want, scripts[0])
		}
	}
	// glab's refusal (a failed exit status) is the error's first line, never shown as a log
	if _, err := ReadTrace(glabFake(nil), mrURL, "a/b", 8); err == nil || err.Error() != glabNotFound {
		t.Fatalf("refused trace: %v", err)
	}
	if _, err := ReadTrace(&shell.Fake{Name: "gog", Answer: func(string) (string, error) {
		return "glab: 403 Forbidden (HTTP 403)\n" + script.RS + "\n1\n", nil
	}}, mrURL, "a/b", 8); err == nil || err.Error() != "glab: 403 Forbidden (HTTP 403)" {
		t.Fatalf("a non-zero status: %v", err)
	}
	if _, err := ReadTrace(&shell.Fake{Name: "gog", Answer: func(string) (string, error) {
		return "", errors.New("ssh gog: no answer within 90s")
	}}, mrURL, "a/b", 8); err == nil || !strings.Contains(err.Error(), "no answer") {
		t.Fatalf("a silent machine: %v", err)
	}
}

func TestFailureNamesTheTriggerPathAndPipelineOfAChildsJob(t *testing.T) {
	answers := withAnswers(gogAnswers, map[string]string{
		mrPath:       strings.Replace(mrOpen, `"status":"failed"`, `"status":"success"`, 1),
		failed9001:   jobsJSON(),
		canceled9001: jobsJSON(),
		bridges9001: bridgesJSON(testBridge{ID: 101, Name: "tests", Stage: "test", Status: "success", WebURL: jobBase + "101",
			DownstreamPipeline: &testDownstream{ID: 9002, SHA: "11111111", Status: "failed", WebURL: pipeBase + "9002"}}),
		scopePath("gog-backend/games-db", 9002, "failed"):   jobsJSON(testJob{ID: 77, Name: "unit", Stage: "test", Status: "failed", WebURL: jobBase + "77"}),
		scopePath("gog-backend/games-db", 9002, "canceled"): jobsJSON(),
		bridgesPathOf("gog-backend/games-db", 9002):         bridgesJSON(),
		"projects/gog-backend%2Fgames-db/jobs/77/trace":     "FAIL: TestRefresh\n",
	})
	msg, err := Failure(glabFake(answers), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"CI failed on MR !613 (" + mrURL + ") at commit abc: tests › unit.",
		"- tests › unit: " + jobBase + "77",
		"Job unit (stage test) in pipeline #9002 (via tests), the end of its log:\n\n```\nFAIL: TestRefresh\n```",
		GuardGitLab,
	} {
		if !strings.Contains(msg, want) {
			t.Fatalf("message lacks %q:\n%s", want, msg)
		}
	}
}

func TestFailureNamesAFailedPipelineWithNoFailedJob(t *testing.T) {
	answers := withAnswers(gogAnswers, map[string]string{
		mrPath:       strings.Replace(mrOpen, `"status":"failed"`, `"status":"success"`, 1),
		failed9001:   jobsJSON(),
		canceled9001: jobsJSON(),
		bridges9001: bridgesJSON(testBridge{ID: 101, Name: "tests", Stage: "test", Status: "success", WebURL: jobBase + "101",
			DownstreamPipeline: &testDownstream{ID: 9002, SHA: "11111111", Status: "failed", WebURL: pipeBase + "9002"}}),
		scopePath("gog-backend/games-db", 9002, "failed"):   jobsJSON(),
		scopePath("gog-backend/games-db", 9002, "canceled"): jobsJSON(),
		bridgesPathOf("gog-backend/games-db", 9002):         bridgesJSON(),
	})
	msg, err := Failure(glabFake(answers), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"CI failed on MR !613 (" + mrURL + ") at commit abc: tests › pipeline #9002.",
		"- tests › pipeline #9002: " + pipeBase + "9002",
	} {
		if !strings.Contains(msg, want) {
			t.Fatalf("message lacks %q:\n%s", want, msg)
		}
	}
}

func TestFailureSkipsATraceGlabRefused(t *testing.T) {
	answers := withAnswers(gogAnswers, map[string]string{})
	delete(answers, trace77)
	msg, err := Failure(glabFake(answers), "MR !613", mrURL)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(msg, "```") {
		t.Fatalf("a trace glab refused was quoted:\n%s", msg)
	}
	if !strings.Contains(msg, "CI failed on MR !613 ("+mrURL+") at commit abc: unit, e2e.") {
		t.Fatalf("message = %s", msg)
	}
}

func TestFailureReportsAGlabsErrorWhenNothingFailedButTheTriggerListWasUnread(t *testing.T) {
	answers := withAnswers(gogAnswers, map[string]string{
		mrPath:       strings.Replace(mrOpen, `"status":"failed"`, `"status":"success"`, 1),
		failed9001:   jobsJSON(),
		canceled9001: jobsJSON(),
		bridges9001:  "glab: 429 Too Many Requests (HTTP 429)",
	})
	_, err := Failure(glabFake(answers), "MR !613", mrURL)
	if err == nil || errors.Is(err, ErrNothingFailed) {
		t.Fatalf("err = %v, want glab's words, not ErrNothingFailed", err)
	}
	for _, want := range []string{"could not read every pipeline of MR !613", "glab: 429 Too Many Requests (HTTP 429)"} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("error lacks %q: %v", want, err)
		}
	}
}
