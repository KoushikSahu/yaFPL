package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

// stubStatuses makes httpClient answer with the given status codes in order, each with body {"n":7},
// and returns a pointer to the number of requests served.
func stubStatuses(t *testing.T, codes ...int) *int {
	t.Helper()
	saved, calls := httpClient, new(int)
	t.Cleanup(func() { httpClient = saved })
	httpClient = &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		code := codes[*calls]
		*calls++
		return &http.Response{StatusCode: code, Status: http.StatusText(code), Body: io.NopCloser(strings.NewReader(`{"n":7}`)), Header: http.Header{}}, nil
	})}
	return calls
}

// A non-2xx response is retried after a backoff and the body of the later success is decoded
// into the caller's pointer.
func TestGetJSONRetriesAfterServerError(t *testing.T) {
	calls := stubStatuses(t, http.StatusInternalServerError, http.StatusOK)
	var v struct{ N int }
	start := time.Now()
	if err := getJSON(context.Background(), "/x/", &v); err != nil {
		t.Fatal(err)
	}
	if v.N != 7 || *calls != 2 {
		t.Errorf("n = %d after %d requests, want 7 after 2", v.N, *calls)
	}
	if time.Since(start) < fetchBackoff {
		t.Errorf("retried after %v, want at least the %v backoff", time.Since(start), fetchBackoff)
	}
}

// Cancelling the context during the backoff stops the retries at once with the context's error.
func TestGetJSONStopsWhenContextEnds(t *testing.T) {
	calls := stubStatuses(t, http.StatusBadGateway, http.StatusOK)
	ctx, cancel := context.WithTimeout(context.Background(), fetchBackoff/10)
	defer cancel()
	var v struct{ N int }
	if err := getJSON(ctx, "/x/", &v); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("err = %v, want context.DeadlineExceeded", err)
	}
	if *calls != 1 {
		t.Errorf("requests = %d, want 1", *calls)
	}
}
