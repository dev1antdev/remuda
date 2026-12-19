package ghpr

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/prstatus"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
)

// A GitLab merge request in the panel is the card's own read (prstatus.MergeScript / ParseMerge) mapped into Detail,
// read-only: every glab call it builds unsets the environment token variables, so glab signs in with its own
// per-host `glab auth login` only, since the host comes from an agent's text. Its hooks are bounded as they stream,
// as the GitHub reads are.

// ErrMergeNotFound says the merge request is not there, or the GitLab account glab uses cannot see it.
var ErrMergeNotFound = errors.New("the merge request is not there, or the GitLab account glab uses cannot see it")

// mergeNotFound is ErrMergeNotFound with the machine and the sign-in command: GitLab answers 404, not 401, for a
// private project read without a sign-in.
type mergeNotFound struct {
	machine string
	merge   prstatus.Merge
}

func (e *mergeNotFound) Error() string {
	return "the merge request is not there, or the GitLab account glab uses on " + e.machine +
		" cannot see it (glab auth login --hostname " + e.merge.Host + ")"
}

func (e *mergeNotFound) Unwrap() error { return ErrMergeNotFound }

var glabHost = regexp.MustCompile(`^[A-Za-z0-9.-]+(:[0-9]{1,5})?$`)

// MergeOf checks a merge request's address before glab is asked: GitLab's /-/merge_requests/N on a plain host.
func MergeOf(address string) (prstatus.Merge, error) {
	m, ok := prstatus.MergeParts(address)
	if !ok || m.IID < 1 || strings.ContainsAny(address, " \t\r\n") || !glabHost.MatchString(m.Host) {
		return prstatus.Merge{}, fmt.Errorf("%s is not a GitLab merge request", address)
	}
	return m, nil
}

const missingGlabMark = "\x1enoglab"

// glabScript runs body on the machine once glab is found, else prints the missing marker: code -v command.
func glabScript(body string) string {
	return script.PATH + "\ncommand -v glab >/dev/null 2>&1 || { printf '\\036noglab\\n'; exit 0; }\n" + body
}

// mergeDetailScript is the card's MergeScript cut on the machine as it streams to maxAnswer (Decision 10): no temp
// file, so nothing can be left behind.
func mergeDetailScript(address string) string {
	return "{ " + prstatus.MergeScript(address) + "\n} 2>&1 | head -c " + strconv.Itoa(maxAnswer)
}

func missingGlab(m prstatus.Merge, machine string) *Problem {
	return &Problem{Kind: "missing", Tool: "glab", Machine: machine, Command: "glab auth login --hostname " + m.Host}
}

func signedOutGlab(m prstatus.Merge, machine string) *Problem {
	return &Problem{Kind: "signed-out", Tool: "glab", Machine: machine, Command: "glab auth login --hostname " + m.Host}
}

// ReadMerge reads a GitLab merge request for the panel: its fields, approvals and first hundred discussions in one
// glab script on the machine, mapped into the panel's Detail with Gitlab set.
func ReadMerge(host shell.Shell, address string) (Detail, error) {
	m, err := MergeOf(address)
	if err != nil {
		return Detail{}, err
	}
	out, runErr := shell.Text(host, glabScript(mergeDetailScript(address)), Timeout)
	if strings.TrimSpace(out) == "" && runErr != nil {
		return Detail{}, runErr
	}
	return ParseMergeDetail(out, m, machineOf(host), time.Now())
}

// errMergeTooBig is a merge request whose answer ran past maxAnswer: never parsed, since a cut would land in the
// discussions and show a false unresolved count.
var errMergeTooBig = &Failed{Words: "the merge request's answer was longer than this page reads (16 MB): open it on GitLab"}

type glabMergeDetail struct {
	ID                        int64      `json:"id"`
	IID                       int64      `json:"iid"`
	Title                     string     `json:"title"`
	Description               string     `json:"description"`
	WebURL                    string     `json:"web_url"`
	TargetBranch              string     `json:"target_branch"`
	ChangesCount              *string    `json:"changes_count"`
	MergeWhenPipelineSucceeds bool       `json:"merge_when_pipeline_succeeds"`
	Author                    *glabUser  `json:"author"`
	Reviewers                 []glabUser `json:"reviewers"`
}

type glabUser struct {
	Username string `json:"username"`
}

type glabApprovalsDetail struct {
	ApprovedBy *[]struct {
		User glabUser `json:"user"`
	} `json:"approved_by"`
}

type glabNoteDetail struct {
	ID         int64    `json:"id"`
	Body       string   `json:"body"`
	System     bool     `json:"system"`
	Resolvable bool     `json:"resolvable"`
	Resolved   bool     `json:"resolved"`
	CreatedAt  string   `json:"created_at"`
	Author     glabUser `json:"author"`
	Position   *struct {
		OldPath string `json:"old_path"`
		NewPath string `json:"new_path"`
		OldLine *int   `json:"old_line"`
		NewLine *int   `json:"new_line"`
	} `json:"position"`
}

type glabDiscussionDetail struct {
	ID    string           `json:"id"`
	Notes []glabNoteDetail `json:"notes"`
}

// jsonIn decodes the JSON value that starts at the first open in section into v.
func jsonIn(section, open string, v any) error {
	trimmed := strings.TrimSpace(section)
	at := strings.Index(trimmed, open)
	if at < 0 {
		return errors.New(firstNonEmptyLine(trimmed, "glab answered nothing"))
	}
	if err := json.Unmarshal([]byte(trimmed[at:]), v); err != nil {
		return errors.New(firstNonEmptyLine(trimmed, err.Error()))
	}
	return nil
}

func firstNonEmptyLine(text, fallback string) string {
	for _, line := range strings.Split(text, "\n") {
		if line := strings.TrimSpace(line); line != "" {
			return line
		}
	}
	return fallback
}

// glabWords is what glab said, at most its first six lines, one sentence when it said nothing.
func glabWords(text string) string {
	words := strings.TrimSpace(text)
	if words == "" {
		return "glab failed with nothing said"
	}
	lines := strings.Split(words, "\n")
	if len(lines) > 6 {
		lines = append(lines[:6], "…")
	}
	return strings.TrimPrefix(strings.Join(lines, "\n"), "glab: ")
}

// glabTrouble turns glab's words into the panel's error: a 401 is not signed in, a 404 is ErrMergeNotFound (the
// sign-in command named), anything else glab's own lines.
func glabTrouble(text string, m prstatus.Merge, machine string) error {
	if strings.Contains(firstNonEmptyLine(text, ""), "401") {
		return signedOutGlab(m, machine)
	}
	if strings.Contains(text, "404") {
		return &mergeNotFound{machine: machine, merge: m}
	}
	return &Failed{Words: glabWords(text)}
}

// ParseMergeDetail reads ReadMerge's answer into Detail; the pure half, tested on GitLab's own answers.
func ParseMergeDetail(out string, m prstatus.Merge, machine string, now time.Time) (Detail, error) {
	if strings.HasPrefix(out, missingGlabMark) {
		return Detail{}, missingGlab(m, machine)
	}
	if len(out) >= maxAnswer {
		return Detail{}, errMergeTooBig
	}
	sections := script.Sections(out)
	status, _, perr := prstatus.ParseMerge(out, now)
	var mr glabMergeDetail
	read := perr == nil && len(sections) > 0 && jsonIn(sections[0], "{", &mr) == nil && mr.IID == int64(m.IID)
	if !read {
		text := ""
		if len(sections) > 0 {
			text = sections[0]
		}
		if perr != nil && strings.TrimSpace(text) == "" {
			text = perr.Error()
		}
		return Detail{}, glabTrouble(text, m, machine)
	}
	var discussions []glabDiscussionDetail
	if len(sections) < 3 || jsonIn(sections[2], "[", &discussions) != nil {
		text := ""
		if len(sections) > 2 {
			text = sections[2]
		}
		return Detail{}, glabTrouble(text, m, machine)
	}
	url := mr.WebURL
	if url == "" {
		url = "https://" + m.Host + "/" + m.Project + "/-/merge_requests/" + strconv.Itoa(m.IID)
	}
	changed, more := 0, false
	if mr.ChangesCount != nil {
		count := strings.TrimSpace(*mr.ChangesCount)
		more = strings.HasSuffix(count, "+")
		changed, _ = strconv.Atoi(strings.TrimSuffix(count, "+"))
	}
	d := Detail{
		ID:             strconv.FormatInt(mr.ID, 10),
		Number:         m.IID,
		Title:          mr.Title,
		URL:            url,
		Body:           mr.Description,
		State:          status.State,
		Draft:          status.Draft,
		Author:         usernameOf(mr.Author),
		Head:           status.HeadBranch,
		Base:           mr.TargetBranch,
		HeadOid:        status.HeadCommit,
		ChangedFiles:   changed,
		ChangedMore:    more,
		ReviewDecision: status.Review,
		Mergeable:      status.Mergeable,
		MergeState:     status.MergeState,
		AutoMerge:      mr.MergeWhenPipelineSucceeds,
		Repository:     m.Host + "/" + m.Project,
		Comments:       []Comment{},
		Reviews:        []Comment{},
		Threads:        []Thread{},
		Checks:         []Check{},
		Reviewers:      []Reviewer{},
		MergeMethods:   []string{},
		Gitlab:         true,
		Cut:            len(discussions) >= 100,
	}
	approvals := ""
	if len(sections) > 1 {
		approvals = sections[1]
	}
	d.Reviewers = reviewersFrom(mr, approvals, &d)
	for _, discussion := range discussions {
		notes := make([]glabNoteDetail, 0, len(discussion.Notes))
		resolvable, allResolved := false, true
		for _, n := range discussion.Notes {
			if n.System {
				continue
			}
			notes = append(notes, n)
			if n.Resolvable {
				resolvable = true
				if !n.Resolved {
					allResolved = false
				}
			}
		}
		if len(notes) == 0 {
			continue
		}
		if resolvable {
			thread := Thread{ID: discussion.ID, Resolved: allResolved, Comments: make([]Comment, 0, len(notes))}
			for _, n := range notes {
				if thread.Path == "" && thread.Line == 0 && n.Position != nil {
					if n.Position.NewLine != nil && *n.Position.NewLine != 0 {
						thread.Path, thread.Line = n.Position.NewPath, *n.Position.NewLine
					} else if n.Position.OldLine != nil && *n.Position.OldLine != 0 {
						thread.Path, thread.Line = n.Position.OldPath, *n.Position.OldLine
					} else {
						thread.Path = n.Position.NewPath
					}
				}
				thread.Comments = append(thread.Comments, noteComment(d.URL, n))
			}
			d.Threads = append(d.Threads, thread)
			continue
		}
		for _, n := range notes {
			d.Comments = append(d.Comments, noteComment(d.URL, n))
		}
	}
	return d, nil
}

// reviewersFrom lists each reviewer of the merge request (approved when GitLab's approvals say so, else requested),
// then each approver who is not among them. Unreadable approvals say so and list none; never guessed.
func reviewersFrom(mr glabMergeDetail, approvalsSection string, d *Detail) []Reviewer {
	var approvals glabApprovalsDetail
	if jsonIn(approvalsSection, "{", &approvals) != nil || approvals.ApprovedBy == nil {
		d.ReviewersError = firstNonEmptyLine(approvalsSection, "the approvals could not be read")
		return []Reviewer{}
	}
	approved := map[string]bool{}
	for _, a := range *approvals.ApprovedBy {
		if a.User.Username != "" {
			approved[a.User.Username] = true
		}
	}
	listed := map[string]bool{}
	out := []Reviewer{}
	for _, r := range mr.Reviewers {
		if r.Username == "" || listed[r.Username] {
			continue
		}
		listed[r.Username] = true
		state := "REQUESTED"
		if approved[r.Username] {
			state = "APPROVED"
		}
		out = append(out, Reviewer{Login: r.Username, State: state})
	}
	for _, a := range *approvals.ApprovedBy {
		if a.User.Username == "" || listed[a.User.Username] {
			continue
		}
		listed[a.User.Username] = true
		out = append(out, Reviewer{Login: a.User.Username, State: "APPROVED"})
	}
	return out
}

func usernameOf(u *glabUser) string {
	if u == nil || u.Username == "" {
		return "ghost"
	}
	return u.Username
}

func noteComment(base string, n glabNoteDetail) Comment {
	author := n.Author.Username
	if author == "" {
		author = "ghost"
	}
	id := strconv.FormatInt(n.ID, 10)
	return Comment{ID: id, Author: author, Body: n.Body, URL: base + "#note_" + id, At: n.CreatedAt}
}

// ReadMergeFiles reads the files the merge request changes, with GitLab's diffs.
func ReadMergeFiles(host shell.Shell, address string) (Files, error) {
	m, err := MergeOf(address)
	if err != nil {
		return Files{}, err
	}
	text, runErr := shell.Text(host, glabScript(prstatus.DiffsScript(address, MaxFilesRead)), Timeout)
	if strings.HasPrefix(text, missingGlabMark) {
		return Files{}, missingGlab(m, machineOf(host))
	}
	if strings.TrimSpace(text) == "" && runErr != nil {
		return Files{}, runErr
	}
	got, _ := parseAnswer(text)
	if len(got.out) >= MaxFilesRead {
		return ParseMergeFiles(got.out, true)
	}
	if got.code != 0 {
		words := got.err
		if words == "" {
			words = got.out
		}
		return Files{}, glabTrouble(words, m, machineOf(host))
	}
	return ParseMergeFiles(got.out, false)
}

type glabDiff struct {
	OldPath     string `json:"old_path"`
	NewPath     string `json:"new_path"`
	NewFile     bool   `json:"new_file"`
	RenamedFile bool   `json:"renamed_file"`
	DeletedFile bool   `json:"deleted_file"`
	Diff        string `json:"diff"`
	TooLarge    bool   `json:"too_large"`
	Collapsed   bool   `json:"collapsed"`
}

var errNotDiffList = &Failed{Words: "glab answered something that is not GitLab's list of files"}

// ParseMergeFiles decodes glab's pages of files (new glab one merged array, older glab pages one after another): a
// decode error is cut when the machine stopped reading at MaxFilesRead, else an error.
func ParseMergeFiles(stdout string, cut bool) (Files, error) {
	got := Files{Files: []File{}}
	dec := json.NewDecoder(strings.NewReader(stdout))
	patches := 0
	fail := func() (Files, error) {
		if cut {
			got.Cut = true
			return got, nil
		}
		return Files{}, errNotDiffList
	}
	for {
		if _, err := dec.Token(); err != nil { // a page's [
			if err == io.EOF {
				return got, nil
			}
			return fail()
		}
		for dec.More() {
			var raw glabDiff
			if err := dec.Decode(&raw); err != nil {
				return fail()
			}
			f := mergeFile(raw)
			if f.Patch == "" || patches+len(f.Patch) > MaxPatches {
				f.Patch, f.NoPatch = "", true
			}
			patches += len(f.Patch)
			got.Files = append(got.Files, f)
		}
		if _, err := dec.Token(); err != nil { // its ]
			return fail()
		}
	}
}

func mergeFile(raw glabDiff) File {
	status := "modified"
	switch {
	case raw.NewFile:
		status = "added"
	case raw.DeletedFile:
		status = "removed"
	case raw.RenamedFile:
		status = "renamed"
	}
	f := File{Path: raw.NewPath, Status: status, Patch: raw.Diff}
	if raw.RenamedFile {
		f.Previous = raw.OldPath
	}
	f.Additions, f.Deletions = countDiffLines(raw.Diff)
	if raw.Diff == "" || raw.TooLarge || raw.Collapsed {
		f.Patch, f.NoPatch = "", true
	}
	return f
}

func countDiffLines(diff string) (additions, deletions int) {
	for _, line := range strings.Split(diff, "\n") {
		if strings.HasPrefix(line, "@@") || strings.HasPrefix(line, `\`) {
			continue
		}
		if strings.HasPrefix(line, "+") {
			additions++
		} else if strings.HasPrefix(line, "-") {
			deletions++
		}
	}
	return additions, deletions
}
