package server

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/ghpr"
	"github.com/dev1antdev/remuda/internal/shell"
)

const testMR = "https://gitlab.gog.com/gog-backend/games-db/-/merge_requests/613"

func TestPRReadAnswersAMissingMergeRequestAs404(t *testing.T) {
	host := &shell.Fake{Name: "gog", Answer: func(string) (string, error) {
		return "glab: 404 Project Not Found (HTTP 404)", &shell.ExitError{Code: 1}
	}}
	_, err := ghpr.ReadMerge(host, testMR)
	if !errors.Is(err, ghpr.ErrMergeNotFound) {
		t.Fatalf("not a merge-not-found error: %v", err)
	}
	rec := httptest.NewRecorder()
	prRead(rec, nil, err)
	if rec.Code != 404 || !strings.Contains(rec.Body.String(), "glab auth login --hostname gitlab.gog.com") {
		t.Fatalf("a missing merge request: %d %s", rec.Code, rec.Body.String())
	}
}

func TestPRReadAnswersAGlabProblemAsAProblem(t *testing.T) {
	rec := httptest.NewRecorder()
	prRead(rec, nil, &ghpr.Problem{Kind: "missing", Tool: "glab", Machine: "GOG", Command: "glab auth login --hostname gitlab.gog.com"})
	if body := rec.Body.String(); rec.Code != 200 || !strings.Contains(body, `"tool":"glab"`) || !strings.Contains(body, `"kind":"missing"`) {
		t.Fatalf("a glab problem: %d %s", rec.Code, body)
	}
}

func TestPRMergeReadsOnlyThePagesOwnRequests(t *testing.T) {
	s := &Server{} // no fleet: a refusal must come before any machine is asked
	routes := []struct {
		name, method, path string
		handler            http.HandlerFunc
	}{
		{"detail", "GET", "/api/pr/detail?machine=local&url=" + testMR, s.handlePRDetail},
		{"files", "GET", "/api/pr/files?machine=local&url=" + testMR, s.handlePRFiles},
	}
	bad := "https://user@evil/g/p/-/merge_requests/1"
	for _, route := range routes {
		for _, try := range []struct {
			name    string
			path    string
			headers map[string]string
			code    int
		}{
			{"cross-site with the page header", route.path, map[string]string{"Sec-Fetch-Site": "cross-site", "X-Remuda-Page": "1"}, 403},
			{"a plain navigation", route.path, nil, 403},
			{"the page's header with a bad address", strings.Replace(route.path, testMR, bad, 1), map[string]string{"Sec-Fetch-Site": "same-origin", "X-Remuda-Page": "1"}, 400},
			{"a bearer token with a bad address", strings.Replace(route.path, testMR, bad, 1), map[string]string{"Authorization": "Bearer x"}, 400},
		} {
			req := httptest.NewRequest(route.method, try.path, nil)
			for k, v := range try.headers {
				req.Header.Set(k, v)
			}
			rec := httptest.NewRecorder()
			route.handler(rec, req)
			if rec.Code != try.code {
				t.Errorf("%s, %s: %d %s", route.name, try.name, rec.Code, rec.Body.String())
			}
		}
	}
}
