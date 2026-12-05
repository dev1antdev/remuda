package updates

import (
	"strings"
	"testing"

	"github.com/dev1antdev/remuda/internal/health"
	"github.com/dev1antdev/remuda/internal/script"
	"github.com/dev1antdev/remuda/internal/setup"
)

// pinned is the skillshare release this binary carries, as app sets it.
func pinned(t *testing.T) {
	t.Helper()
	old := health.PinnedSkillshare
	health.PinnedSkillshare = setup.SkillshareVersion
	t.Cleanup(func() { health.PinnedSkillshare = old })
}

func TestSkillshareIsInstalledWhereThereIsNone(t *testing.T) {
	pinned(t)
	u, err := Plan("skillshare", &health.Report{OS: "macOS 26", Arch: "arm64"})
	if err != nil {
		t.Fatal(err)
	}
	if u.Title != "Install skillshare" || !strings.HasPrefix(u.script, script.PATH) || !strings.HasSuffix(u.script, setup.SkillshareInstaller()) {
		t.Fatalf("install: %+v", u)
	}
	if want := naming("# this remuda's own skillshare installer: skillshare "+health.PinnedSkillshare+", its checksum verified, into ~/.local/bin", u.script); u.Command != want {
		t.Fatalf("the command shown is not the script named:\n%s\nwant:\n%s", u.Command, want)
	}
	if !strings.Contains(u.Note, "skillshare init") {
		t.Errorf("the note does not say to run skillshare init: %s", u.Note)
	}
}

func TestSkillshareIsUpdatedOnlyFromLocalAndOlder(t *testing.T) {
	pinned(t)
	u, err := Plan("skillshare", &health.Report{OS: "Linux 6.8", Arch: "amd64", Skillshare: "0.30.0", SkillshareVia: "local"})
	if err != nil {
		t.Fatal(err)
	}
	if u.Title != "Update skillshare" || !strings.Contains(u.Note, "0.30.0 → "+health.PinnedSkillshare) {
		t.Fatalf("update: %+v", u)
	}
	if _, err := Plan("skillshare", &health.Report{OS: "Linux 6.8", Arch: "amd64", Skillshare: health.PinnedSkillshare, SkillshareVia: "local"}); err == nil || !strings.Contains(err.Error(), "there already") {
		t.Fatalf("one as new as the pin = %v", err)
	}
	if _, err := Plan("skillshare", &health.Report{OS: "Linux 6.8", Arch: "amd64", Skillshare: "0.30.0", SkillshareVia: "brew"}); err == nil || !strings.Contains(err.Error(), "another way") {
		t.Fatalf("another install = %v", err)
	}
	if _, err := Plan("skillshare", &health.Report{OS: "Linux 6.8", Arch: "amd64", Skillshare: "0.30.0", SkillshareVia: "local", SkillshareMigrate: true}); err == nil || !strings.Contains(err.Error(), "old ~/.config/skillshare") {
		t.Fatalf("a pending migration = %v", err)
	}
	if _, err := Plan("skillshare", &health.Report{OS: "FreeBSD 14", Arch: "amd64"}); err == nil || !strings.Contains(err.Error(), "no build") {
		t.Fatalf("an unsupported machine = %v", err)
	}
	if _, err := Plan("skillshare", nil); err == nil {
		t.Fatal("a machine with no vitals was offered an install")
	}
}

func TestSkillshareIsOfferedWithTheRest(t *testing.T) {
	pinned(t)
	offered := Offered(&health.Report{OS: "macOS 26", Arch: "arm64"}, health.Latest{})
	var found bool
	for _, u := range offered {
		found = found || u.What == "skillshare"
	}
	if !found {
		t.Fatalf("skillshare is not offered: %+v", offered)
	}
}

func TestOnlyAnOlderLocalSkillshareIsAStepEverywhere(t *testing.T) {
	pinned(t)
	latest := health.Latest{}
	for _, c := range []struct {
		report health.Report
		want   bool
	}{
		{health.Report{SkillshareVia: "local", Skillshare: "0.30.0"}, true},
		{health.Report{SkillshareVia: "local", Skillshare: health.PinnedSkillshare}, false},
		{health.Report{SkillshareVia: "local", Skillshare: "0.30.0", SkillshareMigrate: true}, false},
		{health.Report{SkillshareVia: "brew", Skillshare: "0.30.0"}, false},
		{health.Report{}, false},
	} {
		if got := pendingUpdate("skillshare", &c.report, latest); got != c.want {
			t.Errorf("%+v: pendingUpdate = %v, want %v", c.report, got, c.want)
		}
	}
}

func TestARunEverywhereCarriesNoSkillsOrPlugins(t *testing.T) {
	for _, what := range []string{"skills", "plugins"} {
		if _, err := Plan(what, &health.Report{OS: "macOS 26", Arch: "arm64", Skillshare: "0.37.1", SkillshareVia: "local"}); err == nil {
			t.Errorf("Plan(%q) still offers something", what)
		}
	}
}
