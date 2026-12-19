package app

import (
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
)

// dropTaskList removes the task list's database, and its write-ahead files, from the state dir: the list moved to the
// person's Jira site, and nothing opens it any more. Called once at start, before anything else touches the dir; a file
// that is not there is fine, and a file that cannot be removed is said and left, never fatal.
func dropTaskList(dir string) {
	gone := false
	for _, name := range []string{"tasks.db", "tasks.db-wal", "tasks.db-shm"} {
		err := os.Remove(filepath.Join(dir, name))
		switch {
		case err == nil:
			gone = true
		case errors.Is(err, fs.ErrNotExist):
		default:
			log.Printf("the task list's %s could not be removed: %v", name, err)
		}
	}
	if gone {
		log.Printf("the task list moved to Jira: removed tasks.db from %s", dir)
	}
}
