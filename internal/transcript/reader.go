package transcript

import (
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/rpath"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/shell"
	"github.com/dev1antdev/remuda/internal/text"
)

// Reader reads the session files on one machine: in process here, by script
// over ssh with the remote tail cached and grown by delta. It also finds the
// file herdr's agent_session names and follows a conversation through the
// files a compaction moved it to.
type Reader struct {
	host shell.Host

	mu           sync.Mutex
	tails        map[string]*cachedTail // remote files by path
	sessionPath  map[sessionKey]string  // session id and root generation -> resolved path
	sessionAt    map[sessionKey]time.Time
	sessionMiss  map[sessionKey]time.Time
	continuation map[string]continuation // session file -> its continuation, as last looked
	predecessor  map[string]string       // session file -> the file it continues ("" when none)
	recorded     map[string]recordedStep // session file -> its continued-in predecessor, as last looked
	learnedRoots map[Format]map[string]time.Time
	kept         KeptRoots // the folders and conversations that outlive this run, see Keeping
	store        *RootStore
	keptAt       time.Time // when the kept folders were last checked to be there
	active       map[string]activeSession
	pidSessions  map[int]pidSession // the session a process with this pid was in, and the since-boot that made it that one
	rootVersion  uint64
	subTails     map[string]*cachedTail // remote subagent files by path
	subagents    map[string]*subagentEntry
	subagentUses uint64                // the use count behind subagentEntry.used
	subDirs      map[string]dirListing // a remote session's subagent folder, as listed a moment ago
	metas        map[string]cachedMeta // the subagents' meta files as read, by path
}

type cachedTail struct {
	version Version
	data    []byte
	read    time.Time // when it was last asked for
}

type continuation struct {
	next string
	at   time.Time
}

// recordedStep is a continued-in predecessor: a found file stands for good, a complete scan finding none for a minute.
type recordedStep struct {
	prev string
	at   time.Time
}

type sessionKey struct {
	format      Format
	cwd, id     string
	rootVersion uint64
}

type activeSession struct {
	path  string
	until time.Time
}

const (
	remoteTailCap = 8 * 1024 * 1024 // the most of one remote file kept
	// what each cache of a machine's remote files holds at most: a wall of busy agents reads every file in turn
	remoteTailsBudget    = 128 << 20
	remoteSubTailsBudget = 64 << 20
	// a tail asked for this recently is not pushed out for a file not cached yet: the next read would fetch it whole again
	recentlyRead = time.Minute
	// how long a folder an agent named for itself is trusted after a process last named it
	learnedRootTTL = 10 * time.Minute
	// how long a Codex id's resolved file stands before it is looked up again: a revert writes a newer file at once
	codexResolveFresh = 2 * time.Second
	// how often the folders kept from earlier runs are checked to be still there: one that is gone is forgotten
	keptCheck = 10 * time.Minute
)

// NewReader reads the transcripts on host.
func NewReader(host shell.Host) *Reader {
	return &Reader{host: host, tails: map[string]*cachedTail{}, sessionPath: map[sessionKey]string{}, sessionAt: map[sessionKey]time.Time{}, sessionMiss: map[sessionKey]time.Time{},
		continuation: map[string]continuation{}, predecessor: map[string]string{}, recorded: map[string]recordedStep{},
		learnedRoots: map[Format]map[string]time.Time{},
		kept:         KeptRoots{Roots: map[Format][]string{}, Sessions: map[string]string{}},
		active:       map[string]activeSession{},
		pidSessions:  map[int]pidSession{},
		subTails:     map[string]*cachedTail{}, subagents: map[string]*subagentEntry{}, subDirs: map[string]dirListing{}, metas: map[string]cachedMeta{}}
}

// Keeping loads what store kept for this machine and saves what the reader learns there: the folders its agents named
// for themselves and the file each conversation was read in, so the next run of remuda finds them again.
func (r *Reader) Keeping(store *RootStore) *Reader {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.store, r.kept = store, copyKept(store.Loaded(r.host.ID()))
	return r
}

// addRoot keeps a folder an agent named for itself after an accepted process read, for a while: its session is found
// under it until no accepted read renews it.
func (r *Reader) addRoot(f Format, dir string) {
	if f != Claude && f != Codex {
		return
	}
	style := rpath.For(r.host.Home())
	dir = style.Clean(dir)
	if dir == "" || !style.IsAbs(dir) {
		return
	}
	for _, fallback := range RootsOf(r.host.Home())[f] {
		if style.Equal(fallback, dir) {
			return
		}
	}
	now := time.Now()
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.learnedRoots[f] == nil {
		r.learnedRoots[f] = map[string]time.Time{}
	}
	until, known := r.learnedRoots[f][dir]
	r.learnedRoots[f][dir] = now.Add(learnedRootTTL)
	if !known || !until.After(now) {
		r.bumpRootsLocked()
	}
	if !slices.Contains(r.kept.Roots[f], dir) {
		r.kept.Roots[f] = append(r.kept.Roots[f], dir)
		r.saveKeptLocked()
	}
}

// bumpRootsLocked starts another root generation and drops what was resolved against the one before. The caller holds r.mu.
func (r *Reader) bumpRootsLocked() {
	r.rootVersion++
	for key := range r.sessionPath {
		if key.rootVersion != r.rootVersion {
			delete(r.sessionPath, key)
			delete(r.sessionAt, key)
		}
	}
	for key := range r.sessionMiss {
		if key.rootVersion != r.rootVersion {
			delete(r.sessionMiss, key)
		}
	}
}

// rememberSession keeps the file an accepted process read named, so a copy of the same id under another root cannot be
// opened before the agent's live one.
func (r *Reader) rememberSession(id, path string) {
	if id == "" || path == "" {
		return
	}
	now := time.Now()
	r.mu.Lock()
	defer r.mu.Unlock()
	for known, session := range r.active {
		if !session.until.After(now) {
			delete(r.active, known)
		}
	}
	r.active[id] = activeSession{path: path, until: now.Add(learnedRootTTL)}
	if r.kept.Sessions[id] != path {
		r.kept.Sessions[id] = path
		r.saveKeptLocked()
	}
}

// activePath is the file an accepted process read named: the live one while that read is fresh, else the one kept from
// an earlier run. kept says it came from the kept set, so whether it is still there has yet to be asked.
func (r *Reader) activePath(id string) (path string, kept bool) {
	now := time.Now()
	r.mu.Lock()
	defer r.mu.Unlock()
	if session, ok := r.active[id]; ok {
		if session.until.After(now) {
			return session.path, false
		}
		delete(r.active, id)
	}
	path, kept = r.kept.Sessions[id], r.kept.Sessions[id] != ""
	return path, kept
}

// regularSession says a session path is a regular file on the machine.
func (r *Reader) regularSession(path string) bool {
	if r.host.Local() {
		return sessionFile(path)
	}
	_, err := shell.Text(r.host, "if "+remoteSessionFile(path)+"; then exit 0; else exit 1; fi", 10*time.Second)
	return err == nil
}

// Roots is this machine's session folders: its home's own, every folder an agent named for itself that this reader
// kept — whether its process read is still fresh or the agent stopped long ago — and the ones a running process named
// since. A folder found gone is forgotten. It is a copy: a scanner may keep it.
func (r *Reader) Roots() Roots {
	r.forgetGone()
	roots, style := RootsOf(r.host.Home()), rpath.For(r.host.Home())
	r.mu.Lock()
	defer r.mu.Unlock()
	for f, dirs := range r.kept.Roots {
		roots[f] = appendMissing(roots[f], style, dirs...)
	}
	for f, learned := range r.learnedRoots {
		for dir := range learned {
			roots[f] = appendMissing(roots[f], style, dir)
		}
	}
	return roots
}

// appendMissing is list with the folders not already in it.
func appendMissing(list []string, style rpath.Style, dirs ...string) []string {
	for _, dir := range dirs {
		known := false
		for _, have := range list {
			if style.Equal(have, dir) {
				known = true
				break
			}
		}
		if !known {
			list = append(list, dir)
		}
	}
	return list
}

// forgetGone drops the kept folders that are no longer on the machine, checked at most every keptCheck: one the machine
// could not be asked about stays.
func (r *Reader) forgetGone() {
	r.mu.Lock()
	if !r.keptAt.IsZero() && time.Since(r.keptAt) < keptCheck {
		r.mu.Unlock()
		return
	}
	r.keptAt = time.Now()
	kept := copyKept(r.kept)
	r.mu.Unlock()
	gone := map[Format][]string{}
	for f, dirs := range kept.Roots {
		for _, dir := range dirs {
			if r.gone(dir) {
				gone[f] = append(gone[f], dir)
			}
		}
	}
	if len(gone) == 0 {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for f, dirs := range gone {
		for _, dir := range dirs {
			r.kept.Roots[f] = slices.DeleteFunc(r.kept.Roots[f], func(have string) bool { return have == dir })
		}
	}
	r.saveKeptLocked()
}

// gone says whether a folder is no longer on the machine; one it could not be asked about is kept.
func (r *Reader) gone(dir string) bool {
	if r.host.Local() {
		info, err := os.Stat(dir)
		return errors.Is(err, os.ErrNotExist) || err == nil && !info.IsDir()
	}
	out, err := shell.Text(r.host, "if [ -d "+script.Quote(dir)+" ]; then echo yes; else echo no; fi", 10*time.Second)
	return err == nil && strings.TrimSpace(out) == "no"
}

// saveKeptLocked writes what outlives this run; the caller holds r.mu.
func (r *Reader) saveKeptLocked() {
	if r.store != nil {
		r.store.Keep(r.host.ID(), r.kept)
	}
}

// rootsSnapshot is Roots with the generation it was read at, so a resolved path is never cached against another set.
func (r *Reader) rootsSnapshot() (Roots, uint64) {
	roots, style := RootsOf(r.host.Home()), rpath.For(r.host.Home())
	now := time.Now()
	r.mu.Lock()
	defer r.mu.Unlock()
	expired := false
	for f, learned := range r.learnedRoots {
		for dir, until := range learned {
			if !until.After(now) {
				delete(learned, dir)
				expired = true
				continue
			}
			known := false
			for _, fallback := range roots[f] {
				if style.Equal(fallback, dir) {
					known = true
					break
				}
			}
			if !known {
				roots[f] = append(roots[f], dir)
			}
		}
	}
	if expired {
		r.bumpRootsLocked()
	}
	return roots, r.rootVersion
}

// open opens a session file in the folder it belongs to: locally inside that root's own confinement, remotely as
// OpenSession checks it.
func (r *Reader) open(path string) (*os.File, error) {
	if r.host.Local() {
		style := rpath.For(r.host.Home())
		for _, dirs := range r.Roots() {
			for _, root := range dirs {
				if rel, ok := style.Rel(root, path); ok && rel != "." {
					return OpenInRoot(root, path)
				}
			}
		}
	}
	return OpenSession(path)
}

// Version stats the session file; the version doubles as the ETag.
func (r *Reader) Version(path string) (Version, error) {
	if IsOpencode(path) {
		return r.opencodeVersion(path)
	}
	if r.host.Local() {
		f, err := r.open(path)
		if err != nil {
			return Version{}, err
		}
		defer f.Close()
		info, err := f.Stat()
		if err != nil {
			return Version{}, err
		}
		return Version{Size: info.Size(), MTime: info.ModTime().UnixNano()}, nil
	}
	out, err := shell.Text(r.host, script.Stat(script.Quote(path), "%s %Y", "%z %m"), 10*time.Second)
	if err != nil {
		return Version{}, err
	}
	var v Version
	if _, err := fmt.Sscanf(out, "%d %d", &v.Size, &v.MTime); err != nil {
		return Version{}, fmt.Errorf("stat %s: %q", path, out)
	}
	return v, nil
}

// DirVersions is the size and mtime of every .jsonl directly in dir, in one round trip; a missing dir is an empty map.
func (r *Reader) DirVersions(dir string) (map[string]Version, error) {
	return r.dirVersions(dir, ".jsonl")
}

// dirVersions is DirVersions for the files of the given suffixes.
func (r *Reader) dirVersions(dir string, suffixes ...string) (map[string]Version, error) {
	out := map[string]Version{}
	named := func(name string) bool {
		for _, suffix := range suffixes {
			if strings.HasSuffix(name, suffix) {
				return true
			}
		}
		return false
	}
	if r.host.Local() {
		entries, err := os.ReadDir(dir)
		if err != nil {
			if os.IsNotExist(err) {
				return out, nil
			}
			return nil, err
		}
		for _, entry := range entries {
			if entry.IsDir() || !named(entry.Name()) {
				continue
			}
			if info, err := entry.Info(); err == nil {
				out[filepath.Join(dir, entry.Name())] = Version{Size: info.Size(), MTime: info.ModTime().UnixNano()}
			}
		}
		return out, nil
	}
	quoted := script.Quote(dir)
	globs := make([]string, len(suffixes))
	for i, suffix := range suffixes {
		globs[i] = quoted + "/*" + suffix
	}
	listing := `[ -d ` + quoted + ` ] || exit 0; for f in ` + strings.Join(globs, " ") + `; do [ -f "$f" ] || continue; ` + script.Stat(`"$f"`, "%s %Y %n", "%z %m %N") + `; done`
	raw, err := shell.Text(r.host, listing, 20*time.Second)
	if err != nil {
		return nil, err
	}
	for _, line := range script.Lines(raw) {
		var v Version
		rest := ""
		if n, _ := fmt.Sscanf(line, "%d %d %s", &v.Size, &v.MTime, &rest); n == 3 {
			// the path may hold spaces: everything after the two numbers
			parts := strings.SplitN(line, " ", 3)
			out[parts[2]] = v
		}
	}
	return out, nil
}

// ReadFrom returns a file's bytes from offset to its end; remotely a tail over ssh.
func (r *Reader) ReadFrom(path string, offset int64) ([]byte, error) {
	if r.host.Local() {
		f, err := r.open(path)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		if _, err := f.Seek(offset, 0); err != nil {
			return nil, err
		}
		return io.ReadAll(io.LimitReader(f, 256<<20))
	}
	return r.host.Run(fmt.Sprintf("if %s; then tail -c +%d %s; else exit 1; fi", remoteSessionFile(path), offset+1, script.Quote(path)), 120*time.Second)
}

// remoteSessionFile is the shell test a remote read makes first: a regular file, never a link or a named pipe.
func remoteSessionFile(path string) string {
	q := script.Quote(path)
	return "[ -f " + q + " ] && [ ! -L " + q + " ]"
}

// Turns parses the session file at the given version, remotely from a cached tail grown by delta.
// readSession is a session file's whole content, local or remote, only from under the machine's session roots.
func (r *Reader) readSession(path string) ([]byte, error) {
	if !underRoots(r.Roots(), rpath.For(r.host.Home()), path) {
		return nil, fmt.Errorf("%s is outside the machine's session roots", path)
	}
	if r.host.Local() {
		f, err := r.open(path)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		return io.ReadAll(io.LimitReader(f, 256<<20))
	}
	return r.ReadFrom(path, 0)
}

// SessionBytes is a session file's whole content, read only from under the machine's session roots.
func (r *Reader) SessionBytes(path string) ([]byte, error) { return r.readSession(path) }

// Turns parses the session file at the given version, remotely from a cached tail grown by delta.
func (r *Reader) Turns(path string, v Version) ([]Turn, error) {
	if IsOpencode(path) {
		return r.opencodeTurns(path, v)
	}
	if FormatOf(path) == Codex {
		return parseCodexHistory(path, r.readSession) // a revert's history_base may lie in another root or on ssh
	}
	if r.host.Local() {
		f, err := r.open(path)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		switch FormatOf(path) {
		case Gemini:
			data, err := io.ReadAll(io.LimitReader(f, tailWindow))
			if err != nil {
				return nil, err
			}
			return parseGemini(data)
		default:
			return parseRecords(f, false)
		}
	}
	data, err := r.remoteTail(path, v)
	if err != nil {
		return nil, err
	}
	return ParseBytesOf(FormatOf(path), data)
}

// remoteTail returns the file tail, fetching only the delta since the cached copy when the file merely grew.
func (r *Reader) remoteTail(path string, v Version) ([]byte, error) {
	return r.remoteTailIn(r.tails, path, v, remoteTailsBudget)
}

// remoteTailIn is remoteTail over one of the caches, which holds at most budget bytes (see keepTail).
func (r *Reader) remoteTailIn(tails map[string]*cachedTail, path string, v Version, budget int) ([]byte, error) {
	r.mu.Lock()
	cached := tails[path]
	if cached != nil && cached.version == v {
		cached.read = time.Now()
		r.mu.Unlock()
		return cached.data, nil
	}
	r.mu.Unlock()

	// every read is cut at the size the stat saw: what the agent wrote since belongs to the next version
	quoted := script.Quote(path)
	var data []byte
	// grew, and the file only ever appends: the delta alone. A .json session is rewritten whole (Gemini's legacy form),
	// and appending to what was read of the old one showed nothing after two turns.
	grew := int64(0)
	if cached != nil {
		grew = v.Size - cached.version.Size
	}
	if cached != nil && grew > 0 && grew <= int64(remoteTailCap) && len(cached.data)+int(grew) <= remoteTailCap && strings.HasSuffix(path, ".jsonl") {
		delta, err := r.host.Run(fmt.Sprintf("if %s; then tail -c +%d %s | head -c %d; else exit 1; fi",
			remoteSessionFile(path), cached.version.Size+1, quoted, grew), 30*time.Second)
		if err == nil {
			data = append(cached.data[:len(cached.data):len(cached.data)], delta...) // the cached slice is shared: copy
		}
	}
	if data == nil {
		// only the tail is read on the machine: a 300 MB session must not be piped through for its last 8 MB
		start := max(int64(1), v.Size-int64(remoteTailCap)+1)
		var err error
		if data, err = r.host.Run(fmt.Sprintf("if %s; then tail -c +%d %s | head -c %d; else exit 1; fi",
			remoteSessionFile(path), start, quoted, v.Size-start+1), 60*time.Second); err != nil {
			return nil, err
		}
	}
	if len(data) > remoteTailCap {
		data = append([]byte(nil), data[len(data)-remoteTailCap:]...)
	}

	r.mu.Lock()
	keepTail(tails, path, &cachedTail{version: v, data: data, read: time.Now()}, budget)
	r.mu.Unlock()
	return data, nil
}

// keepTail caches a file's tail within budget bytes, the tails read longest ago going first: a file not cached before
// goes uncached rather than push out one read within recentlyRead. The caller holds r.mu.
func keepTail(tails map[string]*cachedTail, path string, tail *cachedTail, budget int) {
	_, wasCached := tails[path]
	tails[path] = tail
	size := 0
	for _, t := range tails {
		size += len(t.data)
	}
	for size > budget {
		oldest := ""
		for k, t := range tails {
			if k != path && (oldest == "" || t.read.Before(tails[oldest].read)) {
				oldest = k
			}
		}
		if oldest == "" {
			return
		}
		if time.Since(tails[oldest].read) < recentlyRead && !wasCached {
			delete(tails, path)
			return
		}
		size -= len(tails[oldest].data)
		delete(tails, oldest)
	}
}

// ResolveSession finds the session file of herdr's agent_session for an agent kind (claude, codex, gemini; "" tries
// every format): the exact id in the folder's own place first, else a search across the format's tree.
func (r *Reader) ResolveSession(agent, cwd, kind, value string) (string, error) {
	// opencode names a row in its own database, never a file
	if agent == "opencode" || kind == "opencode" || (agent == "" && strings.HasPrefix(value, "ses_")) {
		if kind == "path" {
			return "", fmt.Errorf("opencode keeps no session files")
		}
		return r.opencodeResolve(cwd, value)
	}
	// the agent's own hooks chose these: a path only under one of the session roots, an id only what looks like one
	if kind == "path" {
		clean := rpath.For(r.host.Home()).Clean(value)
		if !(strings.HasSuffix(clean, ".jsonl") || strings.HasSuffix(clean, ".json")) || !underRoots(r.Roots(), rpath.For(r.host.Home()), clean) || !r.regularSession(clean) {
			return "", fmt.Errorf("session path %q is not a regular session file under one of the machine's session roots", value)
		}
		return clean, nil
	}
	if !text.SessionID(value) {
		return "", fmt.Errorf("session id %q does not look like one", value)
	}
	if path, kept := r.activePath(value); path != "" {
		style := rpath.For(r.host.Home())
		clean := style.Clean(path)
		// the live file was just read; one kept from an earlier run must still be there
		if underRoots(r.Roots(), style, clean) && (kept && r.regularSession(clean) || !kept && (!r.host.Local() || sessionFile(clean))) {
			return clean, nil
		}
	}
	format := FormatOfAgent(agent)
	roots, rootVersion := r.rootsSnapshot()
	r.mu.Lock()
	key := sessionKey{format: format, cwd: cwd, id: value, rootVersion: rootVersion}
	cached, ok := r.sessionPath[key]
	cachedAt := r.sessionAt[key]
	missedAt, missed := r.sessionMiss[key]
	r.mu.Unlock()
	if ok {
		recheck := format == Codex || format == "" && FormatOf(cached) == Codex
		fresh := !recheck || time.Since(cachedAt) < codexResolveFresh
		if fresh && !r.host.Local() {
			return cached, nil
		}
		if fresh {
			if _, err := os.Stat(cached); err == nil {
				return cached, nil
			}
		}
	}
	missedFor := 30 * time.Second
	if format == Codex {
		missedFor = codexResolveFresh
	}
	if missed && time.Since(missedAt) < missedFor {
		return "", os.ErrNotExist
	}

	var path string
	miss := func(err error) (string, error) {
		if errors.Is(err, os.ErrNotExist) { // only a file known not there is remembered: a machine not answering is no miss
			r.mu.Lock()
			r.sessionMiss[key] = time.Now()
			r.mu.Unlock()
		}
		return "", err
	}
	if r.host.Local() {
		var err error
		if path, err = findSessionIn(roots, format, cwd, value); err != nil {
			return miss(err)
		}
	} else {
		out, err := shell.Text(r.host, findScript(roots, format, r.host.Home(), cwd, value), 15*time.Second)
		if err != nil {
			return miss(err)
		}
		if path = strings.TrimSpace(out); path == "" {
			return miss(os.ErrNotExist)
		}
		if strings.ContainsAny(path, "\r\n") {
			return miss(errors.New("the machine named more than one session file"))
		}
	}
	r.mu.Lock()
	r.sessionPath[key] = path
	r.sessionAt[key] = time.Now()
	delete(r.sessionMiss, key)
	r.mu.Unlock()
	return path, nil
}

// OwnsSession says whether a resolved file is the folder's own session, for the formats that keep each folder's files
// apart: a copy of the same id restored into another project (or the projects-wide fallback of a folder whose own has
// gone) is not the pane's, and a viewer must not be shown it.
func (r *Reader) OwnsSession(format Format, cwd, path string) bool {
	home := r.host.Home()
	style := rpath.For(home)
	switch format {
	case Gemini:
		return style.Equal(style.Dir(style.Clean(path)), style.Clean(geminiChatsDir(home, cwd)))
	case Claude:
		return strings.Contains(style.Slash(style.Clean(path)), "/"+EncodePath(cwd)+"/")
	}
	return true
}

// findScript is findSessionIn as a shell line for a remote machine: the formats tried in turn, the folders of each in
// turn, the first path printed.
func findScript(roots Roots, format Format, home, cwd, id string) string {
	formats := []Format{format}
	if format == "" {
		formats = []Format{Claude, Codex, Gemini}
	}
	style := rpath.For(home)
	var steps []string
	for _, f := range formats {
		switch f {
		case Codex:
			for _, root := range roots[Codex] {
				steps = append(steps, codexFindScript(root, id))
			}
		case Gemini:
			steps = append(steps, geminiFindScript(home, id))
		default:
			for _, projects := range roots[Claude] {
				project := style.Join(projects, EncodePath(cwd))
				quotedProject, quotedProjects := script.Quote(style.Slash(project)), script.Quote(style.Slash(projects))
				steps = append(steps, `if [ -d `+quotedProject+` ] && [ ! -L `+quotedProject+` ]; then find `+quotedProject+
					` -maxdepth 1 -type f -name `+script.Quote(id+".jsonl")+` 2>/dev/null | head -1; else find `+quotedProjects+
					` -maxdepth 2 -type f -name `+script.Quote(id+".jsonl")+` 2>/dev/null | head -1; fi`)
			}
		}
	}
	var b strings.Builder
	for i, step := range steps {
		b.WriteString(`p=$(` + step + `); [ -n "$p" ] && { printf %s "$p"; exit 0; }`)
		if i < len(steps)-1 {
			b.WriteString("; ")
		}
	}
	b.WriteString("; exit 0")
	return b.String()
}

// Live is the file a session's conversation goes on in now: the end of its chain of continuations.
// A compaction moves the conversation to a new file (Continuation) while herdr goes on naming the first.
func (r *Reader) Live(path string) string {
	chain := r.Chain(path)
	return chain[len(chain)-1]
}

// Chain is the file and every file it went on in, oldest first, each once. Only Claude Code moves a conversation
// between files: another format's chain is the file alone.
func (r *Reader) Chain(path string) []string {
	chain := []string{path}
	if FormatOf(path) != Claude {
		return chain
	}
	seen := map[string]bool{path: true}
	for next := r.nextContinuation(path); next != "" && !seen[next]; next = r.nextContinuation(next) {
		seen[next] = true
		chain = append(chain, next)
	}
	return chain
}

// Lineage is every file a conversation has lived in, oldest first: the files path continues, path, and the files it went on in.
func (r *Reader) Lineage(path string) []string {
	chain := r.Chain(path)
	seen := map[string]bool{}
	for _, p := range chain {
		seen[p] = true
	}
	for earlier := r.Predecessor(chain[0]); earlier != "" && !seen[earlier]; earlier = r.Predecessor(earlier) {
		seen[earlier] = true
		chain = append([]string{earlier}, chain...)
	}
	return chain
}

// Origin is the file a conversation began in, walked back through Claude Code's own continued-in records alone;
// false when a step could not be read, never a guess.
func (r *Reader) Origin(path string) (string, bool) {
	style := rpath.For(r.host.Home())
	path = style.Clean(path)
	seen := map[string]bool{path: true}
	for {
		prev, ok := r.recordedPredecessor(path)
		if !ok {
			return "", false
		}
		if prev == "" || seen[prev] {
			return path, true
		}
		seen[prev] = true
		path = prev
	}
}

// recordedPredecessor is one hop back through continued-in records; an incomplete scan is never cached.
func (r *Reader) recordedPredecessor(path string) (string, bool) {
	style := rpath.For(r.host.Home())
	r.mu.Lock()
	known, ok := r.recorded[path]
	r.mu.Unlock()
	if ok && (known.prev != "" || time.Since(known.at) <= time.Minute) {
		return known.prev, true
	}
	var prev string
	if r.host.Local() {
		var complete bool
		if prev, complete = RecordedPredecessor(path); !complete {
			return "", false
		}
	} else {
		// Git Bash reads the machine's slash spelling of a Windows path whole, never its backslashes
		out, err := shell.Text(r.host, RecordedPredecessorScript(script.Quote(style.Slash(path))), 30*time.Second)
		if err != nil {
			return "", false
		}
		if prev = strings.TrimSpace(out); prev == "?" {
			return "", false
		}
		if prev != "" {
			prev = style.Clean(prev)
		}
	}
	r.mu.Lock()
	r.recorded[path] = recordedStep{prev: prev, at: time.Now()}
	r.mu.Unlock()
	return prev, true
}

// Whole says whether Turns reads this file whole: a local file is parsed in full, a remote one only from its last
// remoteTailCap.
func (r *Reader) Whole(v Version) bool {
	return r.host.Local() || v.Size <= remoteTailCap
}

// PredecessorOf is Predecessor with a look the machine could not answer returned as an error: nothing is known
// then, so the caller that must be sure does not take it for "none".
func (r *Reader) PredecessorOf(path string) (string, error) {
	if FormatOf(path) != Claude {
		return "", nil
	}
	r.mu.Lock()
	earlier, ok := r.predecessor[path]
	r.mu.Unlock()
	if ok {
		return earlier, nil
	}
	if r.host.Local() {
		earlier = Predecessor(path)
	} else {
		out, err := shell.Text(r.host, PredecessorScript(script.Quote(path)), 30*time.Second)
		if err != nil {
			return "", err // not cached: asked again next time
		}
		earlier = strings.TrimSpace(out)
	}
	r.mu.Lock()
	r.predecessor[path] = earlier
	r.mu.Unlock()
	return earlier, nil
}

// FreshLineage is Lineage with every forward hop asked anew rather than taken from the minute's cache, and a remote
// that does not answer an error: what an account of a conversation reads, so a compaction a moment ago is not missed.
func (r *Reader) FreshLineage(path string) ([]string, error) {
	if FormatOf(path) != Claude {
		return []string{path}, nil
	}
	chain := []string{path}
	seen := map[string]bool{path: true}
	for next := path; ; {
		hop, err := r.freshContinuation(next)
		if err != nil {
			return nil, err
		}
		if hop == "" || seen[hop] {
			break
		}
		seen[hop] = true
		chain = append(chain, hop)
		next = hop
	}
	for earlier := chain[0]; ; {
		prev, err := r.PredecessorOf(earlier)
		if err != nil {
			return nil, err
		}
		if prev == "" || seen[prev] {
			break
		}
		seen[prev] = true
		chain = append([]string{prev}, chain...)
		earlier = prev
	}
	return chain, nil
}

// freshContinuation is one forward hop asked anew: Continuation here, the script over ssh, whose failure is an error.
func (r *Reader) freshContinuation(path string) (string, error) {
	if FormatOf(path) != Claude {
		return "", nil
	}
	var next string
	if r.host.Local() {
		next = Continuation(path)
	} else {
		out, err := shell.Text(r.host, ContinuationScript(script.Quote(path)), 20*time.Second)
		if err != nil {
			return "", err
		}
		next = strings.TrimSpace(out)
	}
	r.mu.Lock()
	r.continuation[path] = continuation{next: next, at: time.Now()}
	r.mu.Unlock()
	return next, nil
}

// Predecessor is the file a session file continues after a compaction ("" when none), cached for good.
func (r *Reader) Predecessor(path string) string {
	earlier, _ := r.PredecessorOf(path)
	return earlier
}

// nextContinuation is one hop, cached for a minute; a remote that does not answer keeps what was known for another
// minute, and when nothing was, is asked again next time.
func (r *Reader) nextContinuation(path string) string {
	r.mu.Lock()
	known, ok := r.continuation[path]
	r.mu.Unlock()
	if ok && time.Since(known.at) <= time.Minute {
		return known.next
	}
	var next string
	if r.host.Local() {
		next = Continuation(path)
	} else if out, err := shell.Text(r.host, ContinuationScript(script.Quote(path)), 20*time.Second); err == nil {
		next = strings.TrimSpace(out)
	} else if ok {
		next = known.next
	} else {
		return ""
	}
	r.mu.Lock()
	r.continuation[path] = continuation{next: next, at: time.Now()}
	r.mu.Unlock()
	return next
}
