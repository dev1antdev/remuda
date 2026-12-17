package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"fmt"
	"log"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/state"
)

const keysFile = "agent-keys.json"

// KeyPrefix tells an agent key from the token in a bearer header.
const KeyPrefix = "rk_"

// ScopeAgent is an agent's scope: a read of what the agents are doing, and the write of its own progress line. The
// value stays "tasks", as the keys already placed on the machines were made with it: a rename here would lock every
// agent out.
const ScopeAgent = "tasks"

// ViewerPrefix tells a viewer key — a read-only sign-in for a TV or a colleague — from an agent's key and the token.
const ViewerPrefix = "rv_"

// ScopeViewer is the read-only scope: what the page draws, never a pane's terminal, a submit, a key or a change.
const ScopeViewer = "viewer"

// readRoutes is what an agent's key may GET: the roster and a conversation's recap, so an agent sees who is on what.
var readRoutes = map[string]bool{"/api/roster": true, "/api/recap": true}

// progressRoute is the one write an agent's key makes: its own progress line on its workspace's card.
const progressRoute = "/api/progress"

// viewerRoutes is what a viewer may GET: the roster, the conversations, the screens, their timelapses and the search
// over them, the project tree and the files under the workspaces, the reports and the event stream the page draws
// from, a checkout's history in the Git lens, the folders' icons (viewerPrefixes), and the pane's terminal socket, which
// watches without typing on a machine on remuda-core and is refused on herdr (internal/server/terminal.go); every
// submit and key, the tasks, the timelapses' switch and every change — git's writes among them — stay out.
var viewerRoutes = map[string]bool{
	"/api/roster": true, "/api/chat": true, "/api/screen": true, "/api/scrollback": true, "/api/recap": true,
	"/api/feed": true, "/api/fs/file": true, "/api/fs/stat": true, "/api/fs/tree": true, "/api/health": true, "/api/push": true, "/api/question": true,
	"/api/usage": true, "/ws/events": true, "/ws/pane": true, "/api/timelapse/recordings": true, "/api/timelapse/search": true,
	"/api/git/log": true, "/api/git/state": true, "/api/git/commit": true, "/api/git/diff": true, // the Git lens's graph, read-only
}

// viewerPrefixes are the routes a viewer may GET under a path of their own: the folders' icon pictures by hash, and a
// timelapse by its id (a screen as it was, which a viewer may read as it is).
var viewerPrefixes = []string{"/api/icons/", "/api/timelapse/recordings/"}

// Key is one agent key: only the sha256 of the key itself is kept, with the machine it was placed on — its id and
// its label as its name.
type Key struct {
	ID       string    `json:"id"`
	Hash     string    `json:"hash"`
	Name     string    `json:"name"`
	Machine  string    `json:"machine,omitempty"`
	Scope    string    `json:"scope"`
	Created  time.Time `json:"created"`
	LastUsed time.Time `json:"last_used"`
}

// Keys is the store of agent keys, <state dir>/agent-keys.json.
type Keys struct {
	mu   sync.Mutex
	dir  string
	list map[string]*Key
	now  func() time.Time
}

// OpenKeys loads the store; a missing file is an empty store, a damaged one an error.
func OpenKeys(dir string) (*Keys, error) {
	var saved []Key
	if err := state.LoadJSON(dir, keysFile, &saved); err != nil {
		return nil, fmt.Errorf("agent keys: %w", err)
	}
	keys := &Keys{dir: dir, list: map[string]*Key{}, now: time.Now}
	for i := range saved {
		key := saved[i]
		keys.list[key.ID] = &key
	}
	return keys, nil
}

// IsKey says whether a bearer value is a key — an agent's or a viewer's — rather than the token.
func IsKey(bearer string) bool {
	return strings.HasPrefix(bearer, KeyPrefix) || strings.HasPrefix(bearer, ViewerPrefix)
}

// Mint makes the key of the machine with that id and label, replacing the key that machine had: one key per machine.
// A key of another machine that happens to carry the same label is kept; a key kept from before keys named their
// machine is replaced by its name. The key itself is answered once and never stored.
func (k *Keys) Mint(machine, name string) (key string, rec Key, err error) {
	return k.mint(KeyPrefix, ScopeAgent, machine, name, true)
}

// MintViewer makes a viewer key under a name of the person's own ("the office TV"); several live side by side.
// The key itself is answered once and never stored.
func (k *Keys) MintViewer(name string) (key string, rec Key, err error) {
	return k.mint(ViewerPrefix, ScopeViewer, "", name, false)
}

// mint makes a key of one scope; replacing drops the machine's earlier key (or a key without a machine, by its name).
func (k *Keys) mint(prefix, scope, machine, name string, replacing bool) (key string, rec Key, err error) {
	secret := make([]byte, 24)
	if _, err := rand.Read(secret); err != nil {
		return "", Key{}, err
	}
	key = prefix + hex.EncodeToString(secret)
	now := k.now()
	rec = Key{ID: state.NewID(), Hash: hashOf(key), Name: strings.TrimSpace(name), Machine: strings.TrimSpace(machine), Scope: scope, Created: now, LastUsed: now}
	k.mu.Lock()
	defer k.mu.Unlock()
	replaced := map[string]*Key{}
	for id, had := range k.list {
		if replacing && had.Scope == scope && (rec.Machine != "" && had.Machine == rec.Machine || had.Machine == "" && had.Name == rec.Name) {
			replaced[id] = had
			delete(k.list, id)
		}
	}
	k.list[rec.ID] = &rec
	if err := k.saveLocked(); err != nil {
		delete(k.list, rec.ID)
		for id, had := range replaced {
			k.list[id] = had
		}
		return "", Key{}, err
	}
	return key, rec, nil
}

// Check finds the key presented, comparing hashes in constant time, and notes it was used, at most once a minute.
func (k *Keys) Check(key string) (Key, bool) {
	if !IsKey(key) {
		return Key{}, false
	}
	presented := hashOf(key)
	k.mu.Lock()
	defer k.mu.Unlock()
	var found *Key
	for _, rec := range k.list {
		if subtle.ConstantTimeCompare([]byte(rec.Hash), []byte(presented)) == 1 {
			found = rec
		}
	}
	if found == nil {
		return Key{}, false
	}
	if now := k.now(); now.Sub(found.LastUsed) >= time.Minute {
		found.LastUsed = now
		if err := k.saveLocked(); err != nil {
			log.Printf("agent keys: %v", err)
		}
	}
	return *found, true
}

// List is every key, the most recently used first.
func (k *Keys) List() []Key {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.sortedLocked()
}

// ByName is the key of the machine named, false when it has none.
func (k *Keys) ByName(name string) (Key, bool) {
	k.mu.Lock()
	defer k.mu.Unlock()
	for _, rec := range k.list {
		if rec.Name == name {
			return *rec, true
		}
	}
	return Key{}, false
}

// Has says whether a key with this id still stands: a viewer's device is only as good as the key it was made with.
func (k *Keys) Has(id string) bool {
	k.mu.Lock()
	defer k.mu.Unlock()
	_, ok := k.list[id]
	return ok
}

// Revoke forgets a key, so it is refused from then on; false for an id the store does not hold. One the file could not
// lose still works: the error says so.
func (k *Keys) Revoke(id string) (bool, error) { return k.RevokeScoped(id, "") }

// RevokeScoped is Revoke for a key of that scope alone: an agent key's id on a viewer link's route (or the other way)
// is not found there, and the key stays.
func (k *Keys) RevokeScoped(id, scope string) (bool, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	rec, ok := k.list[id]
	if !ok || (scope != "" && rec.Scope != scope) {
		return false, nil
	}
	delete(k.list, id)
	if err := k.saveLocked(); err != nil {
		k.list[id] = rec
		return false, err
	}
	return true, nil
}

// Is says whether a key in clear is this record's: its sha256, compared in constant time.
func (key Key) Is(presented string) bool {
	return presented != "" && key.Hash != "" && subtle.ConstantTimeCompare([]byte(key.Hash), []byte(hashOf(presented))) == 1
}

// Allows says whether a key of this scope may make a request: an agent's key the read routes with GET and its own
// progress line with PUT, a viewer key the viewer routes with GET; nothing else.
func (key Key) Allows(method, path string) bool {
	switch key.Scope {
	case ScopeAgent:
		return method == http.MethodGet && readRoutes[path] || method == http.MethodPut && path == progressRoute
	case ScopeViewer:
		return ViewerAllows(method, path)
	}
	return false
}

// ViewerAllows is what a viewer — by key, or by the device a viewer link signed in — may ask for: a GET of the viewer
// routes, or of the page itself and its files (everything outside /api, /ws and the code-server proxy under /code).
func ViewerAllows(method, path string) bool {
	if method != http.MethodGet {
		return false
	}
	if viewerRoutes[path] {
		return true
	}
	for _, prefix := range viewerPrefixes {
		if strings.HasPrefix(path, prefix) {
			return true
		}
	}
	return !strings.HasPrefix(path, "/api/") && !strings.HasPrefix(path, "/ws/") && !strings.HasPrefix(path, "/code/")
}

// unnamedCaller is a key's caller name when the machine it was placed on has no name: never "", which is the person's.
const unnamedCaller = "an agent"

// caller is the name a request with this key goes by: the key's own, else unnamedCaller.
func (key Key) caller() string {
	if name := strings.TrimSpace(key.Name); name != "" {
		return name
	}
	return unnamedCaller
}

// Reach is what a key of this scope opens, in words, for the log and the refusal.
func (key Key) Reach() string {
	if key.Scope == ScopeViewer {
		return "this link is for viewing only"
	}
	return "this key is for reading the roster and a recap, and for its agents' progress updates"
}

func (k *Keys) saveLocked() error {
	return state.SaveJSON(k.dir, keysFile, k.sortedLocked())
}

func (k *Keys) sortedLocked() []Key {
	out := make([]Key, 0, len(k.list))
	for _, rec := range k.list {
		out = append(out, *rec)
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].LastUsed.Equal(out[j].LastUsed) {
			return out[i].LastUsed.After(out[j].LastUsed)
		}
		return out[i].ID < out[j].ID
	})
	return out
}
