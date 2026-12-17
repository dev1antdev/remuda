// Package doorapi is the door a program on a machine opens to the remuda that runs its agents: the address and the
// key, left in the machine's state dir (or in the environment), the two reads behind it — the roster and a
// conversation's recap — and one write: the calling agent's own progress line. `remuda mcp` speaks through it.
package doorapi

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/dev1antdev/remuda/internal/state"
)

const (
	KeyFile = "agent-key" // the key, in the state dir of the machine the agent runs on
	URLFile = "agent-url" // where the cockpit answers from that machine: the cockpit itself, or its door forwarded over ssh
	EnvKey  = "REMUDA_AGENT_KEY"
	EnvURL  = "REMUDA_AGENT_URL"
	// DefaultURL is the cockpit's own address, what a machine without an agent-url file reaches.
	DefaultURL = "http://127.0.0.1:7317"
)

// Door is where a command on this machine reaches the cockpit.
type Door struct {
	URL string
	Key string
}

// FindDoor reads the door from the environment, else from the state dir's files; without a key there is no door.
func FindDoor() (Door, error) {
	d := Door{URL: strings.TrimSpace(os.Getenv(EnvURL)), Key: strings.TrimSpace(os.Getenv(EnvKey))}
	if d.URL != "" && d.Key != "" {
		return d.clean(), nil
	}
	dir, err := state.Dir()
	if err != nil {
		return Door{}, err
	}
	if d.Key == "" {
		d.Key = fileLine(filepath.Join(dir, KeyFile))
	}
	if d.URL == "" {
		d.URL = fileLine(filepath.Join(dir, URLFile))
	}
	if d.Key == "" {
		return Door{}, fmt.Errorf("no door to remuda here (no %s): is remuda running on this machine, and is this machine known to it?", filepath.Join(dir, KeyFile))
	}
	return d.clean(), nil
}

func (d Door) clean() Door {
	d.URL = strings.TrimRight(strings.TrimSpace(d.URL), "/")
	if d.URL == "" {
		d.URL = DefaultURL
	}
	d.Key = strings.TrimSpace(d.Key)
	return d
}

// fileLine is a door file's one line, trimmed; "" for a file that is not there or holds nothing.
func fileLine(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(data))
}

// Error is the cockpit's refusal, with what it said.
type Error struct {
	Status  int
	Message string
}

func (e *Error) Error() string { return e.Message }

// Client reads the cockpit through the door.
type Client struct {
	door    Door
	follows bool // reads the door again for every request
	http    *http.Client
}

func New(door Door) *Client {
	return &Client{door: door.clean(), http: &http.Client{Timeout: 30 * time.Second}}
}

// Following is New for a program that outlives the cockpit's connection to this machine: a new connection may leave
// the door on another port or with another key, or place the first one, so every request reads it again, the door
// given serving when it cannot be read.
func Following(door Door) *Client {
	return &Client{door: door.clean(), follows: true, http: &http.Client{Timeout: 30 * time.Second}}
}

// currentDoor is the door to use now: the one read again for a follower, else the one given.
func (c *Client) currentDoor() (Door, error) {
	if !c.follows {
		return c.door, nil
	}
	door, err := FindDoor()
	if err != nil {
		if c.door.Key == "" {
			return Door{}, err
		}
		return c.door, nil
	}
	return door, nil
}

const maxAnswer = 8 << 20

// do is one request with the key; the cockpit's JSON refusal becomes an *Error.
func (c *Client) do(method, path string, body, out any) error {
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(b)
	}
	door, err := c.currentDoor()
	if err != nil {
		return err
	}
	req, err := http.NewRequest(method, door.URL+path, reader)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+door.Key)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("remuda at %s: %w", door.URL, err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, maxAnswer+1))
	if err != nil {
		return err
	}
	if len(data) > maxAnswer {
		return fmt.Errorf("remuda's answer at %s is longer than %d MB reads", door.URL, maxAnswer>>20)
	}
	if res.StatusCode >= 300 {
		return &Error{Status: res.StatusCode, Message: refusal(res.StatusCode, data)}
	}
	if out == nil || len(bytes.TrimSpace(data)) == 0 {
		return nil
	}
	return json.Unmarshal(data, out)
}

func refusal(status int, data []byte) string {
	var body struct {
		Error string `json:"error"`
	}
	if json.Unmarshal(data, &body) == nil && body.Error != "" {
		return body.Error
	}
	text := strings.TrimSpace(string(data))
	if text == "" {
		text = http.StatusText(status)
	}
	if status == http.StatusUnauthorized || status == http.StatusForbidden {
		return "remuda refused the key (" + text + "): the door files may be stale"
	}
	return text
}
