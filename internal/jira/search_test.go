package jira

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

// httptestServer is a test site whose address is its own.
func httptestServer(t *testing.T, handler http.HandlerFunc) string {
	t.Helper()
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return srv.URL
}

const serverSearch = `{"issues":[
 {"key":"CRMOPS-6279","fields":{"summary":"Conflicts with the base branch","status":{"name":"In Review","statusCategory":{"key":"indeterminate"}},"assignee":{"displayName":"Sergii"},"issuetype":{"name":"Bug"}}},
 {"key":"CRMOPS-6280","fields":{"summary":"The login page","status":{"name":"To Do","statusCategory":{"key":"new"}},"assignee":null,"issuetype":{"name":"Story"}}}
],"total":%s}`

func TestAServersSearchAnswersTheIssuesAndWhetherMoreStand(t *testing.T) {
	var asked url.Values
	srv := httptestServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+token {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.URL.Path != "/rest/api/2/search" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		asked = r.URL.Query()
		w.Write([]byte(strings.Replace(serverSearch, "%s", "7", 1)))
	})
	c := NewClient(Config{Site: srv, Token: token}, nil)
	items, more, err := c.Search(context.Background(), `project = CRMOPS`, SearchMax)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 2 || items[0].Key != "CRMOPS-6279" || items[0].Type != "Bug" || items[0].Status != "In Review" || items[0].Assignee != "Sergii" || items[1].Type != "Story" {
		t.Fatalf("items %+v", items)
	}
	if !more {
		t.Fatal("seven in total, two read: no more")
	}
	if asked.Get("jql") != "project = CRMOPS" || asked.Get("maxResults") != "50" || !strings.Contains(asked.Get("fields"), "issuetype") {
		t.Fatalf("asked %v", asked)
	}
}

func TestCloudsSearchAsksJQLAndReadsAToken(t *testing.T) {
	calls := 0
	_, client := cloudSite(t, func(w http.ResponseWriter, r *http.Request) {
		if user, pass, ok := r.BasicAuth(); !ok || user != "ann@acme.io" || pass != token {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if r.URL.Path != "/rest/api/3/search/jql" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		calls++
		if calls == 1 {
			w.Write([]byte(`{"issues":[{"key":"MSN-1","fields":{"summary":"One","status":{"name":"To Do","statusCategory":{"key":"new"}},"issuetype":{"name":"Task"}}}],"nextPageToken":"abc","isLast":false}`))
			return
		}
		w.Write([]byte(`{"issues":[{"key":"MSN-2","fields":{"summary":"Two","status":{"name":"Done","statusCategory":{"key":"done"}},"issuetype":{"name":"Task"}}}],"isLast":true}`))
	})
	c := NewClient(Config{Site: "https://acme.atlassian.net", Account: "ann@acme.io", Token: token}, client)
	ctx := context.Background()
	items, more, err := c.Search(ctx, "project = MSN", SearchMax)
	if err != nil || len(items) != 1 || items[0].Key != "MSN-1" || !more {
		t.Fatalf("a token left: %+v %v more=%v", items, err, more)
	}
	items, more, err = c.Search(ctx, "project = MSN", SearchMax)
	if err != nil || len(items) != 1 || items[0].Key != "MSN-2" || more {
		t.Fatalf("the last page: %+v %v more=%v", items, err, more)
	}
}

func TestARefusedQueryCarriesTheSitesOwnWords(t *testing.T) {
	srv := httptestServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+token {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusBadRequest)
		w.Write([]byte(`{"errorMessages":["Unbounded JQL queries are not allowed here. Please add a search restriction to your query."]}`))
	})
	c := NewClient(Config{Site: srv, Token: token}, nil)
	_, _, err := c.Search(context.Background(), "ORDER BY updated DESC", SearchMax)
	if !errors.Is(err, ErrQuery) || !strings.Contains(err.Error(), "Unbounded JQL queries are not allowed here") {
		t.Fatalf("a refused query: %v", err)
	}
	wrong := NewClient(Config{Site: srv, Token: "nope"}, nil)
	if _, _, err := wrong.Search(context.Background(), "project = X", SearchMax); !errors.Is(err, ErrRefused) {
		t.Fatalf("a refused token: %v", err)
	}
}

func TestTheServiceSearchesOnlyAConfiguredSite(t *testing.T) {
	s := New(t.TempDir())
	if _, err := s.Search(context.Background(), "", ""); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("nothing set: %v", err)
	}
	srv := httptestServer(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(strings.Replace(serverSearch, "%s", "2", 1)))
	})
	if err := s.Replace(srv, "", token); err != nil {
		t.Fatal(err)
	}
	found, err := s.Search(context.Background(), "", "")
	if err != nil {
		t.Fatal(err)
	}
	if found.JQL != DefaultJQL || len(found.Issues) != 2 || found.More {
		t.Fatalf("found %+v", found)
	}
	if found.Issues == nil {
		t.Fatal("a nil list the page cannot read")
	}
}

// A project whose field configuration hides Labels answers without the field: the page still gets a list, not null.
func TestAnIssueWithoutLabelsReadsAsAnEmptyList(t *testing.T) {
	srv := httptestServer(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"key":"MSN-1","fields":{"summary":"One","status":{"name":"To Do","statusCategory":{"key":"new"}},"issuetype":{"name":"Task"},"description":""}}`))
	})
	full, err := NewClient(Config{Site: srv, Token: token}, nil).Full(context.Background(), "MSN-1")
	if err != nil || full.Labels == nil || len(full.Labels) != 0 {
		t.Fatalf("labels %#v, %v", full.Labels, err)
	}
}
