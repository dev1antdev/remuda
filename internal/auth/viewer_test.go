package auth

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// viewerGuard is a guard over fresh device and key stores whose handler says who the request came from.
func viewerGuard(t *testing.T) (*Guard, http.Handler) {
	t.Helper()
	dir := t.TempDir()
	devices, err := OpenDevices(dir)
	if err != nil {
		t.Fatal(err)
	}
	keys, err := OpenKeys(dir)
	if err != nil {
		t.Fatal(err)
	}
	g := NewGuard(testToken, devices, keys)
	return g, g.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		viewer := "no"
		if IsViewer(r.Context()) {
			viewer = "yes"
		}
		io.WriteString(w, "device="+DeviceID(r.Context())+" viewer="+viewer)
	}))
}

func call(h http.Handler, method, path string, cookie *http.Cookie, bearer string) (int, string, *http.Response) {
	req := httptest.NewRequest(method, path, nil)
	req.RemoteAddr = "192.168.1.30:5000"
	req.Header.Set("User-Agent", chromeMac)
	if cookie != nil {
		req.AddCookie(cookie)
	}
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	res := rec.Result()
	return rec.Code, strings.TrimSpace(rec.Body.String()), res
}

func TestViewerKeyReadsAndNeverTypes(t *testing.T) {
	g, h := viewerGuard(t)
	key, rec, err := g.Keys.MintViewer("the office TV")
	if err != nil || !strings.HasPrefix(key, ViewerPrefix) || rec.Scope != ScopeViewer {
		t.Fatalf("mint: %v %q %+v", err, key, rec)
	}
	if code, body, _ := call(h, "GET", "/api/roster", nil, key); code != 200 || body != "device= viewer=yes" {
		t.Fatalf("roster with the key: %d %s", code, body)
	}
	for _, try := range []struct{ method, path string }{{"POST", "/api/keys"}, {"POST", "/api/submit"}, {"POST", "/api/question/answer"}, {"GET", "/api/chat/conversation"}, {"GET", "/api/tasks"}, {"GET", "/api/skillshare/local"}, {"GET", "/api/devices"}, {"DELETE", "/api/sessions/w1"}, {"GET", "/code/local/"}, {"POST", "/"}, {"GET", "/api/timelapse"}, {"PUT", "/api/timelapse"}, {"DELETE", "/api/timelapse/recordings/20261112T140000Z-abcdef"}, {"POST", "/api/timelapse/search"}, {"POST", "/api/sessions/w1/sleep"}, {"POST", "/api/sessions/w1/wake"}, {"POST", "/api/panes/wake"}, {"GET", "/api/sleep/settings"}, {"PUT", "/api/sleep/settings"}, {"POST", "/api/panes/recover"}} {
		if code, body, _ := call(h, try.method, try.path, nil, key); code != 403 || body != "this link is for viewing only" {
			t.Fatalf("%s %s with the key: %d %s", try.method, try.path, code, body)
		}
	}
	for _, path := range []string{"/api/chat", "/api/screen", "/api/scrollback", "/api/feed", "/ws/events", "/ws/pane", "/", "/assets/index-abc.js", "/icons/icon-512.png", "/api/icons/" + strings.Repeat("a", 64), "/api/timelapse/recordings", "/api/timelapse/recordings/20261112T140000Z-abcdef", "/api/timelapse/search"} {
		if code, _, _ := call(h, "GET", path, nil, key); code != 200 {
			t.Fatalf("GET %s with the key: %d", path, code)
		}
	}
	if !rec.Allows("GET", "/api/roster") || rec.Allows("POST", "/api/roster") || rec.Allows("GET", "/api/tasks") {
		t.Fatal("Allows for the viewer scope")
	}
	for _, path := range []string{"/api/feed/read", "/api/feed/clear"} {
		if ViewerAllows("POST", path) || rec.Allows("POST", path) {
			t.Fatalf("a viewer may POST %s", path)
		}
	}
}

func TestViewerLinkSignsAScreenInReadOnly(t *testing.T) {
	g, h := viewerGuard(t)
	key, rec, _ := g.Keys.MintViewer("the office TV")

	code, _, res := call(h, "GET", "/?viewer="+key+"&mode=wall", nil, "")
	if code != http.StatusSeeOther || res.Header.Get("Location") != "/?mode=wall" {
		t.Fatalf("the link: %d %s", code, res.Header.Get("Location"))
	}
	screen := cookieOf(t, res)
	if !IsDeviceCookie(screen.Value) {
		t.Fatalf("the cookie: %q", screen.Value)
	}
	if code, body, _ := call(h, "GET", "/api/chat", screen, ""); code != 200 || !strings.HasSuffix(body, "viewer=yes") || !strings.Contains(body, "device=") {
		t.Fatalf("chat with the screen's cookie: %d %s", code, body)
	}
	if code, body, _ := call(h, "POST", "/api/submit", screen, ""); code != 403 || body != "this link is for viewing only" {
		t.Fatalf("submit with the screen's cookie: %d %s", code, body)
	}
	devices := g.Devices.List()
	if len(devices) != 1 || !devices[0].Viewer || devices[0].Key != rec.ID || devices[0].Kind() != "viewer · Chrome on macOS" || devices[0].Name != "viewer · Chrome on macOS" {
		t.Fatalf("the device: %+v", devices)
	}

	// the link again on a screen already signed in keeps its device
	code, _, res = call(h, "GET", "/?viewer="+key, screen, "")
	if code != http.StatusSeeOther || len(res.Cookies()) != 0 || len(g.Devices.List()) != 1 {
		t.Fatalf("the link twice: %d %d cookies, %d devices", code, len(res.Cookies()), len(g.Devices.List()))
	}

	// a wrong key is refused like a wrong token
	if code, _, _ := call(h, "GET", "/?viewer="+ViewerPrefix+"0000", nil, ""); code != http.StatusUnauthorized {
		t.Fatalf("a wrong link: %d", code)
	}

	// the key revoked: the screen's cookie is stale at once, and dropped
	if ok, err := g.Keys.Revoke(rec.ID); err != nil || !ok {
		t.Fatalf("revoke: %v %v", ok, err)
	}
	code, _, res = call(h, "GET", "/api/roster", screen, "")
	if code != http.StatusUnauthorized || cookieOf(t, res).MaxAge != -1 {
		t.Fatalf("after the revoke: %d, cookie %+v", code, cookieOf(t, res))
	}
}

func TestAFullDeviceOpeningAViewerLinkStaysFull(t *testing.T) {
	g, h := viewerGuard(t)
	key, _, _ := g.Keys.MintViewer("the office TV")
	_, _, res := call(h, "GET", "/?token="+testToken, nil, "")
	mine := cookieOf(t, res)
	code, _, res := call(h, "GET", "/?viewer="+key, mine, "")
	if code != http.StatusSeeOther || len(res.Cookies()) != 0 {
		t.Fatalf("the link on a full device: %d %d cookies", code, len(res.Cookies()))
	}
	if code, body, _ := call(h, "POST", "/api/submit", mine, ""); code != 200 || !strings.HasSuffix(body, "viewer=no") {
		t.Fatalf("still full: %d %s", code, body)
	}
}

func TestThePairingLinkOnAViewerScreenSignsItInFull(t *testing.T) {
	g, h := viewerGuard(t)
	key, _, _ := g.Keys.MintViewer("the office TV")
	_, _, res := call(h, "GET", "/?viewer="+key, nil, "")
	screen := cookieOf(t, res)

	code, _, res := call(h, "GET", "/?token="+testToken+"&mode=wall", screen, "")
	if code != http.StatusSeeOther || res.Header.Get("Location") != "/?mode=wall" {
		t.Fatalf("the pairing link on the screen: %d %s", code, res.Header.Get("Location"))
	}
	mine := cookieOf(t, res)
	if !IsDeviceCookie(mine.Value) || mine.Value == screen.Value {
		t.Fatalf("the screen should get a device of its own, got %q", mine.Value)
	}
	if code, body, _ := call(h, "POST", "/api/submit", mine, ""); code != 200 || !strings.HasSuffix(body, "viewer=no") {
		t.Fatalf("after the pairing link the screen is still a viewer: %d %s", code, body)
	}
	full := 0
	for _, device := range g.Devices.List() {
		if !device.Viewer {
			full++
		}
	}
	if full != 1 {
		t.Fatalf("%d full devices after the pairing link, want 1", full)
	}
}
