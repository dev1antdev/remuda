package retire

import (
	"github.com/dev1antdev/remuda/internal/recipes"
	"github.com/dev1antdev/remuda/internal/schedule"
)

// Recipes are the recipes that start an agent, each on its own machine or on any.
func Recipes(list []recipes.Recipe) []Setting {
	var out []Setting
	for _, r := range list {
		if r.Agent == "" || r.Agent == "shell" {
			continue
		}
		out = append(out, Setting{Kind: "recipe", ID: r.ID, Machine: r.Machine, Agent: r.Agent, Model: r.Model, Args: r.Args})
	}
	return out
}

// Schedules are the agent schedules switched on: a scout starts its agent at every run.
func Schedules(list []schedule.Schedule) []Setting {
	var out []Setting
	for _, s := range list {
		if s.Kind != schedule.KindAgent || !s.Enabled {
			continue
		}
		out = append(out, Setting{Kind: "schedule", ID: s.ID, Machine: s.Machine, Agent: s.Agent, Model: s.Model, Args: s.Args})
	}
	return out
}
