package app

import (
	"github.com/dev1antdev/remuda/internal/gitops"
)

// gitWrites is git's writes at the person's press, refused while an agent works or asks in the checkout, or while a
// turn still ends there, as holderOf says.
func gitWrites(holding WhoHolds) *gitops.Service {
	return &gitops.Service{Busy: holding}
}
