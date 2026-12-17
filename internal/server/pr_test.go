package server

import (
	"net/http"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/events"
	"github.com/dev1antdev/remuda/internal/said"
	"github.com/dev1antdev/remuda/internal/transcript"
)

// The two reads behind a merge request's failed jobs refuse bad requests before any shell runs: no pane named, a
// pane that named no request, a request that is not a GitLab merge request, a project path that is not one.
func TestPipelineReadsRefuseBeforeReachingAMachine(t *testing.T) {
	dir := t.TempDir()
	fleet := corefake.Manager(dir)
	dictation := said.New(said.Inputs{
		Version: func(machine, pane string) (string, bool) {
			return "v1", machine == "local" && (pane == "w1:p1" || pane == "w1:p2")
		},
		Answer: func(string, string) (string, string) { return "Done.", "v1" },
		Link: func(machine, pane string) (transcript.Link, bool) {
			switch {
			case machine == "local" && pane == "w1:p1":
				return transcript.Link{URL: "https://gitlab.example.com/team/app/-/merge_requests/9", Label: "MR !9"}, true
			case machine == "local" && pane == "w1:p2":
				return transcript.Link{URL: "https://github.com/octo/trips/pull/482", Label: "PR #482"}, true
			}
			return transcript.Link{}, false
		},
	}, nil)
	for _, pane := range []string{"w1:p1", "w1:p2"} {
		dictation.OnStatus(events.PaneStatus{
			Pane: events.PaneRef{Machine: "local", Pane: pane}, Kind: "claude", To: coreapi.StatusDone,
		})
	}
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); time.Sleep(5 * time.Millisecond) {
		if dictation.Line("local", "w1:p1") != "" && dictation.Line("local", "w1:p2") != "" {
			break
		}
	}
	if dictation.Line("local", "w1:p1") == "" || dictation.Line("local", "w1:p2") == "" {
		t.Fatal("the links were never read")
	}

	s := &Server{Machines: fleet, Said: dictation}
	mux := http.NewServeMux()
	s.prRoutes(mux)

	for _, try := range []struct {
		name, path string
		code       int
	}{
		{"no pane", "/api/pr/pipeline", 400},
		{"a pane with no link", "/api/pr/pipeline?pane=w1:p3", 404},
		{"a pull request", "/api/pr/pipeline?pane=w1:p2", 400},
		{"trace: no pane", "/api/pr/trace", 400},
		{"trace: a pane with no link", "/api/pr/trace?pane=w1:p3&project=team/app&job=1", 404},
		{"trace: a pull request", "/api/pr/trace?pane=w1:p2&project=team/app&job=1", 400},
		{"trace: a bad project", "/api/pr/trace?pane=w1:p1&project=../etc&job=1", 400},
		{"trace: no job", "/api/pr/trace?pane=w1:p1&project=team/app&job=0", 400},
	} {
		if code, out := jsonCall(mux, "GET", try.path, "", ""); code != try.code || out["error"] == nil {
			t.Errorf("%s: %d %v, want %d with a reason", try.name, code, out, try.code)
		}
	}
}
