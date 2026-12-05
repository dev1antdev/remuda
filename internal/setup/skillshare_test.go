package setup

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestSkillshareVersionMatchesTheScript(t *testing.T) {
	if !strings.Contains(skillshareScript, `SKILLSHARE_VERSION:-`+SkillshareVersion+`}`) || !strings.Contains(skillshareScript, `[ "$VERSION" = "`+SkillshareVersion+`" ]`) {
		t.Fatalf("install-skillshare.sh does not default to skillshare %s, or pins its sums to another version", SkillshareVersion)
	}
}

// skillshareRelease is a release archive holding a skillshare at version that logs every call, with the HOME it ran in,
// and answers --version.
func skillshareRelease(t *testing.T, binary, version string) []byte {
	t.Helper()
	script := "#!/bin/sh\nprintf 'home=%s args=%s\\n' \"$HOME\" \"$*\" >> \"${SH_LOG:-/dev/null}\"\ncase \"$1\" in --version) echo \"skillshare v" + version + "\" ;; esac\n"
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for name, body := range map[string]string{binary: script, "LICENSE": "MIT"} {
		mode := int64(0o644)
		if name == binary {
			mode = 0o755
		}
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: mode, Size: int64(len(body)), Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		tw.Write([]byte(body))
	}
	tw.Close()
	gz.Close()
	return buf.Bytes()
}

// skillshareHome is a home on a machine that says it is system/arch through a uname stand-in, with stand-ins for curl,
// cygpath and Windows' own tar.exe first on PATH; nothing reaches GitHub. USERPROFILE is a bare profile folder, so no
// Windows migration is pending unless a test makes one.
func skillshareHome(t *testing.T, system, arch string, archive []byte) (string, func() string) {
	t.Helper()
	dir := home(t)
	bin := filepath.Join(dir, ".local", "bin")
	tools := filepath.Join(dir, "tools")
	write(t, filepath.Join(dir, "fixture"), string(archive), 0o644)
	for name, body := range map[string]string{
		"uname":   `case "$1" in -m) echo ` + arch + ` ;; *) echo ` + system + ` ;; esac`,
		"curl":    `while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; esac; shift; done; cp "$HOME/fixture" "$out"`,
		"cygpath": `echo "$2"`,
	} {
		write(t, filepath.Join(tools, name), "#!/bin/sh\necho \""+name+" $*\" >> \"$HOME/calls.log\"\n"+body+"\n", 0o755)
	}
	win := filepath.Join(dir, "Windows")
	write(t, filepath.Join(win, "System32", "tar.exe"), "#!/bin/sh\necho \"tar.exe $*\" >> \"$HOME/calls.log\"\nexec tar -xzf \"$2\" -C \"$4\"\n", 0o755)
	t.Setenv("SYSTEMROOT", win)
	t.Setenv("PATH", tools+":"+bin+":/usr/bin:/bin")
	t.Setenv("SKILLSHARE_SHA256", sumOf(string(archive)))
	profile := filepath.Join(dir, "profile")
	if err := os.MkdirAll(profile, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("USERPROFILE", profile)
	t.Setenv("SH_LOG", filepath.Join(dir, "sk.log"))
	return dir, func() string {
		b, _ := os.ReadFile(filepath.Join(dir, "calls.log"))
		return string(b)
	}
}

// installedSkillshare puts a skillshare at version in place, logging every call.
func installedSkillshare(t *testing.T, dir, name, version string) {
	t.Helper()
	write(t, filepath.Join(dir, ".local", "bin", name), "#!/bin/sh\nprintf 'home=%s args=%s\\n' \"$HOME\" \"$*\" >> \"${SH_LOG:-/dev/null}\"\ncase \"$1\" in --version) echo \"skillshare v"+version+"\" ;; esac\n", 0o755)
}

func installSkillshare(t *testing.T) (string, error) {
	t.Helper()
	out, err := exec.Command("sh", "-c", SkillshareInstaller()).CombinedOutput()
	return string(out), err
}

func skillshareLeftovers(t *testing.T, dir string) []string {
	t.Helper()
	left, _ := filepath.Glob(filepath.Join(dir, ".local", "skillshare.*"))
	return left
}

func TestSkillshareInstallsTheCheckedReleaseOnLinux(t *testing.T) {
	dir, calls := skillshareHome(t, "Linux", "x86_64", skillshareRelease(t, "skillshare", SkillshareVersion))
	out, err := installSkillshare(t)
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	target := filepath.Join(dir, ".local", "bin", "skillshare")
	log := calls()
	if !strings.Contains(log, "curl -fsSL -o") || !strings.Contains(log, "/releases/download/v"+SkillshareVersion+"/skillshare_"+SkillshareVersion+"_linux_amd64.tar.gz") {
		t.Errorf("the pinned release was not the one fetched:\n%s", log)
	}
	if left := skillshareLeftovers(t, dir); len(left) > 0 {
		t.Errorf("the download was left behind: %v", left)
	}
	if !strings.Contains(out, "checksum ok") || !strings.Contains(out, "skillshare "+SkillshareVersion+" installed") {
		t.Errorf("the installer did not say what it checked and installed:\n%s", out)
	}
	// the fresh binary's own check ran in a temp HOME, and nothing but --version was called
	ran, _ := os.ReadFile(filepath.Join(dir, "sk.log"))
	lines := strings.Split(strings.TrimSpace(string(ran)), "\n")
	if len(lines) != 2 {
		t.Fatalf("the binary was run %d times:\n%s", len(lines), ran)
	}
	for _, line := range lines {
		if !strings.HasSuffix(line, "args=--version") {
			t.Errorf("a subcommand other than --version ran: %s", line)
		}
	}
	if !strings.Contains(lines[0], "home="+filepath.Join(dir, ".local", "skillshare.")) {
		t.Errorf("the fresh binary's check did not run in a temp HOME: %s", lines[0])
	}
	if got, _ := exec.Command(target, "--version").Output(); strings.TrimSpace(string(got)) != "skillshare v"+SkillshareVersion {
		t.Fatalf("skillshare is not in place (%q):\n%s", got, out)
	}
}

func TestSkillshareRefusesADownloadThePinDoesNotVouchFor(t *testing.T) {
	dir, _ := skillshareHome(t, "Linux", "aarch64", skillshareRelease(t, "skillshare", SkillshareVersion))
	t.Setenv("SKILLSHARE_SHA256", sumOf("something else"))
	out, err := installSkillshare(t)
	if err == nil || !strings.Contains(out, "checksum mismatch") {
		t.Fatalf("a wrong checksum went through (err=%v):\n%s", err, out)
	}
	if exists(filepath.Join(dir, ".local", "bin", "skillshare")) {
		t.Error("an unchecked skillshare was installed")
	}
	if left := skillshareLeftovers(t, dir); len(left) > 0 {
		t.Errorf("the download was left behind: %v", left)
	}
}

func TestSkillshareLeavesOneAsNewOrNewer(t *testing.T) {
	for _, version := range []string{SkillshareVersion, "9.9.9"} {
		dir, _ := skillshareHome(t, "Linux", "x86_64", skillshareRelease(t, "skillshare", SkillshareVersion))
		installedSkillshare(t, dir, "skillshare", version)
		out, err := installSkillshare(t)
		if err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
		if !strings.Contains(out, "skillshare "+version+" already at") || strings.Contains(out, "downloading") {
			t.Errorf("%s was not left as it is:\n%s", version, out)
		}
	}
}

func TestSkillshareUpdatesAnOlderOne(t *testing.T) {
	dir, _ := skillshareHome(t, "Linux", "x86_64", skillshareRelease(t, "skillshare", SkillshareVersion))
	installedSkillshare(t, dir, "skillshare", "0.30.0")
	out, err := installSkillshare(t)
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	if !strings.Contains(out, "skillshare updated from 0.30.0 to "+SkillshareVersion) {
		t.Errorf("the update was not said:\n%s", out)
	}
	if got, _ := exec.Command(filepath.Join(dir, ".local", "bin", "skillshare"), "--version").Output(); strings.TrimSpace(string(got)) != "skillshare v"+SkillshareVersion {
		t.Errorf("the older one is still there: %q", got)
	}
}

func TestSkillshareOnWindowsGoesBesideRemuda(t *testing.T) {
	dir, calls := skillshareHome(t, "MINGW64_NT-10.0", "x86_64", skillshareRelease(t, "skillshare.exe", SkillshareVersion))
	out, err := installSkillshare(t)
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	target := filepath.Join(dir, ".local", "bin", "skillshare.exe")
	if got, _ := exec.Command(target, "--version").Output(); strings.TrimSpace(string(got)) != "skillshare v"+SkillshareVersion {
		t.Fatalf("skillshare.exe is not in place (%q):\n%s", got, out)
	}
	if !strings.Contains(calls(), "tar.exe") {
		t.Errorf("Windows' own tar did not open the zip:\n%s", calls())
	}
}

func TestSkillshareOnWindowsAcceptsItsOwnPathWithoutTheExe(t *testing.T) {
	// Git Bash may print a Windows program without .exe: ~/.local/bin/skillshare for skillshare.exe
	dir, _ := skillshareHome(t, "MINGW64_NT-10.0", "x86_64", skillshareRelease(t, "skillshare.exe", SkillshareVersion))
	installedSkillshare(t, dir, "skillshare.exe", "0.30.0")
	if err := os.Symlink("skillshare.exe", filepath.Join(dir, ".local", "bin", "skillshare")); err != nil {
		t.Fatal(err)
	}
	out, err := installSkillshare(t)
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	if !strings.Contains(out, "updated from 0.30.0") {
		t.Errorf("its own install was refused:\n%s", out)
	}
}

func TestSkillshareRefusesAPendingWindowsMigration(t *testing.T) {
	dir, _ := skillshareHome(t, "MINGW64_NT-10.0", "x86_64", skillshareRelease(t, "skillshare.exe", SkillshareVersion))
	profile := filepath.Join(dir, "profile")
	if err := os.MkdirAll(filepath.Join(profile, ".config", "skillshare"), 0o755); err != nil {
		t.Fatal(err)
	}
	installedSkillshare(t, dir, "skillshare.exe", "0.30.0")
	out, err := installSkillshare(t)
	if err == nil || !strings.Contains(out, "old ~/.config/skillshare") {
		t.Fatalf("a pending migration went through (err=%v):\n%s", err, out)
	}
	if log, _ := os.ReadFile(filepath.Join(dir, "sk.log")); len(log) > 0 {
		t.Errorf("the installed binary ran:\n%s", log)
	}
}

func TestSkillshareRefusesAnInstallOfItsOwn(t *testing.T) {
	dir, _ := skillshareHome(t, "Linux", "x86_64", skillshareRelease(t, "skillshare", SkillshareVersion))
	// another copy first on PATH: the tools folder goes before ~/.local/bin
	write(t, filepath.Join(dir, "tools", "skillshare"), "#!/bin/sh\necho 'skillshare v0.10.0'\n", 0o755)
	out, err := installSkillshare(t)
	if err == nil || !strings.Contains(out, "another way") {
		t.Fatalf("another install was not refused (err=%v):\n%s", err, out)
	}
	if exists(filepath.Join(dir, ".local", "bin", "skillshare")) {
		t.Error("an install was written beside another")
	}
}

func TestSkillshareRefusesASymlinkedTarget(t *testing.T) {
	dir, _ := skillshareHome(t, "Linux", "x86_64", skillshareRelease(t, "skillshare", SkillshareVersion))
	if err := os.MkdirAll(filepath.Join(dir, ".local", "bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	real := filepath.Join(dir, "real")
	write(t, real, "#!/bin/sh\nexit 0\n", 0o755)
	if err := os.Symlink(real, filepath.Join(dir, ".local", "bin", "skillshare")); err != nil {
		t.Fatal(err)
	}
	out, err := installSkillshare(t)
	if err == nil || !strings.Contains(out, "another way") {
		t.Fatalf("a symlinked target was not refused (err=%v):\n%s", err, out)
	}
}

func TestSkillshareHasNoBuildForFreeBSD(t *testing.T) {
	skillshareHome(t, "FreeBSD", "amd64", skillshareRelease(t, "skillshare", SkillshareVersion))
	out, err := installSkillshare(t)
	if err == nil || !strings.Contains(out, "has no build") {
		t.Fatalf("FreeBSD went through (err=%v):\n%s", err, out)
	}
}
