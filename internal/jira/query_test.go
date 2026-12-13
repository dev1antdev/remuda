package jira

import (
	"errors"
	"strings"
	"testing"
)

func TestTheListIsThePersonsJQLNarrowedByTheTextSearched(t *testing.T) {
	for _, c := range []struct{ name, jql, q, want string }{
		{"nothing asked", "", "", DefaultJQL},
		{"the person's own JQL", "project = REM", "", "project = REM"},
		{"a key ignores the filter and the sort", "project = REM ORDER BY created", "rem-17", `key = "REM-17"`},
		{"text narrows the default list", "", "login", `(assignee = currentUser() AND statusCategory != Done) AND text ~ "login" ORDER BY updated DESC`},
		{"quotes and backslashes in the text", "", `a"b\c`, `(assignee = currentUser() AND statusCategory != Done) AND text ~ "a\"b\\c" ORDER BY updated DESC`},
		{"a sort field in quotes stays a sort", `project = REM ORDER BY "Story Points" DESC`, "x", `(project = REM) AND text ~ "x" ORDER BY "Story Points" DESC`},
		{"a sort in lower case across a line", "project = REM\norder by created", "x", `(project = REM) AND text ~ "x" order by created`},
		{"a sort alone", "ORDER BY updated DESC", "x", `text ~ "x" ORDER BY updated DESC`},
		{"order by inside a quoted literal is no sort", `summary ~ "order by x" ORDER BY created`, "y", `(summary ~ "order by x") AND text ~ "y" ORDER BY created`},
		{"a single-quoted literal likewise", `summary ~ 'order by x'`, "y", `(summary ~ 'order by x') AND text ~ "y"`},
		{"an escaped quote keeps the literal whole", `summary ~ "a \" order by b"`, "y", `(summary ~ "a \" order by b") AND text ~ "y"`},
	} {
		got, err := Compose(c.jql, c.q)
		if err != nil || got != c.want {
			t.Errorf("%s: Compose(%q, %q) = %q, %v; want %q", c.name, c.jql, c.q, got, err, c.want)
		}
	}
	if _, err := Compose(strings.Repeat("a", MaxJQL+1), ""); !errors.Is(err, ErrQuery) {
		t.Fatalf("a JQL over the limit: %v", err)
	}
	if _, err := Compose("", strings.Repeat("a", MaxText+1)); !errors.Is(err, ErrQuery) {
		t.Fatalf("a text over the limit: %v", err)
	}
}

func TestTheSortClauseIsCutAtItsTopLevel(t *testing.T) {
	for _, c := range []struct{ jql, filter, order string }{
		{"project = REM ORDER BY created", "project = REM", "ORDER BY created"},
		{`project = REM ORDER BY "Story Points" DESC`, "project = REM", `ORDER BY "Story Points" DESC`},
		{"ORDER BY created", "", "ORDER BY created"},
		{"project = REM", "project = REM", ""},
		{`summary ~ "order by x"`, `summary ~ "order by x"`, ""},
		{`summary ~ 'order by x'`, `summary ~ 'order by x'`, ""},
		{`summary ~ "a \" order by b"`, `summary ~ "a \" order by b"`, ""},
		{"summary ~ ordering", "summary ~ ordering", ""},
		{"summary ~ byorder", "summary ~ byorder", ""},
	} {
		filter, order := splitOrder(c.jql)
		if filter != c.filter || order != c.order {
			t.Errorf("splitOrder(%q) = %q, %q; want %q, %q", c.jql, filter, order, c.filter, c.order)
		}
	}
}
