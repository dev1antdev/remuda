package script

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// windowsSh runs SkillsharePending on this machine's sh under a stand-in uname and cygpath first on PATH.
func windowsSh(t *testing.T, system string, env map[string]string) bool {
	return windowsShCygpath(t, system, env, `echo "$2"`)
}

// windowsShCygpath is windowsSh with a cygpath stand-in of its own.
func windowsShCygpath(t *testing.T, system string, env map[string]string, cygpath string) bool {
	t.Helper()
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("no sh")
	}
	tools := t.TempDir()
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(tools, name), []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	write("uname", `case "$1" in -m) echo x86_64 ;; *) echo `+system+` ;; esac`)
	write("cygpath", cygpath)
	// one entry per name as Windows keeps them: a test that set the other spelling first leaves none behind
	for _, name := range []string{"USERPROFILE", "PROFILE", "XDG_CONFIG_HOME", "Xdg_Config_Home", "APPDATA"} {
		t.Setenv(name, "")
	}
	for name, value := range env {
		t.Setenv(name, value)
	}
	t.Setenv("PATH", tools+":"+os.Getenv("PATH"))
	err := exec.Command("sh", "-c", SkillsharePending).Run()
	return err == nil
}

func TestSkillsharePendingOnlyOnWindows(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".config", "skillshare"), 0o755); err != nil {
		t.Fatal(err)
	}
	if windowsSh(t, "Linux", map[string]string{"USERPROFILE": home}) {
		t.Fatal("pending on Linux with an old folder")
	}
	if windowsSh(t, "Darwin", map[string]string{"USERPROFILE": home}) {
		t.Fatal("pending on Darwin with an old folder")
	}
	if windowsSh(t, "MINGW64_NT-10.0", map[string]string{"USERPROFILE": t.TempDir()}) {
		t.Fatal("pending without the old folder")
	}
	if !windowsSh(t, "MINGW64_NT-10.0", map[string]string{"USERPROFILE": home}) {
		t.Fatal("not pending with the old folder and USERPROFILE set")
	}
	if !windowsSh(t, "MINGW64_NT-10.0", map[string]string{"USERPROFILE": ""}) {
		t.Fatal("not pending with USERPROFILE missing")
	}
	if !windowsSh(t, "MINGW64_NT-10.0", map[string]string{"USERPROFILE": home, "XDG_CONFIG_HOME": filepath.Join(home, ".config")}) {
		t.Fatal("a /c/... XDG_CONFIG_HOME could reach skillshare unconverted: not pending")
	}
}

// TestSkillsharePendingSeesAFileAtTheOldPath: migrateDir renames whatever exists there, not only a folder — a
// core.symlinks=false placeholder is a plain file.
func TestSkillsharePendingSeesAFileAtTheOldPath(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".config"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".config", "skillshare"), []byte("C:\\Users\\me\\dotfiles\\skillshare\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if !windowsSh(t, "MINGW64_NT-10.0", map[string]string{"USERPROFILE": home}) {
		t.Fatal("a file at the old path was not pending")
	}
}

// TestSkillsharePendingReadsTheEnvironmentCaseInsensitively is the round-3 scenario: a native Windows program reads
// Xdg_Config_Home, Git Bash does not, and the destination it names does not exist yet.
func TestSkillsharePendingReadsTheEnvironmentCaseInsensitively(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".config", "skillshare"), 0o755); err != nil {
		t.Fatal(err)
	}
	appData := t.TempDir()
	if err := os.MkdirAll(filepath.Join(appData, "skillshare"), 0o755); err != nil {
		t.Fatal(err)
	}
	if !windowsSh(t, "MINGW64_NT-10.0", map[string]string{
		"USERPROFILE":     home,
		"APPDATA":         appData,
		"Xdg_Config_Home": filepath.Join(t.TempDir(), "absent"),
	}) {
		t.Fatal("not pending with a mixed-case Xdg_Config_Home naming an absent folder")
	}
	if !windowsSh(t, "MINGW64_NT-10.0", map[string]string{
		"USERPROFILE":     home,
		"Xdg_Config_Home": filepath.Join(home, ".config"),
	}) {
		t.Fatal("a mixed-case Xdg_Config_Home in Git Bash spelling named the old folder itself: not pending")
	}
	// the same path spelt as Windows spells it, which Git Bash leaves for skillshare as it is: nothing to move
	profile := filepath.Join(home, "profile")
	cygpath := `case "$2" in
'C:\me\.config') echo "$PROFILE/.config" ;;
'C:\me') echo "$PROFILE" ;;
*) echo "$2" ;;
esac`
	if err := os.MkdirAll(filepath.Join(profile, ".config", "skillshare"), 0o755); err != nil {
		t.Fatal(err)
	}
	if windowsShCygpath(t, "MINGW64_NT-10.0", map[string]string{
		"USERPROFILE":     `C:\me`,
		"Xdg_Config_Home": `C:\me\.config`,
		"PROFILE":         profile,
	}, cygpath) {
		t.Fatal("pending when the Windows-spelt XDG_CONFIG_HOME names the old folder itself")
	}
}
