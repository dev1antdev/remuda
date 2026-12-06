package drift

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/script"
)

func TestParseSkillshareReadsWhatItKnows(t *testing.T) {
	out := strings.Join([]string{
		"skillshare" + script.US + "projects" + script.US + `{"projects":[{"root":"~/work/shop","path":"/home/someone/work/shop"},{"root":"~/work/api","path":"/home/someone/work/api"}]}`,
		"skillshare" + script.US + "mcp" + script.US + `{"revision":"r1","changes":[{"name":"notes","root":"","action":"add"},{"name":"notes","root":"/home/someone/work/shop","action":"add"},{"name":"remuda","root":"","action":"unchanged"},{"name":"gone","root":"","action":"remove"},{"name":"toggle","root":"","switch":true,"action":"add"}]}`,
		"skillshare" + script.US + "source" + script.US + "/home/someone/.config/skillshare/skills",
		"repo" + script.US + "/home/someone/.config/skillshare/skills" + script.US + "github.com/me/skills" + script.US + "root" + script.US + "main" + script.US + "origin/main" + script.US + "1" + script.US + "0" + script.US + "1733000000",
		"file" + script.US + "/home/someone/.config/skillshare/skills" + script.US + "CLAUDE.md" + script.US + "abc" + script.US + "1733000000",
		"skillshare" + script.US + "head" + script.US + "0123456789ab",
	}, "\n")
	s := ParseSkillshare(out)
	if s == nil {
		t.Fatal("nothing read")
	}
	if s.Projects == nil || *s.Projects != 2 {
		t.Fatalf("projects = %v", s.Projects)
	}
	if strings.Join(s.MCP, ",") != "notes,remuda" {
		t.Fatalf("mcp = %v", s.MCP)
	}
	if s.Source == nil || s.Source.Behind != 1 || s.Source.Upstream != "origin/main" || s.Source.Origin != "github.com/me/skills" {
		t.Fatalf("source = %+v", s.Source)
	}
	if s.Head != "0123456789ab" {
		t.Fatalf("head = %q", s.Head)
	}
}

// TestParseSkillshareReadsThePinnedBinarysAnswer reads the fixtures recorded from skillshare v0.37.1 in a throwaway
// home (the plan's M1), so a change in its JSON shows here before it shows as empty cells on the page.
func TestParseSkillshareReadsThePinnedBinarysAnswer(t *testing.T) {
	projects, err := os.ReadFile(filepath.Join("testdata", "skillshare-projects.json"))
	if err != nil {
		t.Fatal(err)
	}
	mcpJSON, err := os.ReadFile(filepath.Join("testdata", "skillshare-mcp.json"))
	if err != nil {
		t.Fatal(err)
	}
	out := "skillshare" + script.US + "projects" + script.US + strings.TrimSpace(string(projects)) + "\n" +
		"skillshare" + script.US + "mcp" + script.US + strings.TrimSpace(string(mcpJSON))
	s := ParseSkillshare(out)
	if s == nil || s.Projects == nil || *s.Projects != 0 || strings.Join(s.MCP, ",") != "notes" {
		t.Fatalf("the pinned binary's answer read as %+v", s)
	}
}

func TestParseSkillshareLeavesUnreadPartsOut(t *testing.T) {
	if s := ParseSkillshare(""); s != nil {
		t.Fatalf("an empty answer read %+v", s)
	}
	// a part that does not parse is unread, not a zero
	s := ParseSkillshare("skillshare" + script.US + "projects" + script.US + "not json\nskillshare" + script.US + "mcp" + script.US + "{}")
	if s == nil || s.Projects != nil || s.MCP == nil || len(s.MCP) != 0 {
		t.Fatalf("garbage read as %+v", s)
	}
}

// shEnv is a bare environment: a HOME, the test's PATH behind a tools folder of stand-ins, and the rest named.
func shEnv(home, tools string, env map[string]string) []string {
	path := "/usr/bin:/bin"
	if tools != "" {
		path = tools + ":" + path
	}
	out := []string{"HOME=" + home, "PATH=" + path, "LC_ALL=C"}
	for k, v := range env {
		out = append(out, k+"="+v)
	}
	return out
}

// runText runs a shell text with this environment.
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

// located prints ss_conf and ss_top as locate sees them.
func located(t *testing.T, env []string) (conf, top string) {
	t.Helper()
	text := script.PATH + "\n" + script.ReadGitAll + checkoutFuncs() + script.SkillshareLocate + `
locate
printf 'conf=%s\ntop=%s\n' "$ss_conf" "$ss_top"
`
	out, err := runText(t, text, env)
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	for _, line := range strings.Split(out, "\n") {
		switch {
		case strings.HasPrefix(line, "conf="):
			conf = strings.TrimPrefix(line, "conf=")
		case strings.HasPrefix(line, "top="):
			top = strings.TrimPrefix(line, "top=")
		}
	}
	return conf, top
}

func git(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = []string{"HOME=" + dir, "PATH=/usr/bin:/bin", "GIT_CONFIG_NOSYSTEM=1", "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@example.com", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@example.com"}
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, out)
	}
}

// repoAt makes dir a repository with one commit.
func repoAt(t *testing.T, dir string) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	git(t, dir, "init", "-q", "-b", "main")
	if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("one\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git(t, dir, "add", "-A")
	git(t, dir, "commit", "-q", "-m", "one")
}

// realPath is a folder with its links resolved, as pwd -P gives it.
func realPath(t *testing.T, path string) string {
	t.Helper()
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		t.Fatal(err)
	}
	return real
}

func configAt(t *testing.T, home, body string) string {
	t.Helper()
	dir := filepath.Join(home, ".config", "skillshare")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "config.yaml")
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestLocateFindsTheSourcesOwnRepository(t *testing.T) {
	home := t.TempDir()
	source := filepath.Join(home, ".config", "skillshare", "skills")
	repoAt(t, source)
	conf := configAt(t, home, "source: ~/.config/skillshare/skills\n")
	gotConf, top := located(t, shEnv(home, "", nil))
	if gotConf != conf || top != realPath(t, source) {
		t.Fatalf("conf = %q, top = %q", gotConf, top)
	}
}

func TestLocateReadsTheRootScope(t *testing.T) {
	home := t.TempDir()
	base := filepath.Join(home, ".config", "skillshare")
	repoAt(t, base)
	configAt(t, home, "git_root: root\n")
	if _, top := located(t, shEnv(home, "", nil)); top != realPath(t, base) {
		t.Fatalf("top = %q, want the config folder %q", top, base)
	}
}

func TestLocateLetsSourcesSkillsWin(t *testing.T) {
	home := t.TempDir()
	other := filepath.Join(home, "elsewhere")
	repoAt(t, other)
	configAt(t, home, "source: ~/.config/skillshare/skills\nsources:\n  skills: "+other+"\n")
	if _, top := located(t, shEnv(home, "", nil)); top != realPath(t, other) {
		t.Fatalf("top = %q, want %q", top, other)
	}
}

func TestLocateLeavesASourceInsideAnotherRepository(t *testing.T) {
	home := t.TempDir()
	repoAt(t, home)
	configAt(t, home, "source: ~/.config/skillshare/skills\n")
	if _, top := located(t, shEnv(home, "", nil)); top != "" {
		t.Fatalf("a folder inside the home repository counted: %q", top)
	}
}

func TestLocateRefusesWhatItCannotRead(t *testing.T) {
	for name, body := range map[string]string{
		"a quoted key":          `"source": ~/.config/skillshare/skills` + "\n",
		"an anchor":             "base: &b ~/.config/skillshare\nsource: ~/.config/skillshare/skills\n",
		"a merge key":           "<<: *base\nsource: ~/.config/skillshare/skills\n",
		"a double-quoted value": "source: \"~/.config/skillshare/skills\"\n",
	} {
		home := t.TempDir()
		repoAt(t, filepath.Join(home, ".config", "skillshare", "skills"))
		configAt(t, home, body)
		if _, top := located(t, shEnv(home, "", nil)); top != "" {
			t.Errorf("%s was read: %q", name, top)
		}
	}
}

func TestLocateLeavesSkillshareConfigAlone(t *testing.T) {
	home := t.TempDir()
	repoAt(t, filepath.Join(home, ".config", "skillshare", "skills"))
	conf := configAt(t, home, "source: ~/.config/skillshare/skills\n")
	gotConf, top := located(t, shEnv(home, "", map[string]string{"SKILLSHARE_CONFIG": conf}))
	if gotConf != conf || top != "" {
		t.Fatalf("conf = %q, top = %q", gotConf, top)
	}
}

func TestLocateFollowsXdgConfigHome(t *testing.T) {
	home := t.TempDir()
	xdg := filepath.Join(home, "xdg")
	repoAt(t, filepath.Join(xdg, "skillshare", "skills"))
	if err := os.MkdirAll(filepath.Join(xdg, "skillshare"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(xdg, "skillshare", "config.yaml"), []byte("source: "+filepath.Join(xdg, "skillshare", "skills")+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	conf, top := located(t, shEnv(home, "", map[string]string{"XDG_CONFIG_HOME": xdg}))
	if conf != filepath.Join(xdg, "skillshare", "config.yaml") || top != realPath(t, filepath.Join(xdg, "skillshare", "skills")) {
		t.Fatalf("conf = %q, top = %q", conf, top)
	}
}

func TestLocateOnWindows(t *testing.T) {
	home := t.TempDir()
	tools := t.TempDir()
	writeTool := func(name, body string) {
		if err := os.WriteFile(filepath.Join(tools, name), []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	writeTool("uname", `case "$1" in -m) echo x86_64 ;; *) echo MINGW64_NT-10.0 ;; esac`)
	writeTool("cygpath", `echo "$2"`)
	appData := filepath.Join(home, "AppData", "Roaming")
	if err := os.MkdirAll(filepath.Join(appData, "skillshare"), 0o755); err != nil {
		t.Fatal(err)
	}
	conf := filepath.Join(appData, "skillshare", "config.yaml")
	if err := os.WriteFile(conf, []byte("source: /c/work/skills\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	gotConf, top := located(t, shEnv(home, tools, map[string]string{"APPDATA": appData}))
	if gotConf != conf || top != "" {
		t.Fatalf("conf = %q, top = %q", gotConf, top)
	}
}

// skillshareStandIn is a skillshare that logs every call and answers the two reads with fixtures, refusing any other
// subcommand: the reads must be exactly project list --json and mcp list -g --json.
func skillshareStandIn(t *testing.T, home string) string {
	t.Helper()
	log := filepath.Join(home, "skillshare-calls.log")
	if err := os.WriteFile(filepath.Join(home, "projects.json"), []byte(`{"projects":[{"path":"/home/someone/work/shop"}]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, "mcp.json"), []byte(`{"revision":"r1","changes":[{"name":"notes","root":"","action":"add"},{"name":"remuda","root":"","action":"unchanged"}]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	body := "#!/bin/sh\nprintf '%s\\n' \"$*\" >> " + log + "\ncase \"$*\" in\n\"project list --json\") cat \"$HOME/projects.json\" ;;\n\"mcp list -g --json\") cat \"$HOME/mcp.json\" ;;\n*) echo \"unexpected skillshare $*\" >&2; exit 1 ;;\nesac\n"
	if err := os.MkdirAll(filepath.Join(home, ".local", "bin"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".local", "bin", "skillshare"), []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	return log
}

func TestSkillshareScriptReadsTheSourceAndTheTwoCommands(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("no git")
	}
	home := t.TempDir()
	source := filepath.Join(home, ".config", "skillshare", "skills")
	repoAt(t, source)
	// a clean filter on a tracked file: `git status` or `git diff` would run it and write, as Git LFS's does
	filter := filepath.Join(home, "clean-filter")
	if err := os.WriteFile(filter, []byte("#!/bin/sh\necho ran >> \"$HOME/filter-ran\"\ncat\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	git(t, source, "config", "filter.demo.clean", filter)
	git(t, source, "config", "filter.demo.smudge", "cat")
	if err := os.WriteFile(filepath.Join(source, ".gitattributes"), []byte("SKILL.md filter=demo\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git(t, source, "add", ".gitattributes")
	git(t, source, "commit", "-q", "-m", "attrs")
	remote := filepath.Join(home, "origin.git")
	git(t, home, "init", "-q", "--bare", remote)
	git(t, source, "remote", "add", "origin", remote)
	git(t, source, "push", "-q", "-u", "origin", "main")
	// one more commit upstream
	other := filepath.Join(home, "other")
	git(t, home, "clone", "-q", "-b", "main", remote, other)
	if err := os.WriteFile(filepath.Join(other, "SKILL.md"), []byte("two\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	git(t, other, "add", "-A")
	git(t, other, "commit", "-q", "-m", "two")
	git(t, other, "push", "-q")
	git(t, source, "fetch", "-q")
	// a same-size edit of the tracked file, whose stat now differs, and an untracked one
	if err := os.WriteFile(filepath.Join(source, "SKILL.md"), []byte("two\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(source, "draft.md"), []byte("uncommitted\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	configAt(t, home, "source: ~/.config/skillshare/skills\n")

	index := filepath.Join(source, ".git", "index")
	before := indexSum(t, index)
	log := skillshareStandIn(t, home)
	out, err := runText(t, SkillshareScript(), shEnv(home, "", nil))
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	s := ParseSkillshare(out)
	if s == nil {
		t.Fatalf("nothing read:\n%s", out)
	}
	if s.Projects == nil || *s.Projects != 1 {
		t.Fatalf("projects = %v", s.Projects)
	}
	if strings.Join(s.MCP, ",") != "notes,remuda" {
		t.Fatalf("mcp = %v", s.MCP)
	}
	if s.Source == nil || s.Source.Behind != 1 || s.Source.Upstream != "origin/main" {
		t.Fatalf("source = %+v", s.Source)
	}
	if len(s.Head) != 12 {
		t.Fatalf("head = %q", s.Head)
	}
	if got := indexSum(t, index); got != before {
		t.Error("the read wrote the source's index")
	}
	if existsFile(filepath.Join(home, "filter-ran")) {
		t.Error("the read ran the tracked file's clean filter, which writes")
	}
	if got, _ := os.ReadFile(log); strings.TrimSpace(string(got)) != "project list --json\nmcp list -g --json" {
		t.Errorf("skillshare ran %q", got)
	}
}

func existsFile(path string) bool {
	_, err := os.Lstat(path)
	return err == nil
}

func indexSum(t *testing.T, path string) string {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func TestSkillshareScriptWithoutSkillshare(t *testing.T) {
	home := t.TempDir()
	configAt(t, home, "source: ~/.config/skillshare/skills\n")
	out, err := runText(t, SkillshareScript(), shEnv(home, "", nil))
	if err != nil || strings.TrimSpace(out) != "" {
		t.Fatalf("a machine without skillshare answered %q (%v)", out, err)
	}
}

func TestSkillshareScriptDoesNotRunSkillshareWhileAWindowsMigrationWaits(t *testing.T) {
	home := t.TempDir()
	log := skillshareStandIn(t, home)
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
	out, err := runText(t, SkillshareScript(), shEnv(home, tools, map[string]string{"USERPROFILE": profile}))
	if err != nil || strings.TrimSpace(out) != "" {
		t.Fatalf("a pending migration answered %q (%v)", out, err)
	}
	if got, _ := os.ReadFile(log); len(got) > 0 {
		t.Errorf("skillshare ran while a migration waits:\n%s", got)
	}
}
