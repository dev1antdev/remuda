package chat

import (
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Claude Code's input box on a pane's screen, read for the idle sleep: whether there is a draft in it (anything the
// person typed: a non-space rune not drawn faint, the placeholder being faint) and whether the box could be read at
// all (ok=false: no box, no prompt row). Fail-safe: a screen it cannot read is never taken for an empty one.

// cell is one rune of a screen row and whether it is drawn faint.
type cell struct {
	r     rune
	faint bool
}

// ParseDraft reads a pane's screen (PaneScreen: text with SGR) for Claude Code's input box.
func ParseDraft(screen string) (draft, ok bool) {
	rows := screenRows(screen)
	plain := make([]string, len(rows))
	for i, row := range rows {
		plain[i] = rowText(row)
	}
	top := inputBoxTop(plain)
	if top < 0 {
		return false, false
	}
	bottom := -1
	for i := top + 1; i < len(plain); i++ {
		if boxEdge(plain[i]) {
			bottom = i
			break
		}
	}
	if bottom < 0 {
		return false, false
	}
	prompt := -1
	var first []cell
	for i := top + 1; i < bottom; i++ {
		if rest, found := promptCells(rows[i]); found {
			prompt, first = i, rest
			break
		}
	}
	if prompt < 0 {
		return false, false
	}
	if hasText(first) {
		return true, true
	}
	for i := prompt + 1; i < bottom; i++ {
		if hasText(contentCells(rows[i])) {
			return true, true
		}
	}
	return false, true
}

// hasText says whether the cells hold a rune that is not a space (Claude Code fills the box with no-break spaces)
// and not drawn faint.
func hasText(cells []cell) bool {
	for _, c := range cells {
		if !unicode.IsSpace(c.r) && !c.faint {
			return true
		}
	}
	return false
}

// promptCells finds the prompt row's start: the first non-space rune (a rounded box's side │ let past) is ❯ or >; it
// answers the cells after the glyph, the box's far side left out.
func promptCells(row []cell) ([]cell, bool) {
	i := 0
	for i < len(row) && unicode.IsSpace(row[i].r) {
		i++
	}
	if i < len(row) && row[i].r == '│' {
		i++
	}
	if i < len(row) && (row[i].r == '❯' || row[i].r == '>') {
		return trimSide(row[i+1:]), true
	}
	return nil, false
}

// contentCells is a row under the prompt row: spaces and a rounded box's sides left out.
func contentCells(row []cell) []cell {
	i := 0
	for i < len(row) && unicode.IsSpace(row[i].r) {
		i++
	}
	if i < len(row) && row[i].r == '│' {
		i++
	}
	return trimSide(row[i:])
}

// trimSide drops the box's side │ on the right, past any spaces.
func trimSide(cells []cell) []cell {
	end := len(cells)
	for end > 0 && unicode.IsSpace(cells[end-1].r) {
		end--
	}
	if end > 0 && cells[end-1].r == '│' {
		end--
	}
	return cells[:end]
}

func rowText(row []cell) string {
	var b strings.Builder
	for _, c := range row {
		b.WriteRune(c.r)
	}
	return b.String()
}

func screenRows(screen string) [][]cell {
	lines := strings.Split(screen, "\n")
	rows := make([][]cell, len(lines))
	for i, line := range lines {
		rows[i] = parseRow(strings.TrimSuffix(line, "\r"))
	}
	return rows
}

// parseRow splits one row of a vt screen into cells, tracking SGR faint (2 on, 0 and 22 off).
func parseRow(line string) []cell {
	var (
		out   []cell
		faint bool
	)
	for i := 0; i < len(line); {
		if line[i] == 0x1b && i+1 < len(line) {
			switch line[i+1] {
			case '[':
				j := i + 2
				for j < len(line) && (line[j] < 0x40 || line[j] > 0x7e) {
					j++
				}
				if j < len(line) {
					if line[j] == 'm' {
						faint = sgrFaint(line[i+2:j], faint)
					}
					i = j + 1
					continue
				}
				return out // a torn escape: nothing after it reads
			case ']': // an OSC: to its terminator (BEL or ESC \)
				j := i + 2
				for j < len(line) && line[j] != 0x07 && !(line[j] == 0x1b && j+1 < len(line) && line[j+1] == '\\') {
					j++
				}
				if j < len(line) {
					if line[j] == 0x07 {
						i = j + 1
					} else {
						i = j + 2
					}
					continue
				}
				return out
			}
			i++ // a lone ESC: skipped
			continue
		}
		r, size := utf8.DecodeRuneInString(line[i:])
		out = append(out, cell{r: r, faint: faint})
		i += size
	}
	return out
}

// sgrFaint applies one SGR parameter list to the faint state.
func sgrFaint(params string, faint bool) bool {
	if params == "" {
		return false
	}
	fields := strings.Split(params, ";")
	for i := 0; i < len(fields); i++ {
		f := fields[i]
		if strings.Contains(f, ":") { // compound (38:2:r:g:b): its first parameter decides
			first, _, _ := strings.Cut(f, ":")
			faint = applyFaint(codeOf(first), faint)
			continue
		}
		n := codeOf(f)
		if n == 38 || n == 48 { // extended colour: 38;5;n or 38;2;r;g;b
			if i+1 < len(fields) {
				switch codeOf(fields[i+1]) {
				case 5:
					i += 2
				case 2:
					i += 4
				}
			}
			continue
		}
		faint = applyFaint(n, faint)
	}
	return faint
}

func applyFaint(n int, faint bool) bool {
	switch n {
	case 0, 22:
		return false
	case 2:
		return true
	}
	return faint
}

func codeOf(s string) int {
	if s == "" {
		return 0
	}
	n, err := strconv.Atoi(s)
	if err != nil {
		return -1
	}
	return n
}
