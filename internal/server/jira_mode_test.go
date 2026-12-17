package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/jira"
)

// jiraModeSite is a Jira server answering a personal access token: a search of two issues, one issue in full.
func jiraModeSite(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+jiraToken {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch {
		case r.URL.Path == "/rest/api/2/search":
			if strings.Contains(r.URL.Query().Get("jql"), "NOPE") {
				w.WriteHeader(http.StatusBadRequest)
				w.Write([]byte(`{"errorMessages":["Value 'NOPE' does not exist for field 'project'."]}`))
				return
			}
			w.Write([]byte(`{"issues":[
				{"key":"CRMOPS-6279","fields":{"summary":"Conflicts with the base branch","status":{"name":"In Review","statusCategory":{"key":"indeterminate"}},"issuetype":{"name":"Bug"}}},
				{"key":"CRMOPS-6280","fields":{"summary":"The login page","status":{"name":"To Do","statusCategory":{"key":"new"}},"issuetype":{"name":"Story"}}}
			],"total":2}`))
		case r.URL.Path == "/rest/api/2/issue/CRMOPS-6279":
			w.Write([]byte(`{"key":"CRMOPS-6279","fields":{"summary":"Conflicts with the base branch","status":{"name":"In Review","statusCategory":{"key":"indeterminate"}},"assignee":{"displayName":"Sergii"},"reporter":{"displayName":"Ann"},"issuetype":{"name":"Bug"},"labels":["backend"],"description":"Steps:\n* open the job"}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

// jiraCall is one request to a route, its answer read as a map.
func jiraCall(h http.Handler, method, path string) (int, map[string]any, string) {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out, strings.TrimSpace(rec.Body.String())
}

func TestTheJiraModeReadsTheListAndOneIssue(t *testing.T) {
	site := jiraModeSite(t)
	s := &Server{Jira: jira.New(t.TempDir())}
	mux := http.NewServeMux()
	s.jiraRoutes(mux)

	if code, _, _ := jiraCall(mux, "GET", "/api/jira/search"); code != http.StatusConflict {
		t.Fatalf("a search with no site: %d", code)
	}
	if code, _, _ := jiraCall(mux, "GET", "/api/jira/issue?key=CRMOPS-6279"); code != http.StatusConflict {
		t.Fatalf("an issue with no site: %d", code)
	}
	if err := s.Jira.Replace(site.URL, "", jiraToken); err != nil {
		t.Fatal(err)
	}

	code, out, body := jiraCall(mux, "GET", "/api/jira/search")
	if code != 200 || out["jql"] != jira.DefaultJQL || out["more"] != false {
		t.Fatalf("the default list: %d %s", code, body)
	}
	issues, _ := out["issues"].([]any)
	if len(issues) != 2 {
		t.Fatalf("issues %s", body)
	}
	first, _ := issues[0].(map[string]any)
	if first["key"] != "CRMOPS-6279" || first["type"] != "Bug" || first["status"] != "In Review" || first["category"] != "indeterminate" || first["url"] != site.URL+"/browse/CRMOPS-6279" {
		t.Fatalf("the first issue %v", first)
	}

	code, out, body = jiraCall(mux, "GET", "/api/jira/search?q=login")
	if code != 200 || !strings.Contains(out["jql"].(string), `text ~ "login"`) {
		t.Fatalf("the text searched: %d %s", code, body)
	}
	code, _, body = jiraCall(mux, "GET", "/api/jira/search?jql="+urlQuery("project = NOPE"))
	if code != http.StatusBadRequest || !strings.Contains(body, "does not exist for field 'project'") {
		t.Fatalf("a bad JQL: %d %s", code, body)
	}

	code, out, body = jiraCall(mux, "GET", "/api/jira/issue?key="+urlQuery(site.URL+"/browse/crmops-6279"))
	if code != 200 || out["key"] != "CRMOPS-6279" || out["type"] != "Bug" || out["reporter"] != "Ann" || !strings.Contains(out["description"].(string), "- open the job") {
		t.Fatalf("one issue: %d %s", code, body)
	}
	if code, _, _ := jiraCall(mux, "GET", "/api/jira/issue?key=nope"); code != http.StatusBadRequest {
		t.Fatalf("not a key: %d", code)
	}
	if code, _, _ := jiraCall(mux, "GET", "/api/jira/issue?key=CRMOPS-1"); code != http.StatusNotFound {
		t.Fatalf("an unknown issue: %d", code)
	}
}

// urlQuery escapes a value for a test address.
func urlQuery(v string) string { return strings.ReplaceAll(v, " ", "%20") }

func TestTheJiraModeIsThePersonsAlone(t *testing.T) {
	site := jiraModeSite(t)
	dir := t.TempDir()
	devices, err := auth.OpenDevices(dir)
	if err != nil {
		t.Fatal(err)
	}
	keys, err := auth.OpenKeys(dir)
	if err != nil {
		t.Fatal(err)
	}
	jiraSvc := jira.New(t.TempDir())
	if err := jiraSvc.Replace(site.URL, "", jiraToken); err != nil {
		t.Fatal(err)
	}
	s := &Server{Jira: jiraSvc, Guard: auth.NewGuard(deviceTestToken, devices, keys)}
	mux := http.NewServeMux()
	s.jiraRoutes(mux)
	h := s.Guard.Middleware(mux)

	cookie, _, _ := devices.Mint("10.0.0.1", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36")
	agentKey, _, _ := keys.Mint("GOG", "GOG")
	viewerKey, _, _ := keys.MintViewer("the office TV")
	for _, path := range []string{"/api/jira/search", "/api/jira/issue?key=CRMOPS-6279"} {
		if code, body := keyCall(h, "GET", path, &http.Cookie{Name: auth.CookieName, Value: cookie}, ""); code != 200 {
			t.Fatalf("the person at %s: %d %s", path, code, body)
		}
		if code, _ := keyCall(h, "GET", path, nil, agentKey); code != http.StatusForbidden {
			t.Fatalf("an agent's key at %s: %d", path, code)
		}
		if code, _ := keyCall(h, "GET", path, nil, viewerKey); code != http.StatusForbidden {
			t.Fatalf("a viewer at %s: %d", path, code)
		}
	}
}
