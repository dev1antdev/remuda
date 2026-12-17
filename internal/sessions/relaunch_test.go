package sessions

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/secrets"
)

const testSecret = "sk-ant-api03-aB3xY9kQ2mN7pR4sT8vW1zC5dF6gHqW2eR5tY"

func TestTheTestSecretLooksLikeOne(t *testing.T) {
	if len(secrets.Scan("", testSecret)) == 0 {
		t.Fatal("the fixture secret is not one internal/secrets flags")
	}
}

func TestARelaunchCarriesTheFlagsWhoseValuesAreSafe(t *testing.T) {
	cases := []struct {
		name  string
		kind  string
		args  []string
		model string
		args2 []string
	}{
		{"claude model, mode and dirs", "claude",
			[]string{"--model", "sonnet", "--permission-mode", "plan", "--add-dir", "/w/a", "/w/b"},
			"sonnet", []string{"--permission-mode", "plan", "--add-dir", "/w/a", "/w/b"}},
		{"prompt first", "claude",
			[]string{"fix it", "--add-dir", "/w/a"}, "", []string{"--add-dir", "/w/a"}},
		{"equals forms", "claude",
			[]string{"--model=opus[1m]", "--permission-mode=plan"}, "opus[1m]", []string{"--permission-mode=plan"}},
		{"settings text file", "claude",
			[]string{"--settings", "/etc/claude/s.json"}, "", []string{"--settings", "/etc/claude/s.json"}},
		{"settings windows path", "claude",
			[]string{"--settings", `C:\cfg\s.json`}, "", []string{"--settings", `C:\cfg\s.json`}},
		{"settings deny", "claude",
			[]string{"--settings", denySettings}, "", []string{"--settings", denySettings}},
		{"tool rules", "claude",
			[]string{"--disallowedTools", "Bash(rm:*)", "--allowedTools", "Bash(git *) Edit", "--tools", "mcp__srv__tool"},
			"", []string{"--disallowedTools", "Bash(rm:*)", "--allowedTools", "Bash(git *) Edit", "--tools", "mcp__srv__tool"}},
		{"codex resume options", "codex",
			[]string{"resume", "s1", "-m", "gpt-6.1-sol", "-s", "workspace-write", "--last"},
			"gpt-6.1-sol", []string{"-s", "workspace-write"}},
		{"codex config", "codex",
			[]string{"-c", "model_reasoning_effort=high"}, "", []string{"-c", "model_reasoning_effort=high"}},
		{"silent session flags do not count", "claude",
			[]string{"--resume", "s1", "--dangerously-skip-permissions", "fix it"}, "", []string{"--dangerously-skip-permissions"}},
	}
	for _, c := range cases {
		l := Relaunch(c.kind, c.args)
		if l == nil {
			t.Fatalf("%s: nil launch", c.name)
		}
		if l.Model != c.model || !slices.Equal(l.Args, c.args2) || len(l.Dropped) != 0 {
			t.Errorf("%s: got model %q args %q dropped %q, want model %q args %q", c.name, l.Model, l.Args, l.Dropped, c.model, c.args2)
		}
	}
}

func TestSessionFlagsAreDroppedSilently(t *testing.T) {
	for _, c := range []struct {
		kind string
		args []string
	}{
		{"claude", []string{"--resume", "s1"}},
		{"claude", []string{"-r", "s1"}},
		{"claude", []string{"-c"}},
		{"claude", []string{"--continue"}},
		{"claude", []string{"--session-id", "u"}},
		{"claude", []string{"--fork-session"}},
		{"claude", []string{"--from-pr", "12"}},
		{"codex", []string{"--last"}},
		{"codex", []string{"--all"}},
		{"codex", []string{"--include-non-interactive"}},
	} {
		l := Relaunch(c.kind, c.args)
		if len(l.Dropped) != 0 || len(l.Args) != 0 || l.Model != "" {
			t.Errorf("%s %q: got model %q args %q dropped %q", c.kind, c.args, l.Model, l.Args, l.Dropped)
		}
	}
}

func TestUnsafeOrUnknownFlagsAreDroppedAndNamed(t *testing.T) {
	cases := []struct {
		kind string
		args []string
		want []string
	}{
		{"claude", []string{"--worktree", "feat"}, []string{"--worktree"}},
		{"claude", []string{"-w"}, []string{"-w"}},
		{"claude", []string{"-p"}, []string{"-p"}},
		{"claude", []string{"--print"}, []string{"--print"}},
		{"claude", []string{"--bg"}, []string{"--bg"}},
		{"claude", []string{"--cloud", "x"}, []string{"--cloud"}},
		{"codex", []string{"-i", "a.png"}, []string{"-i"}},
		{"codex", []string{"-C", "dir"}, []string{"-C"}},
		{"codex", []string{"--remote-auth-token-env", "T"}, []string{"--remote-auth-token-env"}},
		{"claude", []string{"--add-dir", `C:\%TEMP%\x`}, []string{"--add-dir"}},
		{"claude", []string{"--add-dir", "/tmp/a!b"}, []string{"--add-dir"}},
		{"claude", []string{"--add-dir", `C:\My Dir\`}, []string{"--add-dir"}},
		{"claude", []string{"--model", "-x"}, []string{"--model"}},
		{"claude", []string{"--allowedTools", `Bash(curl -H "X: y")`}, []string{"--allowedTools"}},
		{"claude", []string{"--disallowedTools", `Bash($(id))`}, []string{"--disallowedTools"}},
		{"claude", []string{"--settings", `./policy.json`}, []string{"--settings"}},
		{"claude", []string{"--add-dir", "../lib"}, []string{"--add-dir"}},
		{"codex", []string{"--add-dir", "lib"}, []string{"--add-dir"}},
		{"claude", []string{"--agent", "--dangerously-skip-permissions"}, []string{"--agent"}},
	}
	for _, c := range cases {
		l := Relaunch(c.kind, c.args)
		if !slices.Equal(l.Dropped, c.want) {
			t.Errorf("%s %q: dropped %q, want %q", c.kind, c.args, l.Dropped, c.want)
		}
		if len(l.Args) != 0 {
			t.Errorf("%s %q: carried args %q alongside drops", c.kind, c.args, l.Args)
		}
	}
}

func TestAValueIsNeverReadAsAFlag(t *testing.T) {
	// an unknown flag followed by a dash word stops the pass: nothing after it is read, carried or named
	l := Relaunch("claude", []string{"--append-system-prompt", "--dangerously-skip-permissions", "--model", "sonnet"})
	if want := []string{"--append-system-prompt", DroppedRest}; !slices.Equal(l.Dropped, want) || l.Model != "" || len(l.Args) != 0 {
		t.Errorf("got model %q args %q dropped %q, want dropped %q", l.Model, l.Args, l.Dropped, want)
	}
	for _, args := range [][]string{{"--debug", "--q7opaqueVALUE2k"}, {"--debug", "--", "--q7opaqueVALUE2k"}} {
		l := Relaunch("claude", args)
		if !slices.Equal(l.Dropped, []string{"--debug", DroppedRest}) {
			t.Errorf("%q: dropped %q", args, l.Dropped)
		}
		if raw, _ := json.Marshal(l); strings.Contains(string(raw), "q7opaqueVALUE2k") {
			t.Errorf("%q: the opaque word is in %s", args, raw)
		}
	}
	// a table flag with a required value eats a dash word; the schema refuses it
	if l := Relaunch("claude", []string{"--permission-mode", "--dangerously-skip-permissions"}); !slices.Equal(l.Dropped, []string{"--permission-mode"}) || len(l.Args) != 0 {
		t.Errorf("permission mode: dropped %q args %q", l.Dropped, l.Args)
	}
	if l := Relaunch("claude", []string{"--model", "--dangerously-skip-permissions"}); !slices.Equal(l.Dropped, []string{"--model"}) || l.Model != "" {
		t.Errorf("model: dropped %q model %q", l.Dropped, l.Model)
	}
	// a required session flag eats the dash word silently, and the pass continues
	if l := Relaunch("claude", []string{"--session-id", "--dangerously-skip-permissions", "--verbose"}); len(l.Dropped) != 0 || !slices.Equal(l.Args, []string{"--verbose"}) {
		t.Errorf("session-id: dropped %q args %q", l.Dropped, l.Args)
	}
	// an optional session value is not taken from a dash word
	if l := Relaunch("claude", []string{"-r", "--verbose"}); len(l.Dropped) != 0 || !slices.Equal(l.Args, []string{"--verbose"}) {
		t.Errorf("-r: dropped %q args %q", l.Dropped, l.Args)
	}
	// an unknown flag followed by a plain word passes on, and its name is still named
	if l := Relaunch("claude", []string{"--foo", "bar", "--verbose"}); !slices.Equal(l.Dropped, []string{"--foo"}) || len(l.Args) != 0 {
		t.Errorf("--foo: dropped %q args %q", l.Dropped, l.Args)
	}
	for _, c := range []struct {
		args []string
	}{
		{[]string{"--append-system-prompt", "--dangerously-skip-permissions", "--model", "sonnet"}},
		{[]string{"--permission-mode", "--dangerously-skip-permissions"}},
		{[]string{"--model", "--dangerously-skip-permissions"}},
	} {
		l := Relaunch("claude", c.args)
		args, err := StartArgs("claude", l.Start("s1"))
		if err != nil {
			t.Fatal(err)
		}
		if n := countWord(args, "--dangerously-skip-permissions"); n > 0 {
			t.Errorf("%q: StartArgs carries the bypass: %q", c.args, args)
		}
	}
}

func TestEverythingOrTheModelAlone(t *testing.T) {
	cases := []struct {
		args    []string
		model   string
		args2   []string
		dropped []string
	}{
		{
			[]string{"--dangerously-skip-permissions", "--disallowedTools", "Bash(echo $HOME)", "--model", "opus"},
			"opus", nil, []string{"--disallowedTools"},
		},
		{
			[]string{"--dangerously-skip-permissions", "--debug", "--disallowedTools", "Bash(rm:*)"},
			"", nil, []string{"--debug", DroppedRest},
		},
		{
			[]string{"--dangerously-skip-permissions", "--model", "opus"},
			"opus", []string{"--dangerously-skip-permissions"}, nil,
		},
		{
			[]string{"--resume", "s1", "--dangerously-skip-permissions", "fix it"},
			"", []string{"--dangerously-skip-permissions"}, nil,
		},
	}
	for _, c := range cases {
		l := Relaunch("claude", c.args)
		if l.Model != c.model || !slices.Equal(l.Args, c.args2) || !slices.Equal(l.Dropped, c.dropped) {
			t.Errorf("%q: got model %q args %q dropped %q", c.args, l.Model, l.Args, l.Dropped)
		}
	}
	// argparse-style: the flag whose value failed is named, and the others are not carried
	l := Relaunch("claude", []string{"--dangerously-skip-permissions", "--disallowedTools", "Bash(echo $HOME)", "--model", "opus"})
	if !l.LeftOut {
		t.Error("LeftOut is not set when carried flags were left out too")
	}
	if l2 := Relaunch("claude", []string{"--model", "sonnet", "--append-system-prompt", "x"}); l2.LeftOut {
		t.Error("LeftOut is set when no other flag was carried")
	}
}

func TestCredentialsAndOpaqueValuesAreNeverCarriedOrPersisted(t *testing.T) {
	cases := []struct {
		kind string
		args []string
		name string
	}{
		{"claude", []string{"--mcp-config", `{"mcpServers":{"x":{"command":"srv","args":["--token","q7opaqueVALUE2k"]}}}`}, "--mcp-config"},
		{"claude", []string{"--settings", `{"env":{"X":"q7opaqueVALUE2k"}}`}, "--settings"},
		{"claude", []string{"--agents", ` {"a":{"prompt":"key q7opaqueVALUE2k"}}`}, "--agents"},
		{"claude", []string{"--settings", "\n{\"x\":\"q7opaqueVALUE2k\"}"}, "--settings"},
		{"claude", []string{"--append-system-prompt", "the password is q7opaqueVALUE2k"}, "--append-system-prompt"},
		{"claude", []string{"--model", testSecret}, "--model"},
		{"codex", []string{"-c", "mcp_servers.x.env.TOKEN=q7opaque"}, "-c"},
		{"codex", []string{"-c", "foo.bar=q7opaque"}, "-c"},
		{"codex", []string{"-c", "api_key=q7opaque"}, "-c"},
		{"claude", []string{"-kq7opaqueVALUE2k"}, "-k"},
	}
	for _, c := range cases {
		l := Relaunch(c.kind, c.args)
		if !slices.Equal(l.Dropped, []string{c.name}) {
			t.Errorf("%s %q: dropped %q, want %q", c.kind, c.args, l.Dropped, c.name)
		}
		raw, _ := json.Marshal(l)
		for _, secret := range []string{"q7opaque", "q7opaqueVALUE2k", testSecret} {
			if strings.Contains(string(raw), secret) {
				t.Errorf("%s %q: the value %q is in %s", c.kind, c.args, secret, raw)
			}
		}
	}
}

func TestRelaunchOnlyKnowsAgentsWithATable(t *testing.T) {
	if l := Relaunch("gemini", []string{"--model", "x"}); l != nil {
		t.Errorf("gemini → %+v", l)
	}
	var l *Launch
	if s := l.Start("s"); s.Resume != "s" || s.Model != "" || len(s.Args) != 0 {
		t.Errorf("nil launch starts %+v", s)
	}
}

func TestModelOK(t *testing.T) {
	for _, bad := range []string{"", "-x", "a b", "a%b", "a!b", testSecret} {
		if ModelOK(bad) {
			t.Errorf("ModelOK(%q) = true", bad)
		}
	}
	for _, good := range []string{"opus[1m]", "claude-opus-5-5", "us.anthropic.claude-x@2025"} {
		if !ModelOK(good) {
			t.Errorf("ModelOK(%q) = false", good)
		}
	}
}

// A carried Args is never a strict subset of the table flags argv held: either every flag of the argv that is not a
// session flag is carried, or none is.
func TestACarriedArgsIsNeverAPartialSet(t *testing.T) {
	flags := []string{"--dangerously-skip-permissions", "--permission-mode", "--add-dir", "--verbose", "--debug", "--resume", "--append-system-prompt", "fix it"}
	values := map[string]string{"--permission-mode": "plan", "--add-dir": "/w/a"}
	table := launchTables["claude"]
	var walk func(prefix []string, depth int)
	walk = func(prefix []string, depth int) {
		l := Relaunch("claude", prefix)
		wantTable := 0
		for _, w := range prefix {
			if _, ok := table[w]; ok {
				wantTable++
			}
		}
		if len(l.Dropped) > 0 {
			if l.Args != nil {
				t.Fatalf("%q: dropped %q but carried args %q", prefix, l.Dropped, l.Args)
			}
		} else {
			carried := 0
			for _, w := range l.Args {
				if !strings.HasPrefix(w, "-") {
					continue
				}
				if _, ok := table[w]; !ok {
					t.Fatalf("%q: carried %q, which is no table flag", prefix, w)
				}
				carried++
			}
			if carried != wantTable {
				t.Fatalf("%q: carried %d of %d table flags with nothing dropped: %q", prefix, carried, wantTable, l.Args)
			}
		}
		if depth == 0 {
			return
		}
		for _, f := range flags {
			next := append(append([]string{}, prefix...), f)
			if v, ok := values[f]; ok {
				next = append(next, v)
			}
			walk(next, depth-1)
		}
	}
	walk(nil, 3)
}

func countWord(words []string, w string) int {
	n := 0
	for _, x := range words {
		if x == w {
			n++
		}
	}
	return n
}
