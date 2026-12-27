package main

import (
	"cmp"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"maps"
	"math"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	metaGWs        = 5    // GWs feeding Meta
	metaDecay      = 0.85 // weight of GW k = metaDecay^k
	metaFullXP     = 8.0  // weighted xP per GW that maps to Meta 10; a display scale, higher values clamp to 10
	teamGWs        = 6    // GW selector length on My Team
	noFixture      = "—"
	fallbackColour = "#7a7a7a"
)

var pos = map[int]string{1: "GKP", 2: "DEF", 3: "MID", 4: "FWD"}

var teamColours = map[string]string{ // keyed by bootstrap teams[].short_name
	"ARS": "#EF0107", "AVL": "#670E36", "BOU": "#DA291C", "BRE": "#E30613", "BHA": "#0057B8",
	"BUR": "#6C1D45", "CHE": "#034694", "COV": "#0080C6", "CRY": "#1B458F", "EVE": "#003399",
	"FUL": "#000000", "HUL": "#F18A01", "IPS": "#3A64A3", "LEE": "#1D428A", "LIV": "#C8102E",
	"MCI": "#1C2C5B", "MUN": "#DA291C", "NEW": "#241F20", "NFO": "#DD0000", "SUN": "#EB172B",
	"TOT": "#132257", "WHU": "#7A263A", "WOL": "#FDB913",
}

// Response types. JSON tags are the contract with src/web/lib/types.ts.

// PlayersPage is the /api/players payload: every player plus the GW window the xP columns cover.
type PlayersPage struct {
	Season  string    `json:"season"`  // e.g. "2026/27"
	GW      int       `json:"gw"`      // first GW of the window (the next GW)
	GWs     []int     `json:"gws"`     // GWs the Player.XP and Player.Opp slices cover, in order
	Teams   []TeamRef `json:"teams"`   // all clubs, sorted by name
	Players []Player  `json:"players"` // every non-removed player
}

// TeamRef identifies a club in PlayersPage.Teams.
type TeamRef struct {
	Code string `json:"code"`
	Name string `json:"name"`
}

// Player is one row of the My Team / Player Centre pages.
type Player struct {
	ID      int         `json:"id"`
	Name    string      `json:"name"`
	Team    string      `json:"team"`    // full club name
	Club    string      `json:"club"`    // club short code, e.g. "ARS"
	Pos     string      `json:"pos"`     // GKP, DEF, MID or FWD
	Price   float64     `json:"price"`   // in £m
	Pts     int         `json:"pts"`     // season total points
	Minutes int         `json:"minutes"` // season total minutes
	Form    float64     `json:"form"`    // FPL's recent-form figure
	Own     float64     `json:"own"`     // percent of managers owning the player
	Meta    float64     `json:"meta"`    // yaFPL rating, 0..10; see metaRating
	Status  string      `json:"status"`  // raw FPL status: a available, d doubt, i injured, s suspended, u unavailable
	Chance  *int        `json:"chance"`  // next-round chance %, nil when FPL gives none (0 is a real 0%)
	News    string      `json:"news"`    // FPL news
	Colour  string      `json:"colour"`  // club colour, hex
	Last    []LastGame  `json:"last"`    // last 3 played games, oldest first
	Next    []NextGame  `json:"next"`    // next upcoming games
	PC      PriceChange `json:"pc"`      // price-change signal
	XP      []float64   `json:"xp"`      // predicted points per GW in PlayersPage.GWs
	Opp     []string    `json:"opp"`     // opponents per GW in PlayersPage.GWs; "—" for a blank GW
}

// LastGame is a played fixture and the points the player scored in it.
type LastGame struct {
	Opp   string `json:"opp"`
	Venue string `json:"venue"`
	Pts   int    `json:"pts"`
}

// NextGame is an upcoming fixture with its difficulty (1 easiest to 5 hardest) and the player's predicted points.
type NextGame struct {
	Opp   string  `json:"opp"`
	Venue string  `json:"venue"`
	Diff  int     `json:"diff"`
	XP    float64 `json:"xp"`
}

// PriceChange is the price-change signal shown for a player.
type PriceChange struct {
	Dir int    `json:"dir"` // 1 likely rise, -1 likely fall, 0 neither or price locked
	Net string `json:"net"` // net transfers this GW, signed and thousands-grouped
	Pct int    `json:"pct"` // FPL's price-change percent, rounded
}

// Landing is the /api/landing payload. Pre-season, the pointer fields are null.
type Landing struct {
	Season   string `json:"season"`
	Managers int    `json:"managers"`
	GW       *int   `json:"gw"`   // latest finished GW
	Avg      *int   `json:"avg"`  // average manager score that GW
	High     *int   `json:"high"` // highest manager score that GW
	Cap      *Cap   `json:"cap"`  // most-captained player that GW
}

// Cap is the most-captained player of a GW.
type Cap struct {
	Name string  `json:"name"`
	Own  float64 `json:"own"` // percent of managers owning the player
}

// Pred is one row of the predictions CSV: predicted Points over Fixtures fixtures in one GW.
type Pred struct {
	Points   float64
	Fixtures int
}

func round1(x float64) float64 { return math.Round(x*10) / 10 }
func round2(x float64) float64 { return math.Round(x*100) / 100 }

// metaRating maps the decayed weighted mean of the first metaGWs xP values to 0..10.
func metaRating(xp []float64) float64 {
	xs := xp[:min(len(xp), metaGWs)]
	if len(xs) == 0 {
		return 0
	}
	var num, den float64
	w := 1.0
	for _, x := range xs {
		num += w * x
		den += w
		w *= metaDecay
	}
	return round1(min(max(10*(num/den)/metaFullXP, 0), 10))
}

// priceChange builds the design's PC tuple from a bootstrap element.
func priceChange(e Element) PriceChange {
	pct := 0
	if f, err := strconv.ParseFloat(e.PriceChangePercent, 64); err == nil {
		pct = int(math.Abs(math.Round(f)))
	}
	like := 0.0
	if len(e.PriceChangeProjections) > 0 {
		like = e.PriceChangeProjections[0].Likelihood
	}
	dir := 0
	switch {
	case e.PriceChangeLockedUntil != "":
	case like >= 3:
		dir = 1
	case like <= -3:
		dir = -1
	}
	n := e.TransfersInEvent - e.TransfersOutEvent
	sign := "+"
	if n < 0 {
		sign, n = "\u2212", -n
	}
	return PriceChange{Dir: dir, Net: sign + groupThousands(n), Pct: pct}
}

func groupThousands(n int) string {
	s := strconv.Itoa(n)
	var b strings.Builder
	for i := range len(s) {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

// predPattern matches the prediction CSVs written by ml:predict.
const predPattern = "gw*_to_gw*.csv"

// readPredictions returns the predictions for gw's window, keyed by (player_id, target_gw), from
// the freshest CSV for gw (see predIndex.freshest), and its path. Files older than cutoff are ignored.
func readPredictions(dir string, gw int, cutoff time.Time) (map[[2]int]Pred, string, error) {
	ix, err := loadPredIndex(dir, cutoff)
	if err != nil {
		return nil, "", err
	}
	rows, path := ix.freshest(gw)
	if rows == nil {
		return nil, "", fmt.Errorf("no predictions CSV for GW%d in %s; run task ml:predict", gw, dir)
	}
	return rows, path, nil
}

// readPredFile parses one prediction CSV, keyed by (player_id, target_gw).
func readPredFile(path string) (map[[2]int]Pred, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	cr := csv.NewReader(f)
	header, err := cr.Read()
	if err != nil {
		if errors.Is(err, io.EOF) {
			return nil, fmt.Errorf("%s: empty file", path)
		}
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	col := make(map[string]int, len(header))
	for i, h := range header {
		col[h] = i
	}
	for _, name := range []string{"player_id", "target_gw", "n_fixtures", "pred_points"} {
		if _, ok := col[name]; !ok {
			return nil, fmt.Errorf("%s: missing column %q", path, name)
		}
	}
	cPID, cGW, cNF, cPP := col["player_id"], col["target_gw"], col["n_fixtures"], col["pred_points"]
	preds := map[[2]int]Pred{}
	for row := 2; ; row++ {
		rec, err := cr.Read()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
		pid, e1 := strconv.Atoi(rec[cPID])
		gw, e2 := strconv.Atoi(rec[cGW])
		nf, e3 := strconv.Atoi(rec[cNF])
		pp, e4 := strconv.ParseFloat(rec[cPP], 64)
		if err := errors.Join(e1, e2, e3, e4); err != nil {
			return nil, fmt.Errorf("%s row %d: %w", path, row, err)
		}
		preds[[2]int{pid, gw}] = Pred{Points: pp, Fixtures: nf}
	}
	return preds, nil
}

// seasonStart returns events[0].deadline_time, the first deadline of the season.
func seasonStart(b Bootstrap) (time.Time, error) {
	if len(b.Events) == 0 {
		return time.Time{}, errors.New("bootstrap has no usable events[0].deadline_time")
	}
	return time.Parse(time.RFC3339, b.Events[0].DeadlineTime)
}

// seasonName formats the season containing t as "2026/27".
func seasonName(t time.Time) string {
	y := t.Year()
	return fmt.Sprintf("%d/%02d", y, (y+1)%100)
}

// seasonOf returns "2026/27" from the year of events[0].deadline_time, or "" if unusable.
func seasonOf(b Bootstrap) string {
	t, err := seasonStart(b)
	if err != nil {
		return ""
	}
	return seasonName(t)
}

// predMtimeMargin admits prediction files written this long before the season's first deadline,
// so a pre-season run still counts.
const predMtimeMargin = 14 * 24 * time.Hour

// predCutoff returns the oldest mtime a prediction CSV may have and still belong to b's season.
func predCutoff(b Bootstrap) (time.Time, error) {
	start, err := seasonStart(b)
	return start.Add(-predMtimeMargin), err
}

// predictionGWs lists the distinct target GWs in [gw, gw+teamGWs) present in preds.
func predictionGWs(preds map[[2]int]Pred, gw int) ([]int, error) {
	var has [teamGWs]bool
	for k := range preds {
		if g := k[1]; g >= gw && g < gw+teamGWs {
			has[g-gw] = true
		}
	}
	if !has[0] {
		return nil, fmt.Errorf("predictions CSV has no rows for GW%d; rerun task ml:predict", gw)
	}
	gws := make([]int, 0, teamGWs)
	for i, ok := range has {
		if ok {
			gws = append(gws, gw+i)
		}
	}
	return gws, nil
}

func parseNum(s string) float64 {
	f, _ := strconv.ParseFloat(s, 64)
	return f
}

// matchup returns the opponent short name and venue ("H"/"A") for team in f.
func matchup(f Fixture, team int, teams map[int]Team) (string, string) {
	if f.TeamH == team {
		return teams[f.TeamA].ShortName, "H"
	}
	return teams[f.TeamH].ShortName, "A"
}

func difficulty(f Fixture, team int) int {
	if f.TeamH == team {
		return f.TeamHDifficulty
	}
	return f.TeamADifficulty
}

func teamByID(b Bootstrap) map[int]Team {
	teams := make(map[int]Team, len(b.Teams))
	for _, t := range b.Teams {
		teams[t.ID] = t
	}
	return teams
}

func playerName(e Element) string {
	if e.KnownName != "" {
		return e.KnownName
	}
	return e.FirstName + " " + e.SecondName
}

// indexFixtures splits fixtures into played and upcoming by team and records each team's
// opponents per event. Fixtures are ordered by kickoff time first.
func indexFixtures(fixtures []Fixture, teams map[int]Team, gw int) (played, upcoming map[int][]Fixture, oppAt map[[2]int][]string) {
	fx := slices.Clone(fixtures)
	slices.SortStableFunc(fx, func(x, y Fixture) int { return strings.Compare(x.KickoffTime, y.KickoffTime) })
	played = map[int][]Fixture{}
	upcoming = map[int][]Fixture{}
	oppAt = map[[2]int][]string{}
	for _, f := range fx {
		if f.Event != nil {
			oppAt[[2]int{f.TeamH, *f.Event}] = append(oppAt[[2]int{f.TeamH, *f.Event}], teams[f.TeamA].ShortName)
			oppAt[[2]int{f.TeamA, *f.Event}] = append(oppAt[[2]int{f.TeamA, *f.Event}], teams[f.TeamH].ShortName)
		}
		switch {
		case f.FinishedProvisional && f.Event != nil:
			played[f.TeamH] = append(played[f.TeamH], f)
			played[f.TeamA] = append(played[f.TeamA], f)
		case !f.FinishedProvisional && f.Event != nil && *f.Event >= gw:
			upcoming[f.TeamH] = append(upcoming[f.TeamH], f)
			upcoming[f.TeamA] = append(upcoming[f.TeamA], f)
		}
	}
	return played, upcoming, oppAt
}

// lastFixtures keeps each team's last 3 played fixtures.
func lastFixtures(b Bootstrap, played map[int][]Fixture) map[int][]Fixture {
	last := make(map[int][]Fixture, len(b.Teams))
	for _, t := range b.Teams {
		pl := played[t.ID]
		last[t.ID] = pl[max(0, len(pl)-3):]
	}
	return last
}

// collectPoints fetches live data once per distinct event in lastFx and sums each player's
// points per fixture.
func collectPoints(lastFx map[int][]Fixture, live func(int) (EventLive, error)) (map[[2]int]int, error) {
	evSet := map[int]bool{}
	for _, pl := range lastFx {
		for _, f := range pl {
			evSet[*f.Event] = true
		}
	}
	pts := map[[2]int]int{} // (player_id, fixture_id) -> points
	for _, ev := range slices.Sorted(maps.Keys(evSet)) {
		lv, err := live(ev)
		if err != nil {
			return nil, fmt.Errorf("live GW%d: %w", ev, err)
		}
		for _, el := range lv.Elements {
			for _, ex := range el.Explain {
				for _, st := range ex.Stats {
					pts[[2]int{el.ID, ex.Fixture}] += st.Points
				}
			}
		}
	}
	return pts, nil
}

// nextFixtures keeps each team's next metaGWs upcoming fixtures, by (event, kickoff).
func nextFixtures(b Bootstrap, upcoming map[int][]Fixture) map[int][]Fixture {
	next := make(map[int][]Fixture, len(b.Teams))
	for _, t := range b.Teams {
		nx := upcoming[t.ID]
		slices.SortStableFunc(nx, func(x, y Fixture) int {
			return cmp.Or(cmp.Compare(*x.Event, *y.Event), strings.Compare(x.KickoffTime, y.KickoffTime))
		})
		next[t.ID] = nx[:min(len(nx), metaGWs)]
	}
	return next
}

func xpFor(preds map[[2]int]Pred, pid, g int) float64 {
	p, ok := preds[[2]int{pid, g}]
	if !ok || p.Fixtures == 0 {
		return 0
	}
	return round2(p.Points)
}

func oppFor(team int, gws []int, oppAt map[[2]int][]string) []string {
	out := make([]string, len(gws))
	for i, g := range gws {
		out[i] = noFixture
		if s := oppAt[[2]int{team, g}]; len(s) > 0 {
			out[i] = strings.Join(s, ", ")
		}
	}
	return out
}

// playerIndex holds the derived fixture and prediction data shared by every player row.
type playerIndex struct {
	gws            []int
	preds          map[[2]int]Pred
	teams          map[int]Team
	oppAt          map[[2]int][]string
	lastFx, nextFx map[int][]Fixture
	pts            map[[2]int]int
}

func playerRow(ix playerIndex, e Element, t Team) Player {
	colour := fallbackColour
	if c, ok := teamColours[t.ShortName]; ok {
		colour = c
	}
	xp := make([]float64, len(ix.gws))
	for i, g := range ix.gws {
		xp[i] = xpFor(ix.preds, e.ID, g)
	}
	last := make([]LastGame, 0, len(ix.lastFx[e.Team]))
	for _, f := range ix.lastFx[e.Team] {
		opp, venue := matchup(f, e.Team, ix.teams)
		last = append(last, LastGame{Opp: opp, Venue: venue, Pts: ix.pts[[2]int{e.ID, f.ID}]})
	}
	next := make([]NextGame, 0, len(ix.nextFx[e.Team]))
	for _, f := range ix.nextFx[e.Team] {
		opp, venue := matchup(f, e.Team, ix.teams)
		n := max(len(ix.oppAt[[2]int{e.Team, *f.Event}]), 1) // double GW: split the GW's xP across its fixtures
		x := 0.0
		if i, ok := slices.BinarySearch(ix.gws, *f.Event); ok {
			x = xp[i]
		} else {
			x = xpFor(ix.preds, e.ID, *f.Event)
		}
		next = append(next, NextGame{Opp: opp, Venue: venue, Diff: difficulty(f, e.Team), XP: round2(x / float64(n))})
	}
	return Player{
		ID:      e.ID,
		Name:    playerName(e),
		Team:    t.Name,
		Club:    t.ShortName,
		Pos:     pos[e.ElementType],
		Price:   float64(e.NowCost) / 10,
		Pts:     e.TotalPoints,
		Minutes: e.Minutes,
		Form:    parseNum(e.Form),
		Own:     parseNum(e.SelectedByPercent),
		Meta:    metaRating(xp),
		Status:  e.Status,
		Chance:  e.ChanceOfPlayingNextRound,
		News:    e.News,
		Colour:  colour,
		Last:    last,
		Next:    next,
		PC:      priceChange(e),
		XP:      xp,
		Opp:     oppFor(e.Team, ix.gws, ix.oppAt),
	}
}

// buildPlayers assembles the My Team / Player Centre payload for the GW window starting at gw.
func buildPlayers(b Bootstrap, fixtures []Fixture, preds map[[2]int]Pred, gw int, live func(int) (EventLive, error)) (PlayersPage, error) {
	season := seasonOf(b)
	if season == "" {
		return PlayersPage{}, errors.New("bootstrap has no usable events[0].deadline_time")
	}
	return buildPlayersForSeason(b, fixtures, preds, gw, season, live)
}

func buildPlayersForSeason(b Bootstrap, fixtures []Fixture, preds map[[2]int]Pred, gw int, season string, live func(int) (EventLive, error)) (PlayersPage, error) {
	gws, err := predictionGWs(preds, gw)
	if err != nil {
		return PlayersPage{}, err
	}
	teams := teamByID(b)
	played, upcoming, oppAt := indexFixtures(fixtures, teams, gw)
	lastFx := lastFixtures(b, played)
	pts, err := collectPoints(lastFx, live)
	if err != nil {
		return PlayersPage{}, err
	}
	ix := playerIndex{gws: gws, preds: preds, teams: teams, oppAt: oppAt, lastFx: lastFx, nextFx: nextFixtures(b, upcoming), pts: pts}
	players := make([]Player, 0, len(b.Elements))
	for _, e := range b.Elements {
		if e.Removed {
			continue
		}
		t, ok := teams[e.Team]
		if !ok {
			return PlayersPage{}, fmt.Errorf("player %d: unknown team %d", e.ID, e.Team)
		}
		players = append(players, playerRow(ix, e, t))
	}

	refs := make([]TeamRef, 0, len(b.Teams))
	for _, t := range b.Teams {
		refs = append(refs, TeamRef{Code: t.ShortName, Name: t.Name})
	}
	slices.SortFunc(refs, func(x, y TeamRef) int { return strings.Compare(x.Name, y.Name) })

	return PlayersPage{Season: season, GW: gw, GWs: gws, Teams: refs, Players: players}, nil
}

// buildLanding builds the landing payload. Pre-season (no finished event) leaves gw/avg/high/cap null.
func buildLanding(b Bootstrap) Landing {
	l := Landing{Season: seasonOf(b), Managers: b.TotalPlayers}
	var last *Event
	for i := range b.Events {
		if b.Events[i].Finished {
			last = &b.Events[i]
		}
	}
	if last == nil {
		return l
	}
	l.GW, l.Avg, l.High = new(last.ID), new(last.AverageEntryScore), new(last.HighestScore)
	for _, e := range b.Elements {
		if e.ID == last.MostCaptained {
			l.Cap = &Cap{Name: e.WebName, Own: parseNum(e.SelectedByPercent)}
			break
		}
	}
	return l
}
