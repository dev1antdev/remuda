package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/tasks"
)

// taskServer is the task routes over a fresh store, no guard: the caller's name comes straight from the context.
func taskServer(t *testing.T) (http.Handler, *tasks.Store) {
	t.Helper()
	store, err := tasks.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	s := &Server{Tasks: store}
	mux := http.NewServeMux()
	s.tasksRoutes(mux)
	return mux, store
}

func taskCall(h http.Handler, method, path, caller, body string) (int, map[string]any) {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if caller != "" {
		req = req.WithContext(auth.WithCallerName(req.Context(), caller))
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestTasksTakeMarkdownAndASource(t *testing.T) {
	h, store := taskServer(t)
	projects, _ := store.Projects()
	body := `{"project_id": ` + strconv.FormatInt(projects[0].ID, 10) + `, "title": "Scout", "markdown": "# Plan\n- one\n- two", "source": "w3:p1"}`

	code, person := taskCall(h, "POST", "/api/tasks", "", body)
	if code != 200 || person["source"] != "" {
		t.Fatalf("a person's task: %d %v", code, person)
	}
	if desc, _ := person["description"].(string); desc != "<h1>Plan</h1><ul><li>one</li><li>two</li></ul>" {
		t.Errorf("markdown was not drawn: %q", desc)
	}

	code, agent := taskCall(h, "POST", "/api/tasks", "GOG", body)
	if code != 200 || agent["source"] != "GOG · w3:p1" {
		t.Fatalf("an agent's task: %d %v", code, agent)
	}
	id := strconv.FormatInt(int64(agent["id"].(float64)), 10)

	code, patched := taskCall(h, "PATCH", "/api/tasks/"+id, "GOG", `{"markdown": "plain **bold**", "source": "other"}`)
	if code != 200 || patched["source"] != "GOG · w3:p1" || patched["description"] != "<p>plain <strong>bold</strong></p>" {
		t.Errorf("a patch: %d %v", code, patched)
	}
	code, both := taskCall(h, "PATCH", "/api/tasks/"+id, "", `{"markdown": "ignored", "description": "<p>html wins</p>"}`)
	if code != 200 || both["description"] != "<p>html wins</p>" {
		t.Errorf("html beside markdown: %d %v", code, both)
	}

	code, comment := taskCall(h, "POST", "/api/tasks/"+id+"/comments", "GOG", `{"body": "done"}`)
	if code != 200 || comment["author"] != "agent" {
		t.Errorf("an agent's comment: %d %v", code, comment)
	}
	code, mine := taskCall(h, "POST", "/api/tasks/"+id+"/comments", "", `{"body": "thanks"}`)
	if code != 200 || mine["author"] != "you" {
		t.Errorf("a person's comment: %d %v", code, mine)
	}
}

func TestOnlyThePersonQueuesWork(t *testing.T) {
	h, store := taskServer(t)
	projects, _ := store.Projects()
	inbox := projects[0]
	cols := append(inbox.Statuses, tasks.Status{Title: "Queued", Kind: tasks.KindOpen, OnQueue: true})
	colsJSON, _ := json.Marshal(map[string]any{"statuses": cols})
	if code, out := taskCall(h, "PUT", "/api/tasks/projects/"+strconv.FormatInt(inbox.ID, 10)+"/statuses", "", string(colsJSON)); code != 200 {
		t.Fatalf("the person's columns: %d %v", code, out)
	}
	p, _ := store.Project(inbox.ID)
	var queued int64
	for _, s := range p.Statuses {
		if s.OnQueue {
			queued = s.ID
		}
	}
	project := strconv.FormatInt(inbox.ID, 10)
	in := strconv.FormatInt(queued, 10)
	if code, _ := taskCall(h, "POST", "/api/tasks", "GOG", `{"project_id": `+project+`, "title": "Mine", "status_id": `+in+`}`); code != http.StatusForbidden {
		t.Fatalf("an agent's key made a task in Queued: %d", code)
	}
	code, made := taskCall(h, "POST", "/api/tasks", "GOG", `{"project_id": `+project+`, "title": "Proposed"}`)
	if code != 200 {
		t.Fatalf("an agent's task: %d %v", code, made)
	}
	id := strconv.FormatInt(int64(made["id"].(float64)), 10)
	if code, _ := taskCall(h, "PATCH", "/api/tasks/"+id, "GOG", `{"status_id": `+in+`}`); code != http.StatusForbidden {
		t.Fatalf("an agent's key moved a task into Queued: %d", code)
	}
	if code, _ := taskCall(h, "PATCH", "/api/tasks/"+id, "", `{"status_id": `+in+`}`); code != 200 {
		t.Fatalf("the person could not queue a task: %d", code)
	}
	on := `{"automation": {"machine": "local", "dir": "/w/app", "queue": true, "max": 1, "stages": []}}`
	if code, out := taskCall(h, "PUT", "/api/tasks/projects/"+project+"/automation", "", on); code != 200 || out["automation"].(map[string]any)["queue"] != true {
		t.Fatalf("the person's queue: %d %v", code, out)
	}
}

func TestAnAgentsKeyLeavesAQueuedCardAlone(t *testing.T) {
	h, store := taskServer(t)
	projects, _ := store.Projects()
	inbox := projects[0]
	project := "/api/tasks/projects/" + strconv.FormatInt(inbox.ID, 10)
	cols, _ := json.Marshal(map[string]any{"statuses": append(inbox.Statuses, tasks.Status{Title: "Queued", Kind: tasks.KindOpen, OnQueue: true})})
	if code, out := taskCall(h, "PUT", project+"/statuses", "", string(cols)); code != 200 {
		t.Fatalf("the person's columns: %d %v", code, out)
	}
	p, _ := store.Project(inbox.ID)
	var queued, open int64
	for _, s := range p.Statuses {
		switch {
		case s.OnQueue:
			queued = s.ID
		case s.Kind == tasks.KindOpen && open == 0:
			open = s.ID
		}
	}
	title := "The person's words"
	card, err := store.CreateFrom(inbox.ID, tasks.Patch{Title: &title, StatusID: &queued}, "")
	if err != nil {
		t.Fatal(err)
	}
	path := "/api/tasks/" + strconv.FormatInt(card.ID, 10)

	for _, body := range []string{
		`{"title": "Do this instead"}`,
		`{"markdown": "Do this instead"}`,
		`{"description": "<p>Do this instead</p>"}`,
		`{"fields": {"1": "Do this instead"}}`,
	} {
		if code, out := taskCall(h, "PATCH", path, "GOG", body); code != http.StatusForbidden {
			t.Errorf("%s with an agent's key: %d %v", body, code, out)
		}
	}
	if got, _ := store.Get(card.ID); got.Title != title || got.Description != "" {
		t.Errorf("the queued card changed: %+v", got)
	}

	elsewhere, err := store.CreateProject("Elsewhere", 0)
	if err != nil {
		t.Fatal(err)
	}
	if code, out := taskCall(h, "PATCH", path, "GOG", `{"project_id": `+strconv.FormatInt(elsewhere.ID, 10)+`}`); code != http.StatusForbidden {
		t.Errorf("an agent's key took a queued card to another project: %d %v", code, out)
	}
	if code, out := taskCall(h, "DELETE", path, "GOG", ``); code != http.StatusForbidden {
		t.Errorf("an agent's key deleted a card: %d %v", code, out)
	}

	// what an agent's key is for still works: a comment, a priority, a card taken out of the queue, then its words
	if code, out := taskCall(h, "POST", path+"/comments", "GOG", `{"body": "seen"}`); code != 200 {
		t.Errorf("a comment on a queued card: %d %v", code, out)
	}
	if code, out := taskCall(h, "PATCH", path, "GOG", `{"priority": 3}`); code != 200 {
		t.Errorf("a queued card's priority: %d %v", code, out)
	}
	if code, out := taskCall(h, "PATCH", path, "GOG", `{"status_id": `+strconv.FormatInt(open, 10)+`}`); code != 200 {
		t.Fatalf("a card moved out of the queue: %d %v", code, out)
	}
	if code, out := taskCall(h, "PATCH", path, "GOG", `{"title": "Groomed"}`); code != 200 || out["title"] != "Groomed" {
		t.Errorf("a card outside the queue: %d %v", code, out)
	}

	// the person keeps all of it
	if code, out := taskCall(h, "PATCH", path, "", `{"status_id": `+strconv.FormatInt(queued, 10)+`, "title": "Mine again"}`); code != 200 || out["title"] != "Mine again" {
		t.Errorf("the person's queued card: %d %v", code, out)
	}
}

func TestAnAgentsKeyStartsNoAgent(t *testing.T) {
	h, store := taskServer(t)
	projects, _ := store.Projects()
	title := "Mine"
	tk, _ := store.CreateFrom(projects[0].ID, tasks.Patch{Title: &title}, "")
	body := `{"machine": "local", "workspace": "w1", "branch": "task-1-mine", "agent": "claude", "args": "--dangerously-skip-permissions", "prompt": "go"}`
	if code, out := taskCall(h, "POST", "/api/tasks/"+strconv.FormatInt(tk.ID, 10)+"/start", "GOG", body); code != http.StatusForbidden {
		t.Fatalf("an agent's key started an agent: %d %v", code, out)
	}
}

// An issue import runs gh on a machine of the person's with their sign-in and files the task outside the proposals:
// an agent's key files its tasks through POST /api/tasks, where they wait in Proposed.
func TestAnAgentsKeyImportsNoIssue(t *testing.T) {
	store, err := tasks.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	dir := t.TempDir()
	fleet := corefake.Manager(dir)
	fleet.SetServer(true) // its own machine answers no Ready: nothing runs gh here
	s := &Server{Tasks: store, Machines: fleet}
	h := http.NewServeMux()
	s.tasksRoutes(h)
	projects, _ := store.Projects()
	body := `{"machine": "local", "project_id": ` + strconv.FormatInt(projects[0].ID, 10) + `, "url": "https://github.com/acme/app/issues/7"}`
	if code, out := taskCall(h, "POST", "/api/tasks/import", "GOG", body); code != http.StatusForbidden {
		t.Fatalf("an agent's key imported an issue: %d %v", code, out)
	}
}

func TestOnlyThePersonDeletesCommentsAndLabels(t *testing.T) {
	h, store := taskServer(t)
	projects, _ := store.Projects()
	project := strconv.FormatInt(projects[0].ID, 10)
	code, made := taskCall(h, "POST", "/api/tasks", "", `{"project_id": `+project+`, "title": "Keep the history"}`)
	if code != 200 {
		t.Fatalf("the person's task: %d %v", code, made)
	}
	id := strconv.FormatInt(int64(made["id"].(float64)), 10)
	code, comment := taskCall(h, "POST", "/api/tasks/"+id+"/comments", "", `{"body": "the person's note"}`)
	if code != 200 {
		t.Fatalf("the person's comment: %d %v", code, comment)
	}
	commentID := strconv.FormatInt(int64(comment["id"].(float64)), 10)
	code, label := taskCall(h, "POST", "/api/tasks/labels", "", `{"title": "Audit", "hex_color": "#123456"}`)
	if code != 200 {
		t.Fatalf("the person's label: %d %v", code, label)
	}
	labelID := strconv.FormatInt(int64(label["id"].(float64)), 10)

	if code, _ := taskCall(h, "DELETE", "/api/tasks/comments/"+commentID, "GOG", ""); code != http.StatusForbidden {
		t.Fatalf("an agent's key deleted the person's comment: %d", code)
	}
	if code, _ := taskCall(h, "DELETE", "/api/tasks/labels/"+labelID, "GOG", ""); code != http.StatusForbidden {
		t.Fatalf("an agent's key deleted a label: %d", code)
	}
	if code, _ := taskCall(h, "DELETE", "/api/tasks/comments/"+commentID, "", ""); code != 200 {
		t.Fatalf("the person's own delete: %d", code)
	}
	if code, _ := taskCall(h, "DELETE", "/api/tasks/labels/"+labelID, "", ""); code != 200 {
		t.Fatalf("the person's label delete: %d", code)
	}
}

func TestAgentKeyCannotCreateProjectsOrLabels(t *testing.T) {
	h, _ := taskServer(t)
	if code, _ := taskCall(h, "POST", "/api/tasks/projects", "GOG", `{"title":"rogue"}`); code != http.StatusForbidden {
		t.Errorf("create project: got %d, want 403", code)
	}
	if code, _ := taskCall(h, "POST", "/api/tasks/labels", "GOG", `{"title":"rogue","hex_color":"#000"}`); code != http.StatusForbidden {
		t.Errorf("create label: got %d, want 403", code)
	}
}
