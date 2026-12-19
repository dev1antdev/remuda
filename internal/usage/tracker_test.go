package usage

import (
	"os"
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/transcript"
)

// memFiles is a machine's transcripts in memory: the version moves with the size.
type memFiles map[string][]byte

func (m memFiles) Version(path string) (transcript.Version, error) {
	b, ok := m[path]
	if !ok {
		return transcript.Version{}, os.ErrNotExist
	}
	return transcript.Version{Size: int64(len(b)), MTime: int64(len(b))}, nil
}

func (m memFiles) DirVersions(string) (map[string]transcript.Version, error) {
	return map[string]transcript.Version{}, nil
}

func (m memFiles) ReadFrom(path string, offset int64) ([]byte, error) {
	b := m[path]
	if offset > int64(len(b)) {
		offset = int64(len(b))
	}
	return append([]byte(nil), b[offset:]...), nil
}

const (
	oldFile  = "/h/.claude/projects/-p/old.jsonl"
	liveFile = "/h/.claude/projects/-p/live.jsonl"
)

// a conversation moved to a new file: the live one opens with a copy of the old one's last two responses
func continuedFiles() memFiles {
	return memFiles{
		oldFile:  []byte(rec("m1", "claude-fable-5-1", "2026-10-06T10:00:00Z", 10) + rec("m2", "claude-fable-5-1", "2026-10-06T10:01:00Z", 20) + rec("m3", "claude-fable-5-1", "2026-10-06T10:02:00Z", 30)),
		liveFile: []byte(rec("m2", "claude-fable-5-1", "2026-10-06T10:01:00Z", 20) + rec("m3", "claude-fable-5-1", "2026-10-06T10:02:00Z", 30) + rec("m4", "claude-fable-5-1", "2026-10-06T10:03:00Z", 40)),
	}
}

func TestAnOpencodeSessionMetersFromItsOwnRow(t *testing.T) {
	source := opencodeSource{memFiles: memFiles{}, usage: transcript.OpencodeUsage{
		Model: "deepseek-v4.1-flash", Context: 150, Input: 300, Output: 40, CacheRead: 700, CacheWrite: 20,
		Cost: 1.5, Turns: 2, Updated: 1795000000000,
	}}
	tr := NewTracker()
	tr.Observe("m", source, "p1", []string{"opencode\x1f/code/app\x1fses_1"})
	d, ok := tr.Display("m", "p1")
	if !ok || d.Model != "deepseek-v4.1-flash" || d.Context != 150 || d.Cost != 1.5 || d.Turns != 2 ||
		d.Tokens.Input != 300 || d.Tokens.Output != 40 || d.Tokens.CacheRead != 700 || d.Tokens.CacheWrite5m != 20 || d.Updated != 1795000000000 {
		t.Fatalf("display %+v %v", d, ok)
	}
}

// opencodeSource is a machine whose opencode sessions answer from a row, not a file.
type opencodeSource struct {
	memFiles
	usage transcript.OpencodeUsage
}

func (s opencodeSource) ResolveSession(string, string, string, string) (string, error) {
	return "opencode\x1f/code/app\x1fses_1", nil
}
func (opencodeSource) Lineage(path string) []string { return []string{path} }
func (s opencodeSource) OpencodeUsage(string) (transcript.OpencodeUsage, error) {
	return s.usage, nil
}

func TestLineageCountsACopiedResponseOnce(t *testing.T) {
	tr := NewTracker()
	tr.Observe("m", continuedFiles(), "p1", []string{oldFile, liveFile})
	d, ok := tr.Display("m", "p1")
	if !ok || d.Turns != 4 || d.Tokens.Output != 10+20+30+40 {
		t.Fatalf("display %+v %v, want the four responses once", d, ok)
	}
	if d.Context != 100+1000 {
		t.Fatalf("context %d, want the live file's last response", d.Context)
	}
}

func TestAPredecessorFoundLaterLeavesOutWhatTheLiveFileCounts(t *testing.T) {
	tr := NewTracker()
	files := continuedFiles()
	tr.Observe("m", files, "p1", []string{liveFile})
	if d, _ := tr.Display("m", "p1"); d.Turns != 3 {
		t.Fatalf("the live file alone: %d turns", d.Turns)
	}
	tr.Observe("m", files, "p1", []string{oldFile, liveFile})
	d, _ := tr.Display("m", "p1")
	if d.Turns != 4 || d.Tokens.Output != 100 {
		t.Fatalf("with the predecessor: %+v, want m1 added once", d)
	}
}

func TestAFileJustMovedToKeepsTheMeter(t *testing.T) {
	files := continuedFiles()
	files[liveFile] = []byte(rec("m2", "claude-fable-5-1", "2026-10-06T10:01:00Z", 20) + rec("m3", "claude-fable-5-1", "2026-10-06T10:02:00Z", 30))
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{oldFile, liveFile})
	d, ok := tr.Display("m", "p1")
	if !ok || d.Turns != 3 || d.Tokens.Output != 60 || d.Context != 1100 || d.Name != "Fable 5.1" {
		t.Fatalf("display %+v %v, want the old file's sum and its last response's context", d, ok)
	}
}

// listedFiles is memFiles whose folders list the files in them
type listedFiles struct{ memFiles }

func (l listedFiles) DirVersions(dir string) (map[string]transcript.Version, error) {
	out := map[string]transcript.Version{}
	for path := range l.memFiles {
		if strings.HasPrefix(path, dir+"/") && !strings.Contains(strings.TrimPrefix(path, dir+"/"), "/") {
			out[path], _ = l.Version(path)
		}
	}
	return out, nil
}

func TestAForkedSubagentsCopyOfItsSpawningResponseCountsOnce(t *testing.T) {
	// a fork's transcript opens with a copy of the parent's response that spawned it, its usage and all
	fork := strings.TrimSuffix(liveFile, ".jsonl") + "/subagents/agent-a1.jsonl"
	files := listedFiles{memFiles{
		liveFile: []byte(rec("m1", "claude-fable-5-1", "2026-10-06T10:00:00Z", 10) + rec("m2", "claude-fable-5-1", "2026-10-06T10:01:00Z", 20)),
		fork:     []byte(rec("m1", "claude-fable-5-1", "2026-10-06T10:00:00Z", 10) + rec("f1", "claude-fable-5-1", "2026-10-06T10:00:30Z", 5)),
	}}
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{liveFile})
	d, ok := tr.Display("m", "p1")
	if !ok || d.Turns != 3 || d.Tokens.Output != 35 {
		t.Fatalf("display %+v %v, want m1, m2 and the fork's own f1, each once", d, ok)
	}
}

func TestAnsweredAnswersOnlyForTheConversationBound(t *testing.T) {
	tr := NewTracker()
	tr.observe("m", continuedFiles(), "p1", "sA", []string{liveFile})
	d, ok := tr.Display("m", "p1")
	if !ok || d.Model == "" {
		t.Fatalf("display %+v %v", d, ok)
	}
	if got := tr.Answered("m", "p1", "sA"); got != d.Model {
		t.Errorf("answered for sA %q, want %q", got, d.Model)
	}
	if got := tr.Answered("m", "p1", "sB"); got != "" {
		t.Errorf("answered for another conversation %q", got)
	}
	if got := tr.Answered("m", "p1", ""); got != "" {
		t.Errorf("answered with no session %q", got)
	}
	if got := tr.Answered("m", "p2", "sA"); got != "" {
		t.Errorf("answered for an unbound pane %q", got)
	}
	tr.observe("m", continuedFiles(), "p1", "sB", []string{liveFile})
	if got := tr.Answered("m", "p1", "sA"); got != "" {
		t.Errorf("answered for the old conversation after a rebind %q", got)
	}
	if got := tr.Answered("m", "p1", "sB"); got != d.Model {
		t.Errorf("answered for the new conversation %q, want %q", got, d.Model)
	}
	tr.ForgetMachine("m")
	if got := tr.Answered("m", "p1", "sB"); got != "" {
		t.Errorf("answered after the machine was forgotten %q", got)
	}
}

func TestTheMeterSaysTheSpeedOfTheLastResponse(t *testing.T) {
	fast := strings.Replace(rec("m2", "claude-opus-4-8", "2026-11-20T10:01:00Z", 20), `"cache_creation_input_tokens":0`, `"cache_creation_input_tokens":0,"speed":"fast"`, 1)
	files := memFiles{liveFile: []byte(rec("m1", "claude-opus-4-8", "2026-11-20T10:00:00Z", 10) + fast)}
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{liveFile})
	if d, ok := tr.Display("m", "p1"); !ok || d.Speed != "fast" || d.Model != "claude-opus-4-8" {
		t.Fatalf("display %+v", d)
	}
	standard := NewTracker()
	standard.Observe("m", memFiles{liveFile: []byte(fast + rec("m3", "claude-opus-4-8", "2026-11-20T10:02:00Z", 30))}, "p1", []string{liveFile})
	if d, _ := standard.Display("m", "p1"); d.Speed != "" {
		t.Fatalf("fast mode turned off since: %+v", d)
	}
}

func TestTheCacheClockStartsAtTheRequest(t *testing.T) {
	files := memFiles{liveFile: []byte(apiRequest("2026-10-06T10:00:00.000Z") + cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false))}
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{liveFile})
	d, ok := tr.Display("m", "p1")
	if !ok || d.CacheAt != clockTime("2026-10-06T10:00:00.000Z").UnixMilli() || d.CacheTTL != 3600 {
		t.Fatalf("display %+v %v", d, ok)
	}
	if d.Updated != clockTime("2026-10-06T10:00:40Z").UnixMilli() {
		t.Fatalf("updated %d, want the response's own time", d.Updated)
	}
}

func TestNoCacheClockWithoutARequestRecord(t *testing.T) {
	files := memFiles{liveFile: []byte(rec("m1", "claude-fable-5-1", "2026-10-06T10:00:00Z", 10))}
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{liveFile})
	if d, ok := tr.Display("m", "p1"); !ok || d.CacheAt != 0 || d.CacheTTL != 0 {
		t.Fatalf("display %+v %v", d, ok)
	}
}

func TestNoCacheClockAfterAReadOnlyHit(t *testing.T) {
	files := memFiles{liveFile: []byte(
		apiRequest("2026-10-06T10:00:00Z") + cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false) +
			apiRequest("2026-10-06T10:10:00Z") + cacheRec("m2", "2026-10-06T10:10:40Z", 9000, 0, 0, false))}
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{liveFile})
	if d, ok := tr.Display("m", "p1"); !ok || d.CacheAt != 0 || d.CacheTTL != 0 {
		t.Fatalf("display %+v %v", d, ok)
	}
}

func TestACompactionLeavesTheCacheCold(t *testing.T) {
	base := apiRequest("2026-10-06T10:00:00Z") + cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false)
	files := memFiles{liveFile: []byte(base + compactBoundary("2026-10-06T10:02:00Z"))}
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{liveFile})
	if d, ok := tr.Display("m", "p1"); !ok || d.CacheAt != 0 || d.CacheTTL != 0 {
		t.Fatalf("after a compaction: %+v %v", d, ok)
	}
	after := memFiles{liveFile: []byte(base + compactBoundary("2026-10-06T10:02:00Z") +
		apiRequest("2026-10-06T10:03:00Z") + cacheRec("m2", "2026-10-06T10:03:40Z", 9000, 0, 600, false))}
	tr2 := NewTracker()
	tr2.Observe("m", after, "p1", []string{liveFile})
	if d, ok := tr2.Display("m", "p1"); !ok || d.CacheAt != clockTime("2026-10-06T10:03:00Z").UnixMilli() || d.CacheTTL != 3600 {
		t.Fatalf("after a new request: %+v %v", d, ok)
	}
}

func TestAContinuationDoesNotLendItsPredecessorsCache(t *testing.T) {
	old := apiRequest("2026-10-06T10:00:00Z") + cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false)
	live := cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false) + compactSummary("2026-10-06T21:17:49Z")
	files := memFiles{oldFile: []byte(old), liveFile: []byte(live)}
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{oldFile, liveFile})
	d, ok := tr.Display("m", "p1")
	if !ok || d.CacheAt != 0 || d.CacheTTL != 0 {
		t.Fatalf("display %+v %v, want no predecessor's cache", d, ok)
	}
	if d.Updated != clockTime("2026-10-06T10:00:40Z").UnixMilli() || d.Context != 10+9000+500 {
		t.Fatalf("display %+v, want the predecessor's last response kept for the meter", d)
	}
}

func TestACodexRolloutHasNoCacheClock(t *testing.T) {
	codexFile := "/h/.codex/sessions/2026/10/08/rollout-2026-10-08T09-00-00-x.jsonl"
	content := rollout("/p/a", "gpt-5-codex", codexResponse("r1", "2026-10-08T09:00:05Z", 1000, 500, 10))
	files := memFiles{codexFile: []byte(content)}
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{codexFile})
	if d, ok := tr.Display("m", "p1"); !ok || d.CacheAt != 0 || d.CacheTTL != 0 {
		t.Fatalf("display %+v %v", d, ok)
	}
}

func TestTheCacheClockCarriesAcrossReads(t *testing.T) {
	request := apiRequest("2026-10-06T10:00:00Z")
	files := memFiles{liveFile: []byte(request)}
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{liveFile})
	files[liveFile] = []byte(request + cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false))
	v, _ := files.Version(liveFile)
	tr.read("m", files, liveFile, v, func() map[string]bool { return nil })
	d, ok := tr.Display("m", "p1")
	if !ok || d.CacheAt != clockTime("2026-10-06T10:00:00Z").UnixMilli() || d.CacheTTL != 3600 {
		t.Fatalf("display %+v %v", d, ok)
	}
}

func TestARewrittenFileStartsTheCacheClockOver(t *testing.T) {
	files := memFiles{liveFile: []byte(apiRequest("2026-10-06T10:00:00Z") + cacheRec("m1", "2026-10-06T10:00:40Z", 9000, 0, 500, false))}
	tr := NewTracker()
	tr.Observe("m", files, "p1", []string{liveFile})
	if d, ok := tr.Display("m", "p1"); !ok || d.CacheTTL != 3600 {
		t.Fatalf("before the rewrite: %+v %v", d, ok)
	}
	files[liveFile] = []byte(cacheRec("m2", "2026-10-06T10:01:00Z", 9000, 0, 500, false))
	v, _ := files.Version(liveFile)
	tr.read("m", files, liveFile, v, func() map[string]bool { return nil })
	if d, ok := tr.Display("m", "p1"); !ok || d.CacheAt != 0 || d.CacheTTL != 0 {
		t.Fatalf("after the rewrite: %+v %v", d, ok)
	}
}
