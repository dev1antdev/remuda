package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/dev1antdev/remuda/internal/state"
)

const devicesFile = "devices.json"

// cookiePrefix tells a device cookie from a legacy one holding the token itself.
const cookiePrefix = "d."

// A kiosk that reloads a viewer link makes a device on every visit: a key keeps the newest viewerDevices of them, and a
// viewer device unseen for viewerAged is forgotten.
const (
	viewerDevices = 8
	viewerAged    = 30 * 24 * time.Hour
)

// Device is one signed-in browser: a secret of its own in its cookie (only its hash is kept), a name, when and where it was last seen.
type Device struct {
	ID       string    `json:"id"`
	Hash     string    `json:"hash"`
	Name     string    `json:"name"`
	Created  time.Time `json:"created"`
	LastSeen time.Time `json:"last_seen"`
	IP       string    `json:"ip,omitempty"`
	Agent    string    `json:"agent,omitempty"`
	Viewer   bool      `json:"viewer,omitempty"` // signed in by a viewer link: it reads the page and types nothing
	Key      string    `json:"key,omitempty"`    // the viewer key it was made with; the device goes with the key
}

// Kind is the browser and the system the device's user agent names, "Chrome on macOS" — "viewer · Chrome on macOS" for one a viewer link signed in.
func (d Device) Kind() string {
	if d.Viewer {
		return "viewer · " + DeviceName(d.Agent)
	}
	return DeviceName(d.Agent)
}

// Devices is the store of signed-in devices, <state dir>/devices.json.
type Devices struct {
	mu   sync.Mutex
	dir  string
	list map[string]*Device
	now  func() time.Time
}

// ErrNoDevice names an id the store does not hold.
var ErrNoDevice = errors.New("no such device")

// OpenDevices loads the store; a missing file is an empty store, a damaged one an error.
func OpenDevices(dir string) (*Devices, error) {
	var saved []Device
	if err := state.LoadJSON(dir, devicesFile, &saved); err != nil {
		return nil, fmt.Errorf("devices: %w", err)
	}
	devices := &Devices{dir: dir, list: map[string]*Device{}, now: time.Now}
	for i := range saved {
		device := saved[i]
		devices.list[device.ID] = &device
	}
	return devices, nil
}

// Mint signs a browser in: a random secret whose hash is kept, a name read off the user agent; the cookie value carries the id and the secret.
func (d *Devices) Mint(ip, agent string) (cookie string, device Device, err error) {
	return d.mint(ip, agent, "", "")
}

// MintViewer signs a browser in through a viewer link: a device like any other, marked as a viewer and tied to the key.
func (d *Devices) MintViewer(ip, agent, keyID string) (cookie string, device Device, err error) {
	return d.mint(ip, agent, keyID, "")
}

// MintPaired signs a browser in with a pairing code: a device like Mint's, made only while the device that made the
// code (issuer, "" for the token) is still signed in, checked under the same lock a revoke takes.
func (d *Devices) MintPaired(ip, agent, issuer string) (cookie string, device Device, err error) {
	return d.mint(ip, agent, "", issuer)
}

func (d *Devices) mint(ip, agent, viewerKey, issuer string) (cookie string, device Device, err error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", Device{}, err
	}
	raw := hex.EncodeToString(secret)
	now := d.now()
	device = Device{ID: state.NewID(), Hash: hashOf(raw), Created: now, LastSeen: now, IP: ip, Agent: trimAgent(agent), Viewer: viewerKey != "", Key: viewerKey}
	device.Name = device.Kind()
	d.mu.Lock()
	defer d.mu.Unlock()
	if issuer != "" {
		if _, ok := d.list[issuer]; !ok {
			return "", Device{}, ErrNoDevice
		}
	}
	d.list[device.ID] = &device
	if viewerKey != "" {
		d.pruneViewersLocked(now)
	}
	if err := d.saveLocked(); err != nil {
		delete(d.list, device.ID)
		return "", Device{}, err
	}
	return cookiePrefix + device.ID + "." + raw, device, nil
}

// pruneViewersLocked forgets the viewer devices of every key past its newest viewerDevices, and those unseen for
// viewerAged: a kiosk that reloads its link does not fill devices.json.
func (d *Devices) pruneViewersLocked(now time.Time) {
	byKey := map[string][]*Device{}
	for id, device := range d.list {
		if !device.Viewer {
			continue
		}
		if now.Sub(device.LastSeen) > viewerAged {
			delete(d.list, id)
			continue
		}
		byKey[device.Key] = append(byKey[device.Key], device)
	}
	for _, devices := range byKey {
		if len(devices) <= viewerDevices {
			continue
		}
		sort.Slice(devices, func(i, j int) bool { return devices[i].Created.After(devices[j].Created) })
		for _, old := range devices[viewerDevices:] {
			delete(d.list, old.ID)
		}
	}
}

// deviceCookie is the shape a device cookie has: the prefix, the id NewID makes (12 hex), a dot, and the secret's 64
// hex. A cookie of any other shape is no device's, and never reaches the store or the log.
var deviceCookie = regexp.MustCompile(`^d\.[0-9a-f]{12}\.[0-9a-f]{64}$`)

// IsDeviceCookie says whether a cookie value names a device rather than holding the token itself.
func IsDeviceCookie(value string) bool { return deviceCookie.MatchString(value) }

// Check verifies a device cookie against the stored hash in constant time and notes the device was seen, at most once a minute.
func (d *Devices) Check(cookie string) (Device, bool) {
	rest, ok := strings.CutPrefix(cookie, cookiePrefix)
	if !ok {
		return Device{}, false
	}
	id, secret, ok := strings.Cut(rest, ".")
	if !ok || id == "" || secret == "" {
		return Device{}, false
	}
	presented := hashOf(secret)
	d.mu.Lock()
	defer d.mu.Unlock()
	device, ok := d.list[id]
	if !ok || subtle.ConstantTimeCompare([]byte(device.Hash), []byte(presented)) != 1 {
		return Device{}, false
	}
	if now := d.now(); now.Sub(device.LastSeen) >= time.Minute {
		device.LastSeen = now
		if err := d.saveLocked(); err != nil {
			log.Printf("devices: %v", err)
		}
	}
	return *device, true
}

// List is every signed-in device, the most recently seen first.
// Name is the device's name, for a row that says who did something; false for an id it does not know.
func (d *Devices) Name(id string) (string, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	device, ok := d.list[id]
	if !ok {
		return "", false
	}
	return device.Name, true
}

func (d *Devices) List() []Device {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.sortedLocked()
}

// Rename gives a device a name of the person's own; an empty name goes back to the one its user agent gives.
func (d *Devices) Rename(id, name string) (Device, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	device, ok := d.list[id]
	if !ok {
		return Device{}, ErrNoDevice
	}
	name = strings.TrimSpace(name)
	if name == "" {
		name = device.Kind()
	}
	was := device.Name
	device.Name = cutBetweenLetters(name, 80)
	if err := d.saveLocked(); err != nil {
		device.Name = was
		return Device{}, err
	}
	return *device, nil
}

// Revoke forgets a device, so its cookie is refused from then on; false for an id the store does not hold. A device the
// file could not lose stays signed in: the error says so.
func (d *Devices) Revoke(id string) (bool, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	device, ok := d.list[id]
	if !ok {
		return false, nil
	}
	delete(d.list, id)
	if err := d.saveLocked(); err != nil {
		d.list[id] = device
		return false, err
	}
	return true, nil
}

// RevokeByKey forgets every device a viewer key signed in and says how many went: a revoked link takes its screens with it.
func (d *Devices) RevokeByKey(keyID string) (int, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	gone := map[string]*Device{}
	for id, device := range d.list {
		if device.Viewer && device.Key == keyID {
			gone[id] = device
			delete(d.list, id)
		}
	}
	if len(gone) == 0 {
		return 0, nil
	}
	if err := d.saveLocked(); err != nil {
		for id, device := range gone {
			d.list[id] = device
		}
		return 0, err
	}
	return len(gone), nil
}

// RevokeOthers forgets every device but the one to keep and says how many went.
func (d *Devices) RevokeOthers(keep string) (int, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	gone := map[string]*Device{}
	for id, device := range d.list {
		if id != keep {
			gone[id] = device
			delete(d.list, id)
		}
	}
	if len(gone) == 0 {
		return 0, nil
	}
	if err := d.saveLocked(); err != nil {
		for id, device := range gone {
			d.list[id] = device
		}
		return 0, err
	}
	return len(gone), nil
}

func (d *Devices) saveLocked() error {
	return state.SaveJSON(d.dir, devicesFile, d.sortedLocked())
}

func (d *Devices) sortedLocked() []Device {
	out := make([]Device, 0, len(d.list))
	for _, device := range d.list {
		out = append(out, *device)
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].LastSeen.Equal(out[j].LastSeen) {
			return out[i].LastSeen.After(out[j].LastSeen)
		}
		return out[i].ID < out[j].ID
	})
	return out
}

func hashOf(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:])
}

// cutBetweenLetters keeps at most max bytes of s, ending between characters rather than inside one.
func cutBetweenLetters(s string, max int) string {
	if len(s) <= max {
		return s
	}
	for max > 0 && !utf8.RuneStart(s[max]) {
		max--
	}
	return s[:max]
}

func trimAgent(agent string) string {
	agent = strings.TrimSpace(agent)
	if len(agent) > 200 {
		agent = agent[:200]
	}
	return agent
}

// DeviceName reads the browser and the system off a user agent, "Safari on iPhone", "Chrome on macOS", "a browser" when it says neither.
func DeviceName(agent string) string {
	if strings.Contains(agent, "remuda-mac/") {
		return "remuda on macOS"
	}
	browser := ""
	switch {
	case strings.Contains(agent, "Edg/"):
		browser = "Edge"
	case strings.Contains(agent, "OPR/"), strings.Contains(agent, "Opera"):
		browser = "Opera"
	case strings.Contains(agent, "Firefox/"), strings.Contains(agent, "FxiOS"):
		browser = "Firefox"
	case strings.Contains(agent, "Chrome/"), strings.Contains(agent, "CriOS"), strings.Contains(agent, "HeadlessChrome"):
		browser = "Chrome"
	case strings.Contains(agent, "Safari/"):
		browser = "Safari"
	}
	system := ""
	switch {
	case strings.Contains(agent, "iPhone"):
		system = "iPhone"
	case strings.Contains(agent, "iPad"):
		system = "iPad"
	case strings.Contains(agent, "Android"):
		system = "Android"
	case strings.Contains(agent, "Macintosh"), strings.Contains(agent, "Mac OS X"):
		system = "macOS"
	case strings.Contains(agent, "Windows"):
		system = "Windows"
	case strings.Contains(agent, "CrOS"):
		system = "ChromeOS"
	case strings.Contains(agent, "Linux"):
		system = "Linux"
	}
	switch {
	case browser != "" && system != "":
		return browser + " on " + system
	case browser != "":
		return browser
	case system != "":
		return "a browser on " + system
	}
	return "a browser"
}
