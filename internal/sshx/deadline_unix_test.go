//go:build unix

package sshx

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/script"
)

// haveTimeout skips a test where the machine has no POSIX timeout(1) to prove the deadline with.
func haveTimeout(t *testing.T) {
	t.Helper()
	if err := exec.Command("timeout", "-k", "5", "1", "true").Run(); err != nil {
		t.Skipf("no POSIX timeout on this machine: %v", err)
	}
}

// fakeSession stands in for ssh as a session that outlives the local client being killed: it runs the line as a child
// and waits, as OpenSSH's session does, so killing the local side leaves the script running there. The child stays in
// the foreground (a trailing ":" keeps the shell from exec'ing it): a background command would get /dev/null as stdin
// in dash, even with <&0.
func fakeSession(t *testing.T) {
	t.Helper()
	dir := t.TempDir()
	stub := "#!/bin/sh\ncase \"$*\" in *\" -G \"*) exit 1 ;; esac\nfor line; do :; done\nsh -c \"$line\"\n:\n"
	if err := os.WriteFile(filepath.Join(dir, "ssh"), []byte(stub), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
}

func alive(pid int) bool {
	err := syscall.Kill(pid, 0)
	return err == nil || errors.Is(err, syscall.EPERM)
}

func goneWithin(pid int, within time.Duration) bool {
	for until := time.Now().Add(within); time.Now().Before(until); time.Sleep(50 * time.Millisecond) {
		if !alive(pid) {
			return true
		}
	}
	return !alive(pid)
}

// stalledScript starts a child that would outlive any test and waits for it, its pid in pidFile.
func stalledScript(pidFile string) string {
	return `sleep 300 & echo $! > ` + script.Quote(pidFile) + "\nwait"
}

func readPid(t *testing.T, path string) int {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(data)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { syscall.Kill(pid, syscall.SIGKILL) })
	return pid
}

// TestARunThatOutlivesItsTimeoutEndsOnTheMachine: the local timeout keeps its error, and the script and its child on
// the machine end by their own deadline.
func TestARunThatOutlivesItsTimeoutEndsOnTheMachine(t *testing.T) {
	haveTimeout(t)
	fakeSession(t)
	pidFile := filepath.Join(t.TempDir(), "pid")
	c := &Conn{Host: "roofr.remote", ctl: filepath.Join(t.TempDir(), "ctl")}
	_, err := c.Run(stalledScript(pidFile), time.Second)
	if err == nil || !strings.Contains(err.Error(), "no answer within") || !strings.Contains(err.Error(), "(it may still run there)") {
		t.Fatalf("the local timeout: %v", err)
	}
	pid := readPid(t, pidFile)
	if !goneWithin(pid, 10*time.Second) {
		t.Fatalf("pid %d still runs after the machine's deadline", pid)
	}
}

// TestAStreamThatOutlivesItsTimeoutEndsOnTheMachine: the same for Stream.
func TestAStreamThatOutlivesItsTimeoutEndsOnTheMachine(t *testing.T) {
	haveTimeout(t)
	fakeSession(t)
	pidFile := filepath.Join(t.TempDir(), "pid")
	c := &Conn{Host: "roofr.remote", ctl: filepath.Join(t.TempDir(), "ctl")}
	err := c.Stream(stalledScript(pidFile), time.Second, func([]byte) {})
	if err == nil || !strings.Contains(err.Error(), "timed out after") {
		t.Fatalf("the local timeout: %v", err)
	}
	pid := readPid(t, pidFile)
	if !goneWithin(pid, 10*time.Second) {
		t.Fatalf("pid %d still runs after the machine's deadline", pid)
	}
}

// TestAMachineWithoutPOSTimeoutRunsTheScriptAsBefore: a timeout that answers as Windows' does fails the probe, and the
// script runs directly: no deadline, no error.
func TestAMachineWithoutPOSTimeoutRunsTheScriptAsBefore(t *testing.T) {
	fakeSession(t)
	dir := t.TempDir()
	stub := "#!/bin/sh\necho 'ERROR: Invalid syntax.' >&2\nexit 1\n"
	if err := os.WriteFile(filepath.Join(dir, "timeout"), []byte(stub), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	c := &Conn{Host: "roofr.remote", ctl: filepath.Join(t.TempDir(), "ctl")}
	if out, err := c.Run("echo ran", 10*time.Second); err != nil || string(out) != "ran\n" {
		t.Fatalf("the script: %q, %v", out, err)
	}
}

// TestABackgroundProcessOutlivesAScriptThatEndedInTime: a daemon a script starts with nohup and leaves is not the
// deadline's to end when the script itself was done before it.
func TestABackgroundProcessOutlivesAScriptThatEndedInTime(t *testing.T) {
	haveTimeout(t)
	fakeSession(t)
	pidFile := filepath.Join(t.TempDir(), "pid")
	kept := script.Quote(pidFile)
	script := "nohup sleep 300 </dev/null >/dev/null 2>&1 & echo $! > " + kept + "\n"
	c := &Conn{Host: "roofr.remote", ctl: filepath.Join(t.TempDir(), "ctl")}
	if out, err := c.Run(script, 3*time.Second); err != nil {
		t.Fatalf("the script: %q, %v", out, err)
	}
	pid := readPid(t, pidFile)
	time.Sleep((3 + deadlineMargin + killAfter + 1) * time.Second)
	if !alive(pid) {
		t.Fatalf("pid %d was ended with its script's deadline", pid)
	}
}

// TestADeadlineNeverSignalsADropbearConnection: Dropbear does not setsid a command, so the line shares the
// connection's process group; the deadline ends the script and the connection goes on to finish.
func TestADeadlineNeverSignalsADropbearConnection(t *testing.T) {
	haveTimeout(t)
	pidFile := filepath.Join(t.TempDir(), "pid")
	line, stdin := Remote(stalledScript(pidFile), time.Second)
	conn := exec.Command("sh", "-c", `sh -c "$1"; echo "alive $?"`, "sh", line)
	conn.Stdin = stdin
	conn.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	out, err := conn.CombinedOutput()
	if err != nil {
		t.Fatalf("the connection died with the script's deadline: %v (%s)", err, out)
	}
	if !strings.Contains(string(out), "alive") {
		t.Fatalf("the connection did not finish: %q", out)
	}
	pid := readPid(t, pidFile)
	if !goneWithin(pid, 10*time.Second) {
		t.Fatalf("pid %d still runs after the machine's deadline", pid)
	}
}

// TestADeadlineEndsAScriptOnAnOpenSSHSession: the line as the session leader, as OpenSSH's session child runs it.
func TestADeadlineEndsAScriptOnAnOpenSSHSession(t *testing.T) {
	haveTimeout(t)
	pidFile := filepath.Join(t.TempDir(), "pid")
	line, stdin := Remote(stalledScript(pidFile), time.Second)
	cmd := exec.Command("sh", "-c", line)
	cmd.Stdin = stdin
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	err := cmd.Run()
	var exit *exec.ExitError
	if !errors.As(err, &exit) || (exit.ExitCode() != 124 && exit.ExitCode() != 137) {
		t.Fatalf("the line's exit at its deadline: %v", err)
	}
	pid := readPid(t, pidFile)
	if !goneWithin(pid, 10*time.Second) {
		t.Fatalf("pid %d still runs after the machine's deadline", pid)
	}
}
