package skillshare

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/auth"
	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/machines"
)

func TestParseStatusReadsTheKeyValueLines(t *testing.T) {
	for _, c := range []struct {
		name string
		out  string
		want Status
	}{
		{"nothing", "", Status{}},
		{"a version and a config", "version=0.37.1\ninit=1", Status{Version: "0.37.1", Initialized: true}},
		{"a Windows migration, no version read", "migrate=1", Status{Migrate: true}},
		{"anything else ignored", "noise\nSKILLSHARE_AUTO_UPDATE_CHECK=false\nversion=0.36.0", Status{Version: "0.36.0"}},
	} {
		if got := parseStatus(c.out); got != c.want {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
}

func TestTheStatusScriptRunsNothingThatWrites(t *testing.T) {
	script := statusScript()
	for _, must := range []string{"skillshare --version", "command -v skillshare"} {
		if !strings.Contains(script, must) {
			t.Errorf("the status script lacks %q", must)
		}
	}
	for _, mustNot := range []string{"skillshare ui", "skillshare status", "skillshare sync", "skillshare pull"} {
		if strings.Contains(script, mustNot) {
			t.Errorf("the status script runs %q", mustNot)
		}
	}
}

func TestTheStartScriptIsTheCleanGlobalLaunch(t *testing.T) {
	script := startScript(7321)
	for _, must := range []string{
		"unset SKILLSHARE_UI_BASE_PATH SKILLSHARE_UI_TRUSTED_ORIGINS SKILLSHARE_UI_HOST SKILLSHARE_UI_PORT",
		"MSYS_NO_PATHCONV=1",
		"MSYS2_ARG_CONV_EXCL='*'",
		"skillshare ui start --global --no-open --host 127.0.0.1 --port 7321",
	} {
		if !strings.Contains(script, must) {
			t.Errorf("the start script lacks %q", must)
		}
	}
	for _, mustNot := range []string{"--base-path", "--trusted-origin", " ui stop", "kill -", "taskkill"} {
		if strings.Contains(script, mustNot) {
			t.Errorf("the start script carries %q", mustNot)
		}
	}
}

// shEnv is a bare environment: a HOME, the test's PATH, and the rest named.
func shEnv(home string, env map[string]string) []string {
	out := []string{"HOME=" + home, "PATH=/usr/bin:/bin", "LC_ALL=C"}
	for k, v := range env {
		out = append(out, k+"="+v)
	}
	return out
}

func runText(t *testing.T, text string, env []string) (string, error) {
	t.Helper()
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("no sh")
	}
	cmd := exec.Command("sh", "-c", text)
	cmd.Env = env
	out, err := cmd.CombinedOutput()
	return string(out), err
}

// standIn is a skillshare on the machine that logs every call, its SKILLSHARE_UI_BASE_PATH with it, and answers
// --version only: a start must never be a real one in a test.
func standIn(t *testing.T, home string) string {
	t.Helper()
	dir := filepath.Join(home, ".local", "bin")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	log := filepath.Join(home, "calls")
	body := `#!/bin/sh
printf '%s\n' "$*" >> "$HOME/calls"
printf 'base=%s\n' "${SKILLSHARE_UI_BASE_PATH-unset}" >> "$HOME/calls"
case "$*" in
  "--version") echo "skillshare v0.37.1" ;;
esac
`
	if err := os.WriteFile(filepath.Join(dir, "skillshare"), []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	return log
}

func configAt(t *testing.T, home string) {
	t.Helper()
	dir := filepath.Join(home, ".config", "skillshare")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "config.yaml"), []byte("source: ~/.config/skillshare/skills\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func calls(t *testing.T, log string) []string {
	t.Helper()
	body, err := os.ReadFile(log)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	return strings.Split(strings.TrimSpace(string(body)), "\n")
}

func TestTheScriptsReadAndDoNothingWithoutSkillshare(t *testing.T) {
	home := t.TempDir()
	out, err := runText(t, statusScript(), shEnv(home, nil))
	if err != nil || strings.TrimSpace(out) != "" {
		t.Fatalf("a machine without skillshare answered %q (%v)", out, err)
	}
	out, err = runText(t, startScript(7321), shEnv(home, nil))
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 3 || !strings.Contains(out, "not installed") {
		t.Fatalf("start without skillshare: %v\n%s", err, out)
	}
}

func TestTheScriptsLeaveAnUninitialisedMachineAlone(t *testing.T) {
	home := t.TempDir()
	log := standIn(t, home)
	out, err := runText(t, statusScript(), shEnv(home, nil))
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	if !strings.Contains(out, "version=0.37.1") || strings.Contains(out, "init=1") {
		t.Fatalf("status of an uninitialised machine: %q", out)
	}
	out, err = runText(t, startScript(7321), shEnv(home, nil))
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 3 || !strings.Contains(out, "not set up") {
		t.Fatalf("start without a config: %v\n%s", err, out)
	}
	for _, line := range calls(t, log) {
		if strings.HasPrefix(line, "ui ") {
			t.Fatalf("skillshare ui ran without a config:\n%s", strings.Join(calls(t, log), "\n"))
		}
	}
}

func TestTheStartScriptLaunchesTheDashboardAtItsRootInGlobalMode(t *testing.T) {
	home := t.TempDir()
	log := standIn(t, home)
	configAt(t, home)
	out, err := runText(t, startScript(7321), shEnv(home, map[string]string{"SKILLSHARE_UI_BASE_PATH": "/elsewhere"}))
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	want := []string{"ui start --global --no-open --host 127.0.0.1 --port 7321", "base=unset"}
	if got := calls(t, log); strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("skillshare ran %q, want %q", strings.Join(got, "|"), strings.Join(want, "|"))
	}
}

func TestTheStatusScriptFindsTheConfigUnderXdgConfigHome(t *testing.T) {
	home := t.TempDir()
	xdg := filepath.Join(home, "xdg")
	dir := filepath.Join(xdg, "skillshare")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "config.yaml"), []byte("source: ~/skills\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	standIn(t, home)
	out, err := runText(t, statusScript(), shEnv(home, map[string]string{"XDG_CONFIG_HOME": xdg}))
	if err != nil || !strings.Contains(out, "init=1") {
		t.Fatalf("status under XDG_CONFIG_HOME: %q (%v)", out, err)
	}
}

func TestTheScriptsRunNothingWhileAWindowsMigrationWaits(t *testing.T) {
	home := t.TempDir()
	log := standIn(t, home)
	profile := filepath.Join(home, "profile")
	if err := os.MkdirAll(filepath.Join(profile, ".config", "skillshare"), 0o755); err != nil {
		t.Fatal(err)
	}
	tools := t.TempDir()
	for name, body := range map[string]string{
		"uname":   `case "$1" in -m) echo x86_64 ;; *) echo MINGW64_NT-10.0 ;; esac`,
		"cygpath": `echo "$2"`,
	} {
		if err := os.WriteFile(filepath.Join(tools, name), []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	env := []string{"HOME=" + home, "PATH=" + tools + ":/usr/bin:/bin", "USERPROFILE=" + profile}
	out, err := runText(t, statusScript(), env)
	if err != nil || !strings.Contains(out, "migrate=1") {
		t.Fatalf("a pending migration: %q (%v)", out, err)
	}
	out, err = runText(t, startScript(7321), env)
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 3 || !strings.Contains(out, "old ~/.config/skillshare folder") {
		t.Fatalf("start while a migration waits: %v\n%s", err, out)
	}
	if got := calls(t, log); len(got) > 0 {
		t.Errorf("skillshare ran while a migration waits: %q", got)
	}
}

// freePorts are ports nothing listens on, from listeners opened and closed again.
func freePorts(t *testing.T, n int) []int {
	t.Helper()
	var ports []int
	var held []net.Listener
	for i := 0; i < n; i++ {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		ports = append(ports, ln.Addr().(*net.TCPAddr).Port)
		held = append(held, ln)
	}
	for _, ln := range held {
		ln.Close()
	}
	return ports
}

// machineHere is this machine as remuda's local one, for the forward.
func machineHere(t *testing.T) *machines.Machine {
	t.Helper()
	mc, err := corefake.Manager(t.TempDir()).Get(machines.LocalID)
	if err != nil {
		t.Fatal(err)
	}
	return mc
}

// dashboardService is a service whose listener binds the port asked for, on the loopback, and whose machine port is
// the stand-in's.
func dashboardService(t *testing.T, upstream string, ports []int, dir string) *Service {
	t.Helper()
	_, portWord, _ := strings.Cut(strings.TrimPrefix(upstream, "http://"), ":")
	port, err := strconv.Atoi(portWord)
	if err != nil {
		t.Fatalf("the stand-in's address %q: %v", upstream, err)
	}
	return &Service{
		Port:    port,
		Ports:   ports,
		Ledger:  filepath.Join(dir, "ports.json"),
		PerHost: true,
		Listen: func(port int, host string) (net.Listener, string, error) {
			ln, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(port))
			if err != nil {
				return nil, "", err
			}
			return ln, fmt.Sprintf("http://%s:%d", host, port), nil
		},
		Allow: func(*http.Request) bool { return true },
	}
}

// upstream is a stand-in dashboard: /api/health answers 200, everything else says what reached it and sets what a
// skillshare could set.
func upstream(t *testing.T) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/health" {
			return
		}
		w.Header().Set("Service-Worker-Allowed", "/")
		w.Header().Add("Set-Cookie", auth.CookieName+"=forged; Path=/")
		w.Header().Add("Set-Cookie", "skillshare-session=ok; Path=/")
		fmt.Fprintf(w, "host=%s origin=%s cookie=%s referer=%s", r.Host, r.Header.Get("Origin"), r.Header.Get("Cookie"), r.Header.Get("Referer"))
	}))
	t.Cleanup(server.Close)
	return server
}

func TestTheSameMachineOpensOneListenerAndSendsThePersonOnly(t *testing.T) {
	app := upstream(t)
	ports := freePorts(t, 2)
	s := dashboardService(t, app.URL, ports, t.TempDir())
	defer s.Shutdown()
	mc := machineHere(t)

	d, err := s.Open(mc, "127.0.0.1", "http://127.0.0.1:7317")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(d.URL, "http://127.0.0.1:") || !strings.HasSuffix(d.URL, "/") {
		t.Fatalf("the dashboard is at %q", d.URL)
	}
	again, err := s.Open(mc, "localhost", "http://localhost:7317")
	if err != nil {
		t.Fatal(err)
	}
	if again.Cockpit != "http://localhost:7317" || !strings.HasPrefix(again.URL, "http://localhost:") {
		t.Fatalf("a second address got %+v", again)
	}
	if portOf(t, d.URL) != portOf(t, again.URL) {
		t.Fatalf("one machine got two ports: %q and %q", d.URL, again.URL)
	}
	res, err := http.Get(d.URL)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if !strings.Contains(string(body), "host=localhost:"+strconv.Itoa(s.Port)) {
		t.Fatalf("the dashboard was asked as %q", body)
	}
	if res.Header.Get("Service-Worker-Allowed") != "" {
		t.Error("a worker was allowed past the dashboard")
	}
	cookies := res.Header.Values("Set-Cookie")
	if len(cookies) != 1 || !strings.HasPrefix(cookies[0], "skillshare-session=") {
		t.Errorf("cookies came back as %v", cookies)
	}
	csp := res.Header.Get("Content-Security-Policy")
	if !strings.Contains(csp, "frame-ancestors") || !strings.Contains(csp, "http://127.0.0.1:7317") || !strings.Contains(csp, "http://localhost:7317") {
		t.Errorf("frame-ancestors %q", csp)
	}
}

func TestAMutationCarriesTheDashboardsOwnOrigin(t *testing.T) {
	app := upstream(t)
	s := dashboardService(t, app.URL, freePorts(t, 2), t.TempDir())
	defer s.Shutdown()
	mc := machineHere(t)
	d, err := s.Open(mc, "localhost", "http://localhost:7317")
	if err != nil {
		t.Fatal(err)
	}
	req, _ := http.NewRequest(http.MethodPost, d.URL+"api/sync", nil)
	req.Header.Set("Origin", "http://localhost:"+strconv.Itoa(portOf(t, d.URL)))
	req.Header.Set("Cookie", auth.CookieName+"=the-person")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	got := string(body)
	if !strings.Contains(got, "origin=http://localhost:"+strconv.Itoa(s.Port)) {
		t.Errorf("the dashboard saw the origin as %q", got)
	}
	if strings.Contains(got, auth.CookieName+"=") {
		t.Errorf("remuda's cookie reached the dashboard: %q", got)
	}
}

func TestTheDashboardIsTheSignedInBrowsersOnly(t *testing.T) {
	app := upstream(t)
	s := dashboardService(t, app.URL, freePorts(t, 2), t.TempDir())
	s.Allow = func(*http.Request) bool { return false }
	defer s.Shutdown()
	d, err := s.Open(machineHere(t), "127.0.0.1", "http://127.0.0.1:7317")
	if err != nil {
		t.Fatal(err)
	}
	res, err := http.Get(d.URL)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("a stranger got %d", res.StatusCode)
	}
	if !strings.Contains(string(body), "http://127.0.0.1:7317") {
		t.Errorf("the sign-in link went elsewhere: %q", body)
	}
	if !strings.Contains(res.Header.Get("Content-Security-Policy"), "frame-ancestors") {
		t.Error("the sign-in answer may be framed by anyone")
	}
}

func TestAPortIsKeptForTheMachineAndNeverMoves(t *testing.T) {
	app := upstream(t)
	dir := t.TempDir()
	ports := freePorts(t, 3)
	s := dashboardService(t, app.URL, ports, dir)
	defer s.Shutdown()
	mc := machineHere(t)
	first, err := s.Open(mc, "127.0.0.1", "http://127.0.0.1:7317")
	if err != nil {
		t.Fatal(err)
	}
	var ledger portsFile
	body, err := os.ReadFile(filepath.Join(dir, "ports.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(body, &ledger); err != nil {
		t.Fatal(err)
	}
	if ledger.Ports[mc.ID()] != portOf(t, first.URL) {
		t.Fatalf("the ledger says %v, the dashboard is on %q", ledger.Ports, first.URL)
	}
	s.CloseMachine(mc.ID())
	second, err := s.Open(mc, "127.0.0.1", "http://127.0.0.1:7317")
	if err != nil {
		t.Fatal(err)
	}
	if portOf(t, second.URL) != portOf(t, first.URL) {
		t.Fatalf("the machine moved from %q to %q", first.URL, second.URL)
	}
}

func TestAMachineWithoutAPortTakesTheFirstThatBinds(t *testing.T) {
	app := upstream(t)
	ports := freePorts(t, 2)
	busy, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(ports[0]))
	if err != nil {
		t.Fatal(err)
	}
	defer busy.Close()
	s := dashboardService(t, app.URL, ports, t.TempDir())
	defer s.Shutdown()
	d, err := s.Open(machineHere(t), "127.0.0.1", "http://127.0.0.1:7317")
	if err != nil {
		t.Fatal(err)
	}
	if portOf(t, d.URL) != ports[1] {
		t.Fatalf("a taken port was not stepped over: %q, ports %v", d.URL, ports)
	}
}

func TestAKeptPortThatCannotBeOpenedIsAnError(t *testing.T) {
	app := upstream(t)
	ports := freePorts(t, 2)
	s := dashboardService(t, app.URL, ports, t.TempDir())
	defer s.Shutdown()
	mc := machineHere(t)
	if _, err := s.Open(mc, "127.0.0.1", "http://127.0.0.1:7317"); err != nil {
		t.Fatal(err)
	}
	s.CloseMachine(mc.ID())
	taken, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(ports[0]))
	if err != nil {
		t.Fatal(err)
	}
	defer taken.Close()
	_, err = s.Open(mc, "127.0.0.1", "http://127.0.0.1:7317")
	if err == nil || !strings.Contains(err.Error(), "kept for") {
		t.Fatalf("a kept port was not an error: %v", err)
	}
}

func TestAnOpenBeforeTheDashboardRunsIsRefused(t *testing.T) {
	closed := freePorts(t, 1)
	s := &Service{Port: closed[0], Ports: freePorts(t, 1), PerHost: true, Allow: func(*http.Request) bool { return true }}
	if _, err := s.Open(machineHere(t), "127.0.0.1", "http://127.0.0.1:7317"); !errors.Is(err, ErrNotRunning) {
		t.Fatalf("an open before the start: %v", err)
	}
}

func TestASecondStartWhileOneRunsIsBusy(t *testing.T) {
	s := &Service{}
	if !s.take("local") {
		t.Fatal("the first start did not take the mark")
	}
	if _, err := s.Start(machineHere(t)); !errors.Is(err, ErrBusy) {
		t.Fatalf("a second start: %v", err)
	}
	s.release("local")
}

func TestTheListenerIsTheSinglePortAndTheReservedRangeIsNeverAPreview(t *testing.T) {
	ports := CockpitPorts()
	if len(ports) != 50 || ports[0] != 7330 || ports[len(ports)-1] != 7379 {
		t.Fatalf("cockpit ports %v", ports)
	}
	if !Reserved()[7330] || Reserved()[7321] || Reserved()[7380] {
		t.Fatalf("reserved %v", Reserved())
	}
}

func TestShutdownRefusesALaterOpen(t *testing.T) {
	app := upstream(t)
	s := dashboardService(t, app.URL, freePorts(t, 1), t.TempDir())
	s.Shutdown()
	if _, err := s.Open(machineHere(t), "127.0.0.1", "http://127.0.0.1:7317"); err == nil || !errors.Is(err, errClosed) {
		t.Fatalf("an open after shutdown: %v", err)
	}
}

func TestFrameAncestorsLeavesIpv6Out(t *testing.T) {
	d := &dashboard{}
	d.record("http://127.0.0.1:7330", "http://127.0.0.1:7317")
	d.record("http://[::1]:7330", "http://[::1]:7317")
	if got := d.frameAncestors(); got != "http://127.0.0.1:7317" {
		t.Fatalf("frame-ancestors %q", got)
	}
	empty := &dashboard{}
	if got := empty.frameAncestors(); got != "'none'" {
		t.Fatalf("a dashboard nobody opened allows %q", got)
	}
}

func portOf(t *testing.T, raw string) int {
	t.Helper()
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatalf("%q: %v", raw, err)
	}
	port, err := strconv.Atoi(u.Port())
	if err != nil {
		t.Fatalf("%q is no port", raw)
	}
	return port
}

// TestTheProbeDoesNotLeaveTheForwardedEndpoint: a dashboard (or whatever answers on its port) must not be able to
// point remuda's probe at anything else.
func TestTheProbeDoesNotLeaveTheForwardedEndpoint(t *testing.T) {
	reached := false
	elsewhere := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { reached = true }))
	defer elsewhere.Close()
	app := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, elsewhere.URL+"/api/health", http.StatusFound)
	}))
	defer app.Close()
	s := dashboardService(t, app.URL, nil, t.TempDir())
	if s.probe(machineHere(t)) {
		t.Fatal("a redirecting port counted as a running dashboard")
	}
	if reached {
		t.Fatal("the probe followed the redirect out of the machine")
	}
}

func TestTheCockpitRefusesAPortADashboardIsOpenedOn(t *testing.T) {
	for _, c := range []struct {
		addr string
		in   bool
	}{
		{"127.0.0.1:7317", false},
		{"0.0.0.0:7330", true},
		{"[::1]:7379", true},
		{"127.0.0.1:7380", false},
		{"nonsense", false},
	} {
		if got := CockpitPortInRange(c.addr); got != c.in {
			t.Errorf("%s: %v", c.addr, got)
		}
	}
}
