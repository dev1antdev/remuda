package mcp

import (
	"errors"
	"testing"
)

// The door shows what the agents are doing and nothing else: no task tool is left.
func TestTheToolListIsTheAgentsAlone(t *testing.T) {
	specs := Specs()
	if len(specs) != 2 || specs[0].Name != "agents_list" || specs[1].Name != "agent_recap" {
		t.Fatalf("tools %+v", specs)
	}
	tools := &Tools{}
	for _, name := range []string{"tasks_list", "task_get", "task_create", "task_update", "task_comment", "projects_list", "labels_list", "not a tool"} {
		if _, err := tools.Call(name, nil); !errors.Is(err, errNoTool) {
			t.Errorf("%s: %v", name, err)
		}
	}
}
