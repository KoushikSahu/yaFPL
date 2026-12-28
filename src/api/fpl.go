package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

const (
	fplBase      = "https://fantasy.premierleague.com/api"
	fplUserAgent = "Mozilla/5.0 (yafpl)"
	fetchTries   = 3
	fetchBackoff = time.Second
)

var httpClient = &http.Client{Timeout: 30 * time.Second}

// getJSON GETs fplBase+path and decodes the body into v, which must be a pointer (json.Decoder
// fills what it points to; a non-pointer would fail). It retries up to fetchTries times, waiting
// fetchBackoff * 2^(n-1) before retry n, and treats non-2xx responses as errors.
func getJSON(ctx context.Context, path string, v any) error {
	url := fplBase + path
	var last error
	for attempt := range fetchTries {
		if attempt > 0 {
			t := time.NewTimer(fetchBackoff << (attempt - 1))
			select {
			case <-ctx.Done():
				t.Stop()
				return ctx.Err()
			case <-t.C:
			}
		}
		if last = fetchOnce(ctx, url, v); last == nil {
			return nil
		}
	}
	return fmt.Errorf("GET %s failed after %d tries: %w", url, fetchTries, last)
}

func fetchOnce(ctx context.Context, url string, v any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", fplUserAgent)
	resp, err := httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		io.Copy(io.Discard, resp.Body)
		return fmt.Errorf("HTTP %s", resp.Status)
	}
	return json.NewDecoder(resp.Body).Decode(v)
}

// Bootstrap is the subset of /bootstrap-static/ this service reads.
type Bootstrap struct {
	Events       []Event   `json:"events"`
	Teams        []Team    `json:"teams"`
	Elements     []Element `json:"elements"`
	TotalPlayers int       `json:"total_players"`
}

// Event is one gameweek in the bootstrap.
type Event struct {
	ID                int    `json:"id"`
	DeadlineTime      string `json:"deadline_time"`
	Finished          bool   `json:"finished"`
	IsNext            bool   `json:"is_next"`
	IsCurrent         bool   `json:"is_current"`
	DataChecked       bool   `json:"data_checked"`
	AverageEntryScore int    `json:"average_entry_score"`
	HighestScore      int    `json:"highest_score"`
	MostCaptained     int    `json:"most_captained"`
}

// Team is one club in the bootstrap.
type Team struct {
	ID        int    `json:"id"`
	Name      string `json:"name"`
	ShortName string `json:"short_name"`
}

// PriceProjection is FPL's projected price movement for an Element.
type PriceProjection struct {
	Likelihood float64 `json:"likelihood"`
}

// Element is one player in the bootstrap.
type Element struct {
	ID                       int               `json:"id"`
	FirstName                string            `json:"first_name"`
	SecondName               string            `json:"second_name"`
	KnownName                string            `json:"known_name"`
	WebName                  string            `json:"web_name"`
	Team                     int               `json:"team"`
	ElementType              int               `json:"element_type"`
	NowCost                  int               `json:"now_cost"`
	TotalPoints              int               `json:"total_points"`
	Minutes                  int               `json:"minutes"`
	Form                     string            `json:"form"`
	SelectedByPercent        string            `json:"selected_by_percent"`
	Status                   string            `json:"status"`
	ChanceOfPlayingNextRound *int              `json:"chance_of_playing_next_round"`
	News                     string            `json:"news"`
	Removed                  bool              `json:"removed"`
	TransfersInEvent         int               `json:"transfers_in_event"`
	TransfersOutEvent        int               `json:"transfers_out_event"`
	PriceChangePercent       string            `json:"price_change_percent"`
	PriceChangeLockedUntil   string            `json:"price_change_locked_until"`
	PriceChangeProjections   []PriceProjection `json:"price_change_projections"`
}

// Fixture is one match; Event is nil when it is not assigned to a GW.
type Fixture struct {
	ID                  int    `json:"id"`
	Event               *int   `json:"event"`
	KickoffTime         string `json:"kickoff_time"`
	TeamH               int    `json:"team_h"`
	TeamA               int    `json:"team_a"`
	TeamHDifficulty     int    `json:"team_h_difficulty"`
	TeamADifficulty     int    `json:"team_a_difficulty"`
	FinishedProvisional bool   `json:"finished_provisional"`
}

// EventLive is the subset of /event/{gw}/live/ this service reads.
type EventLive struct {
	Elements []LiveElement `json:"elements"`
}

// LiveElement is one player's live points, broken down per fixture.
type LiveElement struct {
	ID      int           `json:"id"`
	Explain []LiveExplain `json:"explain"`
}

// LiveExplain is the points breakdown of one player in one fixture.
type LiveExplain struct {
	Fixture int        `json:"fixture"`
	Stats   []LiveStat `json:"stats"`
}

// LiveStat is one scoring item (e.g. goals, minutes) and the points it earned.
type LiveStat struct {
	Points int `json:"points"`
}

func fetchBootstrap(ctx context.Context) (Bootstrap, error) {
	var b Bootstrap
	err := getJSON(ctx, "/bootstrap-static/", &b)
	return b, err
}

func fetchFixtures(ctx context.Context) ([]Fixture, error) {
	var f []Fixture
	err := getJSON(ctx, "/fixtures/", &f)
	return f, err
}

// fetchEventLive is a variable so tests can stub it, as with httpClient.
var fetchEventLive = func(ctx context.Context, gw int) (EventLive, error) {
	var l EventLive
	err := getJSON(ctx, fmt.Sprintf("/event/%d/live/", gw), &l)
	return l, err
}

// nextGW returns the first event flagged is_next.
func nextGW(b Bootstrap) (int, error) {
	for _, e := range b.Events {
		if e.IsNext {
			return e.ID, nil
		}
	}
	return 0, errors.New("no next gameweek in bootstrap")
}
