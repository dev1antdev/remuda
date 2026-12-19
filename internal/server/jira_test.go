package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/jira"
	"github.com/dev1antdev/remuda/internal/roster"
)

var jiraToken = strings.Repeat("fake-token-", 3) // plainly fake: a secret scanner reads a hex run as a key

// jiraSite is a Jira server answering a personal access token: one project, one issue.
func jiraSite(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+jiraToken {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch r.URL.Path {
		case "/rest/api/2/myself":
			w.Write([]byte(`{"displayName":"Sergii"}`))
		case "/rest/api/2/project":
			w.Write([]byte(`[{"key":"CRMOPS"}]`))
		case "/rest/api/2/issue/CRMOPS-6279":
			w.Write([]byte(`{"key":"CRMOPS-6279","fields":{"summary":"Conflicts with the base branch","status":{"name":"In Review","statusCategory":{"key":"indeterminate"}},"issuetype":{"name":"Bug"},"labels":["backend"],"description":"Steps:\n* open the job"}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

// A workspace's chips: the keys its branch names, read from the site once a page looked, in the branch's order.
func TestTheRosterNamesTheIssuesOfAWorkspacesBranch(t *testing.T) {
	site := jiraSite(t)
	s := &Server{Jira: jira.New(t.TempDir())}
	session := roster.Session{Branch: "feature/crmops-6279-conflicts"}
	if got := s.issuesOf("local", session); got != nil {
		t.Fatalf("issues with no site set: %v", got)
	}
	if err := s.Jira.Replace(site.URL, "", jiraToken); err != nil {
		t.Fatal(err)
	}
	var got []jira.Issue
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline) && len(got) == 0; time.Sleep(10 * time.Millisecond) {
		got = s.issuesOf("local", session)
		s.Jira.Touch()
	}
	if len(got) != 1 || got[0].Key != "CRMOPS-6279" || got[0].Status != "In Review" {
		t.Fatalf("issues %+v", got)
	}
	if (&Server{}).issuesOf("local", session) != nil {
		t.Fatal("a server without Jira named issues")
	}
}
