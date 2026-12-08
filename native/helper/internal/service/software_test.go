package service

import (
	"context"
	"errors"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
	"github.com/humoyun-dev/net-school/native/helper/internal/software"
)

type softwareWorld struct {
	journal  string
	runs     int
	runErr   error
	reports  []string
	reported error
}

func (w *softwareWorld) agent() *SoftwareAgent {
	return NewSoftwareAgent(SoftwareDeps{
		Fetch: func(context.Context) (*hub.SoftwareAction, error) {
			return &hub.SoftwareAction{ID: "a1", Type: "install", SHA256: "s", Size: 1}, nil
		},
		Report: func(_ context.Context, id string, r software.Result) error {
			if w.reported != nil {
				return w.reported
			}
			w.reports = append(w.reports, id+" "+r.Outcome+" "+r.Code)
			return nil
		},
		Open: func() (*software.Journal, error) { return software.OpenJournal(w.journal) },
		Run: func(context.Context, hub.SoftwareAction) (software.Result, error) {
			w.runs++
			return software.Result{Outcome: software.Done}, w.runErr
		},
	})
}

// settle Step'larni worker tugaguncha aylantiradi.
func settle(t *testing.T, a *SoftwareAgent, now time.Duration) {
	t.Helper()
	for i := 0; i < 200; i++ {
		a.Step(context.Background(), now)
		if !a.worker.Busy() {
			a.Step(context.Background(), now)
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("worker tugamadi")
}

func TestSoftwareActionRunsOnceAndIsReported(t *testing.T) {
	w := &softwareWorld{journal: filepath.Join(t.TempDir(), "s.json")}
	a := w.agent()
	defer a.Stop()
	id := "a1"
	a.Hint(&id)
	settle(t, a, 0)
	settle(t, a, time.Hour)
	if w.runs != 1 || len(w.reports) != 1 || w.reports[0] != "a1 done " {
		t.Fatalf("runs=%d reports=%q", w.runs, w.reports)
	}
	// Qayta ishga tushgan helper ham bajarmaydi.
	b := w.agent()
	defer b.Stop()
	b.Hint(&id)
	settle(t, b, 0)
	if w.runs != 1 {
		t.Fatalf("runs=%d", w.runs)
	}
}

func TestUnreportedResultIsSentAgain(t *testing.T) {
	w := &softwareWorld{journal: filepath.Join(t.TempDir(), "s.json"), reported: errors.New("tarmoq")}
	a := w.agent()
	defer a.Stop()
	id := "a1"
	a.Hint(&id)
	settle(t, a, 0)
	w.reported = nil
	a.Hint(nil)
	settle(t, a, time.Hour)
	if w.runs != 1 || len(w.reports) != 1 {
		t.Fatalf("runs=%d reports=%q", w.runs, w.reports)
	}
}

func TestDownloadFailureIsRetriedThenReported(t *testing.T) {
	w := &softwareWorld{journal: filepath.Join(t.TempDir(), "s.json"), runErr: errors.New("yuklanmadi")}
	a := w.agent()
	defer a.Stop()
	id := "a1"
	a.Hint(&id)
	now := time.Duration(0)
	for i := 0; i < 8; i++ {
		settle(t, a, now)
		now += SoftwareRetry
	}
	if w.runs != SoftwareAttempts || len(w.reports) != 1 || w.reports[0] != "a1 failed download_failed" {
		t.Fatalf("runs=%d reports=%q", w.runs, w.reports)
	}
}

// Hub o'rnatishni faqat shu ro'yxatda `software` bor helper'ga yuboradi: ulanish buzilsa hamma o'rnatish
// "eskirgan helper" bo'lib yiqiladi.
func TestStatusAnnouncesSoftwareSupport(t *testing.T) {
	w := &softwareWorld{journal: filepath.Join(t.TempDir(), "s.json")}
	agent := w.agent()
	defer agent.Stop()
	h := newHarnessWith(t, func(h *harness) { h.svc.d.Software = agent })
	h.steps(2)
	if got := h.lastReport().Features; !slices.Equal(got, []string{"software"}) {
		t.Fatalf("features = %v", got)
	}
}
