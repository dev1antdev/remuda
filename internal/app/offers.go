package app

import (
	"errors"
	"fmt"

	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/limits"
	"github.com/dev1antdev/remuda/internal/recipes"
	"github.com/dev1antdev/remuda/internal/schedule"
)

// planOffers turns an agent schedule's run the plan window held into the person's offer to run it on the other
// vendor's agent, when that agent is on the machine and its own window holds nothing; and runs a taken offer once, on
// the model a recipe of that agent names for the folder, else its default. Nothing saved changes.
type planOffers struct {
	limits    *limits.Service
	vitals    *health.Collector
	recipes   *recipes.Store
	schedules *schedule.Store
}

// other is the vendor that could run what the window holds for agent, "" when none can: not installed on the machine,
// or held by its own window.
func (o *planOffers) other(machine, agent string) string {
	to := limits.Other(agent)
	if to == "" {
		return ""
	}
	if machine != "" {
		if r := o.vitals.Report(machine); r != nil && !installed(r, to) {
			return ""
		}
	}
	if _, held := o.limits.Holding(machine, to); held {
		return ""
	}
	return to
}

func installed(r *health.Report, agent string) bool {
	switch agent {
	case "claude":
		return r.Claude != ""
	case "codex":
		return r.Codex != ""
	}
	return false
}

// model is the model a recipe of the agent names — one for the folder first, then one for any folder — "" for none.
func (o *planOffers) model(agent, machine, dir string) string {
	var any string
	found := false
	for _, r := range o.recipes.List() {
		if r.Agent != agent {
			continue
		}
		if r.Dir != "" && r.Dir == dir && (machine == "" || r.Machine == "" || r.Machine == machine) {
			return r.Model
		}
		if r.Dir == "" && !found {
			any, found = r.Model, true
		}
	}
	return any
}

// Schedule offers an agent schedule's run the window held.
func (o *planOffers) Schedule(s schedule.Schedule, why string) {
	to := o.other(s.Machine, s.Agent)
	hold, held := o.limits.Holding(s.Machine, s.Agent)
	if to == "" || !held {
		return
	}
	offer := hold.Offer(limits.Offer{
		Kind: limits.OfferSchedule, Schedule: s.ID, Title: s.Label, Machine: s.Machine,
		From: s.Agent, To: to, Model: o.model(to, s.Machine, s.Dir),
	})
	offer.Why = why
	o.limits.Offer(offer)
}

// Hold is why an agent schedule's run waits on its plan window, "" when it does not.
func (o *planOffers) Hold(s schedule.Schedule) string {
	if hold, held := o.limits.Holding(s.Machine, s.Agent); held {
		return hold.Why
	}
	return ""
}

// Run runs a taken offer: the schedule once, on the other vendor's agent.
func (o *planOffers) Run(off limits.Offer) (string, error) {
	switch off.Kind {
	case limits.OfferSchedule:
		ran, err := o.schedules.RunAs(off.Schedule, schedule.Swap{Agent: off.To, Model: off.Model})
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("“%s” %s", ran.Label, ran.LastResult), nil
	}
	return "", errors.New("an offer of no known kind")
}
