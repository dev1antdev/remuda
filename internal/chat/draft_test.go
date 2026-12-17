package chat

import (
	"os"
	"strings"
	"testing"
)

// The fixtures are a real Claude Code's PaneScreen text, captured from a scratch workspace by a person typing: nothing
// typed after a finished turn, a word typed, two lines typed, and a permission question standing over the box.
func TestParseDraftReadsAClaudeCodeInputBox(t *testing.T) {
	cases := map[string]struct{ draft, ok bool }{
		"testdata/draft-none.txt":      {false, true},
		"testdata/draft-typed.txt":     {true, true},
		"testdata/draft-multiline.txt": {true, true},
		"testdata/draft-dialog.txt":    {false, false},
	}
	for path, want := range cases {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		draft, ok := ParseDraft(string(b))
		if draft != want.draft || ok != want.ok {
			t.Errorf("%s: draft %v, ok %v; want %v, %v", path, draft, ok, want.draft, want.ok)
		}
	}
}

func TestParseDraftOfAPlainScreenFailsSafe(t *testing.T) {
	rule := strings.Repeat("─", 40)
	none := "● Done.\n\n" + rule + "\n" + "❯ \x1b[2mTry \"refactor <filepath>\"\x1b[0m\n" + rule + "\n  ⏵⏵ accept edits on\n"
	if draft, ok := ParseDraft(none); !ok || draft {
		t.Fatalf("a faint placeholder is no draft: draft %v, ok %v", draft, ok)
	}
	// no colour at all: the placeholder reads as a draft (the safe side)
	if draft, ok := ParseDraft("● Done.\n\n" + rule + "\n❯ Try \"refactor <filepath>\"\n" + rule + "\n"); !ok || !draft {
		t.Fatalf("a screen with no colour: draft %v, ok %v", draft, ok)
	}
	// an ANSI 256- or true-colour parameter 2 is no faint (38;5;2, 38;2;1;2;3)
	coloured := "● Done.\n\n" + rule + "\n❯ \x1b[38;5;2mtyped\x1b[0m\n" + rule + "\n"
	if draft, ok := ParseDraft(coloured); !ok || !draft {
		t.Fatalf("a typed word in colour: draft %v, ok %v", draft, ok)
	}
	// no box, or no prompt row: not readable
	if _, ok := ParseDraft("plain shell\n$ "); ok {
		t.Fatal("a shell without a box read as one")
	}
	if _, ok := ParseDraft(rule + "\nsome words\n" + rule); ok {
		t.Fatal("a box without a prompt row read as one")
	}
	// a second row typed under the prompt row counts
	second := "● Done.\n\n" + rule + "\n❯ \x1b[2m\x1b[0m\n  \x1b[22msecond line\n" + rule + "\n"
	if draft, ok := ParseDraft(second); !ok || !draft {
		t.Fatalf("a typed second line: draft %v, ok %v", draft, ok)
	}
}
