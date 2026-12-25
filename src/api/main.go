// Command api serves yaFPL page data (/api/landing, /api/players, /api/stats) built from
// the FPL API and the predictions CSVs.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"
)

// buildTimeout is the maximum time one cache build may run before it is cancelled. The build uses
// its own context (not the HTTP request's), so it needs its own limit.
const buildTimeout = 2 * time.Minute

// cache holds one expensive payload (e.g. /api/landing) in memory so requests do not rebuild it.
//   - Concurrent requests share one build instead of each starting their own.
//   - The build is detached from the request that started it, so a client disconnect does not
//     discard the work.
//   - After the first build, an expired (stale) value is returned at once while one background
//     rebuild refreshes it; a failed rebuild keeps the last good value.
//   - Only the very first request waits for a build.
type cache[T any] struct {
	name  string
	ttl   time.Duration
	build func(context.Context) (T, error)

	mu     sync.Mutex
	at     time.Time // zero until the first successful build
	val    T
	flight *flight[T] // the build currently running, or nil; callers wait on it instead of starting another
}

type flight[T any] struct {
	done chan struct{}
	val  T
	err  error
}

// get returns the cached value, serving it stale while a rebuild runs. Until a value exists it
// waits for the in-flight build (starting one if none). If ctx ends first it returns ctx.Err();
// the build continues for other waiters.
func (c *cache[T]) get(ctx context.Context) (T, error) {
	c.mu.Lock()
	if !c.at.IsZero() {
		if time.Since(c.at) > c.ttl && c.flight == nil {
			c.startLocked(ctx)
		}
		v := c.val
		c.mu.Unlock()
		return v, nil
	}
	f := c.flight
	if f == nil {
		f = c.startLocked(ctx)
	}
	c.mu.Unlock()

	select {
	case <-f.done:
		return f.val, f.err
	case <-ctx.Done():
		var zero T
		return zero, ctx.Err()
	}
}

// startLocked starts a build that outlives ctx. c.mu must be held.
func (c *cache[T]) startLocked(ctx context.Context) *flight[T] {
	f := &flight[T]{done: make(chan struct{})}
	c.flight = f
	go c.run(context.WithoutCancel(ctx), f)
	return f
}

func (c *cache[T]) run(ctx context.Context, f *flight[T]) {
	ctx, cancel := context.WithTimeout(ctx, buildTimeout)
	defer cancel()
	val, err := c.build(ctx)
	c.mu.Lock()
	if err == nil {
		c.val, c.at = val, time.Now()
	} else {
		slog.Error("cache build failed", "cache", c.name, "err", err)
	}
	c.flight = nil
	c.mu.Unlock()
	f.val, f.err = val, err
	close(f.done)
}

type server struct {
	predDir string
	boot    *cache[Bootstrap] // shared by all pages, so they see the same snapshot
	landing *cache[[]byte]
	players *cache[[]byte]
	stats   *cache[[]byte]

	// actuals holds finished-GW points (GW -> player_id -> points) for actualsSeason. Only
	// statsPage touches them, and the stats cache runs one build at a time.
	actualsSeason string
	actuals       map[int]map[int]int
}

func newServer(predDir string, ttl time.Duration) *server {
	s := &server{predDir: predDir, actuals: map[int]map[int]int{}}
	s.boot = &cache[Bootstrap]{name: "bootstrap", ttl: ttl, build: fetchBootstrap}
	s.landing = &cache[[]byte]{name: "landing", ttl: ttl, build: s.landingPage}
	s.players = &cache[[]byte]{name: "players", ttl: ttl, build: s.playersPage}
	s.stats = &cache[[]byte]{name: "stats", ttl: ttl, build: s.statsPage}
	return s
}

func main() {
	if err := run(); err != nil {
		slog.Error("api exited", "err", err)
		os.Exit(1)
	}
}

func run() error {
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, nil)))
	addr := flag.String("addr", envOr("API_ADDR", "127.0.0.1:8080"), "listen address (env API_ADDR)")
	predDir := flag.String("predictions-dir", envOr("PREDICTIONS_DIR", "../../data/predictions"), "predictions CSV directory (env PREDICTIONS_DIR)")
	ttlFlag := flag.String("ttl", envOr("CACHE_TTL", "10m"), "payload cache TTL (env CACHE_TTL)")
	flag.Parse()

	ttl, err := time.ParseDuration(*ttlFlag)
	if err != nil {
		return fmt.Errorf("invalid ttl %q: %w", *ttlFlag, err)
	}
	s := newServer(*predDir, ttl)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/landing", s.handleLanding)
	mux.HandleFunc("GET /api/players", s.handlePlayers)
	mux.HandleFunc("GET /api/stats", s.handleStats)
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.Write([]byte("ok"))
	})

	srv := &http.Server{Addr: *addr, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errc := make(chan error, 1)
	go func() {
		slog.Info("listening", "addr", *addr)
		errc <- srv.ListenAndServe()
	}()
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		slog.Warn("graceful shutdown incomplete; closing connections", "err", err)
		srv.Close()
	}
	slog.Info("stopped")
	return nil
}

func (s *server) handleLanding(w http.ResponseWriter, r *http.Request) {
	body, err := s.landing.get(r.Context())
	writeBody(w, body, err)
}

func (s *server) handlePlayers(w http.ResponseWriter, r *http.Request) {
	body, err := s.players.get(r.Context())
	writeBody(w, body, err)
}

func (s *server) handleStats(w http.ResponseWriter, r *http.Request) {
	body, err := s.stats.get(r.Context())
	writeBody(w, body, err)
}

func writeBody(w http.ResponseWriter, body []byte, err error) {
	w.Header().Set("Content-Type", "application/json")
	if err != nil {
		w.WriteHeader(http.StatusBadGateway)
		body, _ = json.Marshal(struct {
			Error string `json:"error"`
		}{err.Error()})
	}
	w.Write(body)
}

// landingPage builds /api/landing from bootstrap alone, so it does not depend on predictions.
func (s *server) landingPage(ctx context.Context) ([]byte, error) {
	boot, err := s.boot.get(ctx)
	if err != nil {
		return nil, err
	}
	return json.Marshal(buildLanding(boot))
}

// playersPage builds /api/players for the GW window starting at the next GW.
func (s *server) playersPage(ctx context.Context) ([]byte, error) {
	boot, err := s.boot.get(ctx)
	if err != nil {
		return nil, err
	}
	gw, err := nextGW(boot)
	if err != nil {
		return nil, err
	}
	start, err := seasonStart(boot)
	if err != nil {
		return nil, err
	}
	cutoff := start.Add(-predMtimeMargin)
	fixtures, err := fetchFixtures(ctx)
	if err != nil {
		return nil, err
	}
	preds, file, err := readPredictions(s.predDir, gw, cutoff)
	if err != nil {
		return nil, err
	}
	bundle, err := buildPlayersForSeason(boot, fixtures, preds, gw, seasonName(start), func(ev int) (EventLive, error) {
		return fetchEventLive(ctx, ev)
	})
	if err != nil {
		return nil, err
	}
	slog.Info("built players bundle",
		"players", len(bundle.Players),
		"first_gw", bundle.GWs[0],
		"last_gw", bundle.GWs[len(bundle.GWs)-1],
		"predictions", file,
	)
	return json.Marshal(bundle)
}

// statsPage builds /api/stats. Finished GWs are fetched once per season; their actuals stay in s.actuals.
func (s *server) statsPage(ctx context.Context) ([]byte, error) {
	boot, err := s.boot.get(ctx)
	if err != nil {
		return nil, err
	}
	start, err := seasonStart(boot)
	season := ""
	if err == nil {
		season = seasonName(start)
	}
	if season != s.actualsSeason {
		s.actualsSeason, s.actuals = season, map[int]map[int]int{}
	}
	if err != nil {
		return nil, err
	}
	cutoff := start.Add(-predMtimeMargin)
	ix, err := loadPredIndex(s.predDir, cutoff)
	if err != nil {
		return nil, err
	}
	fixtures, err := fetchFixtures(ctx)
	if err != nil {
		return nil, err
	}
	st, err := buildStats(boot, fixtures, ix, func(ev int, final bool) (map[int]int, error) {
		if pts, ok := s.actuals[ev]; ok {
			return pts, nil
		}
		lv, err := fetchEventLive(ctx, ev)
		if err != nil {
			return nil, err
		}
		pts := livePoints(lv)
		if final { // the ongoing GW changes; only finished GWs are cached
			s.actuals[ev] = pts
		}
		return pts, nil
	})
	if err != nil {
		return nil, err
	}
	return json.Marshal(st)
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}
