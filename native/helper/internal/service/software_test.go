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
	"github.com/humoyun-dev/net-school/native/helper/internal/update"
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

// Yangilanish natijasi helper hub bilan gaplasha olgandan keyingina yoziladi: aks holda o'rnatuvchi qaytarib
// yuboradigan yangi helper "bajarildi" deb qoldirishi mumkin.
func TestUpdateResultWaitsUntilTheHubAnswers(t *testing.T) {
	w := &softwareWorld{journal: filepath.Join(t.TempDir(), "s.json")}
	a := w.agent()
	defer a.Stop()
	alive := 0
	a.d.Booted = func() (string, software.Result, bool) { return "u1", software.Result{Outcome: software.Done}, true }
	a.d.Alive = func() { alive++ }
	settle(t, a, 0)
	if alive != 0 || len(w.reports) != 0 {
		t.Fatalf("hub javob bermasdan: alive=%d reports=%q", alive, w.reports)
	}
	a.Hint(nil)
	settle(t, a, time.Second)
	a.Hint(nil)
	settle(t, a, 2*time.Second)
	if alive != 1 || len(w.reports) != 1 || w.reports[0] != "u1 done " || w.runs != 0 {
		t.Fatalf("alive=%d reports=%q runs=%d", alive, w.reports, w.runs)
	}
}

// Dars boshlangani uchun qoldirilgan yangilanish urinish hisoblanmaydi va keyin bajariladi.
func TestDeferredUpdateIsRetriedWithoutLimit(t *testing.T) {
	w := &softwareWorld{journal: filepath.Join(t.TempDir(), "s.json"), runErr: update.ErrDeferred}
	a := w.agent()
	defer a.Stop()
	id := "a1"
	a.Hint(&id)
	for i := range SoftwareAttempts + 2 {
		settle(t, a, time.Duration(i)*SoftwareRetry)
	}
	if w.runs != SoftwareAttempts+2 || len(w.reports) != 0 {
		t.Fatalf("runs=%d reports=%q", w.runs, w.reports)
	}
}
