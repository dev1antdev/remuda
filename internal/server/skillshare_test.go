package server

import (
	"crypto/tls"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/preview"
	"github.com/dev1antdev/remuda/internal/skillshare"
)

func TestPageCSPFramesThePagesOwnHostOnAnyPort(t *testing.T) {
	for _, c := range []struct {
		name  string
		host  string
		tls   bool
		wants string
	}{
		{"a loopback address", "127.0.0.1:7317", false, "frame-src 'self' http://127.0.0.1:*"},
		{"a name", "box.local:7317", false, "frame-src 'self' http://box.local:*"},
		{"over TLS", "box.ts.net", true, "frame-src 'self' https://box.ts.net:*"},
	} {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.Host = c.host
		if c.tls {
			r.TLS = &tls.ConnectionState{}
		}
		if got := pageCSP(r); !strings.Contains(got, c.wants) {
			t.Errorf("%s: %q lacks %q", c.name, got, c.wants)
		}
	}
	for _, host := range []string{"[::1]:7317", "a b", ""} {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.Host = host
		if got := pageCSP(r); got != appCSP {
			t.Errorf("host %q widened the CSP: %q", host, got)
		}
	}
}

func TestASkillsharesStartReportsItsRefusalAndItsBusy(t *testing.T) {
	for _, c := range []struct {
		name string
		err  error
		code int
	}{
		{"busy", skillshare.ErrBusy, http.StatusConflict},
		{"refused", &skillshare.Refused{Reason: "run skillshare init there"}, http.StatusConflict},
		{"broken", errors.New("checksum mismatch"), http.StatusBadGateway},
		{"none", nil, http.StatusOK},
	} {
		rec := httptest.NewRecorder()
		answered := skillshareStartProblem(rec, c.err)
		if c.err == nil {
			if answered || rec.Code != http.StatusOK {
				t.Errorf("%s: answered %v, %d", c.name, answered, rec.Code)
			}
			continue
		}
		if !answered || rec.Code != c.code {
			t.Errorf("%s: %d, answered %v", c.name, rec.Code, answered)
		}
		if c.code == http.StatusConflict && !strings.Contains(rec.Body.String(), c.err.Error()) {
			t.Errorf("%s: refused as %q", c.name, rec.Body.String())
		}
	}
}

func TestASkillsharesOpenSaysNotRunningAndNoTailnet(t *testing.T) {
	for _, c := range []struct {
		err  error
		code int
	}{
		{skillshare.ErrNotRunning, http.StatusConflict},
		{preview.ErrNotReady, http.StatusServiceUnavailable},
		{errors.New("the port is taken"), http.StatusBadGateway},
		{nil, http.StatusOK},
	} {
		rec := httptest.NewRecorder()
		answered := skillshareOpenProblem(rec, c.err)
		if c.err == nil {
			if answered {
				t.Error("a good open was answered as a problem")
			}
			continue
		}
		if !answered || rec.Code != c.code {
			t.Errorf("%v: %d, answered %v", c.err, rec.Code, answered)
		}
	}
}

func TestSkillsharesRoutesRefuseAnUnknownMachine(t *testing.T) {
	s := serverModeServer(t)
	s.Skillshare = &skillshare.Service{Port: 7321, Listen: func(int, string) (net.Listener, string, error) { return nil, "", errors.New("off") }}
	for _, path := range []string{"/api/skillshare/nope", "/api/skillshare/nope/start", "/api/skillshare/nope/open"} {
		rec := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.SetPathValue("machine", "nope")
		switch {
		case strings.HasSuffix(path, "/start"):
			s.handleSkillshareStart(rec, r)
		case strings.HasSuffix(path, "/open"):
			s.handleSkillshareOpen(rec, r)
		default:
			s.handleSkillshareStatus(rec, r)
		}
		if rec.Code != http.StatusNotFound {
			t.Errorf("%s answered %d", path, rec.Code)
		}
	}
	rec := httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodGet, "/api/skillshare/local", nil)
	r.SetPathValue("machine", "local")
	s.Skillshare = nil
	s.handleSkillshareStatus(rec, r)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("skillshare off answered %d", rec.Code)
	}
}

func TestThePreviewsNeverOfferTheDashboardsPort(t *testing.T) {
	s := serverModeServer(t)
	s.Skillshare = &skillshare.Service{Port: 7321}
	if !s.PreviewSkip()[7321] {
		t.Fatal("skillshare's port is offered as a preview")
	}
}
