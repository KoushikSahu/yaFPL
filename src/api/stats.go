package main

import (
	"cmp"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"time"
)

// Stats response types. JSON tags are the contract with src/web/lib/types.ts.

// Stats is the /api/stats payload: how predicted points (xP) compare with actual points.
type Stats struct {
	Season  string       `json:"season"`
	GW      *int         `json:"gw"`      // latest scored GW; null if none
	Partial bool         `json:"partial"` // last week is the ongoing GW
	Weeks   []Week       `json:"weeks"`
	Overall *Metrics     `json:"overall"`
	Players []StatPlayer `json:"players"`
}

// Metrics compare xP with actual points. Bias > 0 means over-prediction.
type Metrics struct {
	N    int     `json:"n"`
	MAE  float64 `json:"mae"`
	RMSE float64 `json:"rmse"`
	Bias float64 `json:"bias"`
}

// Week is the Metrics of one GW. While Partial, only teams that finished all their fixtures count.
type Week struct {
	Metrics
	GW      int  `json:"gw"`
	Partial bool `json:"partial"` // ongoing GW: only teams with a finished fixture are scored
}

// StatPlayer is one player's xP and actual points in the latest scored GW.
type StatPlayer struct {
	ID   int     `json:"id"`
	Name string  `json:"name"`
	Team string  `json:"team"` // club short code
	Pos  string  `json:"pos"`
	XP   float64 `json:"xp"`
	Pts  int     `json:"pts"`
}

// predFile is one prediction CSV named gw{start}_to_gw{end}.csv. Its rows are parsed on first use.
type predFile struct {
	start  int
	path   string
	mtime  time.Time
	loaded bool
	rows   map[[2]int]Pred // nil if the file did not parse
}

// predIndex lists one build's prediction CSVs, freshest first, and parses each at most once.
type predIndex struct {
	files []*predFile
}

var predFileRE = regexp.MustCompile(`^gw(\d+)_to_gw\d+\.csv$`)

// loadPredIndex lists the prediction CSVs in dir whose mtime is not before cutoff, largest start
// first, then newest mtime. The name gives the GW a prediction was made for; mtime only breaks ties.
// The cutoff drops last season's files, since names carry no season.
func loadPredIndex(dir string, cutoff time.Time) (*predIndex, error) {
	matches, err := filepath.Glob(filepath.Join(dir, predPattern))
	if err != nil {
		return nil, err
	}
	ix := &predIndex{}
	for _, m := range matches {
		sm := predFileRE.FindStringSubmatch(filepath.Base(m))
		if sm == nil {
			continue
		}
		fi, err := os.Stat(m)
		if err != nil {
			slog.Warn("skipping prediction file", "path", m, "err", err)
			continue
		}
		if fi.ModTime().Before(cutoff) {
			continue
		}
		start, _ := strconv.Atoi(sm[1])
		ix.files = append(ix.files, &predFile{start: start, path: m, mtime: fi.ModTime()})
	}
	slices.SortFunc(ix.files, func(a, b *predFile) int {
		return cmp.Or(cmp.Compare(b.start, a.start), b.mtime.Compare(a.mtime))
	})
	return ix, nil
}

func (ix *predIndex) load(f *predFile) map[[2]int]Pred {
	if !f.loaded {
		f.loaded = true
		rows, err := readPredFile(f.path)
		if err != nil {
			slog.Warn("skipping prediction file", "path", f.path, "err", err)
		}
		f.rows = rows
	}
	return f.rows
}

// freshest returns the rows of the first file, in index order, that has rows for target GW g,
// and its path. Files that fail to parse are logged and skipped. Rows are nil if no file qualifies.
func (ix *predIndex) freshest(g int) (map[[2]int]Pred, string) {
	for _, f := range ix.files {
		if f.start > g {
			continue
		}
		rows := ix.load(f)
		for k := range rows {
			if k[1] == g {
				return rows, f.path
			}
		}
	}
	return nil, ""
}

// freshestFor returns target GW g's rows keyed by player_id from the first file, in index order,
// whose mtime is not after cutoff and that has rows for g. Files that fail to parse are skipped.
func (ix *predIndex) freshestFor(g int, cutoff time.Time) map[int]Pred {
	for _, f := range ix.files {
		if f.start > g || f.mtime.After(cutoff) {
			continue
		}
		out := map[int]Pred{}
		for k, p := range ix.load(f) {
			if k[1] == g {
				out[k[0]] = p
			}
		}
		if len(out) > 0 {
			return out
		}
	}
	return nil
}

// rowsFor returns the rows of target GW g keyed by player_id.
func rowsFor(rows map[[2]int]Pred, g int) map[int]Pred {
	out := map[int]Pred{}
	for k, p := range rows {
		if k[1] == g {
			out[k[0]] = p
		}
	}
	return out
}

// finishedTeams returns the teams to score in gw. A finished GW scores a team with at least one
// provisionally finished fixture. A partial GW scores a team only once all its fixtures are finished.
func finishedTeams(fixtures []Fixture, gw int, partial bool) map[int]bool {
	total, finished := map[int]int{}, map[int]int{}
	for _, f := range fixtures {
		if f.Event == nil || *f.Event != gw {
			continue
		}
		for _, t := range [2]int{f.TeamH, f.TeamA} {
			total[t]++
			if f.FinishedProvisional {
				finished[t]++
			}
		}
	}
	out := map[int]bool{}
	for t := range total {
		if (partial && finished[t] == total[t]) || (!partial && finished[t] > 0) {
			out[t] = true
		}
	}
	return out
}

// livePoints sums each player's points over all fixtures of one live GW.
func livePoints(lv EventLive) map[int]int {
	out := make(map[int]int, len(lv.Elements))
	for _, el := range lv.Elements {
		for _, ex := range el.Explain {
			for _, st := range ex.Stats {
				out[el.ID] += st.Points
			}
		}
	}
	return out
}

// errAcc pools prediction errors (xp - pts).
type errAcc struct {
	n                 int
	sum, abs, squared float64
}

func (a *errAcc) add(e float64) {
	a.n++
	a.sum += e
	a.abs += math.Abs(e)
	a.squared += e * e
}

func (a errAcc) metrics() Metrics {
	n := float64(a.n)
	return Metrics{N: a.n, MAE: round2(a.abs / n), RMSE: round2(math.Sqrt(a.squared / n)), Bias: round2(a.sum / n)}
}

// scoreGW scores one GW's predictions against its actual points. ok is false when no player is
// eligible and the GW is skipped without fetching live data.
func scoreGW(ev Event, fixtures []Fixture, ix *predIndex, teams map[int]Team, els map[int]Element, live func(int, bool) (map[int]int, error), all *errAcc) (Week, []StatPlayer, bool, error) {
	partial := !ev.Finished
	// The forecast for a GW is the one written before its deadline; later CSVs are excluded.
	deadline, err := time.Parse(time.RFC3339, ev.DeadlineTime)
	if err != nil {
		return Week{}, nil, false, fmt.Errorf("GW%d deadline: %w", ev.ID, err)
	}
	rows := ix.freshestFor(ev.ID, deadline)
	// Only teams that finished their fixtures are scored (see finishedTeams). A postponed fixture
	// has no points yet, so its players would otherwise count as xP minus 0 errors.
	done := finishedTeams(fixtures, ev.ID, partial)
	var eligible []int
	for pid, p := range rows {
		e, ok := els[pid]
		if !ok || p.Fixtures == 0 || !done[e.Team] {
			continue
		}
		eligible = append(eligible, pid)
	}
	if len(eligible) == 0 {
		return Week{}, nil, false, nil
	}
	actual, err := live(ev.ID, !partial && ev.DataChecked)
	if err != nil {
		return Week{}, nil, false, fmt.Errorf("live GW%d: %w", ev.ID, err)
	}
	var acc errAcc
	players := make([]StatPlayer, 0, len(eligible))
	for _, pid := range eligible {
		e, p := els[pid], rows[pid]
		t, ok := teams[e.Team]
		if !ok {
			return Week{}, nil, false, fmt.Errorf("player %d: unknown team %d", pid, e.Team)
		}
		pts := actual[pid]
		diff := p.Points - float64(pts)
		acc.add(diff)
		all.add(diff)
		players = append(players, StatPlayer{ID: pid, Name: playerName(e), Team: t.ShortName, Pos: pos[e.ElementType], XP: round2(p.Points), Pts: pts})
	}
	return Week{Metrics: acc.metrics(), GW: ev.ID, Partial: partial}, players, true, nil
}

// buildStats scores xP against actual points for each finished GW and for the ongoing GW
// (is_current, not finished) that have predictions. live returns player_id -> points for a GW.
// final is false until the GW is finished and data-checked; its points must not be cached.
func buildStats(b Bootstrap, fixtures []Fixture, ix *predIndex, live func(gw int, final bool) (map[int]int, error)) (Stats, error) {
	season := seasonOf(b)
	if season == "" {
		return Stats{}, errors.New("bootstrap has no usable events[0].deadline_time")
	}
	teams := teamByID(b)
	els := make(map[int]Element, len(b.Elements))
	for _, e := range b.Elements {
		if !e.Removed {
			els[e.ID] = e
		}
	}
	evs := slices.Clone(b.Events)
	slices.SortFunc(evs, func(x, y Event) int { return cmp.Compare(x.ID, y.ID) })

	st := Stats{Season: season, Weeks: []Week{}, Players: []StatPlayer{}}
	var all errAcc
	var last []StatPlayer
	for _, ev := range evs {
		if !ev.Finished && !ev.IsCurrent {
			continue
		}
		wk, players, ok, err := scoreGW(ev, fixtures, ix, teams, els, live, &all)
		if err != nil {
			return Stats{}, err
		}
		if !ok {
			continue
		}
		st.Weeks = append(st.Weeks, wk)
		last = players
	}
	if len(st.Weeks) == 0 {
		return st, nil
	}
	lastWeek := st.Weeks[len(st.Weeks)-1]
	ov := all.metrics()
	st.GW, st.Overall, st.Partial = new(lastWeek.GW), &ov, lastWeek.Partial
	slices.SortFunc(last, func(x, y StatPlayer) int {
		return cmp.Or(cmp.Compare(y.XP, x.XP), cmp.Compare(x.ID, y.ID))
	})
	st.Players = last
	return st, nil
}
