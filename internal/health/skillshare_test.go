package health

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseReadsSkillshare(t *testing.T) {
	r := Parse("os=macOS 26\nskillshare=skillshare v0.37.1\nskillshare_via=local\n")
	if r.Skillshare != "0.37.1" || r.SkillshareVia != "local" || r.SkillshareMigrate {
		t.Fatalf("skillshare = %q, via %q, migrate %v", r.Skillshare, r.SkillshareVia, r.SkillshareMigrate)
	}
	r = Parse("os=macOS 26\nskillshare_via=brew\n")
	if r.Skillshare != "" || r.SkillshareVia != "brew" {
		t.Fatalf("a version read from nothing: %q, via %q", r.Skillshare, r.SkillshareVia)
	}
	r = Parse("os=Windows 11\nskillshare_via=local\nskillshare_migrate=1\n")
	if !r.SkillshareMigrate || r.Skillshare != "" {
		t.Fatalf("migrate = %v, skillshare = %q", r.SkillshareMigrate, r.Skillshare)
	}
}

// vitalsScript runs Script on this machine's sh in a bare temp HOME, with tools first on PATH and the rest of the
// environment of the test's own.
func vitalsScript(t *testing.T, home string, tools map[string]string, env map[string]string) string {
	t.Helper()
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("no sh")
	}
	bin := t.TempDir()
	for name, body := range tools {
		if err := os.WriteFile(filepath.Join(bin, name), []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	cmd := exec.Command("sh", "-c", Script())
	cmd.Env = []string{"HOME=" + home, "PATH=" + bin + ":/usr/bin:/bin", "LC_ALL=C"}
	for name, value := range env {
		cmd.Env = append(cmd.Env, name+"="+value)
	}
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	return string(out)
}

// skillshareStandIn is a skillshare that logs every call and answers --version.
func skillshareStandIn(t *testing.T, home, version string) string {
	t.Helper()
	log := filepath.Join(home, "calls.log")
	body := "#!/bin/sh\nprintf '%s\\n' \"$*\" >> " + log + "\ncase \"$1\" in --version) echo \"skillshare v" + version + "\" ;; esac\n"
	write := filepath.Join(home, ".local", "bin", "skillshare")
	if err := os.MkdirAll(filepath.Dir(write), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(write, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	return log
}

func TestVitalsReadSkillshareFromTheLocalInstall(t *testing.T) {
	home := t.TempDir()
	log := skillshareStandIn(t, home, "0.37.1")
	out := vitalsScript(t, home, nil, nil)
	r := Parse(out)
	if r.Skillshare != "0.37.1" || r.SkillshareVia != "local" || r.SkillshareMigrate {
		t.Fatalf("skillshare = %q, via %q, migrate %v:\n%s", r.Skillshare, r.SkillshareVia, r.SkillshareMigrate, out)
	}
	if got, _ := os.ReadFile(log); strings.TrimSpace(string(got)) != "--version" {
		t.Errorf("the probe ran %q, want only --version", got)
	}
}

func TestVitalsReadSkillshareInstalledAnotherWay(t *testing.T) {
	home := t.TempDir()
	real := filepath.Join(home, "real-skillshare")
	if err := os.WriteFile(real, []byte("#!/bin/sh\ncase \"$1\" in --version) echo 'skillshare v0.37.1' ;; esac\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(home, ".local", "bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(real, filepath.Join(home, ".local", "bin", "skillshare")); err != nil {
		t.Fatal(err)
	}
	r := Parse(vitalsScript(t, home, nil, nil))
	if r.SkillshareVia != "other" || r.Skillshare != "0.37.1" {
		t.Fatalf("via = %q, skillshare = %q", r.SkillshareVia, r.Skillshare)
	}
}

func TestVitalsLeaveSkillshareOutWithoutIt(t *testing.T) {
	out := vitalsScript(t, t.TempDir(), nil, nil)
	if strings.Contains(out, "skillshare") {
		t.Fatalf("a machine without skillshare reported it:\n%s", out)
	}
}

func TestVitalsDoNotRunSkillshareWhileAWindowsMigrationWaits(t *testing.T) {
	home := t.TempDir()
	log := skillshareStandIn(t, home, "0.37.1")
	profile := filepath.Join(home, "profile")
	if err := os.MkdirAll(filepath.Join(profile, ".config", "skillshare"), 0o755); err != nil {
		t.Fatal(err)
	}
	tools := map[string]string{
		"uname":   `case "$1" in -m) echo x86_64 ;; *) echo MINGW64_NT-10.0 ;; esac`,
		"cygpath": `echo "$2"`,
	}
	r := Parse(vitalsScript(t, home, tools, map[string]string{"USERPROFILE": profile}))
	if !r.SkillshareMigrate || r.Skillshare != "" || r.SkillshareVia != "local" {
		t.Fatalf("migrate %v, skillshare %q, via %q", r.SkillshareMigrate, r.Skillshare, r.SkillshareVia)
	}
	if got, _ := os.ReadFile(log); len(got) > 0 {
		t.Errorf("skillshare ran while a migration waits:\n%s", got)
	}
}
