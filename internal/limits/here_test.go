package limits

import (
	"context"
	"database/sql"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	_ "modernc.org/sqlite" // the driver opencode's database is written with in the tests

	"github.com/dev1antdev/remuda/internal/version"
)

// testNow is the moment the readers' answers are read at.
var testNow = time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)

// providerCall is what a fake provider's server saw.
type providerCall struct {
	Method, Path, Authorization, Beta, Accept, ContentType, UserAgent string
}

// fakeProvider answers every request with one status, content type and body, and records what it saw.
type fakeProvider struct {
	mu     sync.Mutex
	calls  []providerCall
	status int
	header http.Header
	body   string
	server *httptest.Server
}

func newProvider(t *testing.T, status int, contentType, body string) *fakeProvider {
	t.Helper()
	p := &fakeProvider{status: status, header: http.Header{}, body: body}
	if contentType != "" {
		p.header.Set("Content-Type", contentType)
	}
	p.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		p.calls = append(p.calls, providerCall{
			Method: r.Method, Path: r.URL.Path, Authorization: r.Header.Get("Authorization"),
			Beta: r.Header.Get("anthropic-beta"), Accept: r.Header.Get("Accept"),
			ContentType: r.Header.Get("Content-Type"), UserAgent: r.Header.Get("User-Agent"),
		})
		p.mu.Unlock()
		for k, vs := range p.header {
			for _, v := range vs {
				w.Header().Add(k, v)
			}
		}
		w.WriteHeader(p.status)
		_, _ = io.WriteString(w, p.body)
	}))
	t.Cleanup(p.server.Close)
	return p
}

func (p *fakeProvider) callsMade() []providerCall {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]providerCall(nil), p.calls...)
}

// useURL points a reader's endpoint at url for the test, restoring it afterwards.
func useURL(t *testing.T, target *string, value string) {
	t.Helper()
	old := *target
	*target = value
	t.Cleanup(func() { *target = old })
}

// useClaudeProvider points Claude's reader at p's server, at the usage endpoint's own path.
func useClaudeProvider(t *testing.T, p *fakeProvider) {
	t.Helper()
	useURL(t, &claudeUsageURL, p.server.URL+"/api/oauth/usage")
}

// useOpencodeProvider points OpenCode Go's reader at p's server, at the usage endpoint's own path.
func useOpencodeProvider(t *testing.T, p *fakeProvider) {
	t.Helper()
	useURL(t, &opencodeGoUsageURL, p.server.URL+"/zen/go/v1/usage")
}

// writeCreds writes Claude Code's ~/.claude/.credentials.json in home.
func writeCreds(t *testing.T, home, token string, expiresAt int64, subscription string) {
	t.Helper()
	writeCredsJSON(t, home, map[string]any{"claudeAiOauth": map[string]any{
		"accessToken": token, "expiresAt": expiresAt, "subscriptionType": subscription,
	}})
}

func writeCredsJSON(t *testing.T, home string, content any) {
	t.Helper()
	dir := filepath.Join(home, ".claude")
	must(t, os.MkdirAll(dir, 0o700))
	data, err := json.Marshal(content)
	must(t, err)
	must(t, os.WriteFile(filepath.Join(dir, ".credentials.json"), data, 0o600))
}

// credsJSON is the Keychain secret's shape for the stand-in to print.
func credsJSON(token string, expiresAt int64, subscription string) string {
	return `{"claudeAiOauth":{"accessToken":` + jsonString(token) + `,"expiresAt":` + strconv.FormatInt(expiresAt, 10) + `,"subscriptionType":` + jsonString(subscription) + `}}`
}

// useSecurityStandin puts a stand-in `security` first on PATH: it records its argv to a log, prints secret and exits 0.
func useSecurityStandin(t *testing.T, exitCode int, secret string) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the security stand-in is a sh script")
	}
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin")
	must(t, os.MkdirAll(bin, 0o755))
	logPath := filepath.Join(dir, "security.log")
	body := "#!/bin/sh\nprintf 'security %s\\n' \"$*\" >> \"$SECURITY_LOG\"\nprintf '%s' \"$SECURITY_SECRET\"\nexit \"$SECURITY_EXIT\"\n"
	must(t, os.WriteFile(filepath.Join(bin, "security"), []byte(body), 0o755))
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	t.Setenv("SECURITY_LOG", logPath)
	t.Setenv("SECURITY_EXIT", strconv.Itoa(exitCode))
	t.Setenv("SECURITY_SECRET", secret)
	return logPath
}

// useCodexStandin puts a stand-in `codex` first on PATH: it records its argv, answers initialize with a small result
// and answers account/rateLimits/read with answer (a whole JSON-RPC line).
func useCodexStandin(t *testing.T, answer string) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the codex stand-in is a sh script")
	}
	dir := t.TempDir()
	bin := filepath.Join(dir, "bin")
	must(t, os.MkdirAll(bin, 0o755))
	logPath := filepath.Join(dir, "codex.log")
	body := "#!/bin/sh\nprintf 'codex %s\\n' \"$*\" >> \"$CODEX_LOG\"\nIFS= read -r _\nprintf '%s\\n' \"$CODEX_INIT\"\nIFS= read -r _\nIFS= read -r _\nprintf '%s\\n' \"$CODEX_ANSWER\"\n"
	must(t, os.WriteFile(filepath.Join(bin, "codex"), []byte(body), 0o755))
	t.Setenv("PATH", bin+":/usr/bin:/bin")
	t.Setenv("CODEX_LOG", logPath)
	t.Setenv("CODEX_INIT", `{"jsonrpc":"2.0","id":1,"result":{}}`)
	t.Setenv("CODEX_ANSWER", answer)
	return logPath
}

// writeOpencodeKey writes opencode's own database in home with an active opencode-go key, and points XDG_DATA_HOME
// at nothing so the home's ~/.local/share is the one read.
func writeOpencodeKey(t *testing.T, home, key string) {
	t.Helper()
	t.Setenv("XDG_DATA_HOME", "")
	dbDir := filepath.Join(home, ".local", "share", "opencode")
	must(t, os.MkdirAll(dbDir, 0o755))
	handle, err := sql.Open("sqlite", "file:"+filepath.Join(dbDir, "opencode.db"))
	must(t, err)
	defer handle.Close()
	_, err = handle.Exec("CREATE TABLE IF NOT EXISTS credential (id text PRIMARY KEY, integration_id text, label text NOT NULL, value text NOT NULL, connector_id text, method_id text, active integer, time_created integer NOT NULL, time_updated integer NOT NULL)")
	must(t, err)
	value := `{"type":"key","key":` + jsonString(key) + `}`
	_, err = handle.Exec("INSERT OR REPLACE INTO credential (id, integration_id, label, value, active, time_created, time_updated) VALUES (?, ?, ?, ?, ?, ?, ?)", "c1", "opencode-go", "OpenCode Go", value, 1, 1, 1)
	must(t, err)
}

// assertNoSecret says the reading, its accounts' errors and every recorded child argv hold none of the secret.
func assertNoSecret(t *testing.T, r Reading, argvLogs []string, secret string) {
	t.Helper()
	if secret == "" {
		return
	}
	data, err := json.Marshal(r)
	must(t, err)
	if strings.Contains(string(data), secret) {
		t.Fatalf("the reading carries the credential: %s", data)
	}
	for _, a := range r.Accounts {
		if strings.Contains(a.Error+a.Detail, secret) {
			t.Fatalf("an account's error carries the credential: %+v", a)
		}
	}
	for _, log := range argvLogs {
		data, err := os.ReadFile(log)
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			t.Fatal(err)
		}
		if strings.Contains(string(data), secret) {
			t.Fatalf("a child's argv carries the credential: %s", data)
		}
	}
}

func TestReadHereLeaksNoCredential(t *testing.T) {
	token := "tok-" + strings.Repeat("a", 24)
	key := "key-" + strings.Repeat("b", 24)
	home := t.TempDir()
	writeCreds(t, home, token, testNow.Add(time.Hour).UnixMilli(), "team")
	writeOpencodeKey(t, home, key)
	claude := newProvider(t, 200, "application/json", claudeUsageOK)
	useClaudeProvider(t, claude)
	codexLog := useCodexStandin(t, codexRateLimitsOK)
	opencode := newProvider(t, 200, "application/json", opencodeGoUsageOK)
	useOpencodeProvider(t, opencode)

	r := ReadHere(context.Background(), Here{Home: home, GOOS: "linux", User: "me", Now: func() time.Time { return testNow }})
	if len(r.Windows) != 8 {
		t.Fatalf("windows: %+v", r.Windows)
	}
	var agents []string
	for _, a := range r.Accounts {
		agents = append(agents, a.Agent)
		if a.Error != "" {
			t.Fatalf("an account went wrong: %+v", a)
		}
	}
	if strings.Join(agents, ",") != "claude,codex,opencode-go" {
		t.Fatalf("accounts: %v", agents)
	}
	for _, c := range claude.callsMade() {
		if c.Method != http.MethodGet || c.Path != "/api/oauth/usage" || c.Authorization != "Bearer "+token || c.Beta != "oauth-2025-04-20" || c.Accept != "application/json" || c.UserAgent != "remuda/"+version.Build {
			t.Fatalf("claude request: %+v", c)
		}
		if strings.Contains(c.Path+c.Beta+c.Accept+c.UserAgent, token) {
			t.Fatal("claude's request carried the token outside its Authorization header")
		}
	}
	for _, c := range opencode.callsMade() {
		if c.Method != http.MethodGet || c.Path != "/zen/go/v1/usage" || c.Authorization != "Bearer "+key || c.Accept != "application/json" || c.UserAgent != "remuda/"+version.Build {
			t.Fatalf("opencode request: %+v", c)
		}
		if strings.Contains(c.Path+c.Beta+c.Accept+c.UserAgent, key) {
			t.Fatal("opencode's request carried the key outside its Authorization header")
		}
	}
	if log, err := os.ReadFile(codexLog); err != nil || !strings.Contains(string(log), "codex app-server") {
		t.Fatalf("the codex stand-in's argv log: %q, %v", log, err)
	}
	assertNoSecret(t, r, []string{codexLog}, token)
	assertNoSecret(t, r, []string{codexLog}, key)
}
