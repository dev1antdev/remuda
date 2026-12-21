package updates

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/coreapi/corefake"
	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/machines"
)

const (
	releaseAsset = "remuda-linux-amd64"
	releaseURL   = "https://github.com/dev1antdev/remuda/releases/download/v9.9.9/" + releaseAsset
	releaseSums  = "https://github.com/dev1antdev/remuda/releases/download/v9.9.9/checksums.txt"
	oldRemuda    = "#!/bin/sh\necho old\n"
)

// fakeCore is the fake new remuda binary: it says its version and, on `core install`, notes in $HOME/calls whether the
// old remuda was still in place then, and ends as exitCode says.
func fakeCore(exitCode int) string {
	return "#!/bin/sh\ncase \"$1\" in\n" +
		"-version) echo \"remuda v9.9.9\" ;;\n" +
		"core) if [ \"$2\" = install ]; then\n" +
		"  echo \"core install\" >> \"$HOME/calls\"\n" +
		"  if grep -q '^echo old' \"$HOME/.local/bin/remuda\" 2>/dev/null; then echo \"before-move\" >> \"$HOME/calls\"; else echo \"after-move\" >> \"$HOME/calls\"; fi\n" +
		fmt.Sprintf("  exit %d\n", exitCode) +
		"fi ;;\nesac\n"
}

// coreStandIns puts the stand-ins of a release or deploy in a home of the test's own: curl answers with the fake
// remuda and its checksum, launchctl and systemctl mark a restart, remuda is the old one; remuda-core is there only
// when the case says so.
func coreStandIns(t *testing.T, coreInstalled bool, exitCode int) (home, body string) {
	t.Helper()
	body = fakeCore(exitCode)
	scripts := map[string]string{
		"curl": `while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift 2 ;; *) url=$1; shift ;; esac; done
case "$url" in */checksums.txt) cp "$HOME/fake-sums" "$out" ;; *) cp "$HOME/fake-remuda" "$out" ;; esac`,
		"launchctl": `: > "$HOME/restarted"`,
		"systemctl": `: > "$HOME/restarted"`,
		"remuda":    `echo old`,
	}
	if coreInstalled {
		scripts["remuda-core"] = `:`
	}
	home = standIns(t, scripts)
	if err := os.WriteFile(filepath.Join(home, "fake-remuda"), []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte(body))
	if err := os.WriteFile(filepath.Join(home, "fake-sums"), []byte(hex.EncodeToString(sum[:])+"  "+releaseAsset+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	return home, body
}

// runOut runs command in the home's shell, the home's stand-ins first on PATH, and answers what it printed.
func runOut(home, command string) (string, error) {
	cmd := exec.Command("/bin/sh", "-c", command)
	cmd.Env = []string{"HOME=" + home, "PATH=" + filepath.Join(home, ".local", "bin") + ":/usr/bin:/bin"}
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func TestAReleaseUpdatesAnInstalledCoreBeforeTheMove(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs a POSIX shell")
	}
	home, body := coreStandIns(t, true, 0)
	out, err := runOut(home, ReleaseScript(releaseURL, releaseSums, releaseAsset, false))
	if err != nil {
		t.Fatalf("release with an installed core: %v\n%s", err, out)
	}
	if calls, _ := os.ReadFile(filepath.Join(home, "calls")); string(calls) != "core install\nbefore-move\n" {
		t.Errorf("the new binary's core install did not run before the move: %q", calls)
	}
	if got, _ := os.ReadFile(filepath.Join(home, ".local", "bin", "remuda")); string(got) != body {
		t.Errorf("remuda in place is %q, not the new one", got)
	}
	if _, err := os.Stat(filepath.Join(home, "restarted")); err != nil {
		t.Error("the service was not restarted")
	}
}

func TestAFailedCoreUpdateFailsTheReleaseAndReplacesNothing(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs a POSIX shell")
	}
	home, _ := coreStandIns(t, true, 1)
	out, err := runOut(home, ReleaseScript(releaseURL, releaseSums, releaseAsset, false))
	if err == nil {
		t.Fatalf("a failed core update counted as installed:\n%s", out)
	}
	if !strings.Contains(out, "!! remuda-core was not updated") {
		t.Errorf("the output does not say why remuda was not updated:\n%s", out)
	}
	if got, _ := os.ReadFile(filepath.Join(home, ".local", "bin", "remuda")); string(got) != oldRemuda {
		t.Errorf("the old remuda was replaced: %q", got)
	}
	if _, err := os.Stat(filepath.Join(home, "restarted")); !os.IsNotExist(err) {
		t.Error("the service was restarted after a failed core update")
	}
	if left, _ := filepath.Glob(filepath.Join(home, ".local", "bin", "remuda.new*")); len(left) != 0 {
		t.Errorf("the download stayed behind: %v", left)
	}
}

func TestAReleaseWithoutACoreRunsNoCoreInstall(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs a POSIX shell")
	}
	home, body := coreStandIns(t, false, 1) // would fail the job had it run
	out, err := runOut(home, ReleaseScript(releaseURL, releaseSums, releaseAsset, false))
	if err != nil {
		t.Fatalf("release without a core: %v\n%s", err, out)
	}
	if _, err := os.Stat(filepath.Join(home, "calls")); !os.IsNotExist(err) {
		t.Error("core install ran on a machine without a core")
	}
	if got, _ := os.ReadFile(filepath.Join(home, ".local", "bin", "remuda")); string(got) != body {
		t.Errorf("remuda in place is %q, not the new one", got)
	}
	if _, err := os.Stat(filepath.Join(home, "restarted")); err != nil {
		t.Error("the service was not restarted")
	}
}

func TestALocalReleaseWithAFailedCoreUpdateDoesNotRestart(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs a POSIX shell")
	}
	home, _ := coreStandIns(t, true, 1)
	out, err := runOut(home, ReleaseScript(releaseURL, releaseSums, releaseAsset, true))
	if err == nil {
		t.Fatalf("a failed core update counted as installed:\n%s", out)
	}
	if strings.Contains(out, "restarting remuda") {
		t.Errorf("the page's host announced a restart after a failed core update:\n%s", out)
	}
	if _, err := os.Stat(filepath.Join(home, "restarted")); !os.IsNotExist(err) {
		t.Error("the service was restarted after a failed core update")
	}
}

func TestDeployBringsAnInstalledCoreAlong(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs a POSIX shell")
	}
	home, body := coreStandIns(t, true, 0)
	if err := os.WriteFile(filepath.Join(home, ".local", "bin", "remuda.new"), []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	out, err := runOut(home, deployScript)
	if err != nil {
		t.Fatalf("deploy with an installed core: %v\n%s", err, out)
	}
	if calls, _ := os.ReadFile(filepath.Join(home, "calls")); string(calls) != "core install\nbefore-move\n" {
		t.Errorf("the copied binary's core install did not run before the move: %q", calls)
	}
	if got, _ := os.ReadFile(filepath.Join(home, ".local", "bin", "remuda")); string(got) != body {
		t.Errorf("remuda in place is %q, not the deployed one", got)
	}
	if _, err := os.Stat(filepath.Join(home, "restarted")); err != nil {
		t.Error("the service was not restarted")
	}
}

func TestAFailedCoreUpdateFailsTheDeployAndKeepsTheOldRemuda(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs a POSIX shell")
	}
	home, body := coreStandIns(t, true, 1)
	if err := os.WriteFile(filepath.Join(home, ".local", "bin", "remuda.new"), []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	out, err := runOut(home, deployScript)
	if err == nil {
		t.Fatalf("a failed core update counted as deployed:\n%s", out)
	}
	if !strings.Contains(out, "!! remuda-core was not updated") {
		t.Errorf("the output does not say why remuda was not deployed:\n%s", out)
	}
	if got, _ := os.ReadFile(filepath.Join(home, ".local", "bin", "remuda")); string(got) != oldRemuda {
		t.Errorf("the old remuda was replaced: %q", got)
	}
	if _, err := os.Stat(filepath.Join(home, "restarted")); !os.IsNotExist(err) {
		t.Error("the service was restarted after a failed core update")
	}
}

func TestADeployWithoutACoreRunsNoCoreInstall(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("needs a POSIX shell")
	}
	home, body := coreStandIns(t, false, 1) // would fail the job had it run
	if err := os.WriteFile(filepath.Join(home, ".local", "bin", "remuda.new"), []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	out, err := runOut(home, deployScript)
	if err != nil {
		t.Fatalf("deploy without a core: %v\n%s", err, out)
	}
	if _, err := os.Stat(filepath.Join(home, "calls")); !os.IsNotExist(err) {
		t.Error("core install ran on a machine without a core")
	}
	if got, _ := os.ReadFile(filepath.Join(home, ".local", "bin", "remuda")); string(got) != body {
		t.Errorf("remuda in place is %q, not the deployed one", got)
	}
	if _, err := os.Stat(filepath.Join(home, "restarted")); err != nil {
		t.Error("the service was not restarted")
	}
}

func TestTheDeployNoteNamesTheCore(t *testing.T) {
	s := &Service{Health: health.New("", corefake.Manager(t.TempDir()), "v9.9.9", false)}
	osName := "Linux 6.8"
	if runtime.GOOS == "darwin" {
		osName = "macOS 26.6"
	}
	mc := &machines.Machine{Cfg: machines.Config{ID: "box", Host: "box.remote"}}
	u, ok := s.deployPlan(mc, &health.Report{Remuda: "v9.9.0", OS: osName, Arch: runtime.GOARCH})
	if !ok {
		t.Fatal("no deploy offered for an older remote remuda")
	}
	if !strings.Contains(u.Note, "remuda-core") || !strings.Contains(u.Command, "core install") {
		t.Errorf("the deploy does not name the core it brings along:\n%s\n%s", u.Note, u.Command)
	}
}
