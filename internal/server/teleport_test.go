package server

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/dev1antdev/remuda/internal/teleport"
)

// A move refuses what it cannot do before it reaches a machine, and a move nobody started has no result.
func TestTeleportRefusals(t *testing.T) {
	s := &Server{}
	mux := http.NewServeMux()
	s.teleportRoutes(mux)
	for name, body := range map[string]string{
		"no agent":        `{"machine":"local","pane":"w1:p1","target":"gog","folder":"/w/app"}`,
		"a shell":         `{"machine":"local","pane":"w1:p1","target":"gog","folder":"/w/app","agent":"shell"}`,
		"unknown agent":   `{"machine":"local","pane":"w1:p1","target":"gog","folder":"/w/app","agent":"nobody"}`,
		"relative folder": `{"machine":"local","pane":"w1:p1","target":"gog","folder":"w/app","agent":"claude"}`,
		"bad arguments":   `{"machine":"local","pane":"w1:p1","target":"gog","folder":"/w/app","agent":"claude","args":"--x 'open"}`,
	} {
		if code, out := jsonCall(mux, "POST", "/api/teleport", "", body); code != 400 {
			t.Errorf("%s: %d %v", name, code, out)
		}
	}
	if code, _ := jsonCall(mux, "GET", "/api/teleport/nope", "", ""); code != 404 {
		t.Errorf("a move nobody started: %d", code)
	}
}

// Every refusal keeps the code the API has always given it.
func TestTeleportErrorsAreTheCodesTheApiGave(t *testing.T) {
	for name, c := range map[string]struct {
		err  error
		code int
	}{
		"bad request": {teleport.ErrInvalid, 400},
		"not found":   {teleport.ErrNotFound, 404},
		"herdr":       {&teleport.HeldError{Reason: "herdr runs there"}, 409},
		"not ready":   {teleport.ErrUnreachable, 502},
		"no runner":   {teleport.ErrNoRunner, 503},
	} {
		rec := httptest.NewRecorder()
		teleportErr(rec, c.err)
		if rec.Code != c.code {
			t.Errorf("%s: %d, want %d", name, rec.Code, c.code)
		}
	}
}
