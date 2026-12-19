package health

import (
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/state"
)

func TestParse(t *testing.T) {
	out := `os=macOS 26.6.2
claude=2.1.285 (Claude Code)
claude_path=/opt/homebrew/bin/claude
arch=arm64
cores=10
codex=codex-cli 0.153.0
codex_path=/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js
kimi=2.1.1
kimi_path=/Users/x/.kimi-code/bin/kimi
opencode=opencode v2.6.3
opencode_path=/Users/x/.opencode/bin/opencode
remuda=remuda v0.4.0-8-g3262e05
df=/dev/disk3s5   482797652 188483048 271706504    41% 1511806 2717065040    0%   /System/Volumes/Data
uptime=23:21  up 33 mins, 2 users, load averages: 6.52 3.32 3.43
`
	r := Parse(out)
	if r.OS != "macOS 26.6.2" || r.Claude != "2.1.285" || r.ClaudeVia != "brew" || r.Remuda != "v0.4.0-8-g3262e05" {
		t.Fatalf("versions: %+v", r)
	}
	if r.Arch != "arm64" || r.Codex != "0.153.0" || r.CodexVia != "npm" || r.Kimi != "2.1.1" || r.KimiVia != "native" {
		t.Fatalf("via/arch: %+v", r)
	}
	if r.Opencode != "2.6.3" || r.OpencodeVia != "native" {
		t.Fatalf("opencode: %+v", r)
	}
	if r.DiskUsedPct != 41 || r.DiskFreeGB < 259 || r.DiskFreeGB > 260 {
		t.Fatalf("disk: %+v", r)
	}
	if r.Load1 != 6.52 || r.Uptime != "33 mins" || r.Cores != 10 {
		t.Fatalf("load/uptime/cores: %+v", r)
	}
	l := Parse("os=Linux 6.8.0\nuptime= 10:11:12 up 5 days,  3:02,  1 user,  load average: 0.52, 0.58, 0.59\ndf=/dev/sda1 100000000 50000000 50000000 50% /\n")
	if l.Load1 != 0.52 || l.Uptime != "5 days,  3:02" || l.DiskUsedPct != 50 {
		t.Fatalf("linux: %+v", l)
	}
	if e := Parse(""); e.Claude != "" {
		t.Fatal("empty")
	}
}

func TestNewer(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{
		{"2.1.285", "2.1.295", true},
		{"2.1.295", "2.1.285", false},
		{"0.9.3", "v0.9.3", false},
		{"0.9.1", "v0.9.3", true},
		{"", "1.0.0", false},
		{"1.9.0", "2.0.0", true},
	}
	for _, c := range cases {
		if got := Newer(c.a, c.b); got != c.want {
			t.Errorf("Newer(%q, %q) = %v", c.a, c.b, got)
		}
	}
}

func TestInstalledVia(t *testing.T) {
	if installedVia("../Cellar/claude-code/2.1.285/bin/claude") != "brew" || installedVia("/opt/homebrew/bin/claude") != "brew" || installedVia("../lib/node_modules/@anthropic-ai/claude-code/cli.js") != "npm" || installedVia("/Users/x/.local/bin/claude") != "native" || installedVia("/Users/x/.nvm/versions/node/v22/bin/claude") != "npm" || installedVia("/Users/x/.kimi-code/bin/kimi") != "native" || installedVia("/Users/x/.opencode/bin/opencode") != "native" || installedVia("/Users/x/.local/share/node_modules/@opencode/cli/bin/opencode") != "npm" || installedVia("/usr/bin/claude") != "" {
		t.Fatal("via")
	}
}

// ---- remuda's own releases ----

func TestNewerReadsTheVersionOutOfADescribe(t *testing.T) {
	if !Newer("v0.4.0-24-g5dac31e", "v0.5.0") {
		t.Fatal("a release past the tag the build sits on is newer")
	}
	if Newer("v0.4.0-24-g5dac31e", "v0.4.0") {
		t.Fatal("the tag the build sits on is not newer than the build")
	}
	if Newer("dev", "v0.5.0") || Newer("v0.5.0", "") {
		t.Fatal("no version, no comparison")
	}
}

const releaseJSON = `{"tag_name":"v0.5.0","name":"remuda 0.5.0","assets":[
 {"name":"remuda-darwin-arm64","browser_download_url":"https://github.com/dev1antdev/remuda/releases/download/v0.5.0/remuda-darwin-arm64"},
 {"name":"remuda-linux-amd64","browser_download_url":"https://github.com/dev1antdev/remuda/releases/download/v0.5.0/remuda-linux-amd64"},
 {"name":"checksums.txt","browser_download_url":"https://github.com/dev1antdev/remuda/releases/download/v0.5.0/checksums.txt"}]}`

func TestParseRelease(t *testing.T) {
	rel, err := parseRelease(strings.NewReader(releaseJSON))
	if err != nil {
		t.Fatal(err)
	}
	if rel.Tag != "v0.5.0" || rel.Version != "0.5.0" || len(rel.Assets) != 2 || !strings.HasSuffix(rel.Assets["remuda-darwin-arm64"], "/v0.5.0/remuda-darwin-arm64") || !strings.HasSuffix(rel.Checksums, "/checksums.txt") {
		t.Fatalf("release %+v", rel)
	}
	if _, err := parseRelease(strings.NewReader(`{"tag_name":"nightly","assets":[]}`)); err == nil {
		t.Fatal("a tag without a version was accepted")
	}
}

func TestParseReadsTheStatusLineWrapper(t *testing.T) {
	if r := Parse("os=macOS 26\nstatusline=wrapped\n"); !r.Statusline {
		t.Fatal("the wrapper was not read")
	}
	if r := Parse("os=macOS 26\n"); r.Statusline {
		t.Fatal("a wrapper read from nothing")
	}
}

func TestParseReadsRemudaCore(t *testing.T) {
	r := Parse("os=macOS 26\nremuda_core=rc 0.2.0\n")
	if r.RemudaCore != "0.2.0" {
		t.Fatalf("remuda_core = %q", r.RemudaCore)
	}
	if !strings.Contains(Script(), `echo "remuda_core=$("$c" --version`) {
		t.Error("the probe does not ask remuda-core its version")
	}
}

func TestParseReadsCodeServer(t *testing.T) {
	r := Parse("os=macOS 26\ncode_server=4.140.0\n")
	if r.CodeServer != "4.140.0" {
		t.Fatalf("code_server = %q", r.CodeServer)
	}
	r = Parse("os=macOS 26\n")
	if r.CodeServer != "" {
		t.Fatalf("code_server without the link = %q", r.CodeServer)
	}
}

func TestForgettingAMachineDropsItsVitalsAndItsDay(t *testing.T) {
	dir := t.TempDir()
	c := New(dir, nil, "", false)
	c.mu.Lock()
	c.reports["box"] = &Report{At: time.Now()}
	c.history["box"] = []Sample{{At: time.Now(), Load: 1, DiskFree: 50}}
	c.history["roof"] = []Sample{{At: time.Now(), Load: 2, DiskFree: 40}}
	c.mu.Unlock()
	c.Forget("box")
	if c.Report("box") != nil {
		t.Fatal("the removed machine's report stayed")
	}
	if _, ok := c.history["box"]; ok {
		t.Fatal("the removed machine's samples stayed")
	}
	if _, ok := c.history["roof"]; !ok {
		t.Fatal("another machine's samples went with it")
	}
	kept := history{}
	if err := state.LoadJSON(dir, HistoryFile, &kept); err != nil {
		t.Fatal(err)
	}
	if _, ok := kept["box"]; ok {
		t.Fatal("the removed machine is still on disk")
	}
}

// Has says which agents a machine's vitals read a version for.
func TestHasSaysWhatTheMachineHas(t *testing.T) {
	r := &Report{Claude: "2.1", Codex: "0.9", Gemini: "", Kimi: "1.2"}
	for agent, want := range map[string]bool{"claude": true, "codex": true, "gemini": false, "kimi": true, "shell": false, "nope": false} {
		if got := r.Has(agent); got != want {
			t.Errorf("Has(%q) = %v, want %v", agent, got, want)
		}
	}
	var none *Report
	if none.Has("claude") {
		t.Error("a report that is nil has an agent")
	}
}

func TestAgentReadsTheReportsFields(t *testing.T) {
	r := &Report{Claude: "2.1.285", ClaudeVia: "brew", Codex: "0.160.0", CodexVia: "npm",
		Gemini: "1.2.3", GeminiVia: "native", Kimi: "2.1.1", KimiVia: "native", Opencode: "2.6.3", OpencodeVia: "native"}
	want := map[string][2]string{
		"claude": {r.Claude, r.ClaudeVia}, "codex": {r.Codex, r.CodexVia},
		"gemini": {r.Gemini, r.GeminiVia}, "kimi": {r.Kimi, r.KimiVia}, "opencode": {r.Opencode, r.OpencodeVia},
	}
	for _, kind := range Agents {
		if version, via := r.Agent(kind); version != want[kind][0] || via != want[kind][1] {
			t.Errorf("%s: %q %q, want %q %q", kind, version, via, want[kind][0], want[kind][1])
		}
	}
	if version, via := r.Agent("cursor"); version != "" || via != "" {
		t.Errorf("an agent the vitals do not read: %q %q", version, via)
	}
	var none *Report
	if version, via := none.Agent("claude"); version != "" || via != "" {
		t.Errorf("a nil report: %q %q", version, via)
	}
	l := Latest{Claude: "2.1.285", Codex: "0.160.0", Gemini: "1.2.3", Kimi: "2.1.1", Opencode: "2.6.4"}
	for kind, wantLatest := range map[string]string{"claude": l.Claude, "codex": l.Codex, "gemini": l.Gemini, "kimi": l.Kimi, "opencode": l.Opencode} {
		if got := l.Agent(kind); got != wantLatest {
			t.Errorf("latest %s: %q, want %q", kind, got, wantLatest)
		}
	}
	if l.Agent("cursor") != "" {
		t.Error("an agent that is not managed has a latest version")
	}
	if len(Agents) != 5 || Agents[0] != "claude" || Agents[3] != "kimi" || Agents[4] != "opencode" {
		t.Errorf("the managed agents: %v", Agents)
	}
}
