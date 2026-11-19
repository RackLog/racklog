package handlers

import (
	"net/http/httptest"
	"testing"
	"time"
)

func TestClientAddress(t *testing.T) {
	defer func(old bool) { trustProxy = old }(trustProxy)

	request := func(remote string, forwarded ...string) string {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = remote
		for _, value := range forwarded {
			r.Header.Add("X-Forwarded-For", value)
		}
		return clientAddress(r)
	}

	trustProxy = false
	if got := request("192.0.2.1:1234", "203.0.113.9"); got != "192.0.2.1" {
		t.Errorf("without a trusted proxy the header must be ignored, got %q", got)
	}
	if got := request("[2001:db8:1:2:3:4:5:6]:1234"); got != "2001:db8:1:2::/64" {
		t.Errorf("IPv6 addresses should be counted per /64, got %q", got)
	}

	trustProxy = true
	if got := request("172.18.0.2:1234", "203.0.113.9"); got != "203.0.113.9" {
		t.Errorf("got %q", got)
	}
	// What the client claims comes first, what the proxy saw comes last.
	if got := request("172.18.0.2:1234", "1.2.3.4, 203.0.113.9"); got != "203.0.113.9" {
		t.Errorf("only the proxy's own entry counts, got %q", got)
	}
	if got := request("172.18.0.2:1234", "1.2.3.4", "5.6.7.8, 203.0.113.9"); got != "203.0.113.9" {
		t.Errorf("only the proxy's own entry counts, got %q", got)
	}
	if got := request("172.18.0.2:1234"); got != "172.18.0.2" {
		t.Errorf("without the header the connection counts, got %q", got)
	}
}

func TestRateLimiter(t *testing.T) {
	limiter := newRateLimiter(2, 50*time.Millisecond)

	for i := 0; i < 2; i++ {
		if ok, _ := limiter.allow("a"); !ok {
			t.Fatalf("event %d should be allowed", i+1)
		}
	}
	if ok, wait := limiter.allow("a"); ok || wait <= 0 {
		t.Errorf("the third event should be refused with a wait, got %v %v", ok, wait)
	}
	if blocked, _ := limiter.blocked("a"); !blocked {
		t.Error("a should be blocked")
	}
	if blocked, _ := limiter.blocked("b"); blocked {
		t.Error("b has done nothing and should not be blocked")
	}

	limiter.reset("a")
	if ok, _ := limiter.allow("a"); !ok {
		t.Error("a should be allowed again after a reset")
	}

	limiter.allow("a")
	time.Sleep(60 * time.Millisecond)
	if ok, _ := limiter.allow("a"); !ok {
		t.Error("a should be allowed again when the window is over")
	}
}
