package prstatus

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
)

// The failed jobs of a GitLab merge request's pipeline and of every pipeline its trigger jobs started, read through
// glab on the pane's machine: the dialog's tree walk (ReadPipelines) and the end of one job's log (ReadTrace). The
// walk is one script per pipeline — its failed jobs, its canceled jobs, its trigger jobs — breadth-first, bounded in
// depth, pipelines and time; a downstream pipeline on another host is never asked. Nothing is written anywhere.

const (
	MaxDepth     = 3         // how deep the walk follows trigger jobs below the head pipeline
	MaxPipelines = 20        // how many pipelines one walk reads at most
	TraceRead    = 60 * 1024 // how much of a job's log the machine sends, its end
	TraceShown   = 8 * 1024  // how much of that the page shows
)

// WalkBudget is how long one walk may spend before it leaves the rest unread.
var WalkBudget = 60 * time.Second

// ErrBadJob says a trace was asked for without a GitLab project path and a job id.
var ErrBadJob = errors.New("a GitLab project path and a job id are needed")

// Commit is the commit a pipeline ran on.
type Commit struct {
	SHA   string `json:"sha"`
	Short string `json:"short"`
	Title string `json:"title,omitempty"`
}

// FailedJob is one failed or canceled job of a pipeline, with GitLab's own word for why it failed.
type FailedJob struct {
	ID           int64  `json:"id"`
	Name         string `json:"name"`
	Stage        string `json:"stage"`
	Status       string `json:"status"`
	Reason       string `json:"reason,omitempty"`
	AllowFailure bool   `json:"allow_failure"`
	Trigger      bool   `json:"trigger,omitempty"` // a trigger job that started no pipeline: it has no log
	WebURL       string `json:"web_url"`
}

// Pipeline is one pipeline of the walk: the head, a child, a multi-project downstream, or one known only from its
// trigger job. Error is glab's words when one of its job lists could not be read; TriggersError glab's words when its
// trigger jobs could not be read — its downstream pipelines are then unknown, never none. More says one of its lists
// came back full at 100; Unread says it was left unread by MaxPipelines or WalkBudget; Elsewhere says it runs on
// another GitLab host and was not asked.
type Pipeline struct {
	ID            int64       `json:"id"`
	Project       string      `json:"project"`
	Status        string      `json:"status"`
	WebURL        string      `json:"web_url"`
	Commit        Commit      `json:"commit"`
	Via           []string    `json:"via,omitempty"` // the trigger jobs that led here, outermost first
	Error         string      `json:"error,omitempty"`
	TriggersError string      `json:"triggers_error,omitempty"`
	Elsewhere     bool        `json:"elsewhere,omitempty"`
	More          bool        `json:"more,omitempty"`
	Unread        bool        `json:"unread,omitempty"`
	Failed        []FailedJob `json:"failed"`
}

// Tree is one merge request's pipelines: the head first, then breadth-first, the unread ones last.
type Tree struct {
	Label     string     `json:"label"`
	URL       string     `json:"url"`
	Pipelines []Pipeline `json:"pipelines"`
	Cut       bool       `json:"cut,omitempty"`
}

// Trace is the end of a job's log, TraceShown bytes of what the machine sent.
type Trace struct {
	Text string `json:"text"`
	Cut  bool   `json:"cut"`
}

var pipelineURL = regexp.MustCompile(`^https?://([^/\s]+)/(.+?)(?:/-)?/pipelines/(\d+)`)

// projectOf reads the project path off a pipeline's address, ok only when the pipeline lives on host.
func projectOf(webURL, host string) (string, bool) {
	m := pipelineURL.FindStringSubmatch(webURL)
	if m == nil || m[1] != host {
		return "", false
	}
	return m[2], true
}

var projectPath = regexp.MustCompile(`^[A-Za-z0-9_.][A-Za-z0-9_.-]*(/[A-Za-z0-9_.][A-Za-z0-9_.-]*)+$`)

// validProject says whether p is a GitLab project path: group/project, subgroups too, with no ".", ".." or empty
// segment.
func validProject(p string) bool {
	if !projectPath.MatchString(p) {
		return false
	}
	for _, segment := range strings.Split(p, "/") {
		if segment == "." || segment == ".." {
			return false
		}
	}
	return true
}

// short is a commit sha in its first eight characters.
func short(sha string) string {
	if len(sha) > 8 {
		return sha[:8]
	}
	return sha
}

// pipelineScript reads one pipeline: its failed jobs, its canceled jobs, then its trigger jobs, in three sections.
func pipelineScript(host string, p Pipeline) string {
	base := "projects/" + url.PathEscape(p.Project) + "/pipelines/" + strconv.FormatInt(p.ID, 10)
	return script.PATH + "\n" + glabAPI(host, base+"/jobs?scope[]=failed&per_page=100") + "; printf '\\036\\n'; " +
		glabAPI(host, base+"/jobs?scope[]=canceled&per_page=100") + "; printf '\\036\\n'; " + bridgesCall(host, p.Project, p.ID)
}

// ReadPipelines reads the merge request's head pipeline and every same-host pipeline its trigger jobs started, to
// MaxDepth deep and MaxPipelines pipelines, one script each for at most WalkBudget: a pipeline whose script times out
// carries Error and the walk goes on, and what was not read is listed Unread with Cut set. A downstream pipeline on
// another GitLab host is listed Elsewhere and never asked.
func ReadPipelines(host shell.Shell, label, address string) (Tree, error) {
	m, ok := MergeParts(address)
	if !ok {
		return Tree{}, fmt.Errorf("%s is not a GitLab merge request", label)
	}
	out, err := shell.Text(host, script.PATH+"\n"+glabAPI(m.Host, m.path("")), Timeout)
	var mr glabMerge
	if perr := jsonAt(out, "{", &mr); perr != nil {
		return Tree{}, answerError(out, err, perr)
	}
	tree := Tree{Label: label, URL: address, Pipelines: []Pipeline{}}
	if mr.HeadPipeline == nil {
		return tree, nil
	}
	head := Pipeline{ID: mr.HeadPipeline.ID, Project: m.Project, Status: mr.HeadPipeline.Status, WebURL: mr.HeadPipeline.WebURL,
		Commit: Commit{SHA: mr.HeadPipeline.SHA, Short: short(mr.HeadPipeline.SHA)}, Failed: []FailedJob{}}
	if project, same := projectOf(mr.HeadPipeline.WebURL, m.Host); same {
		head.Project = project
	}
	queue := []queued{{p: head}}
	start := time.Now()
	read := 0
	for len(queue) > 0 {
		if read > 0 && (read >= MaxPipelines || time.Since(start) > WalkBudget) {
			for _, q := range queue {
				q.p.Unread = true
				tree.Pipelines = append(tree.Pipelines, q.p)
			}
			tree.Cut = true
			break
		}
		next := queue[0]
		queue = queue[1:]
		read++
		p := next.p
		answer, runErr := shell.Text(host, pipelineScript(m.Host, p), Timeout)
		if runErr != nil && strings.TrimSpace(answer) == "" {
			p.Error = runErr.Error()
			tree.Pipelines = append(tree.Pipelines, p)
			continue
		}
		sections := script.Sections(answer)
		section := func(i int) string {
			if i < len(sections) && i < 3 {
				return sections[i]
			}
			return ""
		}
		var failed, canceled []glabJob
		if err := jsonAt(section(0), "[", &failed); err != nil && p.Error == "" {
			p.Error = firstLine(strings.TrimSpace(section(0)), "glab answered nothing")
		}
		if err := jsonAt(section(1), "[", &canceled); err != nil && p.Error == "" {
			p.Error = firstLine(strings.TrimSpace(section(1)), "glab answered nothing")
		}
		commitSet := false
		for _, list := range [][]glabJob{failed, canceled} {
			if len(list) == 100 {
				p.More = true
			}
			for _, j := range list {
				if !commitSet && j.Commit != nil && j.Commit.ID != "" {
					commitSet = true
					id := j.Commit.ShortID
					if id == "" {
						id = short(j.Commit.ID)
					}
					p.Commit = Commit{SHA: j.Commit.ID, Short: id, Title: j.Commit.Title}
				}
				p.Failed = append(p.Failed, FailedJob{ID: j.ID, Name: j.Name, Stage: j.Stage, Status: j.Status, Reason: j.FailureReason, AllowFailure: j.AllowFailure, WebURL: j.WebURL})
			}
		}
		var bridges []glabBridge
		if err := jsonAt(section(2), "[", &bridges); err != nil {
			p.TriggersError = firstLine(strings.TrimSpace(section(2)), "glab answered nothing")
			tree.Pipelines = append(tree.Pipelines, p)
			continue
		}
		if len(bridges) == 100 {
			p.More = true
		}
		var children []queued
		var elsewhere []Pipeline
		for _, b := range bridges {
			if b.Downstream == nil {
				if b.Status == "failed" || b.Status == "canceled" {
					p.Failed = append(p.Failed, FailedJob{ID: b.ID, Name: b.Name, Stage: b.Stage, Status: b.Status, Reason: b.FailureReason, AllowFailure: b.AllowFailure, Trigger: true, WebURL: b.WebURL})
				}
				continue
			}
			d := b.Downstream
			via := append(append([]string{}, p.Via...), b.Name)
			child := Pipeline{ID: d.ID, Status: d.Status, WebURL: d.WebURL, Commit: Commit{SHA: d.SHA, Short: short(d.SHA)}, Via: via, Failed: []FailedJob{}}
			project, same := projectOf(d.WebURL, m.Host)
			if !same {
				child.Elsewhere = true
				elsewhere = append(elsewhere, child)
				continue
			}
			child.Project = project
			if next.depth+1 > MaxDepth {
				tree.Cut = true
				continue
			}
			children = append(children, queued{p: child, depth: next.depth + 1})
		}
		tree.Pipelines = append(tree.Pipelines, p)
		tree.Pipelines = append(tree.Pipelines, elsewhere...)
		queue = append(queue, children...)
	}
	return tree, nil
}

type queued struct {
	p     Pipeline
	depth int
}

// TraceScript prints the end of a job's log: the whole trace lands in a file first and its last bytes are printed,
// then a line holding RS and glab's exit status, so a status other than 0 is glab's refusal and not a log.
func TraceScript(host, project string, job int64, bytes int) string {
	path := "projects/" + url.PathEscape(project) + "/jobs/" + strconv.FormatInt(job, 10) + "/trace"
	return script.PATH + "\nlog=$(mktemp) || exit 1; glab api --hostname " + script.Quote(host) + " " + script.Quote(path) +
		" > \"$log\" 2>&1; code=$?; tail -c " + strconv.Itoa(bytes) + " \"$log\"; rm -f \"$log\"; printf '\\n\\036\\n%s\\n' \"$code\""
}

// traceAnswer reads TraceScript's answer: the log's end and the exit status after the last RS line; a status other
// than 0 is glab's complaint, not a log.
func traceAnswer(out string) (string, error) {
	at := strings.LastIndex(out, script.RS+"\n")
	if at < 0 {
		return "", errors.New(firstLine(strings.TrimSpace(out), "glab answered nothing"))
	}
	text, status := out[:at], strings.TrimSpace(out[at+len(script.RS)+1:])
	if status == "0" {
		return strings.TrimSuffix(text, "\n"), nil
	}
	return "", errors.New(firstLine(strings.TrimSpace(text), "glab answered nothing"))
}

var sectionMarker = regexp.MustCompile(`^section_(start|end):\d+:\S*$`)

// traceLines cleans a GitLab job's log line by line: a leading BOM dropped, a line's CRLF's CR and anything before
// its last CR (a terminal's overwrite: GitLab's section markers and progress bars) gone, ANSI escapes stripped, and
// a line that is now only a section marker left out. A line holding tabs elsewhere is kept as it is.
func traceLines(text string) string {
	text = strings.TrimPrefix(text, "\uFEFF")
	lines := strings.Split(strings.TrimRight(text, "\n"), "\n")
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimSuffix(line, "\r")
		if i := strings.LastIndexByte(line, '\r'); i >= 0 {
			line = line[i+1:]
		}
		line = ansi.ReplaceAllString(line, "")
		if sectionMarker.MatchString(line) {
			continue
		}
		out = append(out, line)
	}
	return strings.TrimRight(strings.Join(out, "\n"), "\n")
}

// CleanTrace cleans a job's log and keeps the last TraceShown bytes from a line's start; Cut says something was left
// out, on the machine (TraceRead sent) or here.
func CleanTrace(text string) Trace {
	clean := traceLines(text)
	cut := len(text) >= TraceRead
	if len(clean) > TraceShown {
		clean = clean[len(clean)-TraceShown:]
		if nl := strings.IndexByte(clean, '\n'); nl >= 0 {
			clean = clean[nl+1:]
		}
		cut = true
	}
	return Trace{Text: clean, Cut: cut}
}

// ReadTrace reads the end of a job's log on the machine: the last TraceRead bytes, cleaned and cut to TraceShown.
func ReadTrace(host shell.Shell, address, project string, job int64) (Trace, error) {
	m, ok := MergeParts(address)
	if !ok || !validProject(project) || job < 1 {
		return Trace{}, ErrBadJob
	}
	out, err := shell.Text(host, TraceScript(m.Host, project, job, TraceRead), LogTimeout)
	if err != nil && strings.TrimSpace(out) == "" {
		return Trace{}, err
	}
	text, perr := traceAnswer(out)
	if perr != nil {
		return Trace{}, perr
	}
	return CleanTrace(text), nil
}

// readTraceText is the cleaned end of a job's log for the hand-off, LogRead bytes of it; a glab refusal is an error.
func readTraceText(host shell.Shell, hostname, project string, job int64) (string, error) {
	out, err := shell.Text(host, TraceScript(hostname, project, job, LogRead), LogTimeout)
	if err != nil && strings.TrimSpace(out) == "" {
		return "", err
	}
	text, perr := traceAnswer(out)
	if perr != nil {
		return "", perr
	}
	return traceLines(text), nil
}
