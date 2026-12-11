package service

import (
	"fmt"
	"testing"
	"time"
)

func TestLogLimiter(t *testing.T) {
	now := time.Date(2026, 12, 11, 9, 0, 0, 0, time.UTC)
	l := &logLimiter{now: func() time.Time { return now }}

	if !l.Allow("a") {
		t.Fatal("birinchi xabar o'tishi kerak")
	}
	now = now.Add(9 * time.Minute)
	if l.Allow("a") {
		t.Fatal("bir xil xabar oyna ichida takror o'tmasligi kerak")
	}
	if !l.Allow("b") {
		t.Fatal("boshqa xabar darhol o'tishi kerak")
	}
	now = now.Add(61 * time.Second) // "a"dan 10 daqiqa 1 soniya
	if !l.Allow("a") {
		t.Fatal("oyna o'tgach bir xil xabar yana o'tishi kerak")
	}
	if l.Allow("b") {
		t.Fatal("\"b\" oynasi hali o'tmagan")
	}
}

func TestLogLimiterBoundedMemory(t *testing.T) {
	now := time.Date(2026, 12, 11, 9, 0, 0, 0, time.UTC)
	l := &logLimiter{now: func() time.Time { return now }}
	for i := 0; i < 10*logLimiterMax; i++ {
		l.Allow(fmt.Sprintf("xabar %d", i))
	}
	if len(l.seen) > logLimiterMax {
		t.Fatalf("seen = %d, chegara %d", len(l.seen), logLimiterMax)
	}
}
