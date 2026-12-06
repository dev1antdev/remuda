// Package skillshare runs skillshare's own web dashboard on a machine at the person's press and opens it on a cockpit
// port of that machine's own: an origin apart from remuda's page, from another machine's dashboard and from every
// generic preview (internal/preview carries the forwarding).
package skillshare

import (
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/machines"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
)

// DefaultPort is the loopback port skillshare's dashboard listens on, on every machine: beside code-server's 7320, and
// clear of skillshare's own 19420, which the person may run by hand.
const DefaultPort = 7321

const (
	statusTimeout = 20 * time.Second
	startTimeout  = 3 * time.Minute
	answerTimeout = 10 * time.Second
	pollEvery     = 500 * time.Millisecond
)

// CockpitPorts are the cockpit ports a machine's dashboard is opened on, in the order a machine without one is given
// the first that binds. A machine keeps its port for good, in <state dir>/skillshare/ports.json, and a generic preview
// never takes one of these.
func CockpitPorts() []int {
	out := make([]int, 0, 50)
	for port := 7330; port <= 7379; port++ {
		out = append(out, port)
	}
	return out
}

// Reserved is CockpitPorts as a set, for preview.Service.Reserved.
func Reserved() map[int]bool {
	out := make(map[int]bool, 50)
	for port := 7330; port <= 7379; port++ {
		out[port] = true
	}
	return out
}

// Status is what a machine's skillshare is: its version, whether an old Windows config folder still waits to be moved,
// whether it is set up at all, and whether its dashboard answers now.
type Status struct {
	Version     string `json:"version,omitempty"` // as `skillshare --version` prints it, without "skillshare v"
	Migrate     bool   `json:"migrate,omitempty"` // a Windows machine with an old ~/.config/skillshare folder still there
	Initialized bool   `json:"initialized"`       // skillshare's config file exists
	Running     bool   `json:"running"`           // GET 127.0.0.1:7321/api/health answered 200
}

// Dashboard is where a machine's dashboard is open now: url, on the caller's own host or on the tailnet's name; and
// cockpit, the remuda page at the same address, since a browser keeps its sign-in per address.
type Dashboard struct {
	URL     string `json:"url"`
	Cockpit string `json:"cockpit"`
}

var (
	// ErrBusy is a second start on a machine while one runs.
	ErrBusy = errors.New("a start of skillshare's dashboard runs there already")
	// ErrNotRunning is an open before the dashboard answers: it is started at the person's press, never by itself.
	ErrNotRunning = errors.New("skillshare's dashboard is not running there: start it first")
	errClosed     = errors.New("remuda is stopping")
)

// Refused is a machine's own state refusing a start until the person acts there: skillshare missing, its config
// missing, or an old Windows config folder still to move. It is the script's exit 3.
type Refused struct{ Reason string }

func (r *Refused) Error() string { return r.Reason }

// Service starts and opens the dashboards. Port is skillshare's loopback port on the machines, Ports the cockpit ports
// a dashboard is opened on, Dir remuda's state dir, PerHost whether the cockpit listens at any name the page is asked
// at (LoopbackListen) rather than on the tailnet's one name; Listen and Allow are the previews' own.
type Service struct {
	Port    int
	Ports   []int
	Ledger  string // where the ports a machine keeps are written: every cockpit of this user on this host shares it
	PerHost bool
	Listen  func(port int, host string) (net.Listener, string, error)
	Allow   func(*http.Request) bool

	mu     sync.Mutex
	busy   map[string]bool
	ports  map[string]int
	loaded bool
	open   map[string]*dashboard
	closed bool

	client *http.Client
}

// Status reads how skillshare stands on the machine, with the commands that write nothing of the person's, and asks
// its dashboard if it is up.
func (s *Service) Status(mc *machines.Machine) (Status, error) {
	out, err := shell.Text(mc, statusScript(), statusTimeout)
	if err != nil {
		return Status{}, err
	}
	st := parseStatus(out)
	st.Running = s.probe(mc)
	if st.Running {
		st.Initialized = true
	}
	return st, nil
}

// Start runs `skillshare ui start` on the machine, at the person's press only, and waits for the dashboard's answer.
func (s *Service) Start(mc *machines.Machine) (Status, error) {
	if !s.take(mc.ID()) {
		return Status{}, ErrBusy
	}
	defer s.release(mc.ID())
	if s.probe(mc) {
		return s.Status(mc)
	}
	out, err := shell.Text(mc, startScript(s.Port), startTimeout)
	if err != nil {
		var exit *shell.ExitError
		if errors.As(err, &exit) && exit.Code == 3 {
			return Status{}, &Refused{Reason: failure(err)}
		}
		return Status{}, fmt.Errorf("starting skillshare's dashboard on %s: %s", mc.Label(), failure(err))
	}
	deadline := time.Now().Add(answerTimeout)
	for {
		if s.probe(mc) {
			return s.Status(mc)
		}
		if time.Now().After(deadline) {
			break
		}
		time.Sleep(pollEvery)
	}
	if tail := strings.TrimSpace(out); tail != "" {
		return Status{}, fmt.Errorf("skillshare's dashboard did not answer on %s:\n%s", mc.Label(), tail)
	}
	return Status{}, fmt.Errorf("skillshare's dashboard did not answer on %s: skillshare ui start printed nothing", mc.Label())
}

// probe asks the dashboard on the machine's loopback port, through the forward, for /api/health.
func (s *Service) probe(mc *machines.Machine) bool {
	addr, err := mc.ForwardAddr(s.Port)
	if err != nil {
		return false
	}
	req, err := http.NewRequest(http.MethodGet, "http://"+addr+"/api/health", nil)
	if err != nil {
		return false
	}
	req.Host = net.JoinHostPort("127.0.0.1", strconv.Itoa(s.Port))
	res, err := s.clientOf().Do(req)
	if err != nil {
		return false
	}
	res.Body.Close()
	return res.StatusCode == http.StatusOK
}

// clientOf is the probe's client, a short timeout so a dashboard that never answers does not hold the section.
func (s *Service) clientOf() *http.Client {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.client == nil {
		// no redirect is followed: only the exact forwarded endpoint's own 200 says the dashboard is up
		s.client = &http.Client{
			Timeout:       2 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		}
	}
	return s.client
}

func (s *Service) take(machine string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy == nil {
		s.busy = map[string]bool{}
	}
	if s.busy[machine] {
		return false
	}
	s.busy[machine] = true
	return true
}

func (s *Service) release(machine string) {
	s.mu.Lock()
	delete(s.busy, machine)
	s.mu.Unlock()
}

// failure is a script's own words for a start that failed: its stderr when it wrote one, else the error.
func failure(err error) string {
	var exit *shell.ExitError
	if errors.As(err, &exit) && strings.TrimSpace(exit.Stderr) != "" {
		return strings.TrimSpace(exit.Stderr)
	}
	return err.Error()
}

// parseStatus reads the status script's key=value lines, ignoring any other.
func parseStatus(out string) Status {
	var st Status
	for _, line := range strings.Split(out, "\n") {
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		switch key {
		case "version":
			st.Version = strings.TrimSpace(value)
		case "migrate":
			st.Migrate = strings.TrimSpace(value) != ""
		case "init":
			st.Initialized = strings.TrimSpace(value) != ""
		}
	}
	return st
}

// statusScript reads only what writes nothing: `skillshare --version` (skipped where an old Windows config folder
// waits), and whether skillshare's config file is there. It runs no other subcommand.
func statusScript() string {
	return script.PATH + `
LC_ALL=C; SKILLSHARE_AUTO_UPDATE_CHECK=false; export LC_ALL SKILLSHARE_AUTO_UPDATE_CHECK
cd "$HOME" || exit 0
command -v skillshare >/dev/null 2>&1 || exit 0
if ` + script.SkillsharePending + `; then echo migrate=1; exit 0; fi
printf 'version=%s\n' "$(skillshare --version 2>/dev/null | sed -n 's/^skillshare v\{0,1\}//p' | head -1)"
` + script.SkillshareLocate + `
locate
if [ -n "$ss_conf" ] && [ -f "$ss_conf" ]; then echo init=1; fi
exit 0
`
}

// startScript runs skillshare's dashboard in the background on its loopback port, at the root, in global mode, with
// every SKILLSHARE_UI_* override cleared and MSYS's path conversion off. A refusal is exit 3, with its reason on
// stderr. It never stops or kills a process: stopping by hand is the person's.
func startScript(port int) string {
	return script.PATH + `
LC_ALL=C; SKILLSHARE_AUTO_UPDATE_CHECK=false; export LC_ALL SKILLSHARE_AUTO_UPDATE_CHECK
cd "$HOME" || exit 0
command -v skillshare >/dev/null 2>&1 || { echo "skillshare is not installed on this machine: install it from Updates" >&2; exit 3; }
if ` + script.SkillsharePending + `; then echo "an old ~/.config/skillshare folder is still on this machine: run skillshare once in a terminal there so it moves it, then start the dashboard" >&2; exit 3; fi
` + script.SkillshareLocate + `
locate
if [ -z "$ss_conf" ] || [ ! -f "$ss_conf" ]; then echo "skillshare is not set up on this machine yet: run skillshare init in a terminal there" >&2; exit 3; fi
unset SKILLSHARE_UI_BASE_PATH SKILLSHARE_UI_TRUSTED_ORIGINS SKILLSHARE_UI_HOST SKILLSHARE_UI_PORT
MSYS_NO_PATHCONV=1; MSYS2_ARG_CONV_EXCL='*'; export MSYS_NO_PATHCONV MSYS2_ARG_CONV_EXCL
exec skillshare ui start --global --no-open --host 127.0.0.1 --port ` + strconv.Itoa(port) + `
`
}

// LedgerPath is where this user's cockpits on this host keep their dashboard ports: a folder of its own in the config
// dir, not under any state dir. Every cockpit of this user shares the browser's origin namespace, so they must share
// the reservations — a REMUDA_STATE_DIR of its own is no isolation, since the browser does not know it — and a restore
// swaps a state dir in and out, which must never hand a port to another machine. "" when there is no config dir.
func LedgerPath() string {
	base, err := os.UserConfigDir()
	if err != nil || base == "" {
		return ""
	}
	return filepath.Join(base, "remuda-skillshare", "ports.json")
}

// CockpitPortInRange says whether addr's port is one of CockpitPorts. remuda must not serve the cockpit there: a
// dashboard's cookie and worker are kept by origin, and the browser would keep them for the cockpit after a restart on
// that port.
func CockpitPortInRange(addr string) bool {
	_, portWord, err := net.SplitHostPort(addr)
	if err != nil {
		return false
	}
	port, err := strconv.Atoi(portWord)
	if err != nil {
		return false
	}
	ports := CockpitPorts()
	return port >= ports[0] && port <= ports[len(ports)-1]
}
