package sessions

import (
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/coreapi"
)

// A send's outcome is read off Submit's error: only what typed nothing is refused, only a paste the core itself says
// went in without an Enter is pasted, and everything unsure is unconfirmed for the transcript to answer.
func TestReceiptOf(t *testing.T) {
	words := errors.New("connection lost")
	cases := []struct {
		name  string
		err   error
		state string
	}{
		{"delivered", nil, ReceiptDelivered},
		{"pasted", ErrNotSubmitted, ReceiptPasted},
		{"unconfirmed wrapper", &UnconfirmedError{Err: words}, ReceiptUnconfirmed},
		{"question after the paste", ErrAskedMeanwhile, ReceiptUnconfirmed},
		{"agent left meanwhile", ErrLeftMeanwhile, ReceiptUnconfirmed},
		{"not entered", ErrNotEntered, ReceiptUnconfirmed},
		{"no agent", ErrNoAgent, ReceiptRefused},
		{"agent busy", ErrAgentBusy, ReceiptRefused},
		{"a core refusal", &coreapi.Error{Code: "agent_left", Message: "left"}, ReceiptRefused},
	}
	for _, c := range cases {
		state, got := ReceiptOf(c.err)
		if state != c.state {
			t.Errorf("%s: state %q, want %q", c.name, state, c.state)
		}
		wantWords := ""
		if c.err != nil {
			wantWords = c.err.Error()
		}
		if got != wantWords {
			t.Errorf("%s: words %q, want %q", c.name, got, wantWords)
		}
	}
}

func hexID(n int) string { return fmt.Sprintf("%032x", n) }

// An id never admitted is claimed as given up on: asked about, it answers unknown and no request arriving later under
// it can be admitted.
func TestAnUnknownIDIsClaimed(t *testing.T) {
	r := NewReceipts()
	id := hexID(1)
	got := r.Check(id)
	if got.State != ReceiptUnknown || got.Boot != r.Boot() || got.Kept != int(ReceiptFor/time.Second) {
		t.Fatalf("an unknown id: %+v", got)
	}
	if err := r.Begin(id); !errors.Is(err, ErrReceiptTaken) {
		t.Fatalf("a claimed id admitted a send: %v", err)
	}
	if got := r.Check(id); got.State != ReceiptUnknown {
		t.Fatalf("a claimed id answered %+v", got)
	}
	// a fresh id is admitted once, and a second send under it is refused
	fresh := hexID(2)
	if err := r.Begin(fresh); err != nil {
		t.Fatalf("a fresh id: %v", err)
	}
	if err := r.Begin(fresh); !errors.Is(err, ErrReceiptTaken) {
		t.Fatalf("a sent id sent again: %v", err)
	}
	if got := r.Check(fresh); got.State != ReceiptPending {
		t.Fatalf("a send on its way answered %+v", got)
	}
	r.Settle(fresh, nil)
	if got := r.Check(fresh); got.State != ReceiptDelivered || got.Error != "" {
		t.Fatalf("a delivered send answered %+v", got)
	}
}

// What each receipt keeps: a pending one is never swept, a settled one lives ReceiptFor, a claim ClaimFor.
func TestReceiptsKeepTheirTime(t *testing.T) {
	now := time.Unix(1_700_000_000, 0)
	r := NewReceipts()
	r.started = now
	r.now = func() time.Time { return now }

	pending, settled, claimed := hexID(1), hexID(2), hexID(3)
	if err := r.Begin(pending); err != nil {
		t.Fatal(err)
	}
	if err := r.Begin(settled); err != nil {
		t.Fatal(err)
	}
	r.Settle(settled, ErrNoAgent)
	if got := r.Check(claimed); got.State != ReceiptUnknown {
		t.Fatalf("a claimed id: %+v", got)
	}

	// past both lifetimes a pending send is still pending, and uptime grew with the clock
	now = now.Add(ClaimFor + time.Hour)
	got := r.Check(pending)
	if got.State != ReceiptPending {
		t.Fatalf("a pending send was swept: %+v", got)
	}
	if got.Uptime < (ClaimFor + time.Hour).Seconds() {
		t.Fatalf("uptime %v did not grow with the clock", got.Uptime)
	}

	// a settled receipt is answered while ReceiptFor holds from its settle, not from its begin
	now = now.Add(time.Hour)
	third := hexID(4)
	if err := r.Begin(third); err != nil {
		t.Fatal(err)
	}
	r.Settle(third, ErrNoAgent)
	now = now.Add(ReceiptFor - time.Second)
	if got := r.Check(third); got.State != ReceiptRefused || got.Error != ErrNoAgent.Error() {
		t.Fatalf("a settled receipt inside ReceiptFor: %+v", got)
	}
	now = now.Add(2 * time.Second)
	if got := r.Check(third); got.State != ReceiptUnknown {
		t.Fatalf("a settled receipt past ReceiptFor: %+v", got)
	}

	// a claim outlives ReceiptFor and is gone after ClaimFor
	now = now.Add(time.Hour)
	claim := hexID(5)
	if got := r.Check(claim); got.State != ReceiptUnknown {
		t.Fatalf("a claimed id: %+v", got)
	}
	now = now.Add(ReceiptFor + time.Minute)
	if err := r.Begin(claim); !errors.Is(err, ErrReceiptTaken) {
		t.Fatalf("a claim ended after ReceiptFor: %v", err)
	}
	now = now.Add(ClaimFor)
	if err := r.Begin(claim); err != nil {
		t.Fatalf("a claim outlived ClaimFor: %v", err)
	}
}

// A full book refuses another send rather than track it. A test that waits for 16384 has ticks of 1 ms; a pending
// receipt keeps its place, so fill the book with pending sends.
func TestAFullBookRefusesAnotherSend(t *testing.T) {
	if testing.Short() {
		t.Skip("fills 16384 receipts")
	}
	r := NewReceipts()
	for i := range maxReceipts {
		if err := r.Begin(hexID(i + 1)); err != nil {
			t.Fatalf("receipt %d: %v", i, err)
		}
	}
	if err := r.Begin(hexID(maxReceipts + 1)); !errors.Is(err, ErrReceiptsFull) {
		t.Fatalf("a send past the book: %v", err)
	}
}

// The boot id is this process's own, random and stable.
func TestBootIsRandomAndStable(t *testing.T) {
	a, b := NewReceipts(), NewReceipts()
	boot := a.Boot()
	if len(boot) != 32 || strings.Trim(boot, "0123456789abcdef") != "" {
		t.Fatalf("boot %q", boot)
	}
	if boot != a.Boot() {
		t.Fatal("the boot id moved")
	}
	if boot == b.Boot() {
		t.Fatal("two processes share a boot id")
	}
}

func TestReceiptID(t *testing.T) {
	for id, want := range map[string]bool{
		hexID(0xabc):                       true,
		strings.ToUpper(hexID(0xabc)):      false,
		hexID(1)[:31]:                      false,
		"g" + hexID(1)[1:]:                 false,
		" " + hexID(1):                     false,
		"":                                 false,
		"1234567812345678123456781234567-": false,
	} {
		if got := ReceiptID(id); got != want {
			t.Errorf("ReceiptID(%q) = %v, want %v", id, got, want)
		}
	}
}
