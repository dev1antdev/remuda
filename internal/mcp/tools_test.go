package mcp

import (
	"errors"
	"testing"
)

// The door shows what the agents are doing and lets one publish its own progress; no task tool is left.
func TestTheToolListIsTheAgentsAlone(t *testing.T) {
	specs := Specs()
	if len(specs) != 3 || specs[0].Name != "agents_list" || specs[1].Name != "agent_recap" || specs[2].Name != "progress_update" {
		t.Fatalf("tools %+v", specs)
	}
	required, _ := specs[2].InputSchema["required"].([]string)
	props, _ := specs[2].InputSchema["properties"].(map[string]any)
	if len(required) != 1 || required[0] != "text" || props["text"] == nil {
		t.Fatalf("progress_update's schema: %+v", specs[2].InputSchema)
	}
	tools := &Tools{}
	for _, name := range []string{"tasks_list", "task_get", "task_create", "task_update", "task_comment", "projects_list", "labels_list", "not a tool"} {
		if _, err := tools.Call(name, nil); !errors.Is(err, errNoTool) {
			t.Errorf("%s: %v", name, err)
		}
	}
}
