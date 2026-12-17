package sessions

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"regexp"
	"sync"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
)

// Receipts remembers what became of each send the chat gave an id, so a page that lost the answer asks again
// rather than send twice. Memory only: a restart forgets them, and the page reads the transcript instead.
type Receipts struct {
	mu      sync.Mutex
	kept    map[string]*receipt
	started time.Time
	boot    string
	now     func() time.Time
}

type receipt struct {
	state string
	err   string
	at    time.Time // when it settled, or was claimed
}

// Receipt is one send's outcome as the check route answers it.
type Receipt struct {
	State  string  `json:"state"`           // pending | delivered | refused | pasted | unconfirmed | unknown
	Error  string  `json:"error,omitempty"` // the words of a refusal, a paste left unsubmitted, or an unsure ending
	Uptime float64 `json:"uptime"`          // seconds these receipts have been kept
	Kept   int     `json:"kept"`            // ReceiptFor in seconds
	Boot   string  `json:"boot"`            // this process's id, as the roster's X-Remuda-Boot
}

// The states a receipt answers.
const (
	ReceiptPending     = "pending"
	ReceiptDelivered   = "delivered"
	ReceiptRefused     = "refused"
	ReceiptPasted      = "pasted"
	ReceiptUnconfirmed = "unconfirmed"
	ReceiptUnknown     = "unknown"
)

// ReceiptFor is how long a settled receipt lives after it settled, and ClaimFor how long an id given up on stays
// claimed: no request lives that long. Vars, so a test does not wait.
var (
	ReceiptFor = 15 * time.Minute
	ClaimFor   = 24 * time.Hour
)

const maxReceipts = 16384

// ErrReceiptTaken is an id already sent, checked or given up on: nothing was sent again.
var ErrReceiptTaken = errors.New("this message was already sent, or given up on after the connection dropped: nothing was sent again")

// ErrReceiptsFull is a book too full to track another send: nothing was sent.
var ErrReceiptsFull = errors.New("too many messages are being tracked right now: nothing was sent, try again in a minute")

var receiptIDRe = regexp.MustCompile(`^[0-9a-f]{32}$`)

// NewReceipts makes a receipt book for this process, with an id of its own for the page to tell a restart by.
func NewReceipts() *Receipts {
	r := &Receipts{kept: map[string]*receipt{}, started: time.Now(), now: time.Now}
	var id [16]byte
	if _, err := rand.Read(id[:]); err == nil {
		r.boot = hex.EncodeToString(id[:])
	}
	return r
}

// ReceiptID says the value can be a send's id: 32 lowercase hex digits.
func ReceiptID(id string) bool { return receiptIDRe.MatchString(id) }

// Boot is this process's id, as the roster's X-Remuda-Boot.
func (r *Receipts) Boot() string { return r.boot }

// Begin admits a send under id: ErrReceiptTaken when the id was seen already (sent, checked or given up on),
// ErrReceiptsFull when the book is full. Neither sends anything.
func (r *Receipts) Begin(id string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.sweep()
	if _, known := r.kept[id]; known {
		return ErrReceiptTaken
	}
	if len(r.kept) >= maxReceipts {
		return ErrReceiptsFull
	}
	r.kept[id] = &receipt{state: ReceiptPending}
	return nil
}

// Settle stamps the outcome of a send Begin admitted; an unknown id is ignored.
func (r *Receipts) Settle(id string, err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	k, ok := r.kept[id]
	if !ok || k.state != ReceiptPending {
		return
	}
	k.state, k.err = ReceiptOf(err)
	k.at = r.now()
}

// Check answers what became of id. An id never admitted is claimed as given up on (so no request arriving later
// under it is admitted) and answered "unknown".
func (r *Receipts) Check(id string) Receipt {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.sweep()
	k, ok := r.kept[id]
	if !ok {
		k = &receipt{state: ReceiptUnknown, at: r.now()}
		r.kept[id] = k
	}
	return Receipt{
		State:  k.state,
		Error:  k.err,
		Uptime: r.now().Sub(r.started).Seconds(),
		Kept:   int(ReceiptFor / time.Second),
		Boot:   r.boot,
	}
}

// sweep drops settled receipts past ReceiptFor and claims past ClaimFor; a pending receipt is never swept.
func (r *Receipts) sweep() {
	now := r.now()
	for id, k := range r.kept {
		switch k.state {
		case ReceiptPending:
		case ReceiptUnknown:
			if now.Sub(k.at) > ClaimFor {
				delete(r.kept, id)
			}
		default:
			if now.Sub(k.at) > ReceiptFor {
				delete(r.kept, id)
			}
		}
	}
}

// UnconfirmedError is a send that failed once remuda-core may have typed it: the connection lost, the wait run out,
// a refusal this build does not know, the Enter after a picture's paste. Its words are the failure's own.
type UnconfirmedError struct{ Err error }

func (e *UnconfirmedError) Error() string { return e.Err.Error() }
func (e *UnconfirmedError) Unwrap() error { return e.Err }

// ReceiptOf reads a send's outcome off Submit's error: delivered, pasted (the core says the text went in without an
// Enter), unconfirmed (it may have been typed; read the transcript), refused (nothing was typed).
func ReceiptOf(err error) (state, words string) {
	switch {
	case err == nil:
		return ReceiptDelivered, ""
	case errors.Is(err, ErrNotSubmitted):
		return ReceiptPasted, err.Error()
	case isUnconfirmed(err):
		return ReceiptUnconfirmed, err.Error()
	}
	return ReceiptRefused, err.Error()
}

func isUnconfirmed(err error) bool {
	var unsure *UnconfirmedError
	if errors.As(err, &unsure) {
		return true
	}
	for _, known := range []error{ErrAskedMeanwhile, ErrLeftMeanwhile, ErrNotEntered} {
		if errors.Is(err, known) {
			return true
		}
	}
	return false
}

// untypedCodes are the refusals of a send the core makes before typing anything (internal/core/input.go): the text
// never reached the terminal.
var untypedCodes = []string{
	"agent_not_ready", "agent_blocked", "agent_left", "agent_working", "agent_not_found",
	"pane_not_found", "invalid_request", "not_submitted",
}

// sendFailed marks a send that failed in a way remuda-core may have typed after all (the connection lost, the wait
// run out, a refusal this build does not know): its words are the failure's own, and delivery is unconfirmed.
func sendFailed(err error) error {
	for _, code := range untypedCodes {
		if coreapi.IsCode(err, code) {
			return err
		}
	}
	return &UnconfirmedError{Err: err}
}

// settleFailed marks the failure of what follows the send (the Enter after a picture's paste): only the three
// sentinels say what became of the text, so any other failure, the Enter's key included, leaves it unsure.
func settleFailed(err error) error {
	if err == nil {
		return nil
	}
	for _, known := range []error{ErrAskedMeanwhile, ErrLeftMeanwhile, ErrNotEntered} {
		if errors.Is(err, known) {
			return err
		}
	}
	return &UnconfirmedError{Err: err}
}
