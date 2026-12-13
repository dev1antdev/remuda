package jira

import "strings"

// DefaultJQL is the list the Jira mode shows until the person writes their own: their open issues, the latest first.
const DefaultJQL = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC"

// SearchMax is how many issues one look reads; the page says when the site has more.
const SearchMax = 50

// MaxJQL and MaxText are the longest query and search text the site is asked with.
const (
	MaxJQL  = 2000
	MaxText = 200
)

// Compose is the JQL one look sends: the person's own, narrowed by the text searched for.
func Compose(jql, q string) (string, error) {
	jql, q = strings.TrimSpace(jql), strings.TrimSpace(q)
	if len(jql) > MaxJQL || len(q) > MaxText {
		return "", ErrQuery
	}
	if jql == "" {
		jql = DefaultJQL
	}
	if q == "" {
		return jql, nil
	}
	if key, ok := KeyOf(q); ok {
		return `key = "` + key + `"`, nil
	}
	filter, order := splitOrder(jql)
	out := `text ~ "` + escapeText(q) + `"`
	if filter != "" {
		out = "(" + filter + ") AND " + out
	}
	if order != "" {
		out += " " + order
	}
	return out, nil
}

// splitOrder cuts a top-level ORDER BY off a JQL: the filter, and the sort clause from ORDER BY on ("" when none).
// JQL reserves order and by, so outside a quoted string they only begin the sort clause.
func splitOrder(jql string) (filter, order string) {
	if at := topLevelOrder(jql); at >= 0 {
		return strings.TrimSpace(jql[:at]), strings.TrimSpace(jql[at:])
	}
	return strings.TrimSpace(jql), ""
}

// topLevelOrder is where the sort clause begins, -1 when the JQL has none: a scan that knows both quote styles and
// the escapes inside them.
func topLevelOrder(jql string) int {
	quote := byte(0)
	for i := 0; i < len(jql); i++ {
		c := jql[i]
		if quote != 0 {
			switch {
			case c == '\\':
				i++
			case c == quote:
				quote = 0
			}
			continue
		}
		if c == '"' || c == '\'' {
			quote = c
			continue
		}
		if !wordAt(jql, i, "order") || (i > 0 && wordByte(jql[i-1])) {
			continue
		}
		j := i + len("order")
		for j < len(jql) && isSpace(jql[j]) {
			j++
		}
		if j == i+len("order") || !wordAt(jql, j, "by") {
			continue
		}
		end := j + len("by")
		if end < len(jql) && wordByte(jql[end]) {
			continue
		}
		if end < len(jql) && !isSpace(jql[end]) {
			continue
		}
		return i
	}
	return -1
}

// wordAt says whether the JQL holds this word in any case at i.
func wordAt(jql string, i int, word string) bool {
	return i+len(word) <= len(jql) && strings.EqualFold(jql[i:i+len(word)], word)
}

// wordByte is a byte a word is made of; the bytes of a non-ASCII letter count, so a letter before order keeps it a word.
func wordByte(c byte) bool {
	return c == '_' || c == '.' || c >= 0x80 ||
		(c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
}

func isSpace(c byte) bool { return c == ' ' || c == '\t' || c == '\n' || c == '\r' }

// escapeText makes the search text a quoted JQL string: a backslash and a quote are escaped.
func escapeText(q string) string {
	return strings.ReplaceAll(strings.ReplaceAll(q, `\`, `\\`), `"`, `\"`)
}
