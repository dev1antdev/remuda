package server

import (
	"crypto/tls"
	"net/http"
	"net/http/httptest"
	"testing"
)

// TestThePageCSPIsTheStrictOneForEveryHost: no request host widens frame-src past the page's own origin.
func TestThePageCSPIsTheStrictOneForEveryHost(t *testing.T) {
	for _, c := range []struct {
		name string
		host string
		tls  bool
	}{
		{"a loopback address", "127.0.0.1:7317", false},
		{"a name", "box.local:7317", false},
		{"a name over TLS", "box.ts.net", true},
	} {
		rec := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.Host = c.host
		if c.tls {
			r.TLS = &tls.ConnectionState{}
		}
		secureHeaders(http.NotFoundHandler()).ServeHTTP(rec, r)
		if got := rec.Header().Get("Content-Security-Policy"); got != appCSP {
			t.Errorf("%s: Content-Security-Policy %q, want %q", c.name, got, appCSP)
		}
	}
}
