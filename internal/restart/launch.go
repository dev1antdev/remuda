package restart

import (
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
	"github.com/dev1antdev/remuda/internal/retire"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/sessions"
)

// LaunchOf is what the pane's agent runs with, for its resume, the model "as last used": nil when its process's
// arguments are unknown (PaneInfo.AgentArgs nil) or its kind has no table.
func LaunchOf(p *coreapi.PaneInfo, answered string) *sessions.Launch {
	if p == nil || p.AgentArgs == nil {
		return nil
	}
	l := sessions.Relaunch(p.Agent, p.AgentArgs)
	if l == nil {
		return nil
	}
	if l.Model != "" && answered != "" && sessions.ModelOK(answered) && !sameModel(l.Model, answered) {
		l.StartedOn, l.Model = l.Model, answered
	}
	return l
}

// sameModel says two model names are the same model: identical once canonical, a family alias (opus, sonnet, haiku)
// matching any id of its family, any other alias matching everything.
func sameModel(started, answered string) bool {
	s, a := retire.Canonical(started), retire.Canonical(answered)
	if s == a {
		return true
	}
	if strings.ContainsAny(s, "0123456789") {
		return false
	}
	switch s {
	case "opus", "sonnet", "haiku":
		return strings.Contains(a, s)
	}
	return true
}

// NotCarried is what a resume leaves out, for the person: "" when it carries everything.
func NotCarried(kind string, l *sessions.Launch) string {
	if l == nil {
		return "its model and arguments were not recorded: " + Title(kind) + "'s defaults apply"
	}
	if len(l.Dropped) == 0 {
		return ""
	}
	line := "not carried: " + strings.Join(l.Dropped, ", ")
	if l.LeftOut {
		line += "; its other arguments were left out too"
	}
	return line
}

// Switched is the job line when the model is not the one the agent started with: "" otherwise.
func Switched(l *sessions.Launch) string {
	if l == nil || l.StartedOn == "" {
		return ""
	}
	return "on " + l.Model + ", which it last answered on (started with --model " + l.StartedOn + ")"
}

var plainWord = regexp.MustCompile(`^[A-Za-z0-9_./:=+-]+$`)

// ResumeLine is the command a resume types, for showing to the person: the agent, the resume words, the model, the
// arguments.
func ResumeLine(kind, session string, l *sessions.Launch) string {
	a, ok := agents[kind]
	if !ok {
		return ""
	}
	args, err := sessions.StartArgs(kind, l.Start(session))
	if err != nil {
		return Resume(kind, session)
	}
	words := []string{a.Kind}
	for _, word := range args {
		if plainWord.MatchString(word) {
			words = append(words, word)
		} else {
			words = append(words, script.Quote(word))
		}
	}
	return strings.Join(words, " ")
}

// ConfirmWithin is how long a resumed agent must hold its pane before its start counts: a CLI that refuses an option
// leaves at once.
var ConfirmWithin = 3 * time.Second

// OtherSession is a resumed agent that came up on another conversation than the one asked for: the conversation now
// in the pane must take its place, and the old one is kept for Reopen.
type OtherSession struct {
	Kind    string
	Pane    string
	Session string // the session the pane runs now
	Wanted  string // the session the resume asked for
}

func (e *OtherSession) Error() string {
	return Title(e.Kind) + " came up on another conversation (" + short(e.Session) + "), not " + short(e.Wanted)
}

// Confirm says whether a resume took: one fresh look ConfirmWithin after the start; nil when the pane runs an agent of
// that kind whose session is the one asked for, or not read yet; an error otherwise; a look the machine could not
// answer wraps ErrUnasked.
func Confirm(client Looker, paneID, kind, session string) error {
	time.Sleep(ConfirmWithin)
	p, found, err := Look(client, paneID)
	switch {
	case err != nil:
		return fmt.Errorf("%w: %v", ErrUnasked, err)
	case !found:
		return errors.New("the pane closed as " + Title(kind) + " started")
	case p.Agent != kind:
		return errors.New(Title(kind) + " left right after it started — an option it no longer takes, or a session it cannot open")
	}
	if sid := SessionOf(&p); sid != "" && sid != session {
		return &OtherSession{Kind: kind, Pane: paneID, Session: sid, Wanted: session}
	}
	return nil
}
