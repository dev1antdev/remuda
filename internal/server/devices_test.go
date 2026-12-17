package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/auth"
)

// deviceTestToken is long enough for the guard and plain enough that a secret scan reads it as what it is
var deviceTestToken = strings.Repeat("test-token-", 4)

// deviceServer is the device routes behind the guard over a fresh store, with two devices signed in.
func deviceServer(t *testing.T) (http.Handler, *auth.Devices, *http.Cookie, *http.Cookie) {
	t.Helper()
	devices, err := auth.OpenDevices(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{Guard: auth.NewGuard(deviceTestToken, devices, nil)}
	mux := http.NewServeMux()
	s.deviceRoutes(mux)
	mine, _, _ := devices.Mint("10.0.0.1", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36")
	other, _, _ := devices.Mint("10.0.0.2", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")
	return s.Guard.Middleware(mux), devices, &http.Cookie{Name: auth.CookieName, Value: mine}, &http.Cookie{Name: auth.CookieName, Value: other}
}

func deviceCall(h http.Handler, method, path string, cookie *http.Cookie, body string) (*http.Response, []map[string]any) {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if cookie != nil {
		req.AddCookie(cookie)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	res := rec.Result()
	var list []map[string]any
	if strings.HasPrefix(strings.TrimSpace(rec.Body.String()), "[") {
		json.Unmarshal(rec.Body.Bytes(), &list)
	}
	return res, list
}

func TestDevicesListMarksThisOne(t *testing.T) {
	h, _, mine, other := deviceServer(t)
	res, list := deviceCall(h, "GET", "/api/devices", mine, "")
	if res.StatusCode != 200 || len(list) != 2 {
		t.Fatalf("list: %d, %d devices", res.StatusCode, len(list))
	}
	this := 0
	for _, d := range list {
		if d["hash"] != nil {
			t.Fatal("the hash must never leave the server")
		}
		if d["this"] == true {
			this++
			if d["kind"] != "Chrome on macOS" {
				t.Fatalf("this device should be the Chrome one, got %v", d["kind"])
			}
		}
	}
	if this != 1 {
		t.Fatalf("%d devices marked as this one", this)
	}
	_ = other
	req := httptest.NewRequest("GET", "/api/devices", nil)
	req.Header.Set("Authorization", "Bearer "+deviceTestToken)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var byBearer []map[string]any
	json.Unmarshal(rec.Body.Bytes(), &byBearer)
	for _, d := range byBearer {
		if d["this"] == true {
			t.Fatal("a bearer caller has no device of its own")
		}
	}
}

func TestDeviceRenameAndRevoke(t *testing.T) {
	h, devices, mine, other := deviceServer(t)
	_, list := deviceCall(h, "GET", "/api/devices", mine, "")
	var otherID string
	for _, d := range list {
		if d["this"] != true {
			otherID = d["id"].(string)
		}
	}
	res, _ := deviceCall(h, "PATCH", "/api/devices/"+otherID, mine, `{"name":"the phone"}`)
	if res.StatusCode != 200 {
		t.Fatalf("rename: %d", res.StatusCode)
	}
	if res, _ := deviceCall(h, "PATCH", "/api/devices/nosuch", mine, `{"name":"x"}`); res.StatusCode != 404 {
		t.Fatalf("renaming an unknown device: %d", res.StatusCode)
	}
	if res, _ := deviceCall(h, "DELETE", "/api/devices", mine, ""); res.StatusCode != 400 {
		t.Fatalf("DELETE without ?others=1: %d", res.StatusCode)
	}
	res, _ = deviceCall(h, "DELETE", "/api/devices/"+otherID, mine, "")
	if res.StatusCode != 200 || len(res.Cookies()) != 0 {
		t.Fatalf("revoking another device: %d, cookies %d", res.StatusCode, len(res.Cookies()))
	}
	if res, _ := deviceCall(h, "GET", "/api/devices", other, ""); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("the revoked device still gets in: %d", res.StatusCode)
	}
	if len(devices.List()) != 1 {
		t.Fatalf("%d devices left", len(devices.List()))
	}
	// the caller signs itself out: the cookie goes with the answer
	_, list = deviceCall(h, "GET", "/api/devices", mine, "")
	res, _ = deviceCall(h, "DELETE", "/api/devices/"+list[0]["id"].(string), mine, "")
	if res.StatusCode != 200 {
		t.Fatalf("self revoke: %d", res.StatusCode)
	}
	dropped := false
	for _, c := range res.Cookies() {
		if c.Name == auth.CookieName && c.MaxAge < 0 {
			dropped = true
		}
	}
	if !dropped {
		t.Fatal("signing out should drop the cookie")
	}
	if res, _ := deviceCall(h, "GET", "/api/devices", mine, ""); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("after signing out: %d", res.StatusCode)
	}
}

func TestDevicesRevokeOthers(t *testing.T) {
	h, devices, mine, other := deviceServer(t)
	devices.Mint("10.0.0.3", "")
	res, _ := deviceCall(h, "DELETE", "/api/devices?others=1", mine, "")
	if res.StatusCode != 200 || len(devices.List()) != 1 {
		t.Fatalf("revoke others: %d, %d left", res.StatusCode, len(devices.List()))
	}
	if res, _ := deviceCall(h, "GET", "/api/devices", other, ""); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("another device still gets in: %d", res.StatusCode)
	}
	if res, _ := deviceCall(h, "GET", "/api/devices", mine, ""); res.StatusCode != 200 {
		t.Fatalf("this device should stay: %d", res.StatusCode)
	}
}

const pairingIPhone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"

// pairingCall asks a pairing route with an optional cookie and decodes its JSON object answer, if any.
func pairingCall(h http.Handler, method, path string, cookie *http.Cookie) (int, map[string]any, http.Header) {
	req := httptest.NewRequest(method, path, nil)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	return rec.Code, body, rec.Result().Header
}

func TestPairingCodeRoutes(t *testing.T) {
	h, _, mine, _ := deviceServer(t)
	code, first, header := pairingCall(h, "POST", "/api/pairing-code", mine)
	if code != 200 || header.Get("Cache-Control") != "no-store" {
		t.Fatalf("mint: %d %q", code, header.Get("Cache-Control"))
	}
	firstID, _ := first["id"].(string)
	firstCode, _ := first["code"].(string)
	if len(firstID) != 12 || len(firstCode) != 9 || firstCode[4] != '-' || first["seconds"] != float64(600) {
		t.Fatalf("mint answer: %v", first)
	}
	code, got, header := pairingCall(h, "GET", "/api/pairing-code/"+firstID, mine)
	if code != 200 || got["state"] != "waiting" || header.Get("Cache-Control") != "no-store" {
		t.Fatalf("state of a waiting code: %d %v", code, got)
	}
	if _, hasDevice := got["device"]; hasDevice {
		t.Fatalf("a waiting code should carry no device: %v", got)
	}

	code, second, _ := pairingCall(h, "POST", "/api/pairing-code", mine)
	if code != 200 {
		t.Fatalf("second mint: %d", code)
	}
	secondID, _ := second["id"].(string)
	if secondID == firstID || second["code"] == firstCode {
		t.Fatalf("a second mint should answer a new id and code: %v", second)
	}
	code, got, _ = pairingCall(h, "GET", "/api/pairing-code/"+firstID, mine)
	if code != 200 || got["state"] != "gone" {
		t.Fatalf("state of the replaced code: %d %v", code, got)
	}

	code, got, _ = pairingCall(h, "DELETE", "/api/pairing-code/"+firstID, mine)
	if code != 200 || got["cancelled"] != false || got["state"] != "gone" {
		t.Fatalf("cancelling the replaced code: %d %v", code, got)
	}
	code, got, _ = pairingCall(h, "GET", "/api/pairing-code/"+secondID, mine)
	if code != 200 || got["state"] != "waiting" {
		t.Fatalf("the second code after cancelling the first: %d %v", code, got)
	}
	code, got, _ = pairingCall(h, "DELETE", "/api/pairing-code/"+secondID, mine)
	if code != 200 || got["cancelled"] != true || got["state"] != "gone" {
		t.Fatalf("cancelling the second code: %d %v", code, got)
	}
	if _, hasDevice := got["device"]; hasDevice {
		t.Fatalf("a cancelled code should carry no device: %v", got)
	}
	code, got, _ = pairingCall(h, "GET", "/api/pairing-code/"+secondID, mine)
	if code != 200 || got["state"] != "gone" {
		t.Fatalf("state after the cancel: %d %v", code, got)
	}
}

func TestAViewerScreenLeavesAPairingCodeWaiting(t *testing.T) {
	h, devices, mine, _ := deviceServer(t)
	code, first, _ := pairingCall(h, "POST", "/api/pairing-code", mine)
	if code != 200 {
		t.Fatalf("mint: %d", code)
	}
	if _, _, err := devices.MintViewer("10.0.0.4", pairingIPhone, "someviewerkey"); err != nil {
		t.Fatal(err)
	}
	code, got, _ := pairingCall(h, "GET", "/api/pairing-code/"+first["id"].(string), mine)
	if code != 200 || got["state"] != "waiting" {
		t.Fatalf("state after a viewer screen signed in: %d %v", code, got)
	}
}

func TestPairingRoutesWithoutADeviceStoreAnswer503(t *testing.T) {
	s := &Server{Guard: auth.NewGuard(deviceTestToken, nil, nil)}
	mux := http.NewServeMux()
	s.deviceRoutes(mux)
	h := s.Guard.Middleware(mux)
	for _, try := range []struct{ method, path string }{
		{"POST", "/api/pairing-code"},
		{"GET", "/api/pairing-code/abc123"},
		{"DELETE", "/api/pairing-code/abc123"},
	} {
		req := httptest.NewRequest(try.method, try.path, nil)
		req.Header.Set("Authorization", "Bearer "+deviceTestToken)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("%s %s without a device store: %d, want 503", try.method, try.path, rec.Code)
		}
	}
}

func TestPairingCodeSignsAFreshBrowserInOnce(t *testing.T) {
	devices, err := auth.OpenDevices(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{Guard: auth.NewGuard(deviceTestToken, devices, nil)}
	mux := http.NewServeMux()
	s.deviceRoutes(mux)
	h := s.Guard.Middleware(mux)
	desk, _, err := devices.Mint("10.0.0.1", "")
	if err != nil {
		t.Fatal(err)
	}
	deskCookie := &http.Cookie{Name: auth.CookieName, Value: desk}

	code, made, _ := pairingCall(h, "POST", "/api/pairing-code", deskCookie)
	if code != 200 {
		t.Fatalf("mint: %d %v", code, made)
	}
	id, pairingCode := made["id"].(string), made["code"].(string)

	login := func() *http.Response {
		req := httptest.NewRequest("POST", "/api/login", strings.NewReader("token="+pairingCode))
		req.RemoteAddr = "192.168.1.20:51234"
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("User-Agent", pairingIPhone)
		rec := httptest.NewRecorder()
		s.Guard.HandleLogin(rec, req)
		return rec.Result()
	}
	res := login()
	if res.StatusCode != http.StatusSeeOther || res.Header.Get("Location") != "/" {
		t.Fatalf("the code on the sign-in form: %d %q", res.StatusCode, res.Header.Get("Location"))
	}
	if n := len(devices.List()); n != 2 {
		t.Fatalf("%d devices after the code signed a browser in, want 2", n)
	}
	res = login()
	if res.StatusCode != http.StatusForbidden || len(devices.List()) != 2 {
		t.Fatalf("the same code again: %d, %d devices", res.StatusCode, len(devices.List()))
	}

	code, got, _ := pairingCall(h, "GET", "/api/pairing-code/"+id, deskCookie)
	if code != 200 || got["state"] != "used" || got["device"] != "Safari on iPhone" {
		t.Fatalf("state after the sign-in: %d %v", code, got)
	}
	code, got, _ = pairingCall(h, "DELETE", "/api/pairing-code/"+id, deskCookie)
	if code != 200 || got["cancelled"] != false || got["state"] != "used" || got["device"] != "Safari on iPhone" {
		t.Fatalf("a cancel that lost to the sign-in: %d %v", code, got)
	}

	// a replacement keeps what the first code did
	code, second, _ := pairingCall(h, "POST", "/api/pairing-code", deskCookie)
	if code != 200 {
		t.Fatalf("second mint: %d", code)
	}
	code, got, _ = pairingCall(h, "GET", "/api/pairing-code/"+id, deskCookie)
	if code != 200 || got["state"] != "used" || got["device"] != "Safari on iPhone" {
		t.Fatalf("the first code's state after a replacement: %d %v", code, got)
	}
	code, got, _ = pairingCall(h, "GET", "/api/pairing-code/"+second["id"].(string), deskCookie)
	if code != 200 || got["state"] != "waiting" {
		t.Fatalf("the replacing code's state: %d %v", code, got)
	}
}
