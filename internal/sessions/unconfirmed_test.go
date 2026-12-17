package sessions

import (
	"errors"
	"testing"

	"github.com/dev1antdev/remuda/internal/coreapi"
)

// isUnconfirmedErr says err is marked as a send that may have been typed.
func isUnconfirmedErr(err error) bool {
	var unsure *UnconfirmedError
	return errors.As(err, &unsure)
}

// A send that failed with the connection lost may have been typed: its words are the failure's own and the receipt
// says unconfirmed, where a core refusal that typed nothing stays as it was.
func TestASendThatMayHaveBeenTypedIsUnconfirmed(t *testing.T) {
	lost := errors.New("remuda-core: connection lost")
	h, in := newHolder(), NewInput(nil, nil)
	h.sendErr = lost
	h.sends <- struct{}{}
	err := in.Submit(h, onePane, "hello")
	if !isUnconfirmedErr(err) || err.Error() != lost.Error() {
		t.Fatalf("a lost send: %v", err)
	}
	if state, _ := ReceiptOf(err); state != ReceiptUnconfirmed {
		t.Fatalf("a lost send reads %q", state)
	}

	for _, c := range []struct {
		name string
		err  error
		want error
	}{
		{"agent left", &coreapi.Error{Code: "agent_left", Message: "left"}, ErrNoAgent},
		{"not submitted", &coreapi.Error{Code: "not_submitted", Message: "pasted"}, ErrNotSubmitted},
		{"agent blocked", &coreapi.Error{Code: "agent_blocked", Message: "asks"}, ErrAgentBusy},
	} {
		h, in := newHolder(), NewInput(nil, nil)
		h.sendErr = c.err
		h.sends <- struct{}{}
		err := in.Submit(h, onePane, "hello")
		if !errors.Is(err, c.want) || isUnconfirmedErr(err) {
			t.Errorf("%s: %v, want %v", c.name, err, c.want)
		}
	}

	// a refusal this build does not know may still have been typed after all
	h, in = newHolder(), NewInput(nil, nil)
	h.sendErr = &coreapi.Error{Code: "curious_new_code", Message: "who knows"}
	h.sends <- struct{}{}
	err = in.Submit(h, onePane, "hello")
	if !isUnconfirmedErr(err) || !coreapi.IsCode(err, "curious_new_code") {
		t.Fatalf("an unknown code: %v", err)
	}

	// the look refuses before anything is typed
	h, in = newHolder(), NewInput(nil, nil)
	h.asks = true
	if err := in.Submit(h, onePane, "hello"); !errors.Is(err, ErrAgentBusy) || isUnconfirmedErr(err) {
		t.Fatalf("a look refusal: %v", err)
	}
}

// keysFail is a paper client whose Enter after the paste is refused: the text is in the prompt box and its Enter
// failed, so whether it went is unsure.
type keysFail struct {
	*paper
	err error
}

func (k *keysFail) PaneSendKeys(string, []string) error {
	k.calls = append(k.calls, "keys:refused")
	return k.err
}

// The Enter after a picture's paste failing with the core's own refusal is no sentinel: the message may or may not
// have gone, so it is unconfirmed rather than refused.
func TestAFailedEnterAfterThePasteIsUnconfirmed(t *testing.T) {
	quick(t)
	refused := &coreapi.Error{Code: "invalid_request", Message: "no key for that holder"}
	k := &keysFail{paper: &paper{agent: claudeAgent, status: []string{"idle"}, screens: []string{busyFoot, busyFoot, idleBox}}, err: refused}
	err := NewInput(nil, nil).Submit(k, onePane, shot)
	if !isUnconfirmedErr(err) || !coreapi.IsCode(err, "invalid_request") {
		t.Fatalf("a refused Enter after the paste: %v", err)
	}
	if state, _ := ReceiptOf(err); state != ReceiptUnconfirmed {
		t.Fatalf("reads %q", state)
	}
}

// SubmitTracked stamps the receipt of a send under its id, and an untracked send writes none.
func TestSubmitTrackedStampsItsReceipt(t *testing.T) {
	h, in := newHolder(), NewInput(nil, nil)
	id := hexID(7)
	h.sendErr = errors.New("remuda-core: connection lost")
	h.sends <- struct{}{}
	if err := in.SubmitTracked(h, onePane, "hello", id); !isUnconfirmedErr(err) {
		t.Fatalf("tracked send: %v", err)
	}
	got := in.Receipts.Check(id)
	if got.State != ReceiptUnconfirmed || got.Error != h.sendErr.Error() {
		t.Fatalf("receipt %+v", got)
	}

	// a tracked send to a busy agent is refused with its words
	h, in = newHolder(), NewInput(nil, nil)
	h.asks = true
	busy := hexID(8)
	if err := in.SubmitTracked(h, onePane, "hello", busy); !errors.Is(err, ErrAgentBusy) {
		t.Fatalf("tracked refusal: %v", err)
	}
	if got := in.Receipts.Check(busy); got.State != ReceiptRefused || got.Error != ErrAgentBusy.Error() {
		t.Fatalf("refused receipt %+v", got)
	}

	// an id claimed by a check is refused before any typing, and End never settles it
	h, in = newHolder(), NewInput(nil, nil)
	claimed := hexID(9)
	if got := in.Receipts.Check(claimed); got.State != ReceiptUnknown {
		t.Fatalf("claim %+v", got)
	}
	if err := in.SubmitTracked(h, onePane, "hello", claimed); !errors.Is(err, ErrReceiptTaken) {
		t.Fatalf("a claimed id: %v", err)
	}
	if seen := h.seen(); len(seen) != 0 {
		t.Fatalf("a claimed send typed: %v", seen)
	}

	// no id: Submit itself, and no receipt written
	h, in = newHolder(), NewInput(nil, nil)
	h.sends <- struct{}{}
	if err := in.SubmitTracked(h, onePane, "hello", ""); err != nil {
		t.Fatal(err)
	}
	if len(in.Receipts.kept) != 0 {
		t.Fatalf("an untracked send wrote receipts: %v", in.Receipts.kept)
	}
}
