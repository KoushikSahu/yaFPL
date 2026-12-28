package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// metaRating maps the xP window to a 0-10 rating. Covers full and clamped windows, empty input,
// renormalising when fewer GWs remain, decay weighting, and ignoring GWs beyond the first five.
func TestMetaRating(t *testing.T) {
	rep := func(v float64, n int) []float64 {
		out := make([]float64, n)
		for i := range out {
			out[i] = v
		}
		return out
	}
	tests := []struct {
		name string
		xp   []float64
		want float64
	}{
		{"full window at 8 xP maps to 10", rep(8, 5), 10},
		{"clamped at 10", rep(16, 5), 10},
		{"no GWs", nil, 0},
		{"renormalised near season end", []float64{4, 4}, 5},
		{"decay weighting", []float64{8, 0, 0, 0, 0}, 2.7},
		{"only first 5 GWs count", append(rep(0, 5), 20), 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := metaRating(tt.xp); got != tt.want {
				t.Errorf("metaRating(%v) = %v, want %v", tt.xp, got, tt.want)
			}
		})
	}
}

// priceChange derives direction and net transfer label from the price-change likelihood, honours
// the price lock, and parses percentages from negative strings.
func TestPriceChange(t *testing.T) {
	proj := func(l float64) []PriceProjection { return []PriceProjection{{Likelihood: l}} }
	tests := []struct {
		name string
		e    Element
		want PriceChange
	}{
		{"likelihood 3 rises", Element{TransfersInEvent: 121547, PriceChangeProjections: proj(3)}, PriceChange{Dir: 1, Net: "+121,547"}},
		{"likelihood -3 falls", Element{TransfersOutEvent: 24700, PriceChangeProjections: proj(-3)}, PriceChange{Dir: -1, Net: "\u221224,700"}},
		{"likelihood 2 unchanged", Element{PriceChangeProjections: proj(2)}, PriceChange{Dir: 0, Net: "+0"}},
		{"locked overrides likelihood 5", Element{PriceChangeLockedUntil: "2026-09-01T00:00:00Z", PriceChangeProjections: proj(5)}, PriceChange{Dir: 0, Net: "+0"}},
		{"pct from negative string", Element{PriceChangePercent: "-105.2"}, PriceChange{Dir: 0, Net: "+0", Pct: 105}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := priceChange(tt.e); got != tt.want {
				t.Errorf("priceChange = %+v, want %+v", got, tt.want)
			}
		})
	}
}

func testBootstrap() Bootstrap {
	return Bootstrap{
		Events: []Event{{ID: 1, DeadlineTime: "2026-08-14T17:30:00Z"}},
		Teams: []Team{
			{ID: 1, Name: "Arsenal", ShortName: "ARS"},
			{ID: 2, Name: "Brighton", ShortName: "BHA"},
			{ID: 3, Name: "Fulham", ShortName: "FUL"},
		},
		Elements: []Element{
			{ID: 101, FirstName: "Test", SecondName: "Mid", Team: 1, ElementType: 3, NowCost: 54, Minutes: 720, Form: "7.8", SelectedByPercent: "44.7", Status: "a"},
			{ID: 102, FirstName: "Test", SecondName: "Def", KnownName: "Defo", Team: 2, ElementType: 2, NowCost: 45, Status: "d", ChanceOfPlayingNextRound: new(75), News: "Knee injury"},
			{ID: 103, FirstName: "Test", SecondName: "Fwd", Team: 3, ElementType: 4, NowCost: 90, Status: "a"},
			{ID: 104, FirstName: "No", SecondName: "Preds", Team: 1, ElementType: 1, Status: "a"},
			{ID: 105, FirstName: "Gone", SecondName: "Player", Team: 1, ElementType: 1, Removed: true},
		},
	}
}

// Fixtures: f0 (ev8) BHA-ARS; f1, f2 (ev9) played, f2 provisional only; ev10-12 upcoming;
// GW12 is a double for ARS; GW11 has no BHA fixture (blank).
func testFixtures() []Fixture {
	return []Fixture{
		{ID: 80, Event: new(8), KickoffTime: "2026-08-08T14:00:00Z", TeamH: 2, TeamA: 1, FinishedProvisional: true},
		{ID: 90, Event: new(9), KickoffTime: "2026-08-15T14:00:00Z", TeamH: 1, TeamA: 2, TeamHDifficulty: 2, TeamADifficulty: 2, FinishedProvisional: true},
		{ID: 91, Event: new(9), KickoffTime: "2026-08-15T16:30:00Z", TeamH: 3, TeamA: 1, FinishedProvisional: true},
		{ID: 100, Event: new(10), KickoffTime: "2026-08-22T14:00:00Z", TeamH: 1, TeamA: 3, TeamHDifficulty: 1, TeamADifficulty: 4},
		{ID: 101, Event: new(10), KickoffTime: "2026-08-22T16:30:00Z", TeamH: 2, TeamA: 3, TeamHDifficulty: 3, TeamADifficulty: 2},
		{ID: 110, Event: new(11), KickoffTime: "2026-08-29T14:00:00Z", TeamH: 1, TeamA: 3, TeamHDifficulty: 3, TeamADifficulty: 2},
		{ID: 120, Event: new(12), KickoffTime: "2026-09-05T12:30:00Z", TeamH: 1, TeamA: 2, TeamHDifficulty: 4, TeamADifficulty: 3},
		{ID: 121, Event: new(12), KickoffTime: "2026-09-05T15:00:00Z", TeamH: 3, TeamA: 1, TeamHDifficulty: 2, TeamADifficulty: 2},
		{ID: 85, Event: new(8), KickoffTime: "2026-08-12T14:00:00Z", TeamH: 1, TeamA: 2, TeamHDifficulty: 2, TeamADifficulty: 2}, // postponed, unplayed
		{ID: 130, KickoffTime: "2026-08-16T14:00:00Z", TeamH: 1, TeamA: 2, FinishedProvisional: true},                            // nil event
	}
}

func testPreds() map[[2]int]Pred {
	p := map[[2]int]Pred{}
	for g := 10; g <= 15; g++ {
		p[[2]int{101, g}] = Pred{Points: 6, Fixtures: 1}
		p[[2]int{103, g}] = Pred{Points: 2, Fixtures: 1}
	}
	p[[2]int{101, 10}] = Pred{Points: 6.456, Fixtures: 1} // rounds to 6.46
	p[[2]int{102, 10}] = Pred{Points: 4, Fixtures: 1}
	p[[2]int{102, 11}] = Pred{Points: 5, Fixtures: 0} // blank GW: pred ignored
	for g := 12; g <= 15; g++ {
		p[[2]int{102, g}] = Pred{Points: 3, Fixtures: 1}
	}
	return p
}

func findPlayer(t *testing.T, b PlayersPage, id int) Player {
	t.Helper()
	for _, p := range b.Players {
		if p.ID == id {
			return p
		}
	}
	t.Fatalf("player %d not in bundle", id)
	return Player{}
}

// buildPlayers assembles the bundle: removed players are excluded, live data is fetched once per
// finished event, and xP, opponents, last/next games, meta and price change are derived from fixtures
// and predictions, including blank GWs and players missing from the predictions.
func TestBuildPlayers(t *testing.T) {
	calls := map[int]int{}
	live := func(ev int) (EventLive, error) {
		calls[ev]++
		switch ev {
		case 8: // 101 scores 3 in fixture 80
			return EventLive{Elements: []LiveElement{{ID: 101, Explain: []LiveExplain{{Fixture: 80, Stats: []LiveStat{{Points: 2}, {Points: 1}}}}}}}, nil
		case 9: // 101 scores 8 in fixture 90 and 1 in provisional-finished fixture 91
			return EventLive{Elements: []LiveElement{{ID: 101, Explain: []LiveExplain{{Fixture: 90, Stats: []LiveStat{{Points: 6}, {Points: 2}}}, {Fixture: 91, Stats: []LiveStat{{Points: 1}}}}}}}, nil
		}
		return EventLive{}, fmt.Errorf("unexpected live(%d)", ev)
	}

	b, err := buildPlayers(testBootstrap(), testFixtures(), testPreds(), 10, live)
	if err != nil {
		t.Fatal(err)
	}
	if b.Season != "2026/27" || b.GW != 10 || fmt.Sprint(b.GWs) != "[10 11 12 13 14 15]" {
		t.Fatalf("season/gw/gws = %s %d %v", b.Season, b.GW, b.GWs)
	}
	if len(b.Players) != 4 {
		t.Fatalf("players = %d, want 4 (removed excluded)", len(b.Players))
	}
	if calls[8] != 1 || calls[9] != 1 || len(calls) != 2 {
		t.Errorf("live calls = %v, want each of events 8 and 9 once", calls)
	}
	if b.Teams[0].Name != "Arsenal" || b.Teams[2].Name != "Fulham" {
		t.Errorf("teams not sorted by name: %+v", b.Teams)
	}

	mid := findPlayer(t, b, 101)
	if mid.Name != "Test Mid" || mid.Club != "ARS" || mid.Pos != "MID" || mid.Price != 5.4 || mid.Minutes != 720 || mid.Colour != teamColours["ARS"] || mid.Status != "a" || mid.Chance != nil || mid.News != "" {
		t.Errorf("player 101 fields: %+v", mid)
	}
	if fmt.Sprint(mid.XP) != "[6.46 6 6 6 6 6]" {
		t.Errorf("xp = %v, want rounded to 2dp", mid.XP)
	}
	if fmt.Sprint(mid.Opp) != "[FUL FUL BHA, FUL — — —]" {
		t.Errorf("opp = %q", mid.Opp)
	}
	// Played home and away games, provisional-finished game counted as played.
	wantLast := []LastGame{{Opp: "BHA", Venue: "A", Pts: 3}, {Opp: "BHA", Venue: "H", Pts: 8}, {Opp: "FUL", Venue: "A", Pts: 1}}
	if fmt.Sprint(mid.Last) != fmt.Sprint(wantLast) {
		t.Errorf("last = %+v, want %+v", mid.Last, wantLast)
	}
	// Difficulty is passed through unchanged, including 1.
	wantNext := []NextGame{{Opp: "FUL", Venue: "H", Diff: 1, XP: 6.46}, {Opp: "FUL", Venue: "H", Diff: 3, XP: 6}, {Opp: "BHA", Venue: "H", Diff: 4, XP: 3}, {Opp: "FUL", Venue: "A", Diff: 2, XP: 3}}
	if fmt.Sprint(mid.Next) != fmt.Sprint(wantNext) {
		t.Errorf("next = %+v, want %+v", mid.Next, wantNext)
	}
	if mid.Meta != 7.7 {
		t.Errorf("meta = %v, want 7.7", mid.Meta)
	}
	if mid.PC != (PriceChange{Net: "+0"}) {
		t.Errorf("pc = %+v, want zero change", mid.PC)
	}

	def := findPlayer(t, b, 102)
	if def.Name != "Defo" || def.Status != "d" || def.Chance == nil || *def.Chance != 75 || def.News != "Knee injury" {
		t.Errorf("player 102 name/fitness = %q/%q/%v/%q", def.Name, def.Status, def.Chance, def.News)
	}
	// Blank GW: opp "—" and xP 0 even though pred_points is 5.
	if def.Opp[1] != noFixture || def.XP[1] != 0 {
		t.Errorf("blank GW11: opp %q xp %v, want %q and 0", def.Opp[1], def.XP[1], noFixture)
	}

	absent := findPlayer(t, b, 104)
	if fmt.Sprint(absent.XP) != "[0 0 0 0 0 0]" || absent.Meta != 0 {
		t.Errorf("player missing from preds: xp %v meta %v", absent.XP, absent.Meta)
	}
}

// buildPlayers fails when predictions have no rows for the requested GW, rather than serving an
// empty or misleading bundle.
func TestBuildPlayersRequiresGW(t *testing.T) {
	preds := map[[2]int]Pred{{101, 11}: {Points: 6, Fixtures: 1}}
	live := func(int) (EventLive, error) { return EventLive{}, nil }
	if _, err := buildPlayers(testBootstrap(), testFixtures(), preds, 10, live); err == nil {
		t.Fatal("expected error when predictions have no rows for GW10")
	}
}

// buildLanding leaves GW-dependent fields null before any event finishes, and otherwise takes GW,
// average, highest score and captain from the last finished event.
func TestBuildLanding(t *testing.T) {
	haaland := Element{ID: 411, WebName: "Haaland", SelectedByPercent: "79.0"}
	t.Run("no finished event leaves nulls", func(t *testing.T) {
		b := Bootstrap{TotalPlayers: 11232593, Events: []Event{{ID: 1, DeadlineTime: "2026-08-14T17:30:00Z"}}, Elements: []Element{haaland}}
		l := buildLanding(b)
		if l.GW != nil || l.Avg != nil || l.High != nil || l.Cap != nil {
			t.Fatalf("expected null gw/avg/high/cap, got %+v", l)
		}
		out, _ := json.Marshal(l)
		if !strings.Contains(string(out), `"gw":null`) || !strings.Contains(string(out), `"cap":null`) {
			t.Errorf("json = %s", out)
		}
	})
	t.Run("last finished event wins", func(t *testing.T) {
		b := Bootstrap{
			TotalPlayers: 11232593,
			Events: []Event{
				{ID: 8, DeadlineTime: "2026-08-14T17:30:00Z", Finished: true, AverageEntryScore: 50, HighestScore: 100, MostCaptained: 1},
				{ID: 9, Finished: true, AverageEntryScore: 47, HighestScore: 122, MostCaptained: 411},
				{ID: 10},
			},
			Elements: []Element{haaland},
		}
		l := buildLanding(b)
		if l.GW == nil || *l.GW != 9 || *l.Avg != 47 || *l.High != 122 {
			t.Fatalf("gw/avg/high = %+v", l)
		}
		if l.Cap == nil || l.Cap.Name != "Haaland" || l.Cap.Own != 79.0 {
			t.Errorf("cap = %+v", l.Cap)
		}
		if l.Season != "2026/27" || l.Managers != 11232593 {
			t.Errorf("season/managers = %s %d", l.Season, l.Managers)
		}
	})
}

func writeFile(t *testing.T, path, content string, mtime time.Time) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, mtime, mtime); err != nil {
		t.Fatal(err)
	}
}

// readPredictions picks the right CSV: largest start beats a newer backfill, newest mtime wins for
// equal starts, last season's file is ignored via the cutoff, and unreadable files are skipped.
// It errors when no file is usable.
func TestReadPredictions(t *testing.T) {
	const header = "player_id,web_name,team_code,target_gw,pos,n_fixtures,home_frac,pred_points\n"
	t.Run("largest start beats newer backfill", func(t *testing.T) {
		dir := t.TempDir()
		fresh := filepath.Join(dir, "gw9_to_gw10.csv")
		backfill := filepath.Join(dir, "gw5_to_gw10.csv")
		writeFile(t, fresh, header+"101,Mid,ARS,10,MID,1,0.5,6.5\n", time.Now().Add(-time.Hour))
		writeFile(t, backfill, header+"101,Mid,ARS,10,MID,1,0.5,1.0\n", time.Now())
		preds, path, err := readPredictions(dir, 10, time.Time{})
		if err != nil {
			t.Fatal(err)
		}
		if path != fresh {
			t.Errorf("path = %s, want %s", path, fresh)
		}
		if got := preds[[2]int{101, 10}]; got != (Pred{Points: 6.5, Fixtures: 1}) {
			t.Errorf("pred = %+v", got)
		}
	})
	t.Run("same start: newest mtime wins over longer horizon", func(t *testing.T) {
		dir := t.TempDir()
		older := filepath.Join(dir, "gw9_to_gw12.csv")
		newer := filepath.Join(dir, "gw9_to_gw10.csv")
		writeFile(t, older, header+"101,Mid,ARS,10,MID,1,0.5,1.0\n", time.Now().Add(-time.Hour))
		writeFile(t, newer, header+"101,Mid,ARS,10,MID,1,0.5,6.5\n", time.Now())
		preds, path, err := readPredictions(dir, 10, time.Time{})
		if err != nil {
			t.Fatal(err)
		}
		if path != newer {
			t.Errorf("path = %s, want %s", path, newer)
		}
		if got := preds[[2]int{101, 10}]; got != (Pred{Points: 6.5, Fixtures: 1}) {
			t.Errorf("pred = %+v", got)
		}
	})
	t.Run("last season's file with a larger start loses", func(t *testing.T) {
		dir := t.TempDir()
		cutoff, err := predCutoff(Bootstrap{Events: []Event{{DeadlineTime: "2026-08-14T17:30:00Z"}}})
		if err != nil {
			t.Fatal(err)
		}
		old := filepath.Join(dir, "gw9_to_gw10.csv")
		current := filepath.Join(dir, "gw1_to_gw10.csv")
		writeFile(t, old, header+"101,Mid,ARS,10,MID,1,0.5,9.0\n", time.Date(2025, 5, 1, 0, 0, 0, 0, time.UTC))
		writeFile(t, current, header+"101,Mid,ARS,10,MID,1,0.5,6.5\n", time.Date(2026, 8, 20, 0, 0, 0, 0, time.UTC))
		preds, path, err := readPredictions(dir, 10, cutoff)
		if err != nil {
			t.Fatal(err)
		}
		if path != current {
			t.Errorf("path = %s, want %s", path, current)
		}
		if got := preds[[2]int{101, 10}]; got != (Pred{Points: 6.5, Fixtures: 1}) {
			t.Errorf("pred = %+v", got)
		}
	})
	t.Run("unreadable newer file is skipped", func(t *testing.T) {
		dir := t.TempDir()
		valid := filepath.Join(dir, "gw5_to_gw10.csv")
		broken := filepath.Join(dir, "gw9_to_gw10.csv")
		writeFile(t, valid, header+"101,Mid,ARS,10,MID,1,0.5,1.0\n", time.Now().Add(-time.Hour))
		writeFile(t, broken, "player_id,target_gw,n_fixtures\n101,10,1\n", time.Now())
		_, path, err := readPredictions(dir, 10, time.Time{})
		if err != nil {
			t.Fatal(err)
		}
		if path != valid {
			t.Errorf("path = %s, want %s", path, valid)
		}
	})
	t.Run("no usable file is an error", func(t *testing.T) {
		dir := t.TempDir()
		writeFile(t, filepath.Join(dir, "gw1_to_gw2.csv"), "player_id,target_gw,n_fixtures\n101,10,1\n", time.Now())
		if _, _, err := readPredictions(dir, 10, time.Time{}); err == nil {
			t.Fatal("expected error")
		}
	})
}
