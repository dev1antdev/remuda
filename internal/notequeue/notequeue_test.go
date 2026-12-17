package notequeue

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

var key = Key{Machine: "local", Dir: "/w/app", Pane: "w1:p1"}

func note(id, text string) Note { return Note{ID: id, Text: text} }

func add(t *testing.T, s *Store, notes ...Note) Queue {
	t.Helper()
	q, err := s.Add(key, notes, false)
	if err != nil {
		t.Fatalf("add: %v", err)
	}
	return q
}

func TestAQueueRoundTripsAndAnEditKeepsItsPlace(t *testing.T) {
	s := Open(t.TempDir())
	first := add(t, s, note("a", "one"), note("b", "two"), note("c", "three"))
	if len(first.Notes) != 3 || first.Notes[0].Text != "one" || first.Notes[2].Text != "three" {
		t.Fatalf("added: %+v", first)
	}
	at := first.Notes[1].At
	q, err := s.Edit(key, "b", "two", "  changed  ")
	if err != nil {
		t.Fatal(err)
	}
	if q.Notes[1].ID != "b" || q.Notes[1].Text != "changed" || !q.Notes[1].At.Equal(at) {
		t.Fatalf("edited: %+v", q.Notes[1])
	}
	ids := []string{"c", "b", "a"}
	q, err = s.Order(key, q.Version, ids)
	if err != nil {
		t.Fatal(err)
	}
	for i, id := range ids {
		if q.Notes[i].ID != id {
			t.Fatalf("ordered: %+v", q.Notes)
		}
	}
	q, err = s.Drop(key, "b", "changed")
	if err != nil {
		t.Fatal(err)
	}
	if len(q.Notes) != 2 || q.Notes[0].ID != "c" || q.Notes[1].ID != "a" {
		t.Fatalf("dropped: %+v", q.Notes)
	}
	if got := s.Get(key); got.Version != q.Version || len(got.Notes) != 2 {
		t.Fatalf("get: %+v", got)
	}
	other := s.Get(Key{Machine: "local", Dir: "/w/app", Pane: "w1:p2"})
	if other.Version != "0" || other.Notes == nil || len(other.Notes) != 0 {
		t.Fatalf("another pane: %+v", other)
	}
}

func TestTheRevisionOnlyGrowsAndNeverRepeats(t *testing.T) {
	dir := t.TempDir()
	s := Open(dir)
	v := func(q Queue) int64 {
		n, err := parseInt(q.Version)
		if err != nil {
			t.Fatalf("version %q: %v", q.Version, err)
		}
		return n
	}
	q1 := add(t, s, note("a", "one"))
	if v(q1) == 0 {
		t.Fatal("an add did not move the revision")
	}
	if q2, _ := s.Edit(key, "a", "one", "one"); q2.Version != q1.Version {
		t.Fatal("an edit that changed nothing moved the revision")
	}
	q3, err := s.Edit(key, "a", "one", "two")
	if err != nil || v(q3) <= v(q1) {
		t.Fatalf("edit: %v %d %d", err, v(q1), v(q3))
	}
	q4, err := s.Drop(key, "a", "two")
	if err != nil || v(q4) <= v(q3) {
		t.Fatalf("drop: %v %v %v", err, q3.Version, q4.Version)
	}
	q5 := add(t, s, note("b", "two"))
	if v(q5) <= v(q4) {
		t.Fatalf("a queue emptied and refilled repeated a revision: %s then %s", q4.Version, q5.Version)
	}
	// sending changes a note's state only: the revision stands still
	seen := ""
	sent, _, err := s.Send(key, q5.Version, []string{"b"}, func(string) error {
		seen = s.Get(key).Version
		return ErrFakeErr
	}, func(error) bool { return false })
	_ = sent
	if err == nil || seen != q5.Version {
		t.Fatalf("state-only change: seen %s want %s, %v", seen, q5.Version, err)
	}
	// reopening continues above the stored counter
	again := Open(dir)
	q6 := add(t, again, note("c", "new"))
	if v(q6) <= v(q5) {
		t.Fatalf("reopened store: %s then %s", q5.Version, q6.Version)
	}
	// a lost file starts above any revision issued before (seeded from the clock)
	if err := os.Remove(filepath.Join(dir, file)); err != nil {
		t.Fatal(err)
	}
	// the clock seeds a lost file's counter: wait for it to pass the last revision issued
	for time.Now().UnixMilli() <= v(q6) {
		time.Sleep(time.Millisecond)
	}
	fresh := Open(dir)
	q7 := add(t, fresh, note("x", "fresh"))
	if v(q7) <= v(q6) {
		t.Fatalf("lost file: %s then %s", q6.Version, q7.Version)
	}
}

var ErrFakeErr = errors.New("failed")

func parseInt(s string) (int64, error) {
	return strconv.ParseInt(s, 10, 64)
}

func TestAddIsIdempotentByID(t *testing.T) {
	s := Open("")
	add(t, s, note("a", "one"))
	q := add(t, s, note("a", "one"), note("b", "two"), note("b", "two again"))
	if len(q.Notes) != 2 || q.Notes[0].Text != "one" || q.Notes[1].Text != "two" {
		t.Fatalf("repeated ids: %+v", q.Notes)
	}
	if _, err := s.Drop(key, "a", "one"); err != nil {
		t.Fatal(err)
	}
	q = add(t, s, note("a", "back again"))
	if len(q.Notes) != 1 || q.Notes[0].ID != "b" {
		t.Fatalf("a dropped id came back: %+v", q.Notes)
	}
	if _, _, err := s.Send(key, q.Version, []string{"b"}, func(string) error { return nil }, nil); err != nil {
		t.Fatal(err)
	}
	q = add(t, s, note("b", "sent before"))
	if len(q.Notes) != 0 {
		t.Fatalf("a sent id came back: %+v", q.Notes)
	}
	// tombstones are capped at MaxGone
	for i := 0; i < MaxGone+20; i++ {
		id := "t" + strconv.Itoa(i)
		add(t, s, note(id, "x"))
		if _, err := s.Drop(key, id, "x"); err != nil {
			t.Fatal(err)
		}
	}
	q = add(t, s, note("t0", "oldest tombstone forgotten"))
	if len(q.Notes) != 1 {
		t.Fatalf("tombstones were not capped: %+v", q.Notes)
	}
}

func TestAMovedNoteIsNeverAddedAgain(t *testing.T) {
	s := Open("")
	if _, err := s.Add(key, []Note{note("legacy-1", "from the device")}, true); err != nil {
		t.Fatal(err)
	}
	if q, _ := s.Add(key, []Note{note("legacy-1", "from the device")}, true); len(q.Notes) != 1 {
		t.Fatalf("a moved id was added twice: %+v", q.Notes)
	}
	if _, err := s.Drop(key, "legacy-1", "from the device"); err != nil {
		t.Fatal(err)
	}
	// after 300 more notes have gone, the moved id still cannot come back (receipts are not capped)
	for i := 0; i < MaxGone+100; i++ {
		id := "n" + strconv.Itoa(i)
		add(t, s, note(id, "x"))
		if _, err := s.Drop(key, id, "x"); err != nil {
			t.Fatal(err)
		}
	}
	if q, _ := s.Add(key, []Note{note("legacy-1", "from the device")}, true); len(q.Notes) != 0 {
		t.Fatalf("a moved id came back after the tombstones turned over: %+v", q.Notes)
	}
	if q, _ := s.Add(key, []Note{note("legacy-1", "plain add")}, false); len(q.Notes) != 0 {
		t.Fatalf("a moved id came back through a plain add: %+v", q.Notes)
	}
}

func TestEditAndDropCarryTheTextTheySaw(t *testing.T) {
	s := Open(t.TempDir())
	q := add(t, s, note("a", "one"))
	q, err := s.Edit(key, "a", "  one ", "two")
	if err != nil {
		t.Fatalf("a base that matches after trimming: %v", err)
	}
	if _, err := s.Edit(key, "a", "one", "stale"); !errors.Is(err, ErrEdited) {
		t.Fatalf("a stale edit: %v", err)
	}
	if got := s.Get(key); got.Notes[0].Text != "two" || got.Version != q.Version {
		t.Fatalf("a refused edit changed the queue: %+v", got)
	}
	if _, err := s.Drop(key, "a", "one"); !errors.Is(err, ErrEdited) {
		t.Fatalf("a stale drop: %v", err)
	}
	// an unrelated add does not refuse an edit or a drop
	add(t, s, note("b", "other"))
	if _, err := s.Edit(key, "a", "two", "three"); err != nil {
		t.Fatalf("edit after an unrelated add: %v", err)
	}
	if _, err := s.Drop(key, "a", "three"); err != nil {
		t.Fatalf("drop after an unrelated add: %v", err)
	}
}

func TestEveryRefusalChangesNothing(t *testing.T) {
	s := Open(t.TempDir())
	q := add(t, s, note("a", "one"))
	before := q.Version
	check := func(name string, want error, err error, got Queue) {
		t.Helper()
		if !errors.Is(err, want) {
			t.Errorf("%s: %v, want %v", name, err, want)
		}
		if got.Version != before || len(got.Notes) != 1 || got.Notes[0].Text != "one" {
			t.Errorf("%s changed the queue: %+v", name, got)
		}
	}
	if _, err := s.Add(Key{Machine: "local"}, []Note{note("x", "y")}, false); !errors.Is(err, ErrNoPane) {
		t.Errorf("no pane: %v", err)
	}
	q, err := s.Add(key, []Note{note("bad id!", "y")}, false)
	check("bad id", ErrBadID, err, q)
	q, err = s.Add(key, []Note{note("x", "  \n ")}, false)
	check("empty text", ErrEmpty, err, q)
	q, err = s.Add(key, []Note{note("x", strings.Repeat("a", MaxText+1))}, false)
	check("too long", ErrTooLong, err, q)
	q, err = s.Edit(key, "zz", "whatever", "new")
	check("edit unknown", ErrStale, err, q)
	q, err = s.Edit(key, "a", "one", "  ")
	check("edit empty", ErrEmpty, err, q)
	q, err = s.Edit(key, "a", "one", strings.Repeat("a", MaxText+1))
	check("edit too long", ErrTooLong, err, q)
	q, err = s.Order(key, "999999", []string{"a"})
	check("order stale version", ErrStale, err, q)
	q, err = s.Order(key, before, []string{"a", "a"})
	check("order not a permutation", ErrStale, err, q)
	q, err = s.Drop(key, "zz", "x")
	check("drop unknown", ErrStale, err, q)
	q, err = s.Drop(key, "a", "other")
	check("drop edited", ErrEdited, err, q)
	_, q, err = s.Send(key, "999999", []string{"a"}, func(string) error { t.Fatal("delivered"); return nil }, nil)
	check("send stale version", ErrStale, err, q)
	_, q, err = s.Send(key, before, nil, func(string) error { t.Fatal("delivered"); return nil }, nil)
	check("send no ids", ErrStale, err, q)
	_, q, err = s.Send(key, before, []string{"zz"}, func(string) error { t.Fatal("delivered"); return nil }, nil)
	check("send unknown id", ErrStale, err, q)
	_, q, err = s.Send(key, before, []string{"a", "a"}, func(string) error { t.Fatal("delivered"); return nil }, nil)
	check("send repeated id", ErrStale, err, q)
}

func TestTheQueueHoldsFiftyNotesOfSixtyFourKilobytes(t *testing.T) {
	s := Open(t.TempDir())
	for i := 0; i < MaxNotes; i++ {
		add(t, s, note("id"+strconv.Itoa(i), "x"))
	}
	q, err := s.Add(key, []Note{note("one-more", "y")}, false)
	if !errors.Is(err, ErrFull) || len(q.Notes) != MaxNotes {
		t.Fatalf("51st note: %v %d", err, len(q.Notes))
	}
	other := Open(t.TempDir())
	big := strings.Repeat("a", MaxText)
	q = add(t, other, note("big", big))
	if len(q.Notes[0].Text) != MaxText {
		t.Fatalf("a note of exactly MaxText: %d", len(q.Notes[0].Text))
	}
	if _, err := other.Edit(key, "big", big, big+"b"); !errors.Is(err, ErrTooLong) {
		t.Fatalf("one byte more: %v", err)
	}
}

func TestSendReservesOnDiskThenDeliversOnce(t *testing.T) {
	dir := t.TempDir()
	s := Open(dir)
	q := add(t, s, note("a", "first"), note("b", "second"), note("c", "third"))
	var got string
	calls := 0
	var during Queue
	sent, after, err := s.Send(key, q.Version, []string{"c", "a"}, func(text string) error {
		calls++
		got = text
		during = Open(dir).Get(key)
		add(t, s, note("d", "added meanwhile"))
		return nil
	}, func(error) bool { return false })
	if err != nil {
		t.Fatal(err)
	}
	if calls != 1 || got != "1. first\n2. third" {
		t.Fatalf("deliver got %q, %d calls", got, calls)
	}
	if sent != got {
		t.Fatalf("sent %q, deliver got %q", sent, got)
	}
	if len(during.Notes) != 3 || during.Notes[0].State != Uncertain || during.Notes[2].State != Uncertain {
		t.Fatalf("during the delivery the disk did not hold the reservation: %+v", during.Notes)
	}
	if len(after.Notes) != 2 || after.Notes[0].ID != "b" || after.Notes[1].ID != "d" {
		t.Fatalf("after: %+v", after.Notes)
	}
	if after.Version == q.Version {
		t.Fatal("the removal did not move the revision")
	}
}

func TestSendUntouchedLeavesTheNotesSendable(t *testing.T) {
	s := Open(t.TempDir())
	q := add(t, s, note("a", "one"))
	_, after, err := s.Send(key, q.Version, []string{"a"}, func(string) error { return ErrFakeErr }, func(e error) bool { return errors.Is(e, ErrFakeErr) })
	if !errors.Is(err, ErrFakeErr) {
		t.Fatalf("send: %v", err)
	}
	if len(after.Notes) != 1 || after.Notes[0].State != "" || after.Notes[0].Text != "one" {
		t.Fatalf("untouched left the queue %+v", after.Notes)
	}
	if _, _, err := s.Send(key, after.Version, []string{"a"}, func(string) error { return nil }, func(error) bool { return false }); err != nil {
		t.Fatalf("a note refused before typing cannot be sent again: %v", err)
	}
}

func TestSendOtherwiseFailingMarksTheNotesUncertain(t *testing.T) {
	s := Open(t.TempDir())
	q := add(t, s, note("a", "one"), note("b", "two"))
	_, after, err := s.Send(key, q.Version, []string{"a"}, func(string) error { return ErrFakeErr }, func(error) bool { return false })
	if !errors.Is(err, ErrFakeErr) || len(after.Notes) != 2 || after.Notes[0].State != Uncertain || after.Notes[1].State != "" {
		t.Fatalf("uncertain: %v %+v", err, after.Notes)
	}
	if _, _, err := s.Send(key, after.Version, []string{"a"}, func(string) error { t.Fatal("delivered"); return nil }, nil); !errors.Is(err, ErrUncertain) {
		t.Fatalf("sending an uncertain note: %v", err)
	}
	if _, err := s.Edit(key, "a", "one", "new"); !errors.Is(err, ErrUncertain) {
		t.Fatalf("editing an uncertain note: %v", err)
	}
	if q2, err := s.Order(key, after.Version, []string{"b", "a"}); err != nil || q2.Notes[0].ID != "b" {
		t.Fatalf("ordering around an uncertain note: %v %+v", err, q2.Notes)
	}
	if q3, err := s.Drop(key, "a", "one"); err != nil || len(q3.Notes) != 1 {
		t.Fatalf("dropping an uncertain note: %v %+v", err, q3.Notes)
	}
}

func TestWhileANoteIsBeingSentItCannotBeSentEditedOrDropped(t *testing.T) {
	s := Open(t.TempDir())
	q := add(t, s, note("a", "one"), note("b", "two"))
	entered, release := make(chan struct{}), make(chan struct{})
	done := make(chan error, 1)
	go func() {
		close(entered)
		_, _, err := s.Send(key, q.Version, []string{"a"}, func(string) error {
			<-release
			return nil
		}, nil)
		done <- err
	}()
	<-entered
	deadline := time.Now().Add(2 * time.Second)
	for {
		if s.Get(key).Notes[0].State == Sending {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the note never read as sending")
		}
		time.Sleep(time.Millisecond)
	}
	if _, _, err := s.Send(key, q.Version, []string{"a"}, func(string) error { t.Fatal("delivered twice"); return nil }, nil); !errors.Is(err, ErrSending) {
		t.Fatalf("second send: %v", err)
	}
	if _, err := s.Edit(key, "a", "one", "new"); !errors.Is(err, ErrSending) {
		t.Fatalf("edit while sending: %v", err)
	}
	if _, err := s.Drop(key, "a", "one"); !errors.Is(err, ErrSending) {
		t.Fatalf("drop while sending: %v", err)
	}
	if _, err := s.Edit(key, "b", "two", "other note"); err != nil {
		t.Fatalf("editing another note while one is sending: %v", err)
	}
	close(release)
	if err := <-done; err != nil {
		t.Fatalf("send: %v", err)
	}
	if got := s.Get(key); len(got.Notes) != 1 || got.Notes[0].ID != "b" {
		t.Fatalf("after the send: %+v", got.Notes)
	}
}

func TestSendRefusesWhenTheReservationCannotBeSaved(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("chmod does not close a folder on Windows")
	}
	dir := t.TempDir()
	s := Open(dir)
	q := add(t, s, note("a", "one"))
	if err := os.Chmod(dir, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	delivered := false
	_, after, err := s.Send(key, q.Version, []string{"a"}, func(string) error { delivered = true; return nil }, nil)
	if err == nil || delivered {
		t.Fatalf("a send without its reservation: err %v, delivered %v", err, delivered)
	}
	if len(after.Notes) != 1 || after.Notes[0].State != "" {
		t.Fatalf("the states were not restored: %+v", after.Notes)
	}
}

func TestOnChangeFiresOutsideTheLockOnEveryChange(t *testing.T) {
	dir := t.TempDir()
	s := Open(dir)
	var mu sync.Mutex
	var seen []string
	s.OnChange = func(machine, pane string) {
		_ = s.Get(key) // would deadlock if the store still held its lock
		mu.Lock()
		seen = append(seen, machine+"/"+pane)
		mu.Unlock()
	}
	count := func() int { mu.Lock(); defer mu.Unlock(); return len(seen) }
	q := add(t, s, note("a", "one")) // 1
	if count() != 1 {
		t.Fatalf("after add: %d", count())
	}
	add(t, s, note("a", "one")) // no-op: nothing
	if count() != 1 {
		t.Fatalf("a no-op add notified: %d", count())
	}
	if _, err := s.Edit(key, "a", "one", "one"); err != nil {
		t.Fatal(err)
	}
	if count() != 1 {
		t.Fatalf("a no-op edit notified: %d", count())
	}
	q, _ = s.Edit(key, "a", "one", "two")                             // 2
	if _, err := s.Order(key, q.Version, []string{"a"}); err != nil { // 3
		t.Fatal(err)
	}
	if count() != 3 {
		t.Fatalf("after edit and order: %d", count())
	}
	// the reservation and the outcome each notify
	_, _, err := s.Send(key, s.Get(key).Version, []string{"a"}, func(string) error {
		if count() != 4 {
			t.Errorf("the reservation did not notify before deliver: %d", count())
		}
		return nil
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if count() != 5 {
		t.Fatalf("after a send: %d (want 5: reserve and outcome)", count())
	}
}

func TestNumberedPortsThePagesMessage(t *testing.T) {
	if got := Numbered([]Note{note("a", "only this")}); got != "only this" {
		t.Errorf("one note: %q", got)
	}
	got := Numbered([]Note{note("a", "first"), note("b", "second\nwith a detail\n\nand more")})
	want := "1. first\n2. second\n   with a detail\n\n   and more"
	if got != want {
		t.Errorf("numbered:\n got %q\nwant %q", got, want)
	}
	if got := Numbered(nil); got != "" {
		t.Errorf("no notes: %q", got)
	}
}

func TestTheQueueOutlivesTheStore(t *testing.T) {
	dir := t.TempDir()
	s := Open(dir)
	add(t, s, note("a", "kept"))
	if _, err := s.Add(key, []Note{note("m1", "moved")}, true); err != nil {
		t.Fatal(err)
	}
	again := Open(dir)
	got := again.Get(key)
	if len(got.Notes) != 2 || got.Notes[0].Text != "kept" {
		t.Fatalf("reopened: %+v", got.Notes)
	}
	info, err := os.Stat(filepath.Join(dir, file))
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("%s is %v", file, info.Mode().Perm())
	}
	// a note the file holds as sending is read as uncertain
	if err := os.WriteFile(filepath.Join(dir, file), []byte(`{"seq": 5, "queues":[{"machine":"local","dir":"/w/app","pane":"w1:p1","rev":5,"notes":[{"id":"a","text":"kept","at":"2026-12-16T10:00:00Z","state":"sending"}]}]}`), 0o600); err != nil {
		t.Fatal(err)
	}
	read := Open(dir)
	if n := read.Get(key).Notes[0]; n.State != Uncertain {
		t.Fatalf("a reservation came back as %q", n.State)
	}
}

func TestADamagedFileIsReadAsNone(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, file), []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	s := Open(dir)
	if got := s.Get(key); len(got.Notes) != 0 {
		t.Fatalf("a damaged file read as %+v", got)
	}
	if _, err := s.Add(key, []Note{note("a", "fresh")}, false); err != nil {
		t.Fatal(err)
	}
	if got := Open(dir).Get(key); len(got.Notes) != 1 || got.Notes[0].Text != "fresh" {
		t.Fatalf("writing over a damaged file: %+v", got)
	}
}

func TestAWindowsFolderFindsItsQueueHoweverItIsSpelt(t *testing.T) {
	s := Open(t.TempDir())
	windows := Key{Machine: "windows", Dir: `c:\Users\me\app\`, Pane: "w1:p1"}
	if _, err := s.Add(windows, []Note{note("a", "the PC's")}, false); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{`C:\Users\me\app`, "C:/Users/me/app"} {
		if got := s.Get(Key{Machine: "windows", Dir: dir, Pane: "w1:p1"}); len(got.Notes) != 1 || got.Notes[0].Text != "the PC's" {
			t.Fatalf("folder spelt %q: %+v", dir, got)
		}
	}
}

func TestASaveTheFileCouldNotTakeRollsBack(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("chmod does not close a folder on Windows")
	}
	dir := t.TempDir()
	s := Open(dir)
	q := add(t, s, note("a", "old"))
	if err := os.Chmod(dir, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	if _, err := s.Add(key, []Note{note("b", "new")}, false); err == nil {
		t.Fatal("an add the file could not take was answered as kept")
	}
	if _, err := s.Edit(key, "a", "old", "new"); err == nil {
		t.Fatal("an edit the file could not take was answered as kept")
	}
	if got := s.Get(key); got.Version != q.Version || len(got.Notes) != 1 || got.Notes[0].Text != "old" {
		t.Fatalf("after failed saves: %+v", got)
	}
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if got := Open(dir).Get(key); got.Version != q.Version || len(got.Notes) != 1 || got.Notes[0].Text != "old" {
		t.Fatalf("the file holds %+v", got)
	}
}
