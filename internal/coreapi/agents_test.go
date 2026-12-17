package coreapi

import (
	"slices"
	"strings"
	"testing"
)

func TestAnAgentIsKnownByItsProgramOrTheScriptAnInterpreterRuns(t *testing.T) {
	for argv, want := range map[string]string{
		"claude":                            "claude",
		`C:\Users\me\.local\bin\claude.exe`: "claude",
		"node --inspect /opt/lib/gemini":    "gemini",
		"python3 -u /home/me/kimi":          "kimi",
		"claude-code":                       "claude",
		"node /opt/lib/claude-code/cli.js":  "",
		"vim claude":                        "",
		"zsh":                               "",
	} {
		if got := AgentProgram(strings.Fields(argv)); got != want {
			t.Errorf("%q runs %q, want %q", argv, got, want)
		}
	}
}

func TestAnAgentsArgumentsAreTheWordsAfterItsProgram(t *testing.T) {
	for _, c := range []struct {
		argv []string
		want []string
	}{
		{[]string{"claude", "--model", "x"}, []string{"--model", "x"}},
		{[]string{"node", "/opt/bin/codex", "resume", "id", "-m", "m"}, []string{"resume", "id", "-m", "m"}},
		{[]string{`C:\Users\me\.local\bin\claude.exe`, "--model", "x"}, []string{"--model", "x"}},
		{[]string{"claude"}, []string{}},
		{[]string{"node", "cli.js"}, nil},
		{[]string{"bash", "-l"}, nil},
	} {
		got := AgentArgs(c.argv)
		if !slices.Equal(got, c.want) || (c.want != nil && got == nil) {
			t.Errorf("%q → %#v, want %#v", c.argv, got, c.want)
		}
	}
	argv := []string{"claude", "--model", "x"}
	got := AgentArgs(argv)
	got[0] = "changed"
	if argv[1] != "--model" {
		t.Error("AgentArgs shares its words with argv")
	}
}

func TestAnAgentKindStartsAsItsProgram(t *testing.T) {
	for kind, want := range map[string]string{"claude": "claude", "codex": "codex", "cursor": "cursor-agent", "qwen": "qwen"} {
		if got, ok := AgentCommand(kind); !ok || got != want {
			t.Errorf("%s starts as %q %v, want %q", kind, got, ok, want)
		}
	}
	if _, ok := AgentCommand("vim"); ok {
		t.Error("a program that is no agent")
	}
}
