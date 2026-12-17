package app

import (
	"testing"

	"github.com/dev1antdev/remuda/internal/search"
)

func TestSearchIndexIsNoneForAScratchInstance(t *testing.T) {
	dir := t.TempDir()
	if got := searchIndex(dir, true); got != "" {
		t.Fatalf("a scratch instance got an index: %q", got)
	}
	if got, want := searchIndex(dir, false), search.IndexPath(dir); got != want {
		t.Fatalf("the index path: %q, want %q", got, want)
	}
}
