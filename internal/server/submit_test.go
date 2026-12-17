package server

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/sessions"
)

func checkID(seed string) string { return strings.Repeat(seed, 32/len(seed))[:32] }

// The check route answers what became of a tracked send: a malformed id is refused, an unknown one is claimed and
// answered unknown with this process's boot and lifetime.
func TestCheckingATrackedSend(t *testing.T) {
	s := &Server{Input: sessions.NewInput(nil, nil)}
	api := http.NewServeMux()
	s.sessionRoutes(api)
	if rec := ask(api, "POST", "/api/submit/not-an-id/check", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("a bad id: %d %s", rec.Code, rec.Body)
	}
	id := checkID("a1")
	rec := ask(api, "POST", "/api/submit/"+id+"/check", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("a check: %d %s", rec.Code, rec.Body)
	}
	var got sessions.Receipt
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.State != sessions.ReceiptUnknown || got.Error != "" || got.Boot != s.Input.Receipts.Boot() || got.Kept != int(sessions.ReceiptFor/time.Second) {
		t.Fatalf("an unknown id: %+v", got)
	}
}

// The roster names the remuda process the page may ask about a lost send: on a first answer and on an unchanged 304.
func TestTheRosterCarriesTheBoot(t *testing.T) {
	s, _ := rosterFixture(t)
	s.Input = sessions.NewInput(nil, nil)
	api := http.NewServeMux()
	s.rosterRoutes(api)
	rec := ask(api, "GET", "/api/roster", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("the roster: %d %s", rec.Code, rec.Body)
	}
	boot := rec.Header().Get("X-Remuda-Boot")
	if boot == "" || boot != s.Input.Receipts.Boot() {
		t.Fatalf("boot %q, want %q", boot, s.Input.Receipts.Boot())
	}
	unchanged := ask(api, "GET", "/api/roster", "", "If-None-Match", rec.Header().Get("ETag"))
	if unchanged.Code != http.StatusNotModified || unchanged.Header().Get("X-Remuda-Boot") != boot {
		t.Fatalf("an unchanged roster: %d %q", unchanged.Code, unchanged.Header().Get("X-Remuda-Boot"))
	}
}

// A tracked send to a pane with no agent is refused with its words and its receipt says refused, where a send
// without an id keeps the answer it had.
func TestATrackedSendToAShellIsAnsweredWithItsState(t *testing.T) {
	s, api, _, mc, repo, _ := worktreeServer(t)
	snap, err := s.Watch.Refresh(mc)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Panes) == 0 {
		t.Fatal("no pane")
	}
	pane := snap.Panes[0].PaneID
	marker := filepath.Join(repo, "ran")
	id := checkID("b2")
	body, _ := json.Marshal(map[string]string{"machine": "local", "pane": pane, "text": "touch " + marker, "id": id})
	rec := ask(api, "POST", "/api/submit", string(body))
	if rec.Code != http.StatusConflict {
		t.Fatalf("a tracked refusal: %d %s", rec.Code, rec.Body)
	}
	var answer struct {
		Error string `json:"error"`
		State string `json:"state"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if answer.State != sessions.ReceiptRefused || answer.Error == "" {
		t.Fatalf("a tracked refusal: %s", rec.Body)
	}
	checked := ask(api, "POST", "/api/submit/"+id+"/check", "")
	var got sessions.Receipt
	if err := json.Unmarshal(checked.Body.Bytes(), &got); err != nil || checked.Code != http.StatusOK {
		t.Fatalf("the check: %d %s %v", checked.Code, checked.Body, err)
	}
	if got.State != sessions.ReceiptRefused || got.Error != answer.Error {
		t.Fatalf("the receipt %+v, want refused with %q", got, answer.Error)
	}

	// no id: the same refusal, with no state in the body
	plain, _ := json.Marshal(map[string]string{"machine": "local", "pane": pane, "text": "touch " + marker})
	untracked := ask(api, "POST", "/api/submit", string(plain))
	if untracked.Code != http.StatusConflict {
		t.Fatalf("an untracked refusal: %d %s", untracked.Code, untracked.Body)
	}
	var raw map[string]any
	if err := json.Unmarshal(untracked.Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	if _, has := raw["state"]; has {
		t.Fatalf("an untracked send answered a state: %s", untracked.Body)
	}
}

// An id a check gave up on claims it: a send arriving under it later is refused and nothing reaches the shell.
func TestAClaimedIDTypesNothing(t *testing.T) {
	s, api, client, mc, repo, _ := worktreeServer(t)
	snap, err := s.Watch.Refresh(mc)
	if err != nil {
		t.Fatal(err)
	}
	if len(snap.Panes) == 0 {
		t.Fatal("no pane")
	}
	pane := snap.Panes[0].PaneID
	id := checkID("c3")
	if rec := ask(api, "POST", "/api/submit/"+id+"/check", ""); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"unknown"`) {
		t.Fatalf("the claim: %d %s", rec.Code, rec.Body)
	}
	marker := filepath.Join(repo, "ran")
	body, _ := json.Marshal(map[string]string{"machine": "local", "pane": pane, "text": "touch " + marker, "id": id})
	rec := ask(api, "POST", "/api/submit", string(body))
	if rec.Code != http.StatusConflict {
		t.Fatalf("a send under a claimed id: %d %s", rec.Code, rec.Body)
	}
	var raw map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	if _, has := raw["state"]; has {
		t.Fatalf("a claimed id answered a state: %s", rec.Body)
	}
	if err := client.PaneSendKeys(pane, []string{"enter"}); err != nil {
		t.Fatal(err)
	}
	time.Sleep(500 * time.Millisecond)
	if _, err := os.Stat(marker); err == nil {
		t.Error("the shell ran a message sent under a claimed id")
	}
}
