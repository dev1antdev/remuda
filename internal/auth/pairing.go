package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/dev1antdev/remuda/internal/state"
)

// PairingTTL is how long a pairing code stands unused.
const PairingTTL = 10 * time.Minute

// ErrNoCode is a sign-in value that is not the standing pairing code (wrong, used, expired, cancelled or replaced).
var ErrNoCode = errors.New("no such pairing code")

// The states of an issuance, as GET /api/pairing-code/{id} answers them.
const (
	PairingWaiting = "waiting"
	PairingUsed    = "used"
	PairingExpired = "expired"
	PairingGone    = "gone"
)

// Pairing is the one pairing code the owner made last (its id, hash, end and issuer), and the issuances that signed a
// browser in lately with the device each made, in memory only.
type Pairing struct {
	mu      sync.Mutex
	id      string // the issuance the owner holds; "" before the first
	hash    string // sha256 of the normalized code; "" once used or cancelled (an expired one keeps it, unusable)
	expires time.Time
	issuer  string            // the device that made it; "" for the bearer token
	used    map[string]paired // issuances that signed a browser in, by id, kept for PairingTTL after the sign-in
	now     func() time.Time
}

// paired is an issuance that signed a browser in: the device's name and when.
type paired struct {
	device string
	at     time.Time
}

func (p *Pairing) clock() time.Time {
	if p.now != nil {
		return p.now()
	}
	return time.Now()
}

// New makes a code for issuer, replacing any before it, and answers its id and the code once, "ABCD-EFGH".
func (p *Pairing) New(issuer string) (id, code string) {
	raw := rand.Text()[:8]
	p.mu.Lock()
	defer p.mu.Unlock()
	p.pruneLocked()
	p.id = state.NewID()
	p.hash = hashOf(raw)
	p.expires = p.clock().Add(PairingTTL)
	p.issuer = issuer
	return p.id, raw[:4] + "-" + raw[4:]
}

// Cancel drops the code of that issuance while it stands, and answers, under the same lock, whether it did and the
// issuance's state after (with the device's name when a sign-in came first).
func (p *Pairing) Cancel(id string) (cancelled bool, state, device string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.pruneLocked()
	if id != "" && id == p.id && p.hash != "" && p.clock().Before(p.expires) {
		p.hash = ""
		cancelled = true
	}
	state, device = p.stateLocked(id)
	return cancelled, state, device
}

// State is what became of an issuance: waiting, used (with the device's name), expired or gone.
func (p *Pairing) State(id string) (state, device string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.pruneLocked()
	return p.stateLocked(id)
}

// Redeem signs a browser in with the standing code: when presented is it and unexpired, mint makes the device for the
// issuer under the lock and names it back; the code is used up whatever mint answers. ErrNoCode otherwise.
func (p *Pairing) Redeem(presented string, mint func(issuer string) (device string, err error)) error {
	n := normalizeCode(presented)
	if n == "" {
		return ErrNoCode
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.pruneLocked()
	if p.hash == "" {
		return ErrNoCode
	}
	if !p.clock().Before(p.expires) {
		return ErrNoCode
	}
	if subtle.ConstantTimeCompare([]byte(hashOf(n)), []byte(p.hash)) != 1 {
		return ErrNoCode
	}
	p.hash = ""
	name, err := mint(p.issuer)
	if err != nil {
		return err
	}
	if p.used == nil {
		p.used = map[string]paired{}
	}
	p.used[p.id] = paired{device: name, at: p.clock()}
	return nil
}

// pruneLocked forgets the sign-ins older than PairingTTL: each needs an owner-made code and a successful sign-in, and
// this keeps the map bounded.
func (p *Pairing) pruneLocked() {
	now := p.clock()
	for id, rec := range p.used {
		if now.Sub(rec.at) >= PairingTTL {
			delete(p.used, id)
		}
	}
}

// stateLocked is what became of an id, the one place State and Cancel read it: an issuance that signed a browser in
// reads used (also after a newer code replaced it), then the current one is waiting, expired or gone.
func (p *Pairing) stateLocked(id string) (state, device string) {
	if id == "" {
		return PairingGone, ""
	}
	if rec, ok := p.used[id]; ok {
		return PairingUsed, rec.device
	}
	if id != p.id {
		return PairingGone, ""
	}
	if p.hash == "" {
		return PairingGone, ""
	}
	if !p.clock().Before(p.expires) {
		return PairingExpired, ""
	}
	return PairingWaiting, ""
}

// normalizeCode is presented as a code: upper case, without dashes and blanks, 0 read as O and 1 as I; "" when it is
// not 8 characters of base32.
func normalizeCode(presented string) string {
	var out strings.Builder
	for _, r := range presented {
		switch r {
		case '-', ' ', '\t':
			continue
		}
		r = unicode.ToUpper(r)
		switch r {
		case '0':
			r = 'O'
		case '1':
			r = 'I'
		}
		if !(r >= 'A' && r <= 'Z' || r >= '2' && r <= '7') {
			return ""
		}
		out.WriteRune(r)
	}
	if out.Len() != 8 {
		return ""
	}
	return out.String()
}
