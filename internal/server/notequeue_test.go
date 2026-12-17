package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/notequeue"
	"github.com/dev1antdev/remuda/internal/sessions"
)

type queueBody struct {
	Version string `json:"version"`
	Notes   []struct {
		ID    string `json:"id"`
		Text  string `json:"text"`
		State string `json:"state"`
	} `json:"notes"`
}

type queueAnswer struct {
	Sent  string    `json:"sent"`
	Error string    `json:"error"`
	Queue queueBody `json:"queue"`
}

func queueMux(t *testing.T, prompt func(target, text string) error) (*http.ServeMux, *Server) {
	t.Helper()
	dir := t.TempDir()
	api := &corefake.API{AgentPromptF: prompt}
	fleet := machines.NewManagerWith(dir, nil, false, api, &corefake.Terminals{})
	s := &Server{Machines: fleet, NoteQueue: notequeue.Open(dir), Input: sessions.NewInput(fleet, nil)}
	mux := http.NewServeMux()
	s.noteQueueRoutes(mux)
	return mux, s
}

func queueCall(t *testing.T, mux *http.ServeMux, method, path, body string) (int, queueAnswer) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	var out queueAnswer
	answer := rec.Body.Bytes()
	_ = json.Unmarshal(answer, &out)
	if method == "GET" {
		_ = json.Unmarshal(answer, &out.Queue) // GET answers the queue itself, not wrapped
	}
	return rec.Code, out
}

func TestQueueRoutesKeepOneQueuePerPane(t *testing.T) {
	mux, _ := queueMux(t, nil)
	const base = `"machine":"local","dir":"/w/app","pane":"w1:p1"`
	code, out := queueCall(t, mux, "POST", "/api/queue/add", `{`+base+`,"notes":[{"id":"a","text":"one"},{"id":"b","text":"two"}]}`)
	if code != 200 || len(out.Queue.Notes) != 2 || out.Queue.Notes[0].Text != "one" || out.Queue.Version == "" {
		t.Fatalf("add: %d %+v", code, out)
	}
	code, got := queueCall(t, mux, "GET", "/api/queue?machine=local&dir=%2Fw%2Fapp&pane=w1%3Ap1", "")
	if code != 200 || len(got.Queue.Notes) != 2 || got.Queue.Version != out.Queue.Version {
		t.Fatalf("get: %d %+v", code, got)
	}
	// an unknown machine is a 404; a blank pane is a 400
	if code, _ := queueCall(t, mux, "GET", "/api/queue?machine=nope&pane=w1:p1", ""); code != 404 {
		t.Fatalf("unknown machine get: %d", code)
	}
	if code, _ := queueCall(t, mux, "POST", "/api/queue/add", `{"machine":"nope","pane":"w1:p1","notes":[{"id":"a","text":"one"}]}`); code != 404 {
		t.Fatalf("unknown machine add: %d", code)
	}
	if code, out := queueCall(t, mux, "GET", "/api/queue?machine=local", ""); code != 400 || out.Error == "" {
		t.Fatalf("blank pane: %d %+v", code, out)
	}

	// an edit with the text the device saw works; the same base again is 409 ErrEdited with the queue
	code, edited := queueCall(t, mux, "POST", "/api/queue/edit", `{`+base+`,"id":"a","base":"one","text":"changed"}`)
	if code != 200 || edited.Queue.Notes[0].Text != "changed" {
		t.Fatalf("edit: %d %+v", code, edited)
	}
	code, stale := queueCall(t, mux, "POST", "/api/queue/edit", `{`+base+`,"id":"a","base":"one","text":"again"}`)
	if code != 409 || stale.Error == "" || len(stale.Queue.Notes) != 2 || stale.Queue.Notes[0].Text != "changed" {
		t.Fatalf("stale edit: %d %+v", code, stale)
	}

	// order with an old version is 409 with the queue; with the current one it reorders
	code, refused := queueCall(t, mux, "POST", "/api/queue/order", `{`+base+`,"version":"1","ids":["b","a"]}`)
	if code != 409 || refused.Error == "" || len(refused.Queue.Notes) != 2 {
		t.Fatalf("stale order: %d %+v", code, refused)
	}
	code, ordered := queueCall(t, mux, "POST", "/api/queue/order", `{`+base+`,"version":"`+edited.Queue.Version+`","ids":["b","a"]}`)
	if code != 200 || ordered.Queue.Notes[0].ID != "b" {
		t.Fatalf("order: %d %+v", code, ordered)
	}

	// a drop with a stale text is 409; with the current one it leaves
	code, dropped := queueCall(t, mux, "POST", "/api/queue/drop", `{`+base+`,"id":"a","base":"one"}`)
	if code != 409 || dropped.Error == "" {
		t.Fatalf("stale drop: %d %+v", code, dropped)
	}
	code, dropped = queueCall(t, mux, "POST", "/api/queue/drop", `{`+base+`,"id":"a","base":"changed"}`)
	if code != 200 || len(dropped.Queue.Notes) != 1 || dropped.Queue.Notes[0].ID != "b" {
		t.Fatalf("drop: %d %+v", code, dropped)
	}
	code, bad := queueCall(t, mux, "POST", "/api/queue/add", `{`+base+`,"notes":[{"id":"bad id!","text":"x"}]}`)
	if code != 400 || bad.Error == "" {
		t.Fatalf("bad id: %d %+v", code, bad)
	}
}

func TestQueueSendDeliversEveryNoteOnce(t *testing.T) {
	var mu sync.Mutex
	var prompts []string
	mux, _ := queueMux(t, func(_, text string) error {
		mu.Lock()
		prompts = append(prompts, text)
		mu.Unlock()
		return nil
	})
	const base = `"machine":"local","dir":"/w/app","pane":"w1:p1"`
	_, added := queueCall(t, mux, "POST", "/api/queue/add", `{`+base+`,"notes":[{"id":"a","text":"a"},{"id":"b","text":"b"}]}`)
	body := `{` + base + `,"version":"` + added.Queue.Version + `","ids":["a","b"]}`
	code, sent := queueCall(t, mux, "POST", "/api/queue/send", body)
	if code != 200 || sent.Sent != "1. a\n2. b" || len(sent.Queue.Notes) != 0 {
		t.Fatalf("send: %d %+v", code, sent)
	}
	if len(prompts) != 1 || prompts[0] != "1. a\n2. b" {
		t.Fatalf("the agent was prompted %q", prompts)
	}
	if code, again := queueCall(t, mux, "POST", "/api/queue/send", body); code != 409 || again.Error == "" || len(again.Queue.Notes) != 0 {
		t.Fatalf("the same send again: %d %+v", code, again)
	}
	if len(prompts) != 1 {
		t.Fatalf("the agent was prompted twice")
	}
	// a replayed add of a sent id adds nothing
	code, replay := queueCall(t, mux, "POST", "/api/queue/add", `{`+base+`,"notes":[{"id":"a","text":"a"}]}`)
	if code != 200 || len(replay.Queue.Notes) != 0 {
		t.Fatalf("a sent id came back: %d %+v", code, replay)
	}
}

func TestQueueSendRefusedBeforeTypingLeavesTheNotesSendable(t *testing.T) {
	calls := 0
	mux, _ := queueMux(t, func(_, _ string) error {
		calls++
		return &coreapi.Error{Code: "agent_not_found", Message: "no agent"}
	})
	const base = `"machine":"local","dir":"/w/app","pane":"w1:p1"`
	_, added := queueCall(t, mux, "POST", "/api/queue/add", `{`+base+`,"notes":[{"id":"a","text":"one"}]}`)
	body := `{` + base + `,"version":"` + added.Queue.Version + `","ids":["a"]}`
	code, out := queueCall(t, mux, "POST", "/api/queue/send", body)
	if code != 409 || out.Error == "" || len(out.Queue.Notes) != 1 || out.Queue.Notes[0].State != "" {
		t.Fatalf("refused before typing: %d %+v", code, out)
	}
	if calls != 1 {
		t.Fatalf("prompts: %d", calls)
	}
	// the note is sendable again on the next press
	if code, _ := queueCall(t, mux, "POST", "/api/queue/send", body); code != 409 || calls != 2 {
		t.Fatalf("the retry did not reach the agent: %d, %d prompts", code, calls)
	}
}

func TestQueueSendWithAnUncertainOutcomeMarksTheNoteUncertain(t *testing.T) {
	calls := 0
	mux, _ := queueMux(t, func(_, _ string) error {
		calls++
		return errors.New("connection lost")
	})
	const base = `"machine":"local","dir":"/w/app","pane":"w1:p1"`
	_, added := queueCall(t, mux, "POST", "/api/queue/add", `{`+base+`,"notes":[{"id":"a","text":"one"}]}`)
	body := `{` + base + `,"version":"` + added.Queue.Version + `","ids":["a"]}`
	code, out := queueCall(t, mux, "POST", "/api/queue/send", body)
	if code != 502 || out.Error == "" || len(out.Queue.Notes) != 1 || out.Queue.Notes[0].State != "uncertain" {
		t.Fatalf("uncertain send: %d %+v", code, out)
	}
	code, again := queueCall(t, mux, "POST", "/api/queue/send", body)
	if code != 409 || again.Error == "" || len(again.Queue.Notes) != 1 || again.Queue.Notes[0].State != "uncertain" {
		t.Fatalf("sending an uncertain note again: %d %+v", code, again)
	}
	if calls != 1 {
		t.Fatalf("the agent got the text %d times", calls)
	}
}

func TestQueueSendWhileAnotherRequestIsSending(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	calls := 0
	var mu sync.Mutex
	mux, _ := queueMux(t, func(_, _ string) error {
		once.Do(func() { close(entered); <-release })
		mu.Lock()
		calls++
		mu.Unlock()
		return nil
	})
	const base = `"machine":"local","dir":"/w/app","pane":"w1:p1"`
	_, added := queueCall(t, mux, "POST", "/api/queue/add", `{`+base+`,"notes":[{"id":"a","text":"one"}]}`)
	body := `{` + base + `,"version":"` + added.Queue.Version + `","ids":["a"]}`
	done := make(chan int, 1)
	go func() {
		code, _ := queueCall(t, mux, "POST", "/api/queue/send", body)
		done <- code
	}()
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("the send never reached the agent")
	}
	// the queue shows the note as sending while the agent holds the prompt
	_, during := queueCall(t, mux, "GET", "/api/queue?machine=local&dir=%2Fw%2Fapp&pane=w1%3Ap1", "")
	if len(during.Queue.Notes) != 1 || during.Queue.Notes[0].State != "sending" {
		t.Fatalf("during: %+v", during)
	}
	if code, out := queueCall(t, mux, "POST", "/api/queue/send", body); code != 409 || out.Error == "" {
		t.Fatalf("second send: %d %+v", code, out)
	}
	if code, out := queueCall(t, mux, "POST", "/api/queue/edit", `{`+base+`,"id":"a","base":"one","text":"new"}`); code != 409 || out.Error == "" {
		t.Fatalf("edit while sending: %d %+v", code, out)
	}
	close(release)
	select {
	case code := <-done:
		if code != 200 {
			t.Fatalf("the first send answered %d", code)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the first send never finished")
	}
	mu.Lock()
	defer mu.Unlock()
	if calls != 1 {
		t.Fatalf("prompts: %d", calls)
	}
}
