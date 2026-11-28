package main

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const predHeader = "player_id,web_name,team_code,target_gw,pos,n_fixtures,home_frac,pred_points\n"

// predCSV renders rows in the ml:predict format.
func predCSV(rows map[[2]int]Pred) string {
	var b strings.Builder
	b.WriteString(predHeader)
	for k, p := range rows {
		fmt.Fprintf(&b, "%d,Mid,ARS,%d,MID,%d,0.5,%g\n", k[0], k[1], p.Fixtures, p.Points)
	}
	return b.String()
}

// testPredIndex writes rows to one prediction CSV named file and indexes its directory.
func testPredIndex(t *testing.T, file string, rows map[[2]int]Pred) *predIndex {
	t.Helper()
	dir := t.TempDir()
	// Before statsBootstrap's deadlines, so the files count for every GW.
	writeFile(t, filepath.Join(dir, file), predCSV(rows), time.Date(2026, 8, 1, 0, 0, 0, 0, time.UTC))
	ix, err := loadPredIndex(dir, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	return ix
}

// freshest selects the largest start <= GW, falling back to older starts when the newest file has
// no rows for that GW.
func TestFreshest(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "gw11_to_gw16.csv"), predCSV(map[[2]int]Pred{{101, 12}: {Points: 7, Fixtures: 1}}), time.Now())
	writeFile(t, filepath.Join(dir, "gw5_to_gw16.csv"), predCSV(map[[2]int]Pred{{101, 10}: {Points: 3, Fixtures: 1}, {101, 12}: {Points: 9, Fixtures: 1}}), time.Now())
	ix, err := loadPredIndex(dir, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		gw   int
		want map[int]Pred
	}{
		// start 11 is the largest start <= 12
		{12, map[int]Pred{101: {Points: 7, Fixtures: 1}}},
		// start 11 > 10: fall back to start 5
		{10, map[int]Pred{101: {Points: 3, Fixtures: 1}}},
		// start 11 and start 5 have no GW11 rows
		{11, nil},
	}
	for _, tt := range tests {
		rows, _ := ix.freshest(tt.gw)
		if got := rowsFor(rows, tt.gw); fmt.Sprint(got) != fmt.Sprint(tt.want) {
			t.Errorf("freshest(GW%d) = %v, want %v", tt.gw, got, tt.want)
		}
	}
}

// loadPredIndex orders files by start descending, then by mtime descending, so lookups see the
// freshest file first.
func TestLoadPredIndexOrder(t *testing.T) {
	dir := t.TempDir()
	// Start beats mtime: the oldest start has the newest mtime and must still sort last.
	writeFile(t, filepath.Join(dir, "gw5_to_gw16.csv"), predHeader+"101,Mid,ARS,10,MID,1,0.5,3\n", time.Now())
	writeFile(t, filepath.Join(dir, "gw11_to_gw16.csv"), predHeader+"101,Mid,ARS,12,MID,1,0.5,7\n", time.Now().Add(-time.Hour))
	// Same start: newest mtime first.
	writeFile(t, filepath.Join(dir, "gw11_to_gw12.csv"), predHeader+"101,Mid,ARS,12,MID,1,0.5,7\n", time.Now())
	ix, err := loadPredIndex(dir, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"gw11_to_gw12.csv", "gw11_to_gw16.csv", "gw5_to_gw16.csv"}
	if len(ix.files) != len(want) {
		t.Fatalf("got %d files, want %d", len(ix.files), len(want))
	}
	for i, f := range ix.files {
		if filepath.Base(f.path) != want[i] {
			t.Errorf("files[%d] = %s, want %s", i, filepath.Base(f.path), want[i])
		}
	}
}

func statsBootstrap() Bootstrap {
	return Bootstrap{
		Events: []Event{
			{ID: 1, Finished: true, DeadlineTime: "2026-08-14T17:30:00Z", DataChecked: true},
			{ID: 2, Finished: true, DeadlineTime: "2026-08-21T17:30:00Z", DataChecked: true},
			{ID: 3, DeadlineTime: "2026-08-28T17:30:00Z"},
		},
		Teams: []Team{{ID: 1, Name: "Arsenal", ShortName: "ARS"}, {ID: 2, Name: "Brighton", ShortName: "BHA"}},
		Elements: []Element{
			{ID: 101, FirstName: "Test", SecondName: "Mid", Team: 1, ElementType: 3},
			{ID: 102, FirstName: "Test", SecondName: "Def", KnownName: "Defo", Team: 2, ElementType: 2},
			{ID: 103, FirstName: "Gone", SecondName: "Player", Team: 1, ElementType: 4, Removed: true},
		},
	}
}

// buildStats computes per-week and pooled MAE/RMSE/bias, excluding fixture-less and removed players.
// Overall metrics pool individual errors rather than averaging weekly metrics.
func TestBuildStats(t *testing.T) {
	// Errors (xp - pts): GW1 101: 4-2=2. GW2 101: 6-8=-2; 102: 3-0=3.
	// Week MAE 2 and 2.5; pooled MAE 7/3 (not the mean of weekly MAEs 2.25).
	ix := testPredIndex(t, "gw1_to_gw3.csv", map[[2]int]Pred{
		{101, 1}: {Points: 4, Fixtures: 1},
		{102, 1}: {Points: 2, Fixtures: 0}, // no fixture: excluded
		{101, 2}: {Points: 6, Fixtures: 1},
		{102, 2}: {Points: 3, Fixtures: 1},
		{103, 2}: {Points: 9, Fixtures: 1}, // removed player: excluded
		{101, 3}: {Points: 5, Fixtures: 1}, // GW3 is not finished or current: ignored
	})
	fixtures := []Fixture{
		{ID: 1, Event: new(1), TeamH: 1, TeamA: 3, FinishedProvisional: true},
		{ID: 2, Event: new(2), TeamH: 1, TeamA: 3, FinishedProvisional: true},
		{ID: 3, Event: new(2), TeamH: 2, TeamA: 3, FinishedProvisional: true},
	}
	calls := map[int]int{}
	live := func(ev int, _ bool) (map[int]int, error) {
		calls[ev]++
		switch ev {
		case 1:
			return map[int]int{101: 2}, nil
		case 2:
			return map[int]int{101: 8, 102: 0}, nil
		}
		return nil, fmt.Errorf("unexpected live(%d)", ev)
	}

	st, err := buildStats(statsBootstrap(), fixtures, ix, live)
	if err != nil {
		t.Fatal(err)
	}
	if calls[1] != 1 || calls[2] != 1 || len(calls) != 2 {
		t.Errorf("live calls = %v, want GW1 and GW2 once each", calls)
	}
	if st.Season != "2026/27" || st.GW == nil || *st.GW != 2 || st.Partial {
		t.Fatalf("season/gw/partial = %s %v %v", st.Season, st.GW, st.Partial)
	}
	wantWeeks := []Week{
		{Metrics: Metrics{N: 1, MAE: 2, RMSE: 2, Bias: 2}, GW: 1},
		{Metrics: Metrics{N: 2, MAE: 2.5, RMSE: 2.55, Bias: 0.5}, GW: 2},
	}
	if fmt.Sprint(st.Weeks) != fmt.Sprint(wantWeeks) {
		t.Errorf("weeks = %+v, want %+v", st.Weeks, wantWeeks)
	}
	// Pooled errors 2, -2, 3: MAE 2.33, RMSE sqrt(17/3) = 2.38, bias 1.
	if st.Overall == nil || *st.Overall != (Metrics{N: 3, MAE: 2.33, RMSE: 2.38, Bias: 1}) {
		t.Errorf("overall = %+v", st.Overall)
	}
	wantPlayers := []StatPlayer{
		{ID: 101, Name: "Test Mid", Team: "ARS", Pos: "MID", XP: 6, Pts: 8},
		{ID: 102, Name: "Defo", Team: "BHA", Pos: "DEF", XP: 3, Pts: 0},
	}
	if fmt.Sprint(st.Players) != fmt.Sprint(wantPlayers) {
		t.Errorf("players = %+v, want %+v", st.Players, wantPlayers)
	}
}

// A player whose fixture is postponed is not scored; it must not count as 0 points against xP.
func TestBuildStatsPostponedFixture(t *testing.T) {
	// BHA's GW2 fixture is postponed, so player 102 has no points yet and must not be scored
	// as xP minus 0. Errors: GW1 101: 4-2=2. GW2 101: 6-8=-2.
	ix := testPredIndex(t, "gw1_to_gw2.csv", map[[2]int]Pred{
		{101, 1}: {Points: 4, Fixtures: 1},
		{101, 2}: {Points: 6, Fixtures: 1},
		{102, 2}: {Points: 3, Fixtures: 1},
	})
	fixtures := []Fixture{
		{ID: 1, Event: new(1), TeamH: 1, TeamA: 3, FinishedProvisional: true},
		{ID: 2, Event: new(2), TeamH: 1, TeamA: 3, FinishedProvisional: true},
		{ID: 3, Event: new(2), TeamH: 2, TeamA: 3}, // postponed
	}
	live := func(ev int, _ bool) (map[int]int, error) {
		switch ev {
		case 1:
			return map[int]int{101: 2}, nil
		case 2:
			return map[int]int{101: 8}, nil
		}
		return nil, fmt.Errorf("unexpected live(%d)", ev)
	}

	st, err := buildStats(statsBootstrap(), fixtures, ix, live)
	if err != nil {
		t.Fatal(err)
	}
	wantWeeks := []Week{
		{Metrics: Metrics{N: 1, MAE: 2, RMSE: 2, Bias: 2}, GW: 1},
		{Metrics: Metrics{N: 1, MAE: 2, RMSE: 2, Bias: -2}, GW: 2},
	}
	if fmt.Sprint(st.Weeks) != fmt.Sprint(wantWeeks) {
		t.Errorf("weeks = %+v, want %+v", st.Weeks, wantWeeks)
	}
	if st.Overall == nil || *st.Overall != (Metrics{N: 2, MAE: 2, RMSE: 2, Bias: 0}) {
		t.Errorf("overall = %+v", st.Overall)
	}
	wantPlayers := []StatPlayer{{ID: 101, Name: "Test Mid", Team: "ARS", Pos: "MID", XP: 6, Pts: 8}}
	if fmt.Sprint(st.Players) != fmt.Sprint(wantPlayers) {
		t.Errorf("players = %+v, want %+v", st.Players, wantPlayers)
	}
}

// An ongoing GW is reported as partial, and only players whose fixtures are all finished are scored.
// Live data is requested as final only for GWs that are finished and data-checked.
func TestBuildStatsPartialGW(t *testing.T) {
	// GW3 is ongoing (is_current). CHE (team 3) has an unfinished GW3 fixture, so its player 104
	// (two fixtures) is left out, as is BHA's 102. ARS has all its GW3 fixtures finished, so 101 is
	// scored. Errors: GW3 101: 5-4=1. Pooled: 2, -2, 3, 1.
	b := statsBootstrap()
	b.Events[1].DataChecked = false // finished but unchecked: a complete week, not cached permanently
	b.Events[2].IsCurrent = true
	b.Teams = append(b.Teams, Team{ID: 3, Name: "Chelsea", ShortName: "CHE"})
	b.Elements = append(b.Elements, Element{ID: 104, FirstName: "Test", SecondName: "Fwd", Team: 3, ElementType: 4})
	fixtures := []Fixture{
		{ID: 1, Event: new(1), TeamH: 1, TeamA: 3, FinishedProvisional: true},
		{ID: 2, Event: new(2), TeamH: 1, TeamA: 3, FinishedProvisional: true},
		{ID: 3, Event: new(2), TeamH: 2, TeamA: 3, FinishedProvisional: true},
		{ID: 4, Event: new(3), TeamH: 1, TeamA: 3, FinishedProvisional: true},
		{ID: 5, Event: new(3), TeamH: 2, TeamA: 1, FinishedProvisional: true},
		{ID: 6, Event: new(3), TeamH: 3, TeamA: 2},
	}
	ix := testPredIndex(t, "gw1_to_gw3.csv", map[[2]int]Pred{
		{101, 1}: {Points: 4, Fixtures: 1},
		{101, 2}: {Points: 6, Fixtures: 1},
		{102, 2}: {Points: 3, Fixtures: 1},
		{101, 3}: {Points: 5, Fixtures: 1},
		{102, 3}: {Points: 4, Fixtures: 1},
		{104, 3}: {Points: 7, Fixtures: 2},
	})
	finalFlags := map[int]bool{}
	live := func(ev int, final bool) (map[int]int, error) {
		finalFlags[ev] = final
		switch ev {
		case 1:
			return map[int]int{101: 2}, nil
		case 2:
			return map[int]int{101: 8, 102: 0}, nil
		case 3:
			return map[int]int{101: 4, 102: 4}, nil
		}
		return nil, fmt.Errorf("unexpected live(%d)", ev)
	}

	st, err := buildStats(b, fixtures, ix, live)
	if err != nil {
		t.Fatal(err)
	}
	if !finalFlags[1] || finalFlags[2] || finalFlags[3] {
		t.Errorf("final flags = %v, want true for GW1 and false for GW2/3", finalFlags)
	}
	if st.GW == nil || *st.GW != 3 || !st.Partial {
		t.Fatalf("gw/partial = %v %v, want 3 true", st.GW, st.Partial)
	}
	wantWeeks := []Week{
		{Metrics: Metrics{N: 1, MAE: 2, RMSE: 2, Bias: 2}, GW: 1},
		{Metrics: Metrics{N: 2, MAE: 2.5, RMSE: 2.55, Bias: 0.5}, GW: 2},
		{Metrics: Metrics{N: 1, MAE: 1, RMSE: 1, Bias: 1}, GW: 3, Partial: true},
	}
	if fmt.Sprint(st.Weeks) != fmt.Sprint(wantWeeks) {
		t.Errorf("weeks = %+v, want %+v", st.Weeks, wantWeeks)
	}
	if st.Overall == nil || *st.Overall != (Metrics{N: 4, MAE: 2, RMSE: 2.12, Bias: 1}) {
		t.Errorf("overall = %+v", st.Overall)
	}
	wantPlayers := []StatPlayer{{ID: 101, Name: "Test Mid", Team: "ARS", Pos: "MID", XP: 5, Pts: 4}}
	if fmt.Sprint(st.Players) != fmt.Sprint(wantPlayers) {
		t.Errorf("players = %+v, want %+v", st.Players, wantPlayers)
	}
}

// With no finished GW that has predictions, stats serialise with null gw/overall, empty arrays,
// and no live fetch.
func TestBuildStatsEmpty(t *testing.T) {
	// GW3 is the only prediction and it is not finished yet.
	ix := testPredIndex(t, "gw3_to_gw3.csv", map[[2]int]Pred{{101, 3}: {Points: 5, Fixtures: 1}})
	live := func(ev int, _ bool) (map[int]int, error) {
		t.Fatalf("live(%d) called with no finished GW that has predictions", ev)
		return nil, nil
	}
	st, err := buildStats(statsBootstrap(), nil, ix, live)
	if err != nil {
		t.Fatal(err)
	}
	out, err := json.Marshal(st)
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{`"gw":null`, `"overall":null`, `"weeks":[]`, `"players":[]`, `"partial":false`} {
		if !strings.Contains(string(out), want) {
			t.Errorf("json %s lacks %s", out, want)
		}
	}
}

// Both files cover GW1. The newer one was written after GW1's deadline (2026-08-14T17:30Z) and
// must be ignored: xP 4 from the earlier file, error 4-2=2.
func TestBuildStatsIgnoresPredictionsAfterDeadline(t *testing.T) {
	dir := t.TempDir()
	writeFile(t, filepath.Join(dir, "gw1_to_gw1.csv"), predCSV(map[[2]int]Pred{{101, 1}: {Points: 4, Fixtures: 1}}), time.Date(2026, 8, 14, 12, 0, 0, 0, time.UTC))
	writeFile(t, filepath.Join(dir, "gw1_to_gw3.csv"), predCSV(map[[2]int]Pred{{101, 1}: {Points: 9, Fixtures: 1}}), time.Date(2026, 8, 15, 12, 0, 0, 0, time.UTC))
	ix, err := loadPredIndex(dir, time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	fixtures := []Fixture{{ID: 1, Event: new(1), TeamH: 1, TeamA: 2, FinishedProvisional: true}}
	live := func(ev int, _ bool) (map[int]int, error) {
		if ev != 1 {
			return nil, fmt.Errorf("unexpected live(%d)", ev)
		}
		return map[int]int{101: 2}, nil
	}
	st, err := buildStats(statsBootstrap(), fixtures, ix, live)
	if err != nil {
		t.Fatal(err)
	}
	wantWeeks := []Week{{Metrics: Metrics{N: 1, MAE: 2, RMSE: 2, Bias: 2}, GW: 1}}
	if fmt.Sprint(st.Weeks) != fmt.Sprint(wantWeeks) {
		t.Errorf("weeks = %+v, want %+v", st.Weeks, wantWeeks)
	}
	wantPlayers := []StatPlayer{{ID: 101, Name: "Test Mid", Team: "ARS", Pos: "MID", XP: 4, Pts: 2}}
	if fmt.Sprint(st.Players) != fmt.Sprint(wantPlayers) {
		t.Errorf("players = %+v, want %+v", st.Players, wantPlayers)
	}
}
