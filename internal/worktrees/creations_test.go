package worktrees

import (
	"errors"
	"testing"
	"time"
)

// A creation of the same machine, repository and branch is refused while one of them goes or has failed; another
// branch, repository or machine is free, and one finished or dismissed makes the branch free again.
func TestCreationsKeepOneOfABranchAtATime(t *testing.T) {
	c := NewCreations()
	req := Request{Root: "/r/app", Branch: "feat", Name: "  feat  "}
	id, err := c.Begin("local", req, "feat", "new")
	if err != nil {
		t.Fatal(err)
	}
	if got := c.Of("local"); len(got) != 1 || got[0].ID != id || got[0].Name != "feat" || got[0].Step != StepQueued {
		t.Fatalf("the record: %+v", got)
	}
	if _, err := c.Begin("local", req, "feat", "new"); !errors.Is(err, ErrBusy) {
		t.Fatalf("a second create of the branch while the first goes: %v", err)
	}
	for _, other := range []struct {
		machine string
		req     Request
	}{
		{"local", Request{Root: "/r/app", Branch: "other"}},
		{"local", Request{Root: "/r/other", Branch: "feat"}},
		{"gog", req},
	} {
		if _, err := c.Begin(other.machine, other.req, other.req.Branch, "new"); err != nil {
			t.Errorf("%s %+v: %v", other.machine, other.req, err)
		}
	}
	c.Fail(id, StepCheckout, errors.New("git worktree add: fatal: x"))
	if _, err := c.Begin("local", req, "feat", "new"); !errors.Is(err, ErrBusy) {
		t.Fatalf("a second create of the failed branch: %v", err)
	}
	c.Finish(id)
	if again, err := c.Begin("local", req, "feat", "new"); err != nil || again == "" {
		t.Fatalf("a create once the failed one is finished: %q %v", again, err)
	} else {
		c.Fail(again, StepFetch, errors.New("git fetch: no network"))
		if err := c.Dismiss("local", again); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := c.Begin("local", req, "feat", "new"); err != nil {
		t.Fatalf("a create once the failed one is dismissed: %v", err)
	}
}

// Retry only from a failed record, of the machine that owns it; Dismiss only from a failed one, and it touches nothing
// else.
func TestRetryingAndDismissingAreForFailedRecordsOnly(t *testing.T) {
	c := NewCreations()
	id, err := c.Begin("local", Request{Root: "/r/app", Branch: "feat"}, "feat", "new")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := c.failed("local", id); !errors.Is(err, ErrBusy) {
		t.Errorf("a retry of a record still going: %v", err)
	}
	if err := c.Retrying("local", id); !errors.Is(err, ErrBusy) {
		t.Errorf("Retrying a record still going: %v", err)
	}
	if err := c.Dismiss("local", id); !errors.Is(err, ErrBusy) {
		t.Errorf("Dismissing a record still going: %v", err)
	}
	for _, call := range []func() error{
		func() error { _, _, err := c.failed("gog", id); return err },
		func() error { return c.Retrying("gog", id) },
		func() error { return c.Dismiss("gog", id) },
		func() error { _, _, err := c.failed("local", "nope"); return err },
		func() error { return c.Retrying("local", "nope") },
		func() error { return c.Dismiss("local", "nope") },
	} {
		if err := call(); !errors.Is(err, ErrNotFound) {
			t.Errorf("another machine's or unknown record: %v", err)
		}
	}
	c.Fail(id, StepCheckout, errors.New("nope"))
	req, action, err := c.failed("local", id)
	if err != nil || req.Branch != "feat" || action != "new" {
		t.Fatalf("the failed record's request: %+v %q %v", req, action, err)
	}
	if err := c.Retrying("local", id); err != nil {
		t.Fatal(err)
	}
	if got := c.Of("local")[0]; got.Failed || got.Error != "" || got.Step != StepQueued {
		t.Fatalf("a retried record: %+v", got)
	}
	c.Fail(id, StepFetch, errors.New("again"))
	if err := c.Dismiss("local", id); err != nil {
		t.Fatal(err)
	}
	if got := c.Of("local"); len(got) != 0 {
		t.Fatalf("records left after Dismiss: %+v", got)
	}
}

// Of answers copies oldest first, and Forget drops only the machine's own records.
func TestOfIsCopiesOldestFirstAndForgetIsPerMachine(t *testing.T) {
	c := NewCreations()
	at := time.Unix(1000, 0)
	c.Clock = func() time.Time { return at }
	first, _ := c.Begin("local", Request{Root: "/r/app", Branch: "a"}, "a", "new")
	at = at.Add(time.Second)
	second, _ := c.Begin("local", Request{Root: "/r/app", Branch: "b"}, "b", "new")
	other, _ := c.Begin("gog", Request{Root: "/r/app", Branch: "c"}, "c", "new")
	got := c.Of("local")
	if len(got) != 2 || got[0].ID != first || got[1].ID != second {
		t.Fatalf("the local records: %+v", got)
	}
	got[0].Branch = "changed"
	if again := c.Of("local"); again[0].Branch != "a" {
		t.Fatalf("a copy changed the record: %+v", again)
	}
	c.Forget("local")
	if len(c.Of("local")) != 0 {
		t.Fatal("Forget left a local record")
	}
	if got := c.Of("gog"); len(got) != 1 || got[0].ID != other {
		t.Fatalf("Forget dropped another machine's record: %+v", got)
	}
}

// Every change tells OnChange, outside the lock — a callback that reads the registry does not deadlock.
func TestEveryChangeTellsAndOutsideTheLock(t *testing.T) {
	c := NewCreations()
	calls := 0
	c.OnChange = func() {
		calls++
		c.Of("local") // under the lock this would deadlock
	}
	check := func(what string, want int) {
		t.Helper()
		if calls != want {
			t.Fatalf("%s: %d changes, want %d", what, calls, want)
		}
	}
	id, err := c.Begin("local", Request{Root: "/r/app", Branch: "feat"}, "feat", "new")
	if err != nil {
		t.Fatal(err)
	}
	check("Begin", 1)
	c.Step(id, StepCheckout)
	check("Step", 2)
	c.Step(id, StepCheckout) // the same step again is no change
	check("Step again", 2)
	c.Opened(id, "w9")
	check("Opened", 3)
	c.Fail(id, StepCheckout, errors.New("x"))
	check("Fail", 4)
	if err := c.Retrying("local", id); err != nil {
		t.Fatal(err)
	}
	check("Retrying", 5)
	c.Fail(id, StepCheckout, errors.New("x"))
	check("Fail again", 6)
	if err := c.Dismiss("local", id); err != nil {
		t.Fatal(err)
	}
	check("Dismiss", 7)
	id, _ = c.Begin("local", Request{Root: "/r/app", Branch: "feat"}, "feat", "new")
	check("Begin again", 8)
	c.Finish(id)
	check("Finish", 9)
	_, _ = c.Begin("local", Request{Root: "/r/app", Branch: "feat"}, "feat", "new")
	check("Begin for Forget", 10)
	c.Forget("local")
	check("Forget", 11)
}

// One mutex per repository: the same (machine, root) gets the same mutex, another repository or machine another.
func TestOneMutexPerRepository(t *testing.T) {
	c := NewCreations()
	a := c.repo("local", "/r/app")
	if again := c.repo("local", "/r/app"); again != a {
		t.Error("the same repository got two mutexes")
	}
	if b := c.repo("local", "/r/web"); b == a {
		t.Error("another repository shared a mutex")
	}
	if d := c.repo("gog", "/r/app"); d == a {
		t.Error("the same folder on another machine shared a mutex")
	}
}
