// Package script builds the POSIX scripts remuda runs on a machine, here or
// over ssh: the quoting, the preludes every script shares, the stat that
// works on both a Mac and Linux, and the separators an answer is split by.
package script

import (
	"strings"

	"github.com/dev1antdev/remuda/internal/rpath"
)

// Quote wraps s as one word for a POSIX shell.
func Quote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// PATH comes first in every script that calls a tool: a non-interactive shell over ssh starts without the package
// managers' bin dirs, or Kimi Code's own. On a Windows machine, in Git Bash's spelling of the profile's folders, herdr's
// stable alias (the release on the account's PATH is the one the ssh connection began with, an update moves it) and
// npm's global bin; elsewhere those two are folders that are not there.
const PATH = `PATH="$HOME/.local/bin:$HOME/.kimi-code/bin:/opt/homebrew/bin:/usr/local/bin:$HOME/AppData/Local/Programs/Herdr/bin:$PATH:$HOME/AppData/Roaming/npm"; export PATH`

// CwdOf defines the shell function `cwd_of PID`, which sets $cwd to the folder that process stands in, whole (a line
// break at its end too), or to nothing: /proc's link on Linux, else lsof's in a UTF-8 locale (in C's it writes a byte
// past ASCII as \xNN) with its escapes (\\, \t, \n) read back by printf.
const CwdOf = `cwd_of() {
  if [ -d "/proc/$1" ]; then
    cwd=$(readlink "/proc/$1/cwd" 2>/dev/null; printf x)
    cwd=${cwd%x}
    cwd=${cwd%'
'}
  else
    cwd=$(printf '%bx' "$(LC_ALL=en_US.UTF-8 lsof -a -nP -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -n 1)")
    cwd=${cwd%x}
  fi
}
`

// InDir enters the folder, or ends the script quietly: a folder that is gone answers nothing, not an error.
func InDir(dir string) string {
	return "cd " + Quote(dir) + " 2>/dev/null || exit 0; "
}

// InRepo is InDir with the repository's root in $root; a folder outside git answers nothing.
func InRepo(dir string) string {
	return InDir(dir) + "root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0; "
}

// Stat prints the file's fields in the GNU form, falling back to BSD stat.
// file is a shell word already: a quoted path, or a variable in double quotes.
func Stat(file, gnuFormat, bsdFormat string) string {
	return "stat -c " + Quote(gnuFormat) + " " + file + " 2>/dev/null || stat -f " + Quote(bsdFormat) + " " + file
}

// ReadGit is git for a read of a checkout, which an agent may be committing in at that moment: no optional lock and no
// refresh of a touched file's stat by diff, so the index is never written and git add never meets an index.lock of ours,
// and no fsmonitor hook of the person's runs. A touched file then counts in `diff --name-only`; `--numstat` leaves it out.
const ReadGit = `git --no-optional-locks -c core.fsmonitor=false -c diff.autoRefreshIndex=false`

// ReadGitAll makes every later `git` of a script ReadGit, for a script that reads through many of them.
const ReadGitAll = `git() { command ` + ReadGit + ` "$@"; }` + "\n"

// PatchForm is git's patch in one shape whatever the person's or the repository's settings make of it, for whatever
// reads its lines: no colour, no external driver or textconv, a moved submodule as a plain hunk, paths under a/ and b/.
const PatchForm = `--no-color --no-ext-diff --no-textconv --submodule=short --src-prefix=a/ --dst-prefix=b/`

// Health asks the remuda at url how it is, past ~/.curlrc and any proxy, every door being on the loopback; a live one's
// answer holds "ok":true. url is a shell word already, without its path.
func Health(url string) string {
	return "curl -q -s -m 2 --noproxy 127.0.0.1 " + url + "/api/health 2>/dev/null"
}

// WindowsDefaultShell is the one line, in an administrator PowerShell on a Windows PC, that makes Git Bash the shell its
// OpenSSH server runs a command in, so every script here runs there as it does on a Mac or Linux.
const WindowsDefaultShell = `New-ItemProperty -Path "HKLM:\SOFTWARE\OpenSSH" -Name DefaultShell -Value "C:\Program Files\Git\bin\bash.exe" -PropertyType String -Force`

// StateDir sets the shell variable to the dir remuda keeps on the machine, as state.Dir reckons it there: under
// Application Support on a Mac, %APPDATA%\remuda on Windows (in Git Bash's spelling), $XDG_CONFIG_HOME/remuda elsewhere.
func StateDir(variable string) string {
	return `case "$(uname -s)" in
  Darwin) ` + variable + `="$HOME/Library/Application Support/remuda" ;;
  MINGW*|MSYS*|CYGWIN*) ` + variable + `="$(cygpath -u "$APPDATA")/remuda" ;;
  *) ` + variable + `="${XDG_CONFIG_HOME:-$HOME/.config}/remuda" ;;
esac`
}

// Remuda is the quoted path of a machine's own remuda, and the guard that it is this very version:
// an older one would not know a subcommand, or would start a server instead.
// A Windows machine's home (C:\Users\me) makes it ~/.local/bin/remuda.exe, as Git Bash there reads it.
func Remuda(home, version string) (bin, guard string) {
	bin = Quote(RemudaPath(home))
	guard = "[ -x " + bin + " ] && [ \"$(" + bin + " -version 2>/dev/null)\" = " + Quote("remuda "+version) + " ]"
	return bin, guard
}

// CoreBin sets the shell variable to remuda-core's binary where `remuda core install` puts it, "" when it is not there:
// ~/.local/bin/remuda-core, or remuda-core.exe on Windows, counted only with the ConPTY it ships beside it.
func CoreBin(variable string) string {
	return variable + `="$HOME/.local/bin/remuda-core"; [ -x "$` + variable + `" ] || { ` + variable + `="$` + variable + `.exe"; [ -x "$` + variable + `" ] && [ -f "$HOME/.local/bin/conpty/conpty.dll" ] && [ -f "$HOME/.local/bin/conpty/x64/OpenConsole.exe" ] || ` + variable + `=; }`
}

// SkillsharePending is a shell test that succeeds on a Windows machine where skillshare's old ~/.config/skillshare
// path is still there — a folder, a file, or a symlink to either, as migrateDir renames whatever os.Stat finds — which
// its next run might move and follow with a rewrite of its config: then no automatic read runs it there. It errs
// toward "pending": skillshare, a native Windows program, reads the environment case-insensitively while Git Bash does
// not, and joins XDG_CONFIG_HOME as it gets it, so the guard does not predict skillshare's destination. The only skip
// is proof that the old path is the one skillshare's BaseDir() names: XDG_CONFIG_HOME is %USERPROFILE%\.config, spelt
// as a Windows path so Git Bash did not convert it (a /c/... value may reach skillshare as-is and be read from the
// current drive's root), and then there is nothing to move. It is a subshell, so it may exit early wherever it runs.
const SkillsharePending = `(
  case "$(uname -s 2>/dev/null)" in MINGW*|MSYS*|CYGWIN*) ;; *) exit 1 ;; esac
  ssp_up=$(env 2>/dev/null | awk -F= 'tolower($1)=="userprofile" { sub(/^[^=]*=/, ""); if ($0 != "") { print; exit } }')
  [ -n "$ssp_up" ] || exit 0
  ssp_up=$(cd "$(cygpath -u "$ssp_up" 2>/dev/null)" 2>/dev/null && pwd -P) || exit 0
  [ -e "$ssp_up/.config/skillshare" ] || exit 1
  ssp_xdg=$(env 2>/dev/null | awk -F= 'tolower($1)=="xdg_config_home" { sub(/^[^=]*=/, ""); if ($0 != "") { print; exit } }')
  case "$ssp_xdg" in
  [A-Za-z]:[\\/]*)
    ssp_x=$(cd "$(cygpath -u "$ssp_xdg" 2>/dev/null)" 2>/dev/null && pwd -P) || exit 0
    [ "$ssp_x" = "$ssp_up/.config" ] && exit 1
    ;;
  esac
  exit 0
)`

// HerdrBin sets the shell variable to herdr's binary on the machine, "" when none is found: on PATH, else where its
// installers put it.
func HerdrBin(variable string) string {
	return variable + `=$(command -v herdr 2>/dev/null) || for p in "$HOME/.local/bin/herdr" /opt/homebrew/bin/herdr /usr/local/bin/herdr /usr/bin/herdr; do [ -x "$p" ] && { ` + variable + `=$p; break; }; done`
}

// RemudaPath is where remuda lives on a machine with this home: ~/.local/bin/remuda, or remuda.exe there on Windows,
// spelled with forward slashes (C:/Users/me/.local/bin/remuda.exe), which Git Bash and Windows both read.
func RemudaPath(home string) string {
	style := rpath.For(home)
	if style.Windows {
		return style.Slash(style.Join(home, ".local", "bin", "remuda.exe"))
	}
	return home + "/.local/bin/remuda"
}

// The separators a script's answer is cut by, bytes no path or line of text holds.
// A script prints them as octal escapes: printf '\036\n' ends a section.
const (
	FS  = "\x1c" // between files, whose names may hold any of the others or a line break
	GS  = "\x1d" // between records
	RS  = "\x1e" // between sections
	US  = "\x1f" // between fields
	NUL = "\x00" // between fields of an answer whose fields may hold any byte at all, a line break too
)

// Sections splits an answer at the lines holding RS alone.
func Sections(out string) []string {
	return strings.Split(out, RS+"\n")
}

// Lines is the non-empty lines of a section.
func Lines(section string) []string {
	var out []string
	for _, line := range strings.Split(section, "\n") {
		if line != "" {
			out = append(out, line)
		}
	}
	return out
}

// Fields splits a line at US.
func Fields(line string) []string {
	return strings.Split(line, US)
}

// MainFolder prints, run inside a checkout, the repository's main folder: for a linked worktree the parent of the
// common git dir it shares with its repository, else the checkout's own top folder.
const MainFolder = `gd=$(cd "$(git rev-parse --git-dir 2>/dev/null)" 2>/dev/null && pwd -P); ` +
	`common=$(cd "$(git rev-parse --git-common-dir 2>/dev/null)" 2>/dev/null && pwd -P); ` +
	`if [ -n "$gd" ] && [ "$gd" = "$common" ]; then (cd "./$(git rev-parse --show-cdup 2>/dev/null)" 2>/dev/null && pwd); ` +
	`elif [ -n "$common" ]; then (cd "$common/.." 2>/dev/null && pwd); fi`
