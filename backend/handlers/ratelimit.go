package handlers

// Limits on how often the endpoints that work without a login may be called.
// They slow down guessing passwords and invitation tokens, and keep someone
// from keeping the server busy with password hashing.

import (
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"
)

// RateLimitsEnabled turns all limits off when false. Only the tests do that:
// they send hundreds of requests from one address.
var RateLimitsEnabled = true

// rateLimiter counts events per key and allows `limit` of them per `window`.
// The counts live in memory, so they start anew with the server, and with
// several servers each would count for itself.
type rateLimiter struct {
	limit  int
	window time.Duration

	mu      sync.Mutex
	entries map[string]*rateEntry
	sweepAt time.Time
}

type rateEntry struct {
	count   int
	resetAt time.Time
}

func newRateLimiter(limit int, window time.Duration) *rateLimiter {
	return &rateLimiter{limit: limit, window: window, entries: map[string]*rateEntry{}}
}

// allow counts one event for key. It reports whether the event is within the
// limit and, if it is not, how long to wait.
func (l *rateLimiter) allow(key string) (bool, time.Duration) {
	return l.check(key, true)
}

// blocked reports whether key has used up its limit, without counting.
func (l *rateLimiter) blocked(key string) (bool, time.Duration) {
	ok, wait := l.check(key, false)
	return !ok, wait
}

func (l *rateLimiter) reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.entries, key)
}

func (l *rateLimiter) check(key string, count bool) (bool, time.Duration) {
	if !RateLimitsEnabled {
		return true, 0
	}
	now := time.Now()

	l.mu.Lock()
	defer l.mu.Unlock()

	// Forget keys whose window is over, now and then, so the map stays small.
	if now.After(l.sweepAt) {
		for k, e := range l.entries {
			if now.After(e.resetAt) {
				delete(l.entries, k)
			}
		}
		l.sweepAt = now.Add(l.window)
	}

	entry := l.entries[key]
	if entry == nil || now.After(entry.resetAt) {
		if !count {
			return true, 0
		}
		entry = &rateEntry{resetAt: now.Add(l.window)}
		l.entries[key] = entry
	}
	if entry.count >= l.limit {
		return false, entry.resetAt.Sub(now)
	}
	if count {
		entry.count++
	}
	return true, 0
}

func tooManyRequests(w http.ResponseWriter, wait time.Duration) {
	w.Header().Set("Retry-After", strconv.Itoa(int(wait.Seconds())+1))
	http.Error(w, "too many attempts, try again later", http.StatusTooManyRequests)
}

// RateLimit allows each client address `limit` requests per `window` on the
// routes it is used on, and answers 429 beyond that.
func RateLimit(limit int, window time.Duration) func(http.Handler) http.Handler {
	limiter := newRateLimiter(limit, window)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if ok, wait := limiter.allow(clientAddress(r)); !ok {
				tooManyRequests(w, wait)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// clientAddress returns the address a request is counted under.
//
// Behind a reverse proxy every request arrives from the proxy, so with
// TRUST_PROXY=true the last entry of X-Forwarded-For is used: the one the
// proxy itself added. Earlier entries come from the client and could be made
// up. Without a proxy the setting must stay off, for the same reason.
func clientAddress(r *http.Request) string {
	address := r.RemoteAddr
	if host, _, err := net.SplitHostPort(address); err == nil {
		address = host
	}
	if trustProxy {
		forwarded := r.Header.Values("X-Forwarded-For")
		if len(forwarded) > 0 {
			parts := strings.Split(forwarded[len(forwarded)-1], ",")
			if last := strings.TrimSpace(parts[len(parts)-1]); last != "" {
				address = last
			}
		}
	}

	// One IPv6 customer usually has a whole /64 of addresses to choose from.
	if ip, err := netip.ParseAddr(address); err == nil && ip.Is6() && !ip.Is4In6() {
		if prefix, err := ip.Prefix(64); err == nil {
			return prefix.String()
		}
	}
	return address
}
