package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// A failed build is not cached: the next get rebuilds, and the successful result is then cached.
func TestCacheFailureNotCached(t *testing.T) {
	calls := 0
	c := &cache[int]{name: "test", ttl: time.Hour, build: func(context.Context) (int, error) {
		calls++
		if calls == 1 {
			return 0, errors.New("boom")
		}
		return 7, nil
	}}
	if _, err := c.get(context.Background()); err == nil {
		t.Fatal("first get: want error")
	}
	for range 2 {
		if got, err := c.get(context.Background()); err != nil || got != 7 {
			t.Fatalf("get = %d, %v; want 7, nil", got, err)
		}
	}
	if calls != 2 {
		t.Errorf("builds = %d, want 2: the failure must not be cached and the success must be", calls)
	}
}

// A stale value is served at once while its single background rebuild is still running.
func TestCacheServesStaleWhileRebuilding(t *testing.T) {
	release := make(chan struct{})
	started := make(chan struct{})
	var builds atomic.Int32
	c := &cache[int]{name: "test", ttl: time.Millisecond, build: func(context.Context) (int, error) {
		n := builds.Add(1)
		if n == 1 {
			return 1, nil
		}
		close(started)
		<-release
		return int(n), nil
	}}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if got, err := c.get(ctx); err != nil || got != 1 {
		t.Fatalf("first get = %d, %v; want 1, nil", got, err)
	}
	time.Sleep(2 * time.Millisecond)
	for range 2 {
		if got, err := c.get(ctx); err != nil || got != 1 {
			t.Fatalf("stale get = %d, %v; want 1, nil while the rebuild is blocked", got, err)
		}
	}
	select {
	case <-started:
	case <-ctx.Done():
		t.Fatal("no background rebuild started for a stale value")
	}
	if n := builds.Load(); n != 2 {
		t.Errorf("builds = %d, want 2: stale gets share one background rebuild", n)
	}
	c.mu.Lock()
	f := c.flight
	c.mu.Unlock()
	close(release)
	<-f.done
	if got, err := c.get(ctx); err != nil || got != 2 {
		t.Fatalf("get after rebuild = %d, %v; want 2, nil", got, err)
	}
}

// A failed background rebuild keeps serving the last good value.
func TestCacheServesStaleOnFailedRebuild(t *testing.T) {
	release := make(chan struct{})
	var builds atomic.Int32
	c := &cache[int]{name: "test", ttl: time.Millisecond, build: func(context.Context) (int, error) {
		if builds.Add(1) == 1 {
			return 7, nil
		}
		<-release
		return 0, errors.New("boom")
	}}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if got, err := c.get(ctx); err != nil || got != 7 {
		t.Fatalf("first get = %d, %v; want 7, nil", got, err)
	}
	time.Sleep(2 * time.Millisecond)
	if got, err := c.get(ctx); err != nil || got != 7 {
		t.Fatalf("get during failing rebuild = %d, %v; want stale 7, nil", got, err)
	}
	c.mu.Lock()
	f := c.flight
	c.mu.Unlock()
	close(release)
	<-f.done
	if got, err := c.get(ctx); err != nil || got != 7 {
		t.Fatalf("get after failed rebuild = %d, %v; want stale 7, nil", got, err)
	}
}

// A cancelled waiter gets context.Canceled, but the in-flight build keeps running and its result is
// cached for later callers, so one caller's cancellation neither repeats nor discards the fetch.
func TestCacheBuildOutlivesCaller(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	calls := 0
	c := &cache[int]{name: "test", ttl: time.Hour, build: func(ctx context.Context) (int, error) {
		calls++
		close(started)
		<-release
		if err := ctx.Err(); err != nil {
			return 0, err
		}
		return 7, nil
	}}
	ctx, cancel := context.WithCancel(context.Background())
	errc := make(chan error, 1)
	go func() {
		_, err := c.get(ctx)
		errc <- err
	}()
	<-started
	cancel()
	if err := <-errc; !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled waiter err = %v, want context.Canceled", err)
	}
	close(release)
	if got, err := c.get(context.Background()); err != nil || got != 7 {
		t.Fatalf("get after release = %d, %v; want 7, nil", got, err)
	}
	if calls != 1 {
		t.Errorf("builds = %d, want 1", calls)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// stubFPL routes FPL API requests by URL path to fixed bodies; any other path is an error.
func stubFPL(t *testing.T, bodies map[string]string) {
	t.Helper()
	saved := httpClient
	t.Cleanup(func() { httpClient = saved })
	httpClient = &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		body, ok := bodies[r.URL.Path]
		if !ok {
			return nil, fmt.Errorf("unexpected request %s", r.URL)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{}}, nil
	})}
}

// Landing is built from bootstrap alone: with no predictions on disk it still serves,
// while players fails.
func TestLandingIndependentOfPredictions(t *testing.T) {
	boot, err := json.Marshal(Bootstrap{
		TotalPlayers: 42,
		Events: []Event{
			{ID: 8, DeadlineTime: "2026-08-14T17:30:00Z", Finished: true, AverageEntryScore: 50, HighestScore: 100},
			{ID: 9, IsNext: true},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	stubFPL(t, map[string]string{"/api/bootstrap-static/": string(boot), "/api/fixtures/": "[]"})
	s := newServer(t.TempDir(), time.Minute)

	rec := httptest.NewRecorder()
	s.handleLanding(rec, httptest.NewRequest(http.MethodGet, "/api/landing", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"managers":42`) {
		t.Fatalf("landing: %d %s", rec.Code, rec.Body)
	}
	rec = httptest.NewRecorder()
	s.handlePlayers(rec, httptest.NewRequest(http.MethodGet, "/api/players", nil))
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "no predictions CSV") {
		t.Fatalf("players: %d %s", rec.Code, rec.Body)
	}
}

// Only finished GWs enter s.actuals; the season change drops them and they are refetched.
func TestStatsPageStoresOnlyFinishedGWs(t *testing.T) {
	// boot returns a bootstrap whose GW1 deadline is start; each later GW is a week after the last.
	boot := func(start time.Time) string {
		deadline := func(gw int) string { return start.AddDate(0, 0, 7*(gw-1)).Format(time.RFC3339) }
		b, err := json.Marshal(Bootstrap{
			Events: []Event{
				{ID: 1, Finished: true, DeadlineTime: deadline(1), DataChecked: true},
				{ID: 2, Finished: true, DeadlineTime: deadline(2), DataChecked: true},
				{ID: 3, IsCurrent: true, DeadlineTime: deadline(3)},
			},
			Teams:    []Team{{ID: 1, Name: "Arsenal", ShortName: "ARS"}, {ID: 2, Name: "Brighton", ShortName: "BHA"}},
			Elements: []Element{{ID: 101, FirstName: "Test", SecondName: "Mid", Team: 1, ElementType: 3}},
		})
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
	fixtures, err := json.Marshal([]Fixture{
		{ID: 1, Event: new(1), TeamH: 1, TeamA: 2, FinishedProvisional: true},
		{ID: 2, Event: new(2), TeamH: 1, TeamA: 2, FinishedProvisional: true},
		{ID: 3, Event: new(3), TeamH: 1, TeamA: 2, FinishedProvisional: true},
	})
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	predPath := filepath.Join(dir, "gw1_to_gw3.csv")
	pred := predHeader + "101,Mid,ARS,1,MID,1,0.5,4\n101,Mid,ARS,2,MID,1,0.5,6\n101,Mid,ARS,3,MID,1,0.5,5\n"
	// Each season's file is written after its cutoff and before GW1's deadline.
	writeFile(t, predPath, pred, time.Date(2026, 8, 1, 0, 0, 0, 0, time.UTC))

	fetches := map[int]int{}
	saved := fetchEventLive
	t.Cleanup(func() { fetchEventLive = saved })
	fetchEventLive = func(_ context.Context, gw int) (EventLive, error) {
		fetches[gw]++
		return EventLive{}, nil
	}

	stubFPL(t, map[string]string{"/api/bootstrap-static/": boot(time.Date(2026, 8, 14, 17, 30, 0, 0, time.UTC)), "/api/fixtures/": string(fixtures)})
	s := newServer(dir, time.Hour)
	if _, err := s.statsPage(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.actuals[3]; ok {
		t.Errorf("unfinished GW3 cached in actuals")
	}
	if _, ok := s.actuals[1]; !ok {
		t.Errorf("finished GW1 not cached in actuals")
	}
	if _, err := s.statsPage(context.Background()); err != nil {
		t.Fatal(err)
	}
	if fetches[1] != 1 || fetches[2] != 1 {
		t.Errorf("fetches = %v, want finished GWs fetched once", fetches)
	}

	// Next season: the bootstrap changes, the cache resets, and the finished GWs are refetched.
	writeFile(t, predPath, pred, time.Date(2027, 8, 1, 0, 0, 0, 0, time.UTC))
	s.boot.mu.Lock()
	s.boot.at = time.Time{} // expire the bootstrap cache so the next statsPage refetches it synchronously
	s.boot.mu.Unlock()
	stubFPL(t, map[string]string{"/api/bootstrap-static/": boot(time.Date(2027, 8, 13, 17, 30, 0, 0, time.UTC)), "/api/fixtures/": string(fixtures)})
	if _, err := s.statsPage(context.Background()); err != nil {
		t.Fatal(err)
	}
	if s.actualsSeason != "2027/28" {
		t.Errorf("actualsSeason = %q, want 2027/28", s.actualsSeason)
	}
	if fetches[1] != 2 || fetches[2] != 2 {
		t.Errorf("fetches after season change = %v, want 2 each", fetches)
	}
}
