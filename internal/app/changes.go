package app

import (
	"fmt"

	"github.com/dev1antdev/remuda/internal/gitstage"
	"github.com/dev1antdev/remuda/internal/review"
	"github.com/dev1antdev/remuda/internal/shell"
)

// stageWrites is the Changes lens's git writes, refused while an agent holds the checkout as the watcher last saw it,
// or while a turn still ends there; a reader of the lens is told without asking herdr.
func stageWrites(holding, seen WhoHolds) *gitstage.Service {
	return &gitstage.Service{Check: func(host shell.Host, dir string) (string, error) {
		scan, err := review.ScanWork(host, dir, false)
		if err != nil {
			return "", err
		}
		switch {
		case len(scan.Findings) > 0:
			return fmt.Sprintf("the secret check finds %d secret(s) in what this commit would carry: look at them, then commit anyway", len(scan.Findings)), nil
		case scan.More > 0:
			return fmt.Sprintf("the secret check finds more secrets than it reads (%d more): look at them, then commit anyway", scan.More), nil
		case scan.Incomplete:
			return "the secret check could not read all of it: look, then commit anyway", nil
		}
		return "", nil
	}, Busy: holding, Advisory: seen}
}
