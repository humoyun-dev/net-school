package service

import (
	"fmt"
	"sync"
	"time"
)

const (
	logLimitWindow = 10 * time.Minute
	logLimiterMax  = 64
)

// logLimiter bir xil xabarni oyna ichida bir martadan ko'p o'tkazmaydi (har 30–60 s'dagi qayta urinish Event Log'ni
// to'ldirmasin). Nol qiymat tayyor: soat nil bo'lsa time.Now.
type logLimiter struct {
	now  func() time.Time
	mu   sync.Mutex
	seen map[string]time.Time // xabar → oxirgi o'tgan vaqt
}

// Allow xabar hozir yozilishi kerakmi.
func (l *logLimiter) Allow(msg string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if l.now != nil {
		now = l.now()
	}
	if t, ok := l.seen[msg]; ok && now.Sub(t) < logLimitWindow {
		return false
	}
	if len(l.seen) >= logLimiterMax {
		for k, t := range l.seen {
			if now.Sub(t) >= logLimitWindow {
				delete(l.seen, k)
			}
		}
		// shortcut: hamma yozuv oyna ichida bo'lsa tozalab yuboriladi (eng ko'pi bilan bir necha takror o'tadi).
		if len(l.seen) >= logLimiterMax {
			clear(l.seen)
		}
	}
	if l.seen == nil {
		l.seen = map[string]time.Time{}
	}
	l.seen[msg] = now
	return true
}

// wrap warn'ni limiter ortidan chaqiradi: bir xil xabar oyna ichida bir marta (shovqinli agent qayta urinishlari uchun).
func (l *logLimiter) wrap(warn func(string, ...any)) func(string, ...any) {
	return func(format string, args ...any) {
		if msg := fmt.Sprintf(format, args...); l.Allow(msg) {
			warn("%s", msg)
		}
	}
}
