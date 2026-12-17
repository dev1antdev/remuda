package auth

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

const iphoneSafari = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"

// loginForm posts a value in the sign-in form's token field to the unguarded HandleLogin, as a browser does.
func loginForm(g *Guard, value, agent string) *http.Response {
	form := url.Values{"token": {value}}
	req := httptest.NewRequest("POST", "/api/login", strings.NewReader(form.Encode()))
	req.RemoteAddr = "192.168.1.20:51234"
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if agent != "" {
		req.Header.Set("User-Agent", agent)
	}
	rec := httptest.NewRecorder()
	g.HandleLogin(rec, req)
	return rec.Result()
}

func TestPairingCodeShapeAndUniqueness(t *testing.T) {
	p := &Pairing{now: time.Now}
	id1, code1 := p.New("")
	id2, code2 := p.New("")
	for _, code := range []string{code1, code2} {
		if len(code) != 9 || code[4] != '-' {
			t.Fatalf("code %q is not ABCD-EFGH shaped", code)
		}
		for _, r := range code {
			if r == '-' {
				continue
			}
			if !(r >= 'A' && r <= 'Z' || r >= '2' && r <= '7') {
				t.Fatalf("code %q has %q outside base32", code, r)
			}
		}
	}
	if code1 == code2 || id1 == id2 || len(id1) != 12 || len(id2) != 12 {
		t.Fatalf("two New answers: %q %q, %q %q", id1, code1, id2, code2)
	}
}

func TestPairingCodeSignsANewBrowserIn(t *testing.T) {
	g, _ := newGuard(t)
	id, code := g.Pairing.New("")
	typed := " " + strings.ToLower(code[:4]) + " " + strings.ToLower(code[5:]) + " "
	res := loginForm(g, typed, iphoneSafari)
	if res.StatusCode != http.StatusSeeOther || res.Header.Get("Location") != "/" {
		t.Fatalf("a code typed lowercased and spaced: %d %q", res.StatusCode, res.Header.Get("Location"))
	}
	c := cookieOf(t, res)
	if !IsDeviceCookie(c.Value) || c.Value == testToken {
		t.Fatalf("cookie %q should name a device, not hold the token", c.Value)
	}
	if !c.HttpOnly || c.MaxAge <= 0 {
		t.Fatalf("cookie should be HttpOnly and kept: %+v", c)
	}
	if _, ok := g.Devices.Check(c.Value); !ok {
		t.Fatal("the paired device cookie does not check")
	}
	list := g.Devices.List()
	if len(list) != 1 || list[0].Name != "Safari on iPhone" {
		t.Fatalf("devices after pairing: %+v", list)
	}
	if state, device := g.Pairing.State(id); state != PairingUsed || device != "Safari on iPhone" {
		t.Fatalf("state after the sign-in: %q %q", state, device)
	}
}

func TestPairingCodeWorksOnce(t *testing.T) {
	g, _ := newGuard(t)
	_, code := g.Pairing.New("")
	if res := loginForm(g, code, iphoneSafari); res.StatusCode != http.StatusSeeOther {
		t.Fatalf("first use: %d", res.StatusCode)
	}
	if res := loginForm(g, code, iphoneSafari); res.StatusCode != http.StatusForbidden {
		t.Fatalf("second use: %d, want 403", res.StatusCode)
	}
	if n := len(g.Devices.List()); n != 1 {
		t.Fatalf("%d devices after a second use, want 1", n)
	}
}

func TestPairingCodeExpires(t *testing.T) {
	g, _ := newGuard(t)
	now := time.Now()
	g.Pairing.now = func() time.Time { return now }
	id, code := g.Pairing.New("")
	now = now.Add(10 * time.Minute)
	if res := loginForm(g, code, iphoneSafari); res.StatusCode != http.StatusForbidden {
		t.Fatalf("an expired code: %d, want 403", res.StatusCode)
	}
	if state, device := g.Pairing.State(id); state != PairingExpired || device != "" {
		t.Fatalf("state at expiry: %q %q", state, device)
	}
	if cancelled, state, _ := g.Pairing.Cancel(id); cancelled || state != PairingExpired {
		t.Fatalf("cancelling an expired code: %v %q", cancelled, state)
	}
	if n := len(g.Devices.List()); n != 0 {
		t.Fatalf("%d devices after an expired code", n)
	}
}

func TestPairingReplacementAndCancel(t *testing.T) {
	g, _ := newGuard(t)
	now := time.Now()
	g.Pairing.now = func() time.Time { return now }

	aID, aCode := g.Pairing.New("")
	bID, bCode := g.Pairing.New("")
	if res := loginForm(g, aCode, iphoneSafari); res.StatusCode != http.StatusForbidden {
		t.Fatalf("a replaced code: %d, want 403", res.StatusCode)
	}
	if state, _ := g.Pairing.State(aID); state != PairingGone {
		t.Fatalf("state of a replaced id: %q, want gone", state)
	}
	if cancelled, state, _ := g.Pairing.Cancel(aID); cancelled || state != PairingGone {
		t.Fatalf("cancelling a replaced id: %v %q", cancelled, state)
	}
	if res := loginForm(g, bCode, iphoneSafari); res.StatusCode != http.StatusSeeOther {
		t.Fatalf("the replacing code: %d", res.StatusCode)
	}
	if cancelled, state, device := g.Pairing.Cancel(bID); cancelled || state != PairingUsed || device != "Safari on iPhone" {
		t.Fatalf("cancelling a used code: %v %q %q", cancelled, state, device)
	}

	// a cancel that stands: the code is refused from then on
	id, code := g.Pairing.New("")
	if cancelled, state, device := g.Pairing.Cancel(id); !cancelled || state != PairingGone || device != "" {
		t.Fatalf("cancelling a waiting code: %v %q %q", cancelled, state, device)
	}
	if cancelled, state, _ := g.Pairing.Cancel(id); cancelled || state != PairingGone {
		t.Fatalf("cancelling twice: %v %q", cancelled, state)
	}
	if res := loginForm(g, code, iphoneSafari); res.StatusCode != http.StatusForbidden {
		t.Fatalf("a cancelled code: %d, want 403", res.StatusCode)
	}

	// another id's cancel leaves the standing code alone
	id, code = g.Pairing.New("")
	if cancelled, _, _ := g.Pairing.Cancel("nosuchid000"); cancelled {
		t.Fatal("cancelling another id should answer false")
	}
	if state, _ := g.Pairing.State(id); state != PairingWaiting {
		t.Fatalf("the standing code after another id's cancel: %q", state)
	}
	if res := loginForm(g, code, iphoneSafari); res.StatusCode != http.StatusSeeOther {
		t.Fatalf("the standing code after another id's cancel: %d", res.StatusCode)
	}

	// used wins over the code's own expiry, as long as the sign-in is still remembered
	oldID, oldCode := g.Pairing.New("")
	now = now.Add(2 * time.Minute)
	if res := loginForm(g, oldCode, iphoneSafari); res.StatusCode != http.StatusSeeOther {
		t.Fatalf("a code used two minutes in: %d", res.StatusCode)
	}
	now = now.Add(8*time.Minute + 30*time.Second)
	if cancelled, state, device := g.Pairing.Cancel(oldID); cancelled || state != PairingUsed || device != "Safari on iPhone" {
		t.Fatalf("cancelling a used code past its ten minutes: %v %q %q", cancelled, state, device)
	}
}

func TestPairingReplacementKeepsASignInOutcome(t *testing.T) {
	g, _ := newGuard(t)
	now := time.Now()
	g.Pairing.now = func() time.Time { return now }
	aID, aCode := g.Pairing.New("")
	if res := loginForm(g, aCode, iphoneSafari); res.StatusCode != http.StatusSeeOther {
		t.Fatalf("code A: %d", res.StatusCode)
	}
	bID, bCode := g.Pairing.New("")
	if state, device := g.Pairing.State(aID); state != PairingUsed || device != "Safari on iPhone" {
		t.Fatalf("A after B replaced it: %q %q, want used", state, device)
	}
	if cancelled, state, device := g.Pairing.Cancel(aID); cancelled || state != PairingUsed || device != "Safari on iPhone" {
		t.Fatalf("cancelling A after B replaced it: %v %q %q", cancelled, state, device)
	}
	if state, _ := g.Pairing.State(bID); state != PairingWaiting {
		t.Fatalf("B after cancelling A: %q, want waiting", state)
	}
	if res := loginForm(g, bCode, chromeMac); res.StatusCode != http.StatusSeeOther {
		t.Fatalf("B should still sign in: %d", res.StatusCode)
	}
	now = now.Add(PairingTTL)
	if state, _ := g.Pairing.State(aID); state != PairingGone {
		t.Fatalf("A a full PairingTTL after its sign-in: %q, want gone", state)
	}
}

func TestPairingWrongCodeKeepsTheStandingOne(t *testing.T) {
	g, _ := newGuard(t)
	id, code := g.Pairing.New("")
	if res := loginForm(g, "AAAAAAAA", iphoneSafari); res.StatusCode != http.StatusForbidden {
		t.Fatalf("a wrong code: %d, want 403", res.StatusCode)
	}
	if state, _ := g.Pairing.State(id); state != PairingWaiting {
		t.Fatalf("the standing code after a wrong try: %q, want waiting", state)
	}
	if res := loginForm(g, code, iphoneSafari); res.StatusCode != http.StatusSeeOther {
		t.Fatalf("the right code after a wrong try: %d", res.StatusCode)
	}
}

func TestNormalizeCode(t *testing.T) {
	cases := map[string]string{
		"ab0d-1fgh":   "ABODIFGH",
		" abcd efgh ": "ABCDEFGH",
		"ABCDEFGH":    "ABCDEFGH",
		"ABCD-EFG":    "",
		"ABCD-EFGHI":  "",
		"ABCD-EFG8":   "",
		"ABCD-EFGH!":  "",
		"":            "",
		"-----":       "",
		"ABCD\tEFGH":  "ABCDEFGH",
		"ABCDeF-gh":   "ABCDEFGH",
		"01-abcdef":   "OIABCDEF",
	}
	for in, want := range cases {
		if got := normalizeCode(in); got != want {
			t.Fatalf("normalizeCode(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestPairingRedeemIsAtomic(t *testing.T) {
	p := &Pairing{now: time.Now}
	_, code := p.New("")
	var mu sync.Mutex
	minted := 0
	var wg sync.WaitGroup
	errs := make([]error, 32)
	for i := range errs {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			errs[i] = p.Redeem(code, func(string) (string, error) {
				mu.Lock()
				minted++
				mu.Unlock()
				return "Chrome on macOS", nil
			})
		}(i)
	}
	wg.Wait()
	wins := 0
	for _, err := range errs {
		if err == nil {
			wins++
		} else if !errors.Is(err, ErrNoCode) {
			t.Fatalf("a losing redeem answered %v, want ErrNoCode", err)
		}
	}
	if wins != 1 || minted != 1 {
		t.Fatalf("%d redeems passed, %d mints, want 1 and 1", wins, minted)
	}
}

func TestPairingCodeWithoutADeviceStoreNeverSignsIn(t *testing.T) {
	g := NewGuard(testToken, nil, nil)
	_, code := g.Pairing.New("")
	res := loginForm(g, code, iphoneSafari)
	if res.StatusCode != http.StatusForbidden {
		t.Fatalf("a code without a device store: %d, want 403", res.StatusCode)
	}
	if len(res.Cookies()) != 0 {
		t.Fatalf("a code without a device store set cookies: %v", res.Cookies())
	}
}

func TestPairingCodeFollowsTheIssuingDevice(t *testing.T) {
	g, _ := newGuard(t)
	_, issuer, err := g.Devices.Mint("10.0.0.9", chromeMac)
	if err != nil {
		t.Fatal(err)
	}
	id, code := g.Pairing.New(issuer.ID)
	if ok, err := g.Devices.Revoke(issuer.ID); !ok || err != nil {
		t.Fatalf("revoke the issuer: %v %v", ok, err)
	}
	if res := loginForm(g, code, iphoneSafari); res.StatusCode != http.StatusForbidden {
		t.Fatalf("a code of a revoked device: %d, want 403", res.StatusCode)
	}
	if state, _ := g.Pairing.State(id); state != PairingGone {
		t.Fatalf("state after the issuer was revoked: %q, want gone", state)
	}
	if n := len(g.Devices.List()); n != 0 {
		t.Fatalf("%d devices after a revoked issuer's code", n)
	}

	// "Sign out every other device" takes the issuer too
	g2, _ := newGuard(t)
	_, desk, _ := g2.Devices.Mint("10.0.0.1", chromeMac)
	_, other, _ := g2.Devices.Mint("10.0.0.2", iphoneSafari)
	id2, code2 := g2.Pairing.New(other.ID)
	if gone, err := g2.Devices.RevokeOthers(desk.ID); err != nil || gone != 1 {
		t.Fatalf("revoke others: %d %v", gone, err)
	}
	if res := loginForm(g2, code2, iphoneSafari); res.StatusCode != http.StatusForbidden {
		t.Fatalf("a code of a device signed out with the others: %d, want 403", res.StatusCode)
	}
	if state, _ := g2.Pairing.State(id2); state != PairingGone {
		t.Fatalf("state after RevokeOthers: %q, want gone", state)
	}
	if n := len(g2.Devices.List()); n != 1 {
		t.Fatalf("%d devices after RevokeOthers, want 1", n)
	}

	// a code made with the bearer token itself is not bound to a device
	g3, _ := newGuard(t)
	id3, code3 := g3.Pairing.New("")
	if res := loginForm(g3, code3, chromeMac); res.StatusCode != http.StatusSeeOther {
		t.Fatalf("a token-made code: %d", res.StatusCode)
	}
	if state, device := g3.Pairing.State(id3); state != PairingUsed || device != "Chrome on macOS" {
		t.Fatalf("state of a token-made code's sign-in: %q %q", state, device)
	}
}

func TestMintPairedRefusesAMissingIssuer(t *testing.T) {
	devices, err := OpenDevices(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := devices.MintPaired("10.0.0.1", chromeMac, "nosuchissuer"); !errors.Is(err, ErrNoDevice) {
		t.Fatalf("MintPaired with a missing issuer answered %v, want ErrNoDevice", err)
	}
	if n := len(devices.List()); n != 0 {
		t.Fatalf("%d devices after a refused MintPaired", n)
	}
	if _, _, err := devices.MintPaired("10.0.0.1", chromeMac, ""); err != nil {
		t.Fatalf("MintPaired with no issuer: %v", err)
	}
}

func TestPairingRoutesRefuseViewersAndAgentKeys(t *testing.T) {
	g, h := viewerGuard(t)
	viewer, rec, err := g.Keys.MintViewer("the office TV")
	if err != nil {
		t.Fatal(err)
	}
	agentKey, _, err := g.Keys.Mint("GOG", "GOG")
	if err != nil {
		t.Fatal(err)
	}
	cookie, _, err := g.Devices.MintViewer("10.0.0.4", chromeMac, rec.ID)
	if err != nil {
		t.Fatal(err)
	}
	viewerDevice := &http.Cookie{Name: CookieName, Value: cookie}
	routes := []struct{ method, path string }{
		{"POST", "/api/pairing-code"},
		{"GET", "/api/pairing-code/abc123"},
		{"DELETE", "/api/pairing-code/abc123"},
	}
	for _, try := range routes {
		if code, body, _ := call(h, try.method, try.path, nil, viewer); code != 403 || body != "this link is for viewing only" {
			t.Fatalf("%s %s with a viewer key: %d %s", try.method, try.path, code, body)
		}
		if code, body, _ := call(h, try.method, try.path, viewerDevice, ""); code != 403 || body != "this link is for viewing only" {
			t.Fatalf("%s %s with a viewer device: %d %s", try.method, try.path, code, body)
		}
		if code, body, _ := call(h, try.method, try.path, nil, agentKey); code != 403 || body != "this key is for reading the roster and a recap, and for its agents' progress updates" {
			t.Fatalf("%s %s with an agent key: %d %s", try.method, try.path, code, body)
		}
	}
}
