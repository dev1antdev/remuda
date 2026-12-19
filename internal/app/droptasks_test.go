package app

import (
	"os"
	"path/filepath"
	"testing"
)

// The task list's files go at the first start; another start finds nothing and says nothing, and no other file is touched.
func TestTheTaskListsDatabaseIsRemovedAtStart(t *testing.T) {
	dir := t.TempDir()
	for _, name := range []string{"tasks.db", "tasks.db-wal", "tasks.db-shm", "limits.json"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	dropTaskList(dir)
	for _, name := range []string{"tasks.db", "tasks.db-wal", "tasks.db-shm"} {
		if _, err := os.Stat(filepath.Join(dir, name)); !os.IsNotExist(err) {
			t.Errorf("%s is still there: %v", name, err)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "limits.json")); err != nil {
		t.Errorf("an unrelated file was removed: %v", err)
	}
	dropTaskList(dir) // nothing left to remove: no error, nothing done
}
