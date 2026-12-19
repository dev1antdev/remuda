package sshx

import (
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/script"
)

// TestADeadlineIsTimeoutBehindAProbe: a deadline puts the loader program under timeout(1) after a probe of the same
// tool, the program its own quoted word; a deadline of zero keeps today's line byte for byte.
func TestADeadlineIsTimeoutBehindAProbe(t *testing.T) {
	plain := RemoteCommand(loaderProgram("cat"))
	if line, _ := Remote("echo hi", 0); line != plain {
		t.Fatalf("a script without a deadline has the line %q, want %q", line, plain)
	}
	if line, _ := RemoteWithInput("echo hi", nil, 0); line != plain {
		t.Fatalf("a script with nil input and no deadline has the line %q, want %q", line, plain)
	}
	for _, c := range []struct {
		deadline time.Duration
		seconds  string
	}{
		{1500 * time.Millisecond, "3"},
		{25 * time.Second, "26"},
	} {
		line, _ := Remote("echo hi", c.deadline)
		guard := `timeout -k 5 1 true </dev/null >/dev/null 2>&1 && exec timeout -k 5 ` + c.seconds + ` sh -c "$1"; eval "$1"`
		want := "sh -c " + script.Quote(guard) + " sh " + script.Quote(loaderProgram("cat"))
		if line != want {
			t.Errorf("%s: the line is %q, want %q", c.deadline, line, want)
		}
		if strings.ContainsAny(line, "\\\n") || strings.Count(line, "'") != 4 {
			t.Errorf("%s: a login shell may read %q otherwise", c.deadline, line)
		}
		if withInput, _ := RemoteWithInput("echo hi", strings.NewReader(""), c.deadline); strings.Count(withInput, "'") != 4 ||
			!strings.Contains(withInput, "exec timeout -k 5 "+c.seconds+" sh -c") {
			t.Errorf("%s with input: %q", c.deadline, withInput)
		}
	}
}
