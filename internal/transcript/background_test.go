package transcript

import (
	"encoding/json"
	"errors"
	"slices"
	"testing"

	"github.com/dev1antdev/remuda/internal/shell"
)

func bgStart(toolID, tool, output string, input any) Turn {
	raw, _ := json.Marshal(input)
	return Turn{Role: "assistant", Parts: []Part{{Type: "tool", ToolName: tool, ToolID: toolID, Input: raw, Output: output}}}
}

func bgShellStart(taskID, toolID string) Turn {
	return bgStart(toolID, "Bash", "Command running in background with ID: "+taskID+". Output is being written to: /tmp/"+taskID+".output. You will be notified when it completes — do not poll that file.",
		map[string]any{"command": "make dev", "description": "Run the dev server", "run_in_background": true})
}

func bgNote(id, toolID string) Turn {
	text := "<task-notification>\n<task-id>" + id + "</task-id>\n"
	if toolID != "" {
		text += "<tool-use-id>" + toolID + "</tool-use-id>\n"
	}
	text += "<output-file>/tmp/" + id + ".output</output-file>\n<status>completed</status>\n<summary>Background command \"x\" completed (exit code 0)</summary>\n</task-notification>"
	return Turn{Role: "user", Parts: []Part{{Type: "text", Text: text}}}
}

func TestBackgroundTasksOfTheRecordedSessionAreAllReportedBack(t *testing.T) {
	turns, err := Parse("testdata/background.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	running, known := BackgroundTasks(turns)
	if !known || len(running) != 0 {
		t.Fatalf("running %v, known %v; the fixture's background Agent and Bash both reported back", running, known)
	}
}

func TestBackgroundTasksListsWhatStillRuns(t *testing.T) {
	// a Bash shell and an async Agent, their results arrived: both count as running until reported back
	agentStart := bgStart("toolu_a", "Agent", "Async agent launched successfully.\nagentId: a617bac261591e0d6 (internal ID)",
		map[string]any{"description": "Review", "subagent_type": "general-purpose", "prompt": "Review", "run_in_background": "true"})
	turns := []Turn{
		{Role: "user", Parts: []Part{{Type: "text", Text: "Do the task"}}},
		bgShellStart("b1", "toolu_1"),
		agentStart,
	}
	if running, known := BackgroundTasks(turns); !known || !slices.Equal(running, []string{"toolu_1", "toolu_a"}) {
		t.Fatalf("running %v, known %v", running, known)
	}
	// reported back by the notification naming the call's tool-use id: by the call, or by its task id alone
	turns = append(turns, bgNote("b1", "toolu_1"), bgNote("a617bac261591e0d6", ""))
	if running, known := BackgroundTasks(turns); !known || len(running) != 0 {
		t.Fatalf("after the notifications: running %v, known %v", running, known)
	}
}

func TestBackgroundTasksIgnoresWhatNeverStarted(t *testing.T) {
	foreground := bgStart("t1", "Bash", "a\nb", map[string]any{"command": "ls"})
	errored := bgShellStart("b1", "t2")
	errored.Parts[0].IsError = true
	noResult := bgShellStart("b2", "t3")
	noResult.Parts[0].Output = ""
	noID := bgShellStart("b3", "")
	quoting := Turn{Role: "user", Parts: []Part{{Type: "text", Text: "why do I see <task-notification> in the chat?"}}}
	if running, _ := BackgroundTasks([]Turn{{Role: "assistant", Parts: []Part{foreground.Parts[0], errored.Parts[0], noResult.Parts[0], noID.Parts[0]}}, quoting}); len(running) != 0 {
		t.Fatalf("running %v", running)
	}
}

func TestBackgroundTasksEndsAShellStoppedByTheAgent(t *testing.T) {
	stop := bgStart("toolu_9", "TaskStop", "stopped", map[string]any{"task_id": "b1"})
	if running, _ := BackgroundTasks([]Turn{bgShellStart("b1", "toolu_1"), stop}); len(running) != 0 {
		t.Fatalf("stopped shell still running: %v", running)
	}
	refused := bgStart("toolu_9", "TaskStop", "stopped", map[string]any{"task_id": "b1"})
	refused.Parts[0].IsError = true
	if running, _ := BackgroundTasks([]Turn{bgShellStart("b1", "toolu_1"), refused}); len(running) != 1 {
		t.Fatalf("a refused stop ended the shell: %v", running)
	}
}

func TestWholeAndPredecessorOfReadWhatTheMachineSays(t *testing.T) {
	if !NewReader(&shell.Local{}).Whole(Version{Size: 1 << 40}) {
		t.Fatal("a local file is read whole")
	}
	remote := NewReader(&shell.Fake{Name: "gog", Remote: true, Answer: func(string) (string, error) { return "", errors.New("ssh lost") }})
	if !remote.Whole(Version{Size: remoteTailCap}) || remote.Whole(Version{Size: remoteTailCap + 1}) {
		t.Fatal("a remote file is whole only up to remoteTailCap")
	}
	if _, err := remote.PredecessorOf("/home/me/.claude/projects/x/11111111-1111-1111-1111-111111111111.jsonl"); err == nil {
		t.Fatal("a remote that could not be asked read as no predecessor")
	}
}

func TestBackgroundTasksOfAContinuedConversationKnowsNothing(t *testing.T) {
	turns := []Turn{{Role: "user", Parts: []Part{{Type: "text", Text: "This session is being continued from a previous conversation.\n\nSummary…"}}}}
	if _, known := BackgroundTasks(turns); known {
		t.Fatal("a conversation that continues an earlier one is known")
	}
}
