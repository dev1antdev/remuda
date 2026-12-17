// Package auth is deliberately small: one bearer token, required on every
// request behind the guard. No accounts, no third parties. The token lives in
// a 0600 file in the state dir; a signed-in browser keeps a device cookie with a
// secret of its own (devices.go), never the token itself; the agents on a
// machine hold a key that opens the task routes and nothing else (keys.go).
package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"html/template"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const CookieName = "remuda_token"

// LoadOrCreateToken returns REMUDA_TOKEN when set (32 characters or more), else the token stored at <state dir>/token, creating it on first run.
func LoadOrCreateToken(dir string) (token string, created bool, err error) {
	if t := strings.TrimSpace(os.Getenv("REMUDA_TOKEN")); t != "" {
		if len(t) < 32 {
			return "", false, fmt.Errorf("REMUDA_TOKEN is %d characters; 32 or more, please", len(t))
		}
		return t, false, nil
	}
	path := filepath.Join(dir, "token")
	if b, err := os.ReadFile(path); err == nil {
		if t := strings.TrimSpace(string(b)); t != "" {
			return t, false, nil
		}
	}
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return "", false, err
	}
	t := hex.EncodeToString(buf)
	// two remudas starting at once must agree on one token: the file is made with O_EXCL and the loser reads it
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		if b, readErr := os.ReadFile(path); readErr == nil {
			if made := strings.TrimSpace(string(b)); made != "" {
				return made, false, nil
			}
		}
		return "", false, err
	}
	if _, err := f.WriteString(t + "\n"); err != nil {
		f.Close()
		os.Remove(path)
		return "", false, err
	}
	if err := f.Close(); err != nil {
		os.Remove(path)
		return "", false, err
	}
	return t, true, nil
}

type Guard struct {
	token     string
	host      string
	Devices   *Devices     // the signed-in browsers; nil keeps the token itself in the cookie, as before devices
	Keys      *Keys        // the agents' keys; nil refuses every rk_ bearer
	Pairing   *Pairing     // the one pairing code standing, in memory
	stale     sync.Map     // ids of revoked devices whose cookie was already logged
	staleSize atomic.Int64 // how many ids stale holds, for its bound
	strayed   sync.Map     // key ids whose reach past their scope was logged, with when
}

// NewGuard guards with one token; with a Devices store every signed-in browser gets a secret of its own instead,
// and with a Keys store an agent key opens the routes of its scope.
func NewGuard(token string, devices *Devices, keys *Keys) *Guard {
	h, _ := os.Hostname()
	return &Guard{token: token, host: strings.TrimSuffix(h, ".local"), Devices: devices, Keys: keys, Pairing: &Pairing{now: time.Now}}
}

func (g *Guard) ok(presented string) bool {
	return presented != "" &&
		subtle.ConstantTimeCompare([]byte(presented), []byte(g.token)) == 1
}

// caller is who a request comes from: a device, the bearer token (no device), an agent key (reaching its scope only),
// a viewer (by key or by a device a viewer link signed in: the page's reads only), a legacy cookie holding the token
// (to upgrade), a device no longer signed in (stale), or nobody.
type caller struct {
	device  string
	key     *Key
	viewer  bool
	ok      bool
	upgrade bool
	stale   bool
}

func (g *Guard) authenticate(r *http.Request) caller {
	if h := r.Header.Get("Authorization"); strings.HasPrefix(h, "Bearer ") {
		bearer := strings.TrimPrefix(h, "Bearer ")
		if IsKey(bearer) {
			if g.Keys == nil {
				return caller{}
			}
			key, ok := g.Keys.Check(bearer)
			if !ok {
				return caller{}
			}
			return caller{key: &key, viewer: key.Scope == ScopeViewer, ok: true}
		}
		return caller{ok: g.ok(bearer)}
	}
	c, err := r.Cookie(CookieName)
	if err != nil {
		return caller{}
	}
	if IsDeviceCookie(c.Value) {
		if g.Devices == nil {
			return caller{}
		}
		device, ok := g.Devices.Check(c.Value)
		if !ok {
			return caller{stale: true}
		}
		if device.Viewer && (g.Keys == nil || !g.Keys.Has(device.Key)) { // the link was revoked: its screens go with it
			return caller{stale: true}
		}
		return caller{device: device.ID, viewer: device.Viewer, ok: true}
	}
	if !g.ok(c.Value) {
		return caller{}
	}
	return caller{ok: true, upgrade: g.Devices != nil}
}

// SignedIn says whether a request comes from the person's own signed-in browser or carries the token — never a viewer
// link, an agent's key or a device no longer signed in: what may open a preview, which serves an app on a port of the
// cockpit's own host, where the browser sends this cookie too.
func (g *Guard) SignedIn(r *http.Request) bool {
	who := g.authenticate(r)
	return who.ok && who.key == nil && !who.viewer
}

// StillViewer says the viewer link a request came in with still stands: its key, or the viewer device it signed in,
// not revoked since. A socket kept open asks it again before handing the viewer more.
func (g *Guard) StillViewer(r *http.Request) bool {
	who := g.authenticate(r)
	return who.ok && who.viewer
}

type deviceKey struct{}
type callerKey struct{}
type callerKeyRecord struct{}
type viewerKey struct{}

// IsViewer says whether a request came from a viewer — a viewer key, or a device a viewer link signed in — so a
// handler marks nothing as the person's own look.
func IsViewer(ctx context.Context) bool {
	v, _ := ctx.Value(viewerKey{}).(bool)
	return v
}

// DeviceID is the signed-in device a request came from, "" for a bearer caller.
func DeviceID(ctx context.Context) string {
	id, _ := ctx.Value(deviceKey{}).(string)
	return id
}

// CallerName is the name of the agent key a request came with (the machine it was placed on, "an agent" when it has
// none), "" for the token or a device.
func CallerName(ctx context.Context) string {
	name, _ := ctx.Value(callerKey{}).(string)
	return name
}

// CallerKey is the agent key's record a request came with (its machine's id, its hash — never the key itself), false
// for the token, a device or a viewer.
func CallerKey(ctx context.Context) (Key, bool) {
	key, ok := ctx.Value(callerKeyRecord{}).(Key)
	return key, ok && key.Scope == ScopeAgent
}

// Middleware rejects unauthenticated requests; a valid ?token= (the pairing link) signs the browser in and is stripped
// from the URL, and a valid ?viewer= (a viewer link) signs it in as a viewer the same way.
func (g *Guard) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if qv := r.URL.Query().Get("viewer"); qv != "" {
			g.viewerLink(w, r, qv)
			return
		}
		if qt := r.URL.Query().Get("token"); qt != "" {
			if !g.ok(qt) {
				g.refused(r)
			} else {
				// a browser already signed in keeps its device; a viewer's screen, shown the token, becomes a device of the person's own
				if who := g.authenticate(r); who.device == "" || who.viewer {
					if !g.signIn(w, r) {
						return
					}
				}
				q := r.URL.Query()
				q.Del("token")
				u := *r.URL
				u.RawQuery = q.Encode()
				http.Redirect(w, r, u.String(), http.StatusSeeOther)
				return
			}
		}
		who := g.authenticate(r)
		if who.ok {
			if who.key != nil {
				if !who.key.Allows(r.Method, r.URL.Path) {
					g.strayedKey(*who.key, r)
					http.Error(w, who.key.Reach(), http.StatusForbidden)
					return
				}
				ctx := context.WithValue(r.Context(), callerKey{}, who.key.caller())
				if !who.viewer {
					ctx = context.WithValue(ctx, callerKeyRecord{}, *who.key)
				}
				next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, viewerKey{}, who.viewer)))
				return
			}
			if who.viewer && !ViewerAllows(r.Method, r.URL.Path) {
				http.Error(w, "this link is for viewing only", http.StatusForbidden)
				return
			}
			if who.upgrade && !g.signIn(w, r) {
				return
			}
			ctx := context.WithValue(r.Context(), deviceKey{}, who.device)
			next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, viewerKey{}, who.viewer)))
			return
		}
		if who.stale {
			g.staleCookie(w, r) // at once: the browser is a person who was signed out, and the drop says so
		} else if r.Header.Get("Authorization") != "" {
			g.refused(r) // a bearer that is not the token and not a key: the same slow, logged no as a wrong token
		}
		if strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/ws/") {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		g.serveLogin(w)
	})
}

// viewerLink is a page opened with ?viewer=<key>: a browser not yet signed in gets a viewer device tied to that key
// and is sent on without the key in its address; a browser already signed in keeps its device; a wrong key is refused
// like a wrong token.
func (g *Guard) viewerLink(w http.ResponseWriter, r *http.Request, presented string) {
	var key Key
	ok := false
	if g.Keys != nil {
		key, ok = g.Keys.Check(presented)
	}
	if !ok || key.Scope != ScopeViewer {
		g.refused(r)
		g.serveLogin(w)
		return
	}
	if who := g.authenticate(r); who.device == "" {
		if g.Devices == nil {
			http.Error(w, "this remuda keeps no devices", http.StatusServiceUnavailable)
			return
		}
		cookie, _, err := g.Devices.MintViewer(ipOf(r), r.UserAgent(), key.ID)
		if err != nil {
			log.Printf("auth: could not keep the viewer: %v", err)
			http.Error(w, "could not sign in", http.StatusInternalServerError)
			return
		}
		g.setCookie(w, r, cookie)
	}
	q := r.URL.Query()
	q.Del("viewer")
	u := *r.URL
	u.RawQuery = q.Encode()
	http.Redirect(w, r, u.String(), http.StatusSeeOther)
}

// maxLoginForm bounds the sign-in form, which anybody may send: a token and room to spare, never megabytes held in memory.
const maxLoginForm = 4 << 10

// HandleLogin signs the browser in with a posted token or a pairing code.
// loginReadTimeout is how long a client has to send its sign-in form: a connection dripping one byte at a time is cut,
// so it holds no goroutine and no descriptor.
var loginReadTimeout = 10 * time.Second

func (g *Guard) HandleLogin(w http.ResponseWriter, r *http.Request) {
	// a client dripping its form must not hold the goroutine and the descriptor: the body is read under a deadline,
	// and the next request on a kept-alive connection starts without it
	rc := http.NewResponseController(w)
	_ = rc.SetReadDeadline(time.Now().Add(loginReadTimeout))
	defer func() { _ = rc.SetReadDeadline(time.Time{}) }()
	r.Body = http.MaxBytesReader(w, r.Body, maxLoginForm)
	if err := r.ParseForm(); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	t := strings.TrimSpace(r.PostFormValue("token"))
	if !g.ok(t) {
		g.pairedSignIn(w, r, t)
		return
	}
	if !g.signIn(w, r) {
		return
	}
	http.Redirect(w, r, "/", http.StatusSeeOther)
}

// pairedSignIn signs a browser in with a pairing code posted to the sign-in form, giving it a device of its own; a
// wrong, used or expired code, an issuer no longer signed in, or no device store is refused like a wrong token.
func (g *Guard) pairedSignIn(w http.ResponseWriter, r *http.Request, presented string) bool {
	if g.Devices == nil || g.Pairing == nil {
		g.refused(r)
		http.Error(w, "wrong token or code (a code works once, within ten minutes)", http.StatusForbidden)
		return false
	}
	var cookie string
	err := g.Pairing.Redeem(presented, func(issuer string) (string, error) {
		c, device, mintErr := g.Devices.MintPaired(ipOf(r), r.UserAgent(), issuer)
		if mintErr != nil {
			return "", mintErr
		}
		cookie = c
		return device.Name, nil
	})
	switch {
	case errors.Is(err, ErrNoCode), errors.Is(err, ErrNoDevice):
		g.refused(r)
		http.Error(w, "wrong token or code (a code works once, within ten minutes)", http.StatusForbidden)
		return false
	case err != nil:
		log.Printf("auth: could not keep the device: %v", err)
		http.Error(w, "could not sign in", http.StatusInternalServerError)
		return false
	}
	g.setCookie(w, r, cookie)
	http.Redirect(w, r, "/", http.StatusSeeOther)
	return true
}

// signIn sets the cookie a browser keeps: a device of its own, or the token itself without a store; false when the device could not be kept (answered).
func (g *Guard) signIn(w http.ResponseWriter, r *http.Request) bool {
	if g.Devices == nil {
		g.setCookie(w, r, g.token)
		return true
	}
	cookie, _, err := g.Devices.Mint(ipOf(r), r.UserAgent())
	if err != nil {
		log.Printf("auth: could not keep the device: %v", err)
		http.Error(w, "could not sign in", http.StatusInternalServerError)
		return false
	}
	g.setCookie(w, r, cookie)
	return true
}

// SignOut drops the cookie of the device a request came from, after the device was revoked.
func (g *Guard) SignOut(w http.ResponseWriter, r *http.Request) {
	g.clearCookie(w, r)
}

// DropSessionHeaders takes off what a proxied answer must not do to the person's session here: a cookie of remuda's name,
// and Clear-Site-Data, which would sign them out.
func DropSessionHeaders(h http.Header) {
	h.Del("Clear-Site-Data")
	keep := h.Values("Set-Cookie")
	h.Del("Set-Cookie")
	for _, line := range keep {
		if name, _, _ := strings.Cut(line, "="); strings.TrimSpace(name) != CookieName {
			h.Add("Set-Cookie", line)
		}
	}
}

// staleCookie is a device no longer signed in: its cookie is dropped and the fact logged once, with no wait (a page of the person's own must not be slowed).
func (g *Guard) staleCookie(w http.ResponseWriter, r *http.Request) {
	g.clearCookie(w, r)
	c, _ := r.Cookie(CookieName)
	id := c.Value
	if rest, ok := strings.CutPrefix(id, cookiePrefix); ok {
		id, _, _ = strings.Cut(rest, ".")
	}
	// the ids are the shape a device cookie carries, and the map is bounded: a scanner trying a fresh id a second must
	// not fill the cockpit's memory (nor its log, which keeps one line per id)
	if _, seen := g.stale.LoadOrStore(id, true); !seen {
		if g.staleSize.Add(1) > maxStale {
			g.stale.Range(func(k, _ any) bool { g.stale.Delete(k); return true })
			g.staleSize.Store(1)
		}
		log.Printf("auth: device %.12s is no longer signed in (from %s)", id, r.RemoteAddr)
	}
}

// maxStale is how many refused device ids are remembered: past it the set is emptied, and a vanished device is logged
// again, which costs a line and no memory.
const maxStale = 4096

// strayedKey logs an agent key reaching past its scope, once an hour per key: a misconfigured agent, not a guess at the token.
func (g *Guard) strayedKey(key Key, r *http.Request) {
	now := time.Now()
	if last, seen := g.strayed.Load(key.ID); seen && now.Sub(last.(time.Time)) < time.Hour {
		return
	}
	g.strayed.Store(key.ID, now)
	log.Printf("auth: the %s key of %q asked for %s %q; %s", key.Scope, key.Name, r.Method, r.URL.Path, key.Reach())
}

// refused logs a wrong token with its address and makes the caller wait, so guessing is slow.
func (g *Guard) refused(r *http.Request) {
	log.Printf("auth: a refused sign-in from %s", r.RemoteAddr)
	time.Sleep(500 * time.Millisecond)
}

func (g *Guard) setCookie(w http.ResponseWriter, r *http.Request, value string) {
	http.SetCookie(w, &http.Cookie{
		Name:     CookieName,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		Secure:   secure(r),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   365 * 24 * 3600,
	})
}

func (g *Guard) clearCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{Name: CookieName, Value: "", Path: "/", HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteLaxMode, MaxAge: -1})
}

func secure(r *http.Request) bool {
	return r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"
}

// ipOf is the address a request came from, without the port.
func ipOf(r *http.Request) string {
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}

// serveLogin is the sign-in page, naming the machine: through port forwards, "wrong token" usually means "wrong host".
func (g *Guard) serveLogin(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusUnauthorized)
	host := template.HTMLEscapeString(g.host)
	fmt.Fprint(w, `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
<title>remuda on `+host+` — sign in</title>
<body style="font-family:system-ui;background:#111;color:#ddd;display:grid;place-items:center;min-height:100vh;margin:0">
<form method=post action=/api/login style="display:flex;flex-direction:column;gap:12px;width:min(90vw,360px)">
<h1 style="font-size:20px;margin:0">remuda <span style="color:#999;font-weight:400">on `+host+`</span></h1>
<p style="margin:0;color:#999">Paste the access token of <b style="color:#ddd">`+host+`</b> (<code>remuda -print-token</code> there), or type a pairing code made in Settings › Devices on a device already signed in.</p>
<input name=token type=password autofocus placeholder="token or code"
 style="padding:10px;border-radius:8px;border:1px solid #444;background:#1a1a1a;color:#eee">
<button style="padding:10px;border-radius:8px;border:0;background:#3b82f6;color:#fff;font-weight:600">Sign in</button>
</form>`)
}
