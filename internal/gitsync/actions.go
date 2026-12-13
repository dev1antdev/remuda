package gitsync

import (
	"github.com/dev1antdev/remuda/internal/rpath"
	"github.com/dev1antdev/remuda/internal/shell"
)

// Fetch fetches the checkout's upstream's remote, else origin: the work and the branch stay as they are, so it runs
// while an agent works there.
func (s *Service) Fetch(machineID, dir string) Outcome {
	return s.act(ActFetch, machineID, dir, func(host shell.Host, style rpath.Style, p probe) Outcome {
		remote := p.fetchRemote()
		if remote == "" {
			return refused(ActFetch, ReasonNoRemote)
		}
		outcome := Outcome{Action: ActFetch, Remote: remote, Branch: p.branch, Upstream: p.upstream}
		return s.network(host, style, p, outcome, fetchScript(remote))
	})
}

// Pull fast-forwards the checkout's branch to its upstream after a fetch; refused while an agent works, asks or ends
// a turn there, since it changes the files under it, and a branch that diverged is said so and left alone.
func (s *Service) Pull(machineID, dir string) Outcome {
	return s.act(ActPull, machineID, dir, func(host shell.Host, style rpath.Style, p probe) Outcome {
		switch {
		case p.branch == "":
			return refused(ActPull, ReasonDetached)
		case !p.tracks():
			if len(p.remotes) == 0 {
				return refused(ActPull, ReasonNoRemote)
			}
			return Outcome{Action: ActPull, State: Refused, Reason: ReasonNoUpstream, Branch: p.branch}
		case p.remote == ".":
			return Outcome{Action: ActPull, State: Refused, Reason: ReasonLocal, Branch: p.branch}
		}
		if refusal, busy := s.busyPull(machineID, p); busy {
			return refusal
		}
		outcome := Outcome{Action: ActPull, Remote: p.remote, Branch: p.branch, Upstream: p.upstream}
		if fetched := s.network(host, style, p, outcome, fetchScript(p.remote)); fetched.State != Done {
			return fetched
		}
		if refusal, busy := s.busyPull(machineID, p); busy { // an agent may have begun while the fetch ran
			return refusal
		}
		return s.network(host, style, p, outcome, fastForwardScript)
	})
}

// busyPull is a pull's refusal while an agent works, asks or ends a turn in the checkout.
func (s *Service) busyPull(machineID string, p probe) (Outcome, bool) {
	return s.busyFor(ActPull, machineID, p)
}

// busyFor is an action's refusal while an agent works, asks or ends a turn in the checkout.
func (s *Service) busyFor(action, machineID string, p probe) (Outcome, bool) {
	if s.Busy == nil {
		return Outcome{}, false
	}
	holder := s.Busy(machineID, p.top)
	if !holder.Held() {
		return Outcome{}, false
	}
	return Outcome{Action: action, State: Refused, Reason: ReasonBusy, Agent: holder.Agent, Doing: holder.Doing, Branch: p.branch}, true
}

// PushAsk is a push as the person asked for it: Anyway past the secret check that held it, naming Head, the commit its
// hold showed; NoVerify when the person chose to skip the repository's pre-push hook (git push --no-verify). remuda's
// own secret check is no hook of the repository's and stands either way.
type PushAsk struct {
	Anyway   bool   `json:"anyway,omitempty"`
	Head     string `json:"head,omitempty"`
	NoVerify bool   `json:"no_verify,omitempty"`
}

// Push sends the branch to its upstream, or to origin under its own name with the upstream set when it has none; never
// a force or a tag. The secret check over the commits it would carry (and the work beside them) stands first, its
// findings, its failure or commits it could not read whole holding the push back until the person says anyway; what goes is the commit the check read
// (Outcome.Head), and anyway names the one its hold showed, refused when the branch moved since (ReasonMoved).
func (s *Service) Push(machineID, dir string, ask PushAsk) Outcome {
	return s.act(ActPush, machineID, dir, func(host shell.Host, style rpath.Style, p probe) Outcome {
		if p.branch == "" {
			return refused(ActPush, ReasonDetached)
		}
		remote, target, setUpstream := p.remote, p.merge, false
		switch {
		case p.remote == ".":
			return Outcome{Action: ActPush, State: Refused, Reason: ReasonLocal, Branch: p.branch}
		case !p.tracks() || !p.hasRemote(p.remote):
			remote, target, setUpstream = p.fetchRemote(), "refs/heads/"+p.branch, true
			if remote == "" && len(p.remotes) == 0 {
				return refused(ActPush, ReasonNoRemote)
			}
			if remote == "" {
				return Outcome{Action: ActPush, State: Refused, Reason: ReasonWhichRemote, Branch: p.branch}
			}
		}
		// git push itself refuses a branch whose upstream is another name (push.default=simple) rather than rewriting that
		// branch: the same here, naming the target
		if p.tracks() && p.merge != "" && p.merge != "refs/heads/"+p.branch && p.hasRemote(remote) {
			return Outcome{Action: ActPush, State: Refused, Reason: ReasonOtherName, Branch: p.branch, Remote: remote, Upstream: p.upstream}
		}
		// the work of a turn half sent is no push: refused while an agent works, asks or ends a turn there
		if refusal, busy := s.busyFor(ActPush, machineID, p); busy {
			return refusal
		}
		// an anyway names the head its hold showed: without it, both the secret check and the moved-branch check are skipped
		if ask.Anyway && (ask.Head == "" || ask.Head != p.head) {
			return Outcome{Action: ActPush, State: Refused, Reason: ReasonMoved, Branch: p.branch, Remote: remote}
		}
		outcome := Outcome{Action: ActPush, Remote: remote, Branch: p.branch, Upstream: p.upstream, Ahead: p.ahead, Head: p.head, NoVerify: ask.NoVerify}
		if !ask.Anyway && s.Check != nil {
			scan, err := s.Check(host, p.top, p.head, remote) // what this push sends, and where this remote does not already hold it
			if err != nil {
				outcome.State, outcome.Reason, outcome.Output = Held, ReasonCheckFailed, err.Error()
				return outcome
			}
			if len(scan.Findings) > 0 || scan.More > 0 {
				outcome.State, outcome.Reason, outcome.Scan = Held, ReasonSecretsFound, &scan
				return outcome
			}
			if scan.PushUnread() {
				outcome.State, outcome.Reason, outcome.Scan = Held, ReasonCheckIncomplete, &scan
				return outcome
			}
		}
		result := s.network(host, style, p, outcome, pushScript(remote, p.branch, p.head, target, setUpstream, ask.NoVerify))
		if result.State == Done {
			result.Count = p.ahead
			if setUpstream {
				result.Reason = ReasonNewBranch
			}
		}
		return result
	})
}

// act is an action's common way: the machine reached, the checkout probed, one action on it at a time.
func (s *Service) act(action, machineID, dir string, do func(shell.Host, rpath.Style, probe) Outcome) Outcome {
	host, err := s.Host(machineID)
	if err != nil {
		outcome := refused(action, ReasonAway)
		outcome.Output = err.Error()
		return outcome
	}
	slot := s.slotOf(machineID) // the probe, a push's secret check and the git part are each a session of the machine
	slot <- struct{}{}
	defer func() { <-slot }()
	style := rpath.For(host.Home())
	p, err := readProbe(host, style, dir)
	switch {
	case err != nil:
		return Outcome{Action: action, State: Failed, Output: err.Error()}
	case p.missing:
		return refused(action, ReasonMissing)
	case p.notRepo || p.top == "":
		return refused(action, ReasonNotRepo)
	}
	key := machineID + "|" + p.top
	s.lockOf(machineID)
	s.mu.Lock()
	if s.running[key] {
		s.mu.Unlock()
		return Outcome{Action: action, State: Refused, Reason: ReasonRunning, Branch: p.branch}
	}
	s.running[key] = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.running, key)
		s.mu.Unlock()
		s.Forget(machineID, false)
	}()
	return do(host, style, p)
}

// network runs a fetch, pull or push and reads what it came to.
func (s *Service) network(host shell.Host, style rpath.Style, p probe, outcome Outcome, action string) Outcome {
	output, after, err := run(host, style, p.top, action)
	outcome.Repo = after
	word, numbers := marker(output)
	switch {
	case err != nil:
		outcome.State, outcome.Output = Failed, gitWords(output)
		if outcome.Output == "" {
			outcome.Output = err.Error()
		}
	case word == "gone":
		outcome.State, outcome.Reason = Refused, ReasonGone
	case word == "diverged" && len(numbers) == 2:
		outcome.State, outcome.Reason, outcome.Ahead, outcome.Behind = Refused, ReasonDiverged, numbers[0], numbers[1]
	case word == "uptodate":
		outcome.State, outcome.Reason = Done, ReasonUpToDate
	case word == "pulled" && len(numbers) == 1:
		outcome.State, outcome.Count = Done, numbers[0]
	default:
		outcome.State = Done
	}
	if after != nil && outcome.Upstream == "" {
		outcome.Upstream = after.Upstream
	}
	return outcome
}

func (s *Service) slotOf(machineID string) chan struct{} {
	s.lockOf(machineID)
	s.mu.Lock()
	defer s.mu.Unlock()
	slot := s.slots[machineID]
	if slot == nil {
		slot = make(chan struct{}, PerMachine)
		s.slots[machineID] = slot
	}
	return slot
}
