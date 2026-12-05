package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/sessions"
)

// recordingViewer keeps what the HTTP transport writes to the terminal.
type recordingViewer struct {
	written chan []byte
}

func (v *recordingViewer) Out() <-chan coreapi.Out { return nil }
func (v *recordingViewer) Resize(int, int) error   { return nil }
func (v *recordingViewer) Close()                  {}
func (v *recordingViewer) Write(data []byte) error {
	v.written <- append([]byte(nil), data...)
	return nil
}

// TestHTTPInputWaitsForThePanesTypingLock: the HTTP fallback writes through the same per-pane lock the WebSocket
// does, so a handoff's paste and Enter cannot be split by a keystroke from another device.
func TestHTTPInputWaitsForThePanesTypingLock(t *testing.T) {
	viewer := &recordingViewer{written: make(chan []byte, 1)}
	s := &Server{Input: sessions.NewInput(nil, nil)}
	const sid = "stream"
	s.streams.streams = map[string]*termStream{sid: {id: sid, machine: "local", pane: "w1:p1", viewer: viewer}}
	mux := http.NewServeMux()
	s.terminalRoutes(mux)

	lock := s.Input.Lock("local", "w1:p1")
	lock.Lock()

	done := make(chan int, 1)
	go func() {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest("POST", "/api/term/input?sid="+sid, strings.NewReader("typed")))
		done <- rec.Code
	}()
	select {
	case data := <-viewer.written:
		t.Fatalf("the input went in while the pane's lock was held: %q", data)
	case <-time.After(50 * time.Millisecond):
	}
	lock.Unlock()
	select {
	case data := <-viewer.written:
		if string(data) != "typed" {
			t.Fatalf("wrote %q, want %q", data, "typed")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the input never reached the terminal")
	}
	if code := <-done; code != http.StatusNoContent {
		t.Fatalf("input answered %d", code)
	}
}
