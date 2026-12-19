// The per-machine search index: a SQLite file in remuda's state dir holding the raw JSONL lines of every
// transcript a search has listed whose records carry a prompt or an answer text (matchLine(line, "") is ok), with
// each file's offset, fingerprints and a skip cursor for over-long records. Catch-up reads only what was appended
// since the last search, under a time budget; anything not indexed or not verifiable is sieved live (scan.go), and
// every index failure falls back to that plain scan. The file's format is a cache: deleting <state dir>/search/ while
// no search runs is always safe, and a corrupt index is logged and left alone for the person to delete.

package search

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"time"

	_ "modernc.org/sqlite" // the driver, pure Go: already linked for opencode and the backup
)

const (
	schemaVersion = 3
	headLen       = 1024
	anchorLen     = 64
	indexBudget   = 5 * time.Second
)

var indexChunk int64 = 8 << 20

// afterChunkRead and afterStatBeforeCommit let a test rewrite a transcript between reading its chunk and COMMIT,
// before and after the final descriptor stat. Tests only.
var (
	afterChunkRead        = func() {}
	afterStatBeforeCommit = func() {}
)

// IndexPath is a machine's search index inside its state dir.
func IndexPath(stateDir string) string {
	return filepath.Join(stateDir, "search", "index.db")
}

// indexURI opens path read-write in WAL mode, its lock waits bounded at 250 ms. A Windows drive path becomes
// file:///C:/… (a bare C: would be read as the URI's authority and refused).
func indexURI(path string) string {
	p := filepath.ToSlash(path)
	if len(p) >= 2 && p[1] == ':' && (p[0] >= 'A' && p[0] <= 'Z' || p[0] >= 'a' && p[0] <= 'z') {
		p = "/" + p
	}
	return (&url.URL{
		Scheme:   "file",
		Path:     p,
		RawQuery: "_pragma=busy_timeout(250)&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)",
	}).String()
}

type index struct {
	db   *sql.DB
	conn *sql.Conn
	now  func() time.Time
}

type fileRow struct {
	id                       int64
	path                     string
	offset, skip             int64
	size, mtime              int64
	head, anchor, skipAnchor []byte
	prevOffset               int64
	prevAnchor               []byte
	prevSkipOffset           int64
	prevSkipAnchor           []byte
}

func blob(b []byte) []byte {
	if b == nil {
		return []byte{}
	}
	return b
}

func openIndex(path string) (*index, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", indexURI(path))
	if err != nil {
		return nil, err
	}
	ctx := context.Background()
	conn, err := db.Conn(ctx)
	if err != nil {
		db.Close()
		return nil, err
	}
	x := &index{db: db, conn: conn, now: time.Now}
	if err := x.migrate(ctx); err != nil {
		x.close()
		return nil, err
	}
	return x, nil
}

func (x *index) close() {
	if x.conn != nil {
		_ = x.conn.Close()
	}
	if x.db != nil {
		_ = x.db.Close()
	}
}

func (x *index) rollback(ctx context.Context, err error) error {
	_, _ = x.conn.ExecContext(ctx, "ROLLBACK")
	return err
}

func (x *index) migrate(ctx context.Context) error {
	var version int
	if err := x.conn.QueryRowContext(ctx, "PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if version == schemaVersion {
		return nil
	}
	if _, err := x.conn.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
		return err
	}
	for _, stmt := range []string{
		"DROP TABLE IF EXISTS lines",
		"DROP TABLE IF EXISTS files",
		`CREATE TABLE files (
			id          INTEGER PRIMARY KEY,
			path        TEXT NOT NULL UNIQUE,
			offset      INTEGER NOT NULL,
			skip        INTEGER NOT NULL,
			skip_anchor BLOB NOT NULL,
			size        INTEGER NOT NULL,
			mtime       INTEGER NOT NULL,
			head             BLOB NOT NULL,
			anchor           BLOB NOT NULL,
			prev_offset      INTEGER NOT NULL,
			prev_anchor      BLOB NOT NULL,
			prev_skip_offset INTEGER NOT NULL,
			prev_skip_anchor BLOB NOT NULL
		)`,
		`CREATE TABLE lines (
			file INTEGER NOT NULL,
			at   INTEGER NOT NULL,
			ts   INTEGER NOT NULL,
			line BLOB NOT NULL,
			PRIMARY KEY (file, at)
		)`,
		"CREATE INDEX lines_by_ts ON lines(ts)",
		"PRAGMA user_version = 3",
	} {
		if _, err := x.conn.ExecContext(ctx, stmt); err != nil {
			return x.rollback(ctx, err)
		}
	}
	if _, err := x.conn.ExecContext(ctx, "COMMIT"); err != nil {
		return x.rollback(ctx, err)
	}
	return nil
}

// validPrefix says whether fh's first size bytes still start with the indexed head, end the indexed offset with
// its anchor, and end the predecessor boundary (the offset the last chunk was committed from) with its anchor —
// so a rewrite of the already indexed prefix during a commit is caught.
func validPrefix(fh *os.File, size int64, row fileRow) bool {
	if size < row.offset {
		return false
	}
	want := int64(len(row.head))
	if want > size {
		want = size
	}
	if want > 0 {
		buf := make([]byte, want)
		if n, err := fh.ReadAt(buf, 0); n < len(buf) || (err != nil && err != io.EOF) {
			return false
		}
		if !bytes.Equal(buf, row.head[:want]) {
			return false
		}
	}
	if len(row.anchor) > 0 {
		if int64(len(row.anchor)) > row.offset {
			return false
		}
		buf := make([]byte, len(row.anchor))
		if n, err := fh.ReadAt(buf, row.offset-int64(len(row.anchor))); n < len(buf) || (err != nil && err != io.EOF) {
			return false
		}
		if !bytes.Equal(buf, row.anchor) {
			return false
		}
	}
	if row.prevOffset > 0 && !anchorAt(fh, row.prevOffset, row.prevAnchor) {
		return false
	}
	if row.prevSkipOffset > 0 && !anchorAt(fh, row.prevSkipOffset, row.prevSkipAnchor) {
		return false
	}
	return true
}

// anchorAt says whether the bytes ending at off in fh equal anchor.
func anchorAt(fh *os.File, off int64, anchor []byte) bool {
	if off <= 0 || len(anchor) == 0 || int64(len(anchor)) > off {
		return false
	}
	buf := make([]byte, len(anchor))
	if n, err := fh.ReadAt(buf, off-int64(len(anchor))); n < len(buf) || (err != nil && err != io.EOF) {
		return false
	}
	return bytes.Equal(buf, anchor)
}

// byteWindow is the last anchorLen bytes read.
type byteWindow struct{ buf []byte }

func (w *byteWindow) load(seed []byte) {
	if len(seed) > anchorLen {
		seed = seed[len(seed)-anchorLen:]
	}
	w.buf = append(w.buf[:0], seed...)
}

func (w *byteWindow) write(p []byte) {
	if len(p) == 0 {
		return
	}
	if len(p) >= anchorLen {
		w.buf = append(w.buf[:0], p[len(p)-anchorLen:]...)
		return
	}
	buf := append(w.buf, p...)
	if len(buf) > anchorLen {
		buf = buf[len(buf)-anchorLen:]
	}
	w.buf = buf
}

func (w *byteWindow) writeByte(b byte) {
	buf := append(w.buf, b)
	if len(buf) > anchorLen {
		buf = buf[len(buf)-anchorLen:]
	}
	w.buf = buf
}

func (w *byteWindow) snapshot() []byte {
	if len(w.buf) == 0 {
		return nil
	}
	return append([]byte(nil), w.buf...)
}

// completeLines reads [start, end) of r and calls fn for every newline-terminated line with its start offset,
// dropping a line whose bytes including its newline exceed max. It never consumes an unterminated final line.
// Every fingerprint it returns is taken from the bytes it read: anchor ends at offset, skipAt ends at skipTo.
// skip > start resumes discarding an over-long record at skip (window seeded with skipAnchor). After every
// fragment read it calls stop(bytes read in this call, whether a newline was consumed in this call); when stop
// returns true it returns at once with offset at the last consumed newline (or start) and skipTo at the position
// reached when inside a record already over max, else 0. done says [start, end) was read to its end.
func completeLines(r io.ReaderAt, start, skip, end int64, startAnchor, skipAnchor []byte, max int,
	stop func(read int64, consumed bool) bool, fn func(at int64, line []byte)) (offset, skipTo int64, anchor, skipAt []byte, done bool, err error) {
	if end < start {
		end = start
	}
	offset = start
	anchor = append([]byte(nil), startAnchor...)
	window := &byteWindow{}
	pos := start
	lineStart := start
	var acc []byte
	skipping := false
	if skip > start && skip <= end {
		window.load(skipAnchor)
		pos = skip
		skipping = true
	} else {
		window.load(startAnchor)
	}
	var read int64
	consumed := false
	atEOF := false
	const fragment = 64 * 1024
	buf := make([]byte, fragment)
	for pos < end && !atEOF {
		n := int64(len(buf))
		if end-pos < n {
			n = end - pos
		}
		got, rerr := r.ReadAt(buf[:n], pos)
		if got > 0 {
			data := buf[:got]
			for len(data) > 0 {
				i := bytes.IndexByte(data, '\n')
				if i < 0 {
					window.write(data)
					if !skipping {
						acc = append(acc, data...)
						if len(acc) >= max {
							skipping = true
							acc = acc[:0]
						}
					}
					pos += int64(len(data))
					data = nil
					break
				}
				seg := data[:i]
				if skipping {
					window.write(seg)
					window.writeByte('\n')
					pos += int64(len(seg)) + 1
					consumed = true
					offset = pos
					anchor = window.snapshot()
					skipping = false
					acc = acc[:0]
					lineStart = pos
					data = data[i+1:]
					continue
				}
				acc = append(acc, seg...)
				total := len(acc) + 1 // with its newline
				window.write(seg)
				window.writeByte('\n')
				if total <= max {
					line := make([]byte, len(acc))
					copy(line, acc)
					fn(lineStart, line)
				}
				pos += int64(len(seg)) + 1
				consumed = true
				offset = pos
				anchor = window.snapshot()
				acc = acc[:0]
				lineStart = pos
				data = data[i+1:]
			}
		}
		read += int64(got)
		if rerr != nil {
			if rerr == io.EOF {
				atEOF = true
			} else {
				return offset, skipTo, anchor, nil, false, rerr
			}
		}
		if atEOF {
			break
		}
		if stop != nil && stop(read, consumed) {
			break
		}
	}
	if pos > offset && skipping {
		skipTo = pos
		skipAt = window.snapshot()
	}
	done = pos >= end || atEOF
	return offset, skipTo, anchor, skipAt, done, nil
}

// refresh takes one fresh stat of every listed file: the trust check and the live tail use it.
func refresh(files []scanFile) {
	for i := range files {
		files[i].now = -1
		info, err := os.Stat(files[i].path)
		if err != nil {
			continue
		}
		files[i].now = info.Size()
		files[i].nowMod = info.ModTime()
	}
}

// catchUp reads what was appended to the listed files, newest first, until deadline. Per-file problems skip the
// file; a transaction or SQL problem ends the pass (every index failure falls back to the plain scan).
func (x *index) catchUp(files []scanFile, deadline time.Time) {
	ctx := context.Background()
	ordered := append([]scanFile(nil), files...)
	sort.SliceStable(ordered, func(i, j int) bool { return ordered[i].mod.After(ordered[j].mod) })
	for _, f := range ordered {
		if x.now().After(deadline) {
			return
		}
		for {
			if x.now().After(deadline) {
				break
			}
			more, err := x.catchUpFile(ctx, f, deadline)
			if err != nil {
				return
			}
			if !more {
				break
			}
		}
	}
}

// catchUpFile processes one chunk of one file in a BEGIN IMMEDIATE transaction. It returns more=true when the
// chunk stopped at the byte budget with the file unfinished and before the deadline, so another chunk is due.
func (x *index) catchUpFile(ctx context.Context, f scanFile, deadline time.Time) (bool, error) {
	if _, err := x.conn.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
		return false, err
	}
	skipFile := func() (bool, error) {
		_, _ = x.conn.ExecContext(ctx, "ROLLBACK")
		return false, nil
	}
	var row fileRow
	found := false
	res := x.conn.QueryRowContext(ctx, `SELECT id, path, offset, skip, size, mtime, head, anchor, skip_anchor, prev_offset, prev_anchor, prev_skip_offset, prev_skip_anchor FROM files WHERE path = ?`, f.path)
	switch err := res.Scan(&row.id, &row.path, &row.offset, &row.skip, &row.size, &row.mtime, &row.head, &row.anchor, &row.skipAnchor, &row.prevOffset, &row.prevAnchor, &row.prevSkipOffset, &row.prevSkipAnchor); {
	case err == nil:
		found = true
	case errors.Is(err, sql.ErrNoRows):
	default:
		return false, x.rollback(ctx, err)
	}
	if found && row.size == f.size && row.mtime == f.mod.UnixNano() {
		if _, err := x.conn.ExecContext(ctx, "COMMIT"); err != nil {
			return false, x.rollback(ctx, err)
		}
		return false, nil
	}
	fh, err := openTranscript(f.path)
	if err != nil {
		return skipFile()
	}
	defer fh.Close()
	// The descriptor's metadata before and after the chunk: a file rewritten while the chunk is read must not let
	// its old rows be certified with the rewritten version's fingerprints.
	before, err := fh.Stat()
	if err != nil {
		return skipFile()
	}
	if before.Size() != f.size || before.ModTime().UnixNano() != f.mod.UnixNano() {
		return skipFile() // the file moved on since the listing; the next search catches up from a fresh listing
	}
	hl := f.size
	if hl > headLen {
		hl = headLen
	}
	if hl < 0 {
		hl = 0
	}
	head := make([]byte, hl)
	if hl > 0 {
		n, herr := fh.ReadAt(head, 0)
		if herr != nil && herr != io.EOF {
			return skipFile()
		}
		head = head[:n]
	}
	var id int64
	offset, skip := int64(0), int64(0)
	var anchor, skipAnchor []byte
	if found {
		id = row.id
		if validPrefix(fh, f.size, row) {
			offset = row.offset
			anchor = row.anchor
			if row.skip > row.offset && f.size >= row.skip && anchorAt(fh, row.skip, row.skipAnchor) {
				skip = row.skip
				skipAnchor = row.skipAnchor
			}
		} else {
			if _, err := x.conn.ExecContext(ctx, "DELETE FROM lines WHERE file = ?", row.id); err != nil {
				return false, x.rollback(ctx, err)
			}
		}
	} else {
		ins, ierr := x.conn.ExecContext(ctx, `INSERT INTO files(path, offset, skip, skip_anchor, size, mtime, head, anchor, prev_offset, prev_anchor, prev_skip_offset, prev_skip_anchor) VALUES (?, 0, 0, ?, -1, -1, ?, ?, 0, ?, 0, ?)`,
			f.path, []byte{}, blob(head), []byte{}, []byte{}, []byte{})
		if ierr != nil {
			return false, x.rollback(ctx, ierr)
		}
		id, err = ins.LastInsertId()
		if err != nil {
			return false, x.rollback(ctx, err)
		}
	}
	var cbErr error
	insert := func(at int64, line []byte) {
		if cbErr != nil {
			return
		}
		m, ok := matchLine(f.format, line, "")
		if !ok {
			return
		}
		ts := int64(0)
		if !m.Ts.IsZero() {
			ts = m.Ts.UnixNano()
		}
		if _, err := x.conn.ExecContext(ctx, "INSERT OR IGNORE INTO lines(file, at, ts, line) VALUES (?, ?, ?, ?)", id, at, ts, line); err != nil {
			cbErr = err
		}
	}
	stop := func(read int64, consumed bool) bool {
		if x.now().After(deadline) {
			return true
		}
		return read >= indexChunk && consumed
	}
	newOffset, skipTo, newAnchor, skipAt, done, cerr := completeLines(fh, offset, skip, f.size, anchor, skipAnchor, lineCap, stop, insert)
	if cerr != nil {
		return skipFile()
	}
	if cbErr != nil {
		return false, x.rollback(ctx, cbErr)
	}
	afterChunkRead() // lets a test rewrite the file after its lines were read and before COMMIT
	after, serr := fh.Stat()
	if serr != nil {
		return skipFile()
	}
	if after.Size() != before.Size() || !after.ModTime().Equal(before.ModTime()) {
		return skipFile()
	}
	if after.Size() < newOffset || (skipTo > 0 && after.Size() < skipTo) {
		return skipFile()
	}
	afterStatBeforeCommit() // lets a test rewrite the file after the last stat and before COMMIT
	size, mtime := int64(-1), int64(-1)
	if done {
		size, mtime = f.size, f.mod.UnixNano()
	}
	// The boundaries this chunk started from stay beside the new one as the predecessor (and the skip cursor it
	// resumed from, if any): should the file be rewritten during the commit, the next validation checks them all and
	// rejects the stale prefix.
	prevOffset := int64(0)
	var prevAnchor []byte
	if offset > 0 {
		prevOffset, prevAnchor = offset, anchor
	}
	prevSkipOffset := int64(0)
	var prevSkipAnchor []byte
	if skip > offset {
		prevSkipOffset, prevSkipAnchor = skip, skipAnchor
	}
	if _, err := x.conn.ExecContext(ctx,
		`UPDATE files SET offset = ?, skip = ?, skip_anchor = ?, size = ?, mtime = ?, head = ?, anchor = ?, prev_offset = ?, prev_anchor = ?, prev_skip_offset = ?, prev_skip_anchor = ? WHERE id = ?`,
		newOffset, skipTo, blob(skipAt), size, mtime, blob(head), blob(newAnchor), prevOffset, blob(prevAnchor), prevSkipOffset, blob(prevSkipAnchor), id); err != nil {
		return false, x.rollback(ctx, err)
	}
	if _, err := x.conn.ExecContext(ctx, "COMMIT"); err != nil {
		return false, x.rollback(ctx, err)
	}
	return !done && !x.now().After(deadline), nil
}

// purge removes the rows of indexed files that are no longer on disk.
func (x *index) purge(files []scanFile, deadline time.Time) {
	if x.now().After(deadline) {
		return
	}
	ctx := context.Background()
	listed := map[string]bool{}
	for _, f := range files {
		listed[f.path] = true
	}
	rows, err := x.conn.QueryContext(ctx, "SELECT id, path FROM files")
	if err != nil {
		return
	}
	type entry struct {
		id   int64
		path string
	}
	var all []entry
	for rows.Next() {
		var e entry
		if rows.Scan(&e.id, &e.path) == nil {
			all = append(all, e)
		}
	}
	rows.Close()
	var gone []int64
	for _, e := range all {
		if listed[e.path] {
			continue
		}
		if x.now().After(deadline) {
			break
		}
		info, lerr := os.Lstat(e.path)
		if lerr == nil && info.Mode().IsRegular() {
			continue
		}
		if lerr != nil && !errors.Is(lerr, fs.ErrNotExist) {
			continue
		}
		gone = append(gone, e.id)
	}
	if len(gone) == 0 {
		return
	}
	if _, err := x.conn.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
		return
	}
	for _, id := range gone {
		if _, err := x.conn.ExecContext(ctx, "DELETE FROM lines WHERE file = ?", id); err != nil {
			_, _ = x.conn.ExecContext(ctx, "ROLLBACK")
			return
		}
		if _, err := x.conn.ExecContext(ctx, "DELETE FROM files WHERE id = ?", id); err != nil {
			_, _ = x.conn.ExecContext(ctx, "ROLLBACK")
			return
		}
	}
	if _, err := x.conn.ExecContext(ctx, "COMMIT"); err != nil {
		_, _ = x.conn.ExecContext(ctx, "ROLLBACK")
	}
}

// query answers from the index inside one read snapshot: a listed file's rows below a validated offset, checked
// with the same matcher as the live scan. It sets files[i].skip for a trusted file whose open failed.
func (x *index) query(files []scanFile, q string, since time.Time, limit int) ([]scanHit, map[string]int64, error) {
	ctx := context.Background()
	if _, err := x.conn.ExecContext(ctx, "BEGIN"); err != nil {
		return nil, nil, err
	}
	fail := func(err error) ([]scanHit, map[string]int64, error) {
		_, _ = x.conn.ExecContext(ctx, "ROLLBACK")
		return nil, nil, err
	}
	rows, err := x.conn.QueryContext(ctx, "SELECT id, path, offset, skip, size, mtime, head, anchor, skip_anchor, prev_offset, prev_anchor, prev_skip_offset, prev_skip_anchor FROM files")
	if err != nil {
		return fail(err)
	}
	byPath := map[string]fileRow{}
	for rows.Next() {
		var r fileRow
		if err := rows.Scan(&r.id, &r.path, &r.offset, &r.skip, &r.size, &r.mtime, &r.head, &r.anchor, &r.skipAnchor, &r.prevOffset, &r.prevAnchor, &r.prevSkipOffset, &r.prevSkipAnchor); err != nil {
			rows.Close()
			return fail(err)
		}
		byPath[r.path] = r
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return fail(err)
	}
	rows.Close()

	from := map[string]int64{}
	byID := map[int64]scanFile{}
	for i := range files {
		f := &files[i]
		if f.now < 0 {
			continue
		}
		row, ok := byPath[f.path]
		if !ok {
			continue
		}
		if f.now == row.size && f.nowMod.UnixNano() == row.mtime {
			fh, oerr := openOnly(f.path)
			if oerr != nil {
				f.skip = true
				continue
			}
			fh.Close()
			from[f.path] = row.offset
			byID[row.id] = *f
			continue
		}
		fh, oerr := openTranscript(f.path)
		if oerr != nil {
			continue
		}
		okPrefix := validPrefix(fh, f.now, row)
		fh.Close()
		if !okPrefix {
			continue
		}
		from[f.path] = row.offset
		byID[row.id] = *f
	}
	var hits []scanHit
	if len(byID) > 0 {
		ids := make([]int64, 0, len(byID))
		for id := range byID {
			ids = append(ids, id)
		}
		sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
		idsJSON, _ := json.Marshal(ids)
		stmt := "SELECT file, at, ts, line FROM lines WHERE file IN (SELECT value FROM json_each(?))"
		args := []any{string(idsJSON)}
		if !since.IsZero() {
			stmt += " AND ts >= ?"
			args = append(args, since.UnixNano())
		}
		stmt += " ORDER BY ts DESC"
		lrows, lerr := x.conn.QueryContext(ctx, stmt, args...)
		if lerr != nil {
			return fail(lerr)
		}
		var pats [][]byte
		seen := map[string]bool{}
		for _, v := range spellings(q) {
			if !seen[v] {
				seen[v] = true
				pats = append(pats, []byte(v))
			}
		}
		var floor int64
		floorSet := false
		for lrows.Next() {
			var fileID, at, ts int64
			var line []byte
			if err := lrows.Scan(&fileID, &at, &ts, &line); err != nil {
				lrows.Close()
				return fail(err)
			}
			if floorSet && ts < floor {
				break
			}
			f, ok := byID[fileID]
			if !ok || at >= from[f.path] {
				continue
			}
			if !anyOf(line, pats) {
				continue
			}
			m, ok := matchLine(f.format, line, q)
			if !ok || (!since.IsZero() && m.Ts.Before(since)) {
				continue
			}
			hits = append(hits, scanHit{ts: m.Ts, line: whereOf(f) + string(line)})
			if len(hits) >= limit {
				floor, floorSet = ts, true
			}
		}
		if err := lrows.Err(); err != nil {
			lrows.Close()
			return fail(err)
		}
		lrows.Close()
	}
	if _, err := x.conn.ExecContext(ctx, "COMMIT"); err != nil {
		return fail(err)
	}
	return hits, from, nil
}
