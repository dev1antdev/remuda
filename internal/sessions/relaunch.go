package sessions

import (
	"regexp"
	"strings"
	"unicode"

	"github.com/dev1antdev/remuda/internal/secrets"
)

// Launch is what an agent ran with beyond its conversation: the model and the arguments a resume carries, and the
// flags it does not carry, named without their values.
type Launch struct {
	Model     string   `json:"model,omitempty"`
	Args      []string `json:"args,omitempty"`
	Dropped   []string `json:"dropped,omitempty"`
	StartedOn string   `json:"started_on,omitempty"` // the --model it started with, when it last answered on Model instead
	// LeftOut is true when other table flags were left out along with a dropped one (everything or the model alone).
	LeftOut bool `json:"left_out,omitempty"`
}

// DroppedRest and DroppedUnnamed are the fixed entries of Launch.Dropped for what is left out without a name: the
// words after the pass stopped, and a word that does not look like an option's name.
const (
	DroppedRest    = "everything after it"
	DroppedUnnamed = "an argument it did not recognise"
)

// Start is the resume of a session with the launch's model and arguments; a nil launch resumes with none.
func (l *Launch) Start(session string) Start {
	if l == nil {
		return Start{Resume: session}
	}
	return Start{Resume: session, Model: l.Model, Args: append([]string(nil), l.Args...)}
}

var modelRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/@\[\]-]{0,127}$`)

// ModelOK says a model name may go after --model: ^[A-Za-z0-9][A-Za-z0-9._:/@\[\]-]{0,127}$ and nothing in it that
// internal/secrets flags. It is used for argv's model and for the meter's alike.
func ModelOK(model string) bool {
	return modelRe.MatchString(model) && len(secrets.Scan("", model)) == 0
}

// schema says whether a flag's value fits the flag's kind: token, models, path, rule, settings or config.
type schema uint8

const (
	schemaNone schema = iota
	schemaToken
	schemaModels
	schemaPath
	schemaRule
	schemaSettings
	schemaConfig
)

// arity is how many values a flag takes.
type arity uint8

const (
	arityNone arity = iota
	arityOne
	arityVariadic
)

// option is a flag of an agent's table: its arity and the schema of every value it takes.
type option struct {
	arity  arity
	schema schema
}

// launchTables are the flags a resume carries per agent kind, with what each accepts; a flag absent here is dropped
// and named.
var launchTables = map[string]map[string]option{
	"claude": {
		"--dangerously-skip-permissions":       {},
		"--allow-dangerously-skip-permissions": {},
		"--strict-mcp-config":                  {},
		"--ide":                                {},
		"--chrome":                             {},
		"--no-chrome":                          {},
		"--verbose":                            {},
		"--brief":                              {},
		"--disable-slash-commands":             {},
		"--ax-screen-reader":                   {},
		"--permission-mode":                    {arityOne, schemaToken},
		"--agent":                              {arityOne, schemaToken},
		"--effort":                             {arityOne, schemaToken},
		"--setting-sources":                    {arityOne, schemaToken},
		"--autocompact":                        {arityOne, schemaToken},
		"--fallback-model":                     {arityOne, schemaModels},
		"--plugin-dir":                         {arityOne, schemaPath},
		"--agents":                             {arityOne, schemaPath},
		"--settings":                           {arityOne, schemaSettings},
		"--add-dir":                            {arityVariadic, schemaPath},
		"--mcp-config":                         {arityVariadic, schemaPath},
		"--allowedTools":                       {arityVariadic, schemaRule},
		"--allowed-tools":                      {arityVariadic, schemaRule},
		"--disallowedTools":                    {arityVariadic, schemaRule},
		"--disallowed-tools":                   {arityVariadic, schemaRule},
		"--tools":                              {arityVariadic, schemaRule},
	},
	"codex": {
		"--dangerously-bypass-approvals-and-sandbox": {},
		"--dangerously-bypass-hook-trust":            {},
		"--approve-for-me":                           {},
		"--search":                                   {},
		"--oss":                                      {},
		"--no-alt-screen":                            {},
		"--strict-config":                            {},
		"-p":                                         {arityOne, schemaToken},
		"--profile":                                  {arityOne, schemaToken},
		"-s":                                         {arityOne, schemaToken},
		"--sandbox":                                  {arityOne, schemaToken},
		"-a":                                         {arityOne, schemaToken},
		"--ask-for-approval":                         {arityOne, schemaToken},
		"--enable":                                   {arityOne, schemaToken},
		"--disable":                                  {arityOne, schemaToken},
		"--local-provider":                           {arityOne, schemaToken},
		"--add-dir":                                  {arityOne, schemaPath},
		"-c":                                         {arityOne, schemaConfig},
		"--config":                                   {arityOne, schemaConfig},
	},
}

// relaunchModelFlags are the flags that pick a model per agent kind.
var relaunchModelFlags = map[string]map[string]bool{
	"claude": {"--model": true},
	"codex":  {"-m": true, "--model": true},
}

// sessionArity is how a session flag takes its value: 0 none, 1 an optional value (taken only when not starting with
// "-"), 2 a required value (the next word whatever it starts with).
var sessionFlags = map[string]map[string]int{
	"claude": {
		"--session-id":   2,
		"-r":             1,
		"--resume":       1,
		"--from-pr":      1,
		"--teleport":     1,
		"-c":             0,
		"--continue":     0,
		"--fork-session": 0,
	},
	"codex": {
		"--last":                    0,
		"--all":                     0,
		"--include-non-interactive": 0,
	},
}

var (
	tokenRe    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:,+-]{0,63}$`)
	ruleRe     = regexp.MustCompile(`^(?:[A-Za-z_][A-Za-z0-9_:*-]*(?:\([A-Za-z0-9 _./:*@=+,~-]{0,200}\))?)(?:[ ,]+(?:[A-Za-z_][A-Za-z0-9_:*-]*(?:\([A-Za-z0-9 _./:*@=+,~-]{0,200}\))?))*$`)
	dropNameRe = regexp.MustCompile(`^--?[A-Za-z][A-Za-z0-9-]{0,40}$`)
)

// configKeys are the codex -c/--config keys a resume carries; any other key is dropped.
var configKeys = map[string]bool{
	"model_reasoning_effort":  true,
	"model_reasoning_summary": true,
	"model_verbosity":         true,
	"sandbox_mode":            true,
	"approval_policy":         true,
}

// Relaunch reads an agent's launch arguments (PaneInfo.AgentArgs) into what a resume carries; nil for a kind remuda
// has no table for (claude and codex have one).
func Relaunch(kind string, args []string) *Launch {
	table, ok := launchTables[kind]
	if !ok {
		return nil
	}
	l := &Launch{}
	var dropped dropList
	models := relaunchModelFlags[kind]
	sessionArity := sessionFlags[kind]
	for i := 0; i < len(args); i++ {
		word := args[i]
		if word == "--" {
			break
		}
		if !strings.HasPrefix(word, "-") {
			continue
		}
		long := strings.HasPrefix(word, "--")
		name, inline, hasInline := word, "", false
		if long {
			if at := strings.IndexByte(word, '='); at >= 0 {
				name, inline, hasInline = word[:at], word[at+1:], true
			}
		}
		if !long && len(word) > 2 {
			// a short flag with something glued to it is unknown: named by its first two characters, value never copied
			dropped.add(named(word))
			continue
		}
		if models[name] {
			value := inline
			if !hasInline {
				if i+1 >= len(args) {
					l.Model = ""
					dropped.add(named(word))
					continue
				}
				i++
				value = args[i]
			}
			if ModelOK(value) {
				l.Model = value
			} else {
				l.Model = ""
				dropped.add(named(word))
			}
			continue
		}
		if ar, isSession := sessionArity[name]; isSession {
			if !hasInline {
				switch ar {
				case 2:
					if i+1 < len(args) {
						i++
					}
				case 1:
					if i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") {
						i++
					}
				}
			}
			continue
		}
		if opt, isTable := table[name]; isTable {
			values, consumed, ok := readValues(opt, args, i, inline, hasInline)
			if ok {
				l.Args = append(l.Args, word)
				l.Args = append(l.Args, values...)
			} else {
				dropped.add(named(word))
			}
			i += consumed
			continue
		}
		// any other flag: dropped and named; a dash word after it may be its value, so the pass stops there
		dropped.add(named(word))
		if !hasInline && i+1 < len(args) && strings.HasPrefix(args[i+1], "-") {
			dropped.add(DroppedRest)
			break
		}
	}
	l.Dropped = dropped.list
	if len(l.Dropped) > 0 {
		// everything or the model alone: a partial set could widen the agent's rights
		l.LeftOut = len(l.Args) > 0
		l.Args = nil
	}
	return l
}

// readValues reads the values of a table flag: ok when every value passes its schema and the checks, consumed the
// number of following words read.
func readValues(opt option, args []string, at int, inline string, hasInline bool) (values []string, consumed int, ok bool) {
	switch opt.arity {
	case arityNone:
		if hasInline {
			return nil, 0, false
		}
		return nil, 0, true
	case arityOne:
		if hasInline {
			// the value is already in the written word ("--name=value")
			return nil, 0, allowed(opt.schema, inline)
		}
		if at+1 >= len(args) {
			return nil, 0, false
		}
		if !allowed(opt.schema, args[at+1]) {
			return nil, 1, false
		}
		return []string{args[at+1]}, 1, true
	default: // arityVariadic
		check := []string{}
		if hasInline {
			check = append(check, inline)
		}
		next := at + 1
		for next < len(args) && !strings.HasPrefix(args[next], "-") {
			values = append(values, args[next])
			check = append(check, args[next])
			next++
		}
		consumed = next - at - 1
		if len(check) == 0 {
			return nil, consumed, false
		}
		for _, v := range check {
			if !allowed(opt.schema, v) {
				return nil, consumed, false
			}
		}
		return values, consumed, true
	}
}

// allowed says a value passes the flag's schema and the common checks: no "%" or "!" (cmd expands both inside
// quotes), no trailing "\" (it escapes the closing quote in a Windows program's argv), no control character, and
// nothing internal/secrets flags.
func allowed(s schema, v string) bool {
	if strings.ContainsAny(v, "%!") || strings.HasSuffix(v, `\`) || strings.IndexFunc(v, unicode.IsControl) >= 0 {
		return false
	}
	if len(secrets.Scan("", v)) > 0 {
		return false
	}
	switch s {
	case schemaToken:
		return tokenRe.MatchString(v)
	case schemaModels:
		for _, m := range strings.Split(v, ",") {
			if !ModelOK(m) {
				return false
			}
		}
		return len(v) > 0
	case schemaPath:
		return pathOK(v)
	case schemaRule:
		return len(v) <= 1024 && ruleRe.MatchString(v)
	case schemaSettings:
		if v == denySettings {
			return true
		}
		return pathOK(v)
	case schemaConfig:
		key, value, found := strings.Cut(v, "=")
		return found && configKeys[key] && len(value) <= 64 && tokenRe.MatchString(value)
	}
	return false
}

// pathOK says a value is an absolute path: it starts with "/", a drive, or "\\\\", so a resume in another shell
// folder can never resolve it to another file.
func pathOK(v string) bool {
	if len(v) == 0 || len(v) > 4096 || strings.TrimSpace(v) != v {
		return false
	}
	if strings.Contains(v, "://") || strings.Contains(v, `"`) {
		return false
	}
	if strings.HasPrefix(v, "/") {
		return true
	}
	if strings.HasPrefix(v, `\\`) {
		return true
	}
	if len(v) >= 3 && isLetter(v[0]) && v[1] == ':' && (v[2] == '\\' || v[2] == '/') {
		return true
	}
	return false
}

func isLetter(b byte) bool { return b >= 'A' && b <= 'Z' || b >= 'a' && b <= 'z' }

// dropList is the ordered, deduplicated list of Launch.Dropped.
type dropList struct {
	list []string
	seen map[string]bool
}

func (d *dropList) add(name string) {
	if d.seen == nil {
		d.seen = map[string]bool{}
	}
	if !d.seen[name] {
		d.seen[name] = true
		d.list = append(d.list, name)
	}
}

// named is a dropped flag's name as the person sees it: a long flag up to its "=", a short flag's first two
// characters; unnamed when it does not look like an option's name or looks like a credential.
func named(word string) string {
	name := word
	if strings.HasPrefix(word, "--") {
		if at := strings.IndexByte(word, '='); at >= 0 {
			name = word[:at]
		}
	} else if len(word) > 2 {
		name = word[:2]
	}
	if dropNameRe.MatchString(name) && len(secrets.Scan("", name)) == 0 {
		return name
	}
	return DroppedUnnamed
}
