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

// freshest returns the rows of the first file, in index order, that has rows for target GW g,
// and its path. Files that fail to parse are logged and skipped. Rows are nil if no file qualifies.
func (ix *predIndex) freshest(g int) (map[[2]int]Pred, string) {
	for _, f := range ix.files {
		if f.start > g {
			continue
		}
		if !f.loaded {
			f.loaded = true
			rows, err := readPredFile(f.path)
			if err != nil {
				slog.Warn("skipping prediction file", "path", f.path, "err", err)
			}
			f.rows = rows
		}
		if len(rowsFor(f.rows, g)) > 0 {
			return f.rows, f.path
		}
	}
	return nil, ""
}

// writtenBy returns the files whose mtime is not after t, in index order. Parsed rows are shared.
func (ix *predIndex) writtenBy(t time.Time) *predIndex {
	out := &predIndex{}
	for _, f := range ix.files {
		if !f.mtime.After(t) {
			out.files = append(out.files, f)
		}
	}
	return out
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

// buildStats scores xP against actual points for each finished GW and for the ongoing GW
// (is_current, not finished) that have predictions. live returns player_id -> points for a GW.
// final is false until the GW is finished and data-checked; its points must not be cached.
func buildStats(b Bootstrap, fixtures []Fixture, ix *predIndex, live func(gw int, final bool) (map[int]int, error)) (Stats, error) {
	season := seasonOf(b)
	if season == "" {
		return Stats{}, errors.New("bootstrap has no usable events[0].deadline_time")
	}
	teams := make(map[int]Team, len(b.Teams))
	for _, t := range b.Teams {
		teams[t.ID] = t
	}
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
	lastPartial := false
	for _, ev := range evs {
		partial := !ev.Finished
		if partial && !ev.IsCurrent {
			continue
		}
		// The forecast for a GW is the one written before its deadline; later CSVs are excluded.
		deadline, err := time.Parse(time.RFC3339, ev.DeadlineTime)
		if err != nil {
			return Stats{}, fmt.Errorf("GW%d deadline: %w", ev.ID, err)
		}
		full, _ := ix.writtenBy(deadline).freshest(ev.ID)
		rows := rowsFor(full, ev.ID)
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
			continue
		}
		actual, err := live(ev.ID, !partial && ev.DataChecked)
		if err != nil {
			return Stats{}, fmt.Errorf("live GW%d: %w", ev.ID, err)
		}
		var acc errAcc
		players := make([]StatPlayer, 0, len(eligible))
		for _, pid := range eligible {
			e, p := els[pid], rows[pid]
			t, ok := teams[e.Team]
			if !ok {
				return Stats{}, fmt.Errorf("player %d: unknown team %d", pid, e.Team)
			}
			pts := actual[pid]
			acc.add(p.Points - float64(pts))
			all.add(p.Points - float64(pts))
			name := e.KnownName
			if name == "" {
				name = e.FirstName + " " + e.SecondName
			}
			players = append(players, StatPlayer{ID: pid, Name: name, Team: t.ShortName, Pos: pos[e.ElementType], XP: round2(p.Points), Pts: pts})
		}
		st.Weeks = append(st.Weeks, Week{Metrics: acc.metrics(), GW: ev.ID, Partial: partial})
		last, lastPartial = players, partial
	}
	if len(st.Weeks) == 0 {
		return st, nil
	}
	ov := all.metrics()
	st.GW, st.Overall, st.Partial = new(st.Weeks[len(st.Weeks)-1].GW), &ov, lastPartial
	slices.SortFunc(last, func(x, y StatPlayer) int {
		return cmp.Or(cmp.Compare(y.XP, x.XP), cmp.Compare(x.ID, y.ID))
	})
	st.Players = last
	return st, nil
}
