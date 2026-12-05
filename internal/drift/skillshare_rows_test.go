package drift

import (
	"testing"
	"time"

	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/setup"
	"github.com/dev1antdev/remuda/internal/updates"
)

// pinned is the skillshare release this binary carries, as app sets it.
func pinned(t *testing.T) {
	t.Helper()
	old := health.PinnedSkillshare
	health.PinnedSkillshare = setup.SkillshareVersion
	t.Cleanup(func() { health.PinnedSkillshare = old })
}

func section(t *testing.T, table Table, id string) *Section {
	t.Helper()
	for i := range table.Sections {
		if table.Sections[i].ID == id {
			return &table.Sections[i]
		}
	}
	return nil
}

func row(t *testing.T, s *Section, id, arg string) *Row {
	t.Helper()
	for i := range s.Rows {
		if s.Rows[i].ID == id && s.Rows[i].Arg == arg {
			return &s.Rows[i]
		}
	}
	return nil
}

func dirty(v bool) *bool { return &v }
func count(n int) *int   { return &n }

func TestNoSkillshareAnywhereIsNoSection(t *testing.T) {
	table := Build([]Machine{
		{ID: "a", Label: "A", Report: &health.Report{At: time.Now(), Claude: "2.1.300"}},
		{ID: "b", Label: "B", Report: &health.Report{At: time.Now()}},
	}, time.Now())
	if s := section(t, table, "skillshare"); s != nil {
		t.Fatalf("a section without skillshare: %+v", s)
	}
}

func TestSkillshareRowsMarkTheOddMachineOut(t *testing.T) {
	pinned(t)
	table := Build([]Machine{
		{
			ID: "a", Label: "A",
			Report:  &health.Report{At: time.Now(), Claude: "2.1.300", Skillshare: "0.30.0", SkillshareVia: "local"},
			Facts:   &Facts{Skillshare: &Skillshare{Projects: count(0), MCP: []string{"notes"}, Source: &Checkout{Upstream: "origin/main", Behind: 1}, Head: "aaabbbcccddd"}},
			Offered: []updates.Update{{What: "skillshare", Title: "Update skillshare", Command: "install"}},
		},
		{
			ID: "b", Label: "B",
			Report: &health.Report{At: time.Now(), Skillshare: health.PinnedSkillshare, SkillshareVia: "local"},
			Facts:  &Facts{Skillshare: &Skillshare{Projects: count(2), MCP: []string{"notes", "remuda"}, Head: "eeefffggghhh"}},
		},
	}, time.Now())
	s := section(t, table, "skillshare")
	if s == nil {
		t.Fatal("no skillshare section")
	}

	version := row(t, s, "skillshare.version", "")
	if version == nil || version.State != "odd" || version.Norm != health.PinnedSkillshare {
		t.Fatalf("version row %+v", version)
	}
	if c := version.Cells["a"]; c.Mark != "odd" || c.Action == nil || c.Action.What != "skillshare" {
		t.Errorf("the older one is not offered the update: %+v", c)
	}
	if c := version.Cells["b"]; c.Mark != "" {
		t.Errorf("the newer one is marked: %+v", c)
	}

	if migrate := row(t, s, "skillshare.migrate", ""); migrate == nil || migrate.State != "same" || migrate.Norm != "no" {
		t.Errorf("migrate row %+v", migrate)
	}

	commit := row(t, s, "skillshare.commit", "")
	if commit == nil || commit.State != "split" || len(commit.Hand) != 2 {
		t.Errorf("commit row %+v", commit)
	}

	behind := row(t, s, "skillshare.behind", "")
	if behind == nil || behind.State != "single" || behind.Cells["a"].Value != "1" || behind.Cells["a"].Note != "origin/main" {
		t.Errorf("behind row %+v", behind)
	}

	p := row(t, s, "skillshare.projects", "")
	if p == nil || p.State != "split" || len(p.Hand) != 2 {
		t.Errorf("projects row %+v", p)
	}

	if notes := row(t, s, "skillshare.mcp", "notes"); notes == nil || notes.State != "same" || notes.Norm != "yes" {
		t.Errorf("notes row %+v", notes)
	}
	if remuda := row(t, s, "skillshare.mcp", "remuda"); remuda == nil || remuda.State != "split" || len(remuda.Hand) != 2 {
		t.Errorf("remuda row %+v", remuda)
	}
	if s.Rows[0].ID != "skillshare.version" {
		t.Errorf("the section starts with %q", s.Rows[0].ID)
	}
}

func TestAWindowsMigrationWaitingIsShownAndBlocksTheVersion(t *testing.T) {
	pinned(t)
	table := Build([]Machine{
		{ID: "a", Label: "A", Report: &health.Report{At: time.Now(), SkillshareVia: "local", SkillshareMigrate: true}},
		{ID: "b", Label: "B", Report: &health.Report{At: time.Now(), Skillshare: "0.37.1", SkillshareVia: "local"}},
	}, time.Now())
	s := section(t, table, "skillshare")
	if s == nil {
		t.Fatal("no skillshare section")
	}
	version := row(t, s, "skillshare.version", "")
	if _, ok := version.Cells["a"]; ok {
		t.Errorf("a machine waiting for its migration has a version cell: %+v", version.Cells["a"])
	}
	migrate := row(t, s, "skillshare.migrate", "")
	if migrate == nil || migrate.State != "odd" || migrate.Norm != "no" || len(migrate.Hand) != 1 || migrate.Hand[0] != "a" {
		t.Errorf("migrate row %+v", migrate)
	}
}

func TestAFailedSkillshareReadKeepsOnlyTheVitalsRows(t *testing.T) {
	table := Build([]Machine{
		{ID: "a", Label: "A", Report: &health.Report{At: time.Now(), Skillshare: "0.37.1", SkillshareVia: "local"}},
	}, time.Now())
	s := section(t, table, "skillshare")
	if s == nil {
		t.Fatal("no skillshare section")
	}
	for _, r := range s.Rows {
		switch r.ID {
		case "skillshare.version", "skillshare.migrate":
		default:
			t.Errorf("a row without a read: %+v", r)
		}
	}
}
