package skillshare

// A machine's dashboard listener: one cockpit port of its own, kept for that machine for good, reachable only by the
// person, forwarded to the machine's loopback, and frameable only by the remuda page that opened it.

import (
	"errors"
	"fmt"
	"html"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/preview"
	"github.com/dev1antdev/remuda/internal/state"
)

// originPattern is what may go into a frame-ancestors list or an alias table: a scheme, a host or an IPv6 literal, and
// a port. Anything else a Host or an Origin carries is ignored.
var originPattern = regexp.MustCompile(`^https?://(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(:[0-9]{1,5})?$`)

// portsFile is skillshare/ports.json: which cockpit port belongs to which machine id, for good.
type portsFile struct {
	Ports map[string]int `json:"ports"`
}

// dashboard is one machine's open listener.
type dashboard struct {
	machine string
	port    int
	base    string // the listener's own address, as Listen made it
	srv     *http.Server
	ln      net.Listener
	holds   atomic.Int64 // requests being answered now, for preview.Proxy's idle bookkeeping

	mu       sync.Mutex
	aliases  map[string]string // an origin the dashboard is asked at -> the cockpit that opened it
	cockpits []string          // the remuda page origins that opened it, in order
}

// Open answers where the machine's dashboard is open: an existing listener, or a new one on the machine's own port,
// after the dashboard answered on the machine. host is the name this caller's page is asked at, signIn its own
// address.
func (s *Service) Open(mc *machines.Machine, host, signIn string) (Dashboard, error) {
	if !s.probe(mc) {
		return Dashboard{}, ErrNotRunning
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return Dashboard{}, errClosed
	}
	if d := s.open[mc.ID()]; d != nil {
		return d.answer(host, signIn, s.PerHost), nil
	}
	port, ln, base, err := s.listen(mc.ID(), host)
	if err != nil {
		return Dashboard{}, err
	}
	d := &dashboard{machine: mc.ID(), port: port, base: base, ln: ln}
	d.srv = &http.Server{Handler: s.handler(d, mc), ReadHeaderTimeout: 10 * time.Second}
	if s.open == nil {
		s.open = map[string]*dashboard{}
	}
	s.open[mc.ID()] = d
	go func() { _ = d.srv.Serve(ln) }()
	return d.answer(host, signIn, s.PerHost), nil
}

// listen opens the machine's own cockpit port, or gives a machine without one the first port of the range that binds,
// saved before anything is served. A kept port that does not bind is an error: moving the machine would hand its
// origin to another.
func (s *Service) listen(id, host string) (int, net.Listener, string, error) {
	if err := s.loadPorts(); err != nil {
		return 0, nil, "", err
	}
	if port, ok := s.ports[id]; ok {
		ln, base, err := s.Listen(port, host)
		if err != nil {
			if errors.Is(err, preview.ErrNotReady) {
				return 0, nil, "", err
			}
			return 0, nil, "", fmt.Errorf("cockpit port %d, kept for %s's skillshare dashboard, cannot be opened: %w", port, id, err)
		}
		return port, ln, base, nil
	}
	var last error
	for _, port := range s.Ports {
		if s.portKept(port) {
			continue
		}
		ln, base, err := s.Listen(port, host)
		if err != nil {
			if errors.Is(err, preview.ErrNotReady) {
				return 0, nil, "", err
			}
			last = err
			continue
		}
		s.ports[id] = port
		if err := s.savePorts(); err != nil {
			_ = ln.Close()
			delete(s.ports, id)
			return 0, nil, "", fmt.Errorf("keeping cockpit port %d for %s's skillshare dashboard: %w", port, id, err)
		}
		return port, ln, base, nil
	}
	if last != nil {
		return 0, nil, "", fmt.Errorf("no cockpit port of %s can be opened for %s's skillshare dashboard: %w", s.rangeWords(), id, last)
	}
	return 0, nil, "", fmt.Errorf("every cockpit port of %s is kept for a machine's skillshare dashboard (%s)", s.rangeWords(), s.portsPath())
}

// portKept says whether a machine id in the file holds the port.
func (s *Service) portKept(port int) bool {
	for _, kept := range s.ports {
		if kept == port {
			return true
		}
	}
	return false
}

func (s *Service) rangeWords() string {
	if len(s.Ports) == 0 {
		return "none"
	}
	if len(s.Ports) == 1 {
		return strconv.Itoa(s.Ports[0])
	}
	return fmt.Sprintf("%d–%d", s.Ports[0], s.Ports[len(s.Ports)-1])
}

// portsPath is the ledger beside the state dir, never inside it: a restore swaps the dir in and out, and a machine
// handed a port another machine held would share an origin with a stale tab of that machine's.
func (s *Service) portsPath() string {
	return s.Dir + ".skillshare-ports.json"
}

// loadPorts reads the ledger once; a missing file is an empty one.
func (s *Service) loadPorts() error {
	if s.loaded {
		return nil
	}
	s.ports = map[string]int{}
	if s.Dir != "" {
		path := s.portsPath()
		doc := portsFile{Ports: s.ports}
		if err := state.LoadJSON(filepath.Dir(path), filepath.Base(path), &doc); err != nil {
			return fmt.Errorf("reading %s: %w", path, err)
		}
		s.ports = doc.Ports
	}
	s.loaded = true
	return nil
}

// savePorts writes the ledger before the listener serves: an origin handed out is never taken back.
func (s *Service) savePorts() error {
	if s.Dir == "" {
		return errors.New("no state dir to keep skillshare's dashboard ports in")
	}
	path := s.portsPath()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return state.SaveJSON(filepath.Dir(path), filepath.Base(path), portsFile{Ports: s.ports})
}

// answer is where this caller's page reaches the dashboard: its own host when the cockpit answers at any name, else
// the tailnet name; and the cockpit on the same address, for the browser's sign-in.
func (d *dashboard) answer(host, signIn string, perHost bool) Dashboard {
	if perHost {
		port := strconv.Itoa(d.port)
		if u, err := url.Parse(d.base); err == nil && u.Port() != "" {
			port = u.Port()
		}
		url := "http://" + hostWord(host) + ":" + port + "/"
		d.record(originOf(url), signIn)
		return Dashboard{URL: url, Cockpit: signIn}
	}
	d.record(originOf(d.base), signIn)
	return Dashboard{URL: d.base + "/", Cockpit: cockpitOf(d.base)}
}

func hostWord(host string) string {
	switch {
	case host == "":
		return "localhost"
	case strings.Contains(host, ":") && !strings.HasPrefix(host, "["):
		return "[" + host + "]"
	}
	return host
}

// record keeps an origin the dashboard is asked at, and the remuda page that opened it; neither is taken twice.
func (d *dashboard) record(alias, cockpit string) {
	if !originPattern.MatchString(alias) || !originPattern.MatchString(cockpit) {
		return
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.aliases == nil {
		d.aliases = map[string]string{}
	}
	if _, kept := d.aliases[alias]; !kept {
		d.aliases[alias] = cockpit
	}
	for _, known := range d.cockpits {
		if known == cockpit {
			return
		}
	}
	d.cockpits = append(d.cockpits, cockpit)
}

// aliasesOrigin says whether an Origin is one the dashboard is asked at.
func (d *dashboard) aliasesOrigin(origin string) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	for alias := range d.aliases {
		if strings.EqualFold(alias, origin) {
			return true
		}
	}
	return false
}

// signInFor is the remuda page to send this request's Host to: the cockpit recorded for the alias it names, else the
// first one.
func (d *dashboard) signInFor(r *http.Request) string {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	alias := scheme + "://" + r.Host
	d.mu.Lock()
	defer d.mu.Unlock()
	for known, cockpit := range d.aliases {
		if strings.EqualFold(known, alias) {
			return cockpit
		}
	}
	if len(d.cockpits) > 0 {
		return d.cockpits[0]
	}
	if base := cockpitOf(d.base); base != "" {
		return base
	}
	return alias
}

// frameAncestors is the frame-ancestors list: only the remuda page origins that opened this dashboard, and never an
// IPv6 literal a CSP host-source cannot spell.
func (d *dashboard) frameAncestors() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	var list []string
	for _, cockpit := range d.cockpits {
		u, err := url.Parse(cockpit)
		if err != nil || strings.Contains(u.Hostname(), ":") {
			continue
		}
		list = append(list, cockpit)
	}
	if len(list) == 0 {
		return "'none'"
	}
	return strings.Join(list, " ")
}

// handler is what the listener serves: the framing headers first, the person's own browser only, and its Origin written
// as the dashboard's own so preview.Proxy maps it to localhost:<port>.
func (s *Service) handler(d *dashboard, mc *machines.Machine) http.Handler {
	forward := preview.Proxy(func() (string, error) { return mc.ForwardAddr(s.Port) }, s.Port, d.base, func() {}, &d.holds)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fw := &framed{ResponseWriter: w, ancestors: d.frameAncestors}
		if s.Allow == nil || !s.Allow(r) {
			fw.write()
			fw.Header().Set("Content-Type", "text/html; charset=utf-8")
			fw.Header().Set("Cache-Control", "no-store")
			fw.WriteHeader(http.StatusUnauthorized)
			fmt.Fprintf(fw, `<!doctype html><meta charset=utf-8><title>remuda preview</title><p>This preview is for the browser signed in to <a href="%s">remuda</a>. Sign in there, then reload this page.</p>`, html.EscapeString(d.signInFor(r)))
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" && d.aliasesOrigin(origin) {
			r.Header.Set("Origin", originOf(d.base))
		}
		forward.ServeHTTP(fw, r)
	})
}

// framed puts the listener's own headers on each answer before its body: only the recorded remuda pages may frame the
// dashboard, and no worker scope is widened past skillshare's own /sw.js.
type framed struct {
	http.ResponseWriter
	ancestors func() string
	done      bool
}

func (f *framed) Unwrap() http.ResponseWriter { return f.ResponseWriter }

func (f *framed) write() {
	if f.done {
		return
	}
	f.done = true
	f.Header().Set("Content-Security-Policy", "frame-ancestors "+f.ancestors())
	f.Header().Del("Service-Worker-Allowed")
}

func (f *framed) WriteHeader(code int) {
	f.write()
	f.ResponseWriter.WriteHeader(code)
}

func (f *framed) Write(b []byte) (int, error) {
	f.write()
	return f.ResponseWriter.Write(b)
}

// CloseMachine shuts a machine's listener when it leaves the fleet; its port stays its own.
func (s *Service) CloseMachine(machine string) {
	s.mu.Lock()
	d := s.open[machine]
	delete(s.open, machine)
	s.mu.Unlock()
	if d != nil {
		d.close()
	}
}

// Shutdown shuts every listener, when remuda stops.
func (s *Service) Shutdown() {
	s.mu.Lock()
	open := s.open
	s.open = nil
	s.closed = true
	s.mu.Unlock()
	for _, d := range open {
		d.close()
	}
}

// close shuts the listener and its connections; the listener itself too, since Serve may not have started when a
// machine leaves right after its port was kept.
func (d *dashboard) close() {
	if d.ln != nil {
		_ = d.ln.Close()
	}
	_ = d.srv.Close()
}

// originOf is an address's scheme and host, as a browser writes an Origin.
func originOf(address string) string {
	u, err := url.Parse(address)
	if err != nil || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

// cockpitOf is a remuda page on an address's own host: its scheme and hostname, without the preview's port.
func cockpitOf(address string) string {
	u, err := url.Parse(address)
	if err != nil || u.Host == "" {
		return ""
	}
	host := u.Hostname()
	if strings.Contains(host, ":") {
		host = "[" + host + "]"
	}
	return u.Scheme + "://" + host
}
