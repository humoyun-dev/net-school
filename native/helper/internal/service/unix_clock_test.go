//go:build linux || darwin

package service

import (
	"strings"
	"testing"
)

func TestUnixClockIsMonotonicSinceBoot(t *testing.T) {
	c := newUnixClock()
	a := c.Uptime()
	b := c.Uptime()
	if a <= 0 || b < a {
		t.Fatalf("uptime %v then %v", a, b)
	}
	if !strings.HasPrefix(c.BootID(), "boot:") && !strings.HasPrefix(c.BootID(), "t:") {
		t.Fatalf("bootID %q", c.BootID())
	}
	if c.BootID() != newUnixClock().BootID() {
		t.Fatal("bootID bir boot ichida o'zgarmasligi kerak")
	}
}
