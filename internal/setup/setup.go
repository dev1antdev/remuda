// Package setup is `remuda setup`, `remuda uninstall`, `remuda code` and `remuda core`:
// embedded POSIX scripts run here or over ssh, so the binary alone is
// enough and nothing needs a checkout.
package setup

import (
	"bytes"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/dev1antdev/remuda/internal/proc"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/sshx"
)

//go:embed scripts/install-service.sh
var serviceScript string

// installScript is the installer people pipe to sh; here it puts the binary on a remote that has none.
//
//go:embed scripts/install.sh
var installScript string

//go:embed scripts/uninstall.sh
var uninstallScript string

//go:embed scripts/install-code.sh
var codeScript string

//go:embed scripts/install-mcp.sh
var mcpScript string

//go:embed scripts/install-core.sh
var coreScript string

//go:embed scripts/install-skillshare.sh
var skillshareScript string

// CoreInstaller is remuda-core's installer as this binary carries it: what `remuda core [-host H] install` runs, and
// the Updates row on a machine over its SSH connection.
func CoreInstaller() string { return coreScript }

// SkillshareInstaller is install-skillshare.sh with the shell function ss_pending, the Windows migration guard
// (script.SkillsharePending) it starts with, and what the Updates row runs over the machine's shell.
func SkillshareInstaller() string {
	return "ss_pending() { " + script.SkillsharePending + "; }\n" + skillshareScript
}

// CodeVersion is the code-server release install-code.sh installs and the Updates row offers; the script's default must match.
const CodeVersion = "4.140.0"

// CoreVersion is the remuda-core release install-core.sh installs and the Updates row offers; the script's default must match.
const CoreVersion = "0.4.1"

// SkillshareVersion is the skillshare release install-skillshare.sh installs and the Updates row offers; the script's default must match.
const SkillshareVersion = "0.37.1"

// Options is what the scripts are told.
type Options struct {
	Host      string // "" is this machine; else an ssh destination
	Tailscale bool
	TSName    string
	AuthKey   string
	Addr      string
	NoService bool   // remuda-core alone: no remuda service
	Server    bool   // the service serves the page only: no remuda-core there, the flag -server in its unit
	Version   string // this build's: a remote without remuda gets the same release when it is one
}

// Run does the setup, writing what happens to out.
func Run(o Options, out io.Writer) error {
	env := []string{}
	if o.Addr != "" {
		env = append(env, "REMUDA_ADDR="+o.Addr)
	}
	if o.Tailscale {
		env = append(env, "REMUDA_TAILSCALE=1")
		if o.TSName != "" {
			env = append(env, "REMUDA_TAILSCALE_HOSTNAME="+o.TSName)
		}
		if o.AuthKey != "" {
			env = append(env, "TS_AUTHKEY="+o.AuthKey)
		}
	}
	if o.Server && o.NoService {
		return fmt.Errorf("setup: -server is a service that serves the page; -no-service would leave nothing to set up")
	}
	windows := false
	if o.Host != "" {
		system, err := remoteSystem(o.Host)
		if err != nil {
			return fmt.Errorf("setup: %w", err)
		}
		windows = system == "windows"
	}
	if windows && o.Server {
		return fmt.Errorf("setup: %s is Windows, where remuda does not serve the page; a cockpit runs on a Mac or Linux", o.Host)
	}
	if o.Server {
		env = append(env, "REMUDA_SERVER=1")
		fmt.Fprintf(out, "— no remuda-core%s: a server serves the page only, the agents run on its machines\n", where(o.Host))
	} else {
		fmt.Fprintf(out, "— remuda-core%s\n", where(o.Host))
		// the runtime is what the cockpit is for: a host without it, or a Windows PC with no service either, is not set up
		if err := Core(o.Host, "install", out); err != nil {
			return fmt.Errorf("remuda-core: %w", err)
		}
	}
	if o.NoService {
		return nil
	}
	if o.Host == "" {
		if err := installSelf(out); err != nil {
			return fmt.Errorf("install remuda: %w", err)
		}
	} else {
		fmt.Fprintf(out, "— remuda%s\n", where(o.Host))
		if err := run(o.Host, installEnv(o.Version), installScript, nil, out); err != nil {
			return fmt.Errorf("install remuda there: %w (for a machine of this one's OS and CPU, \"Deploy this remuda there\" in the page's Updates copies this binary over ssh instead)", err)
		}
	}
	if windows {
		fmt.Fprintf(out, "— no service on %s: remuda.exe there is the helper this cockpit reaches over ssh\n", o.Host)
		return nil
	}
	fmt.Fprintf(out, "— the remuda service%s\n", where(o.Host))
	if err := run(o.Host, env, serviceScript, []string{"install"}, out); err != nil {
		return fmt.Errorf("service: %w", err)
	}
	return nil
}

var releaseTag = regexp.MustCompile(`^v\d+\.\d+\.\d+$`)

// installEnv tells the installer to fetch the binary alone, only when none is there,
// and this build's own release when it is one (a build between tags gets the newest).
func installEnv(version string) []string {
	env := []string{"REMUDA_INSTALL_ONLY=1", "REMUDA_INSTALL_MISSING=1"}
	if releaseTag.MatchString(version) {
		env = append(env, "REMUDA_INSTALL_VERSION="+version)
	}
	if v := os.Getenv("REMUDA_INSTALL_BASE"); v != "" {
		env = append(env, "REMUDA_INSTALL_BASE="+v)
	}
	return env
}

// Removal is `remuda uninstall`: remuda itself always, and what the person named besides.
type Removal struct {
	Host  string // "" is this machine; else an ssh destination
	Data  bool   // the state dir: token, tasks, schedules, push keys
	Code  bool   // code-server, with the editor's settings and extensions
	Core  bool   // remuda-core: its core and every terminal in it, the binary, its folders
	Herdr bool   // herdr: its hooks, its server and the agents in it, the binary
}

func (r Removal) env() []string {
	env := []string{}
	for k, on := range map[string]bool{"REMUDA_RM_DATA": r.Data, "REMUDA_RM_CODE": r.Code, "REMUDA_RM_CORE": r.Core, "REMUDA_RM_HERDR": r.Herdr} {
		if on {
			env = append(env, k+"=1")
		}
	}
	return env
}

// nothingToRemove is the plan's exit status when it found nothing that would go.
const nothingToRemove = 10

// Plan prints what Remove would take and what it would leave, and whether there is anything to remove.
func (r Removal) Plan(out io.Writer) (bool, error) {
	err := run(r.Host, r.env(), uninstallScript, []string{"plan"}, out)
	var exit *exec.ExitError
	if errors.As(err, &exit) && exit.ExitCode() == nothingToRemove {
		return false, nil
	}
	return err == nil, err
}

// Remove does what Plan said, the local script in a session of its own: typed into
// a herdr pane, -herdr stops that pane's server and herdr ends the pane's process group.
func (r Removal) Remove(out io.Writer) error {
	cmd := command(r.Host, r.env(), uninstallScript, []string{"run"}, out)
	if r.Host == "" {
		proc.Detach(cmd)
	}
	return cmd.Run()
}

// Code runs code-server's installer (install, uninstall or status) here or on a host.
func Code(host, action string, port int, out io.Writer) error {
	env := []string{}
	if port > 0 {
		env = append(env, "CODE_PORT="+strconv.Itoa(port))
	}
	return run(host, env, codeScript, []string{action}, out)
}

// Core runs remuda-core's installer (install or status) here or on a host.
func Core(host, action string, out io.Writer) error {
	return run(host, nil, coreScript, []string{action}, out)
}

// MCP registers `remuda mcp` with every coding agent on the machine (install), says which have it (status) or takes it out (uninstall), here or on a host.
func MCP(host, action string, out io.Writer) error {
	return run(host, nil, mcpScript, []string{action}, out)
}

// statuslineScript runs the machine's own remuda for the status line wrapper; one too old to have it says so.
const statuslineScript = `r="$HOME/.local/bin/remuda"; [ -x "$r" ] || r="$r.exe"
if ! "$r" statusline status >/dev/null 2>&1; then echo "the remuda on this machine is older than the status line wrapper: update it first"; exit 1; fi
exec "$r" statusline "$1"`

// Statusline runs `remuda statusline install|status|uninstall` on host, with that machine's own remuda.
func Statusline(host, action string, out io.Writer) error {
	return run(host, nil, statuslineScript, []string{action}, out)
}

// remoteSystem asks the host over ssh which system it runs: darwin, linux or windows (Git Bash says MINGW64_NT-…). A
// Windows machine whose ssh runs commands in cmd.exe or PowerShell answers that uname "is not recognized": it is told
// the one line that makes Git Bash its ssh shell.
func remoteSystem(host string) (string, error) {
	out, err := exec.Command("ssh", "-o", "BatchMode=yes", host, "uname -s").CombinedOutput()
	answer := strings.TrimSpace(string(out))
	if strings.Contains(answer, "is not recognized as") {
		return "", fmt.Errorf("%s is Windows and its ssh runs commands in cmd.exe or PowerShell; remuda needs Git Bash there. Install Git for Windows, then in an administrator PowerShell on %s run: %s", host, host, script.WindowsDefaultShell)
	}
	if err != nil {
		return "", fmt.Errorf("ssh %s: %v %s", host, err, answer)
	}
	switch {
	case strings.HasPrefix(answer, "MINGW"), strings.HasPrefix(answer, "MSYS"), strings.HasPrefix(answer, "CYGWIN"):
		return "windows", nil
	case answer == "Darwin":
		return "darwin", nil
	}
	return strings.ToLower(answer), nil
}

func where(host string) string {
	if host == "" {
		return " on this machine"
	}
	return " on " + host
}

// installSelf puts this binary at ~/.local/bin/remuda when what is there is missing or different.
func installSelf(out io.Writer) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	dst := filepath.Join(home, ".local", "bin", "remuda")
	if same, _ := sameFile(exe, dst); same {
		return nil
	}
	data, err := os.ReadFile(exe)
	if err != nil {
		return err
	}
	if have, err := os.ReadFile(dst); err == nil && bytes.Equal(have, data) {
		return nil
	}
	fmt.Fprintf(out, "— remuda → %s\n", dst)
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(dst+".new", data, 0o755); err != nil {
		return err
	}
	return os.Rename(dst+".new", dst) // a running old one keeps its inode
}

func sameFile(a, b string) (bool, error) {
	sa, err := os.Stat(a)
	if err != nil {
		return false, err
	}
	sb, err := os.Stat(b)
	if err != nil {
		return false, err
	}
	return os.SameFile(sa, sb), nil
}

// run hands a script to `sh -c` here, or to the host over ssh on the session's stdin as every other script goes
// (`sshx.Remote`): the loader reads the script whole before anything runs, so an installer's own prompt cannot eat it.
func run(host string, env []string, script string, args []string, out io.Writer) error {
	// a command line has a limit per argument on Linux (128 KB), and the uninstaller with its checksums is close: past
	// this, the script goes in a file of its own, read by the shell as a script
	if host == "" && len(script) > 64<<10 {
		f, err := os.CreateTemp("", "remuda-script-*.sh")
		if err != nil {
			return err
		}
		defer os.Remove(f.Name())
		if _, err := f.WriteString(script); err != nil {
			f.Close()
			return err
		}
		if err := f.Close(); err != nil {
			return err
		}
		cmd := exec.Command("sh", append([]string{f.Name()}, args...)...)
		cmd.Env = append(os.Environ(), env...)
		cmd.Stdout, cmd.Stderr = out, out
		return cmd.Run()
	}
	return command(host, env, script, args, out).Run()
}

// command is run's process, not started yet.
func command(host string, env []string, body string, args []string, out io.Writer) *exec.Cmd {
	// a secret never goes on a command line (ps shows it, on both ends): the
	// Tailscale auth key travels on stdin, the one line the script reads first
	var input io.Reader
	kept := make([]string, 0, len(env))
	for _, kv := range env {
		if v, ok := strings.CutPrefix(kv, "TS_AUTHKEY="); ok && v != "" {
			body = "IFS= read -r TS_AUTHKEY; export TS_AUTHKEY; " + body
			input = strings.NewReader(v + "\n")
			continue
		}
		kept = append(kept, kv)
	}
	env = kept
	var cmd *exec.Cmd
	if host == "" {
		cmd = exec.Command("sh", append([]string{"-c", body, "sh"}, args...)...)
		cmd.Env = append(os.Environ(), env...)
		cmd.Stdin = input
	} else {
		// the environment and the arguments go inside the script: the line sshd hands the login shell is read as it
		// is written, whatever shell that is
		if len(env) > 0 || len(args) > 0 {
			var prefix strings.Builder
			for _, kv := range env {
				if k, v, ok := strings.Cut(kv, "="); ok {
					prefix.WriteString("export " + k + "=" + script.Quote(v) + "\n")
				}
			}
			if len(args) > 0 {
				prefix.WriteString("set --")
				for _, a := range args {
					prefix.WriteString(" " + script.Quote(a))
				}
				prefix.WriteString("\n")
			}
			body = prefix.String() + body
		}
		// the body always travels on the session's stdin, never as the command line: a 16 KB uninstall.sh is past what
		// Dropbear takes there even quoted, and the loader line itself is a few bytes
		if input == nil {
			input = strings.NewReader("")
		}
		line, stdin := sshx.RemoteWithInput(body, input, 0)
		cmd = exec.Command("ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", "-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=4", host, line)
		cmd.Stdin = stdin
	}
	cmd.Stdout, cmd.Stderr = out, out
	return cmd
}
