package service

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/accounts"
	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// accountWorld hub va SAM soxtasi: student (konsol foydalanuvchisi) va teacher lokal admin.
type accountWorld struct {
	accounts.System
	action              *hub.AccountAction
	fetchErr, reportErr error
	openErr             error
	fetches, opens      int
	removed             []string
	reports             []string // yuborilgan amal id'lari (muvaffaqiyatsizlari ham)
	results             []hub.AccountResult
	journal             []byte
	logs                logRecorder
	worker              *Worker
}

func newAccountWorld() *accountWorld {
	return &accountWorld{action: &hub.AccountAction{ID: "a1", Type: hub.AccountDemote, Accounts: []string{"student"}},
		worker: NewWorker()}
}

func (w *accountWorld) Admins() ([]hub.AdminMember, error) {
	var out []hub.AdminMember
	for _, name := range []string{"student", "teacher"} {
		if m, _, _ := w.Lookup(name); !slices.Contains(w.removed, m.SID) {
			out = append(out, m)
		}
	}
	return out, nil
}

func (w *accountWorld) Lookup(name string) (hub.AdminMember, bool, error) {
	sid := map[string]string{"student": sidA, "teacher": sidB}[name]
	return hub.AdminMember{SID: sid, Name: name, Kind: accounts.KindLocal, Enabled: true}, sid != "", nil
}

func (w *accountWorld) AddUser(string) error { return nil }

func (w *accountWorld) RemoveAdmin(sid string) error {
	w.removed = append(w.removed, sid)
	return nil
}

func (w *accountWorld) agent() *AccountAgent {
	return NewAccountAgent(AccountDeps{
		Fetch: func(context.Context) (*hub.AccountAction, error) {
			w.fetches++
			return w.action, w.fetchErr
		},
		Report: func(_ context.Context, id string, r []hub.AccountResult) error {
			w.reports = append(w.reports, id)
			w.results = r
			return w.reportErr
		},
		Open: func() (*accounts.Journal, error) {
			w.opens++
			if w.openErr != nil {
				return nil, w.openErr
			}
			return accounts.NewJournal(w.journal, func(raw []byte) error { w.journal = slices.Clone(raw); return nil })
		},
		System: w,
		Worker: w.worker,
		Log:    w.logs.log,
	})
}

// step agent Step'i; amal worker'ga berilgan bo'lsa u tugagach Step yana chaqiriladi (natija yuboriladi).
func (w *accountWorld) step(a *AccountAgent, now time.Duration, consoleSID string) bool {
	executed := a.Step(context.Background(), now, consoleSID)
	if a.running {
		w.worker.settle()
		executed = a.Step(context.Background(), now, consoleSID)
	}
	return executed
}

func id(s string) *string { return &s }

func TestAccountActionIsExecutedAndReported(t *testing.T) {
	w := newAccountWorld()
	a := w.agent()
	// Ishorasiz hub so'ralmaydi.
	if w.step(a, 0, sidA) || w.fetches != 0 {
		t.Fatalf("fetches = %d", w.fetches)
	}
	a.Hint(id("a1"))
	if !w.step(a, time.Second, sidA) {
		t.Fatal("amal bajarilmadi")
	}
	exp := []hub.AccountResult{{Account: "student", Outcome: hub.OutcomeDone, Code: "relogon_required"}}
	if !slices.Equal(w.results, exp) || !slices.Equal(w.removed, []string{sidA}) || len(w.reports) != 1 {
		t.Fatalf("results=%+v removed=%v reports=%v", w.results, w.removed, w.reports)
	}
}

func TestRedeliveredActionIsNotRepeated(t *testing.T) {
	w := newAccountWorld()
	w.reportErr = errors.New("tarmoq")
	a := w.agent()
	a.Hint(id("a1"))
	if !w.step(a, 0, "") {
		t.Fatal("amal bajarilmadi")
	}
	first := w.results
	a.Hint(id("a1"))
	if w.step(a, time.Second, "") || len(w.reports) != 1 {
		t.Fatalf("30 s dan oldin qayta yuborildi: %v", w.reports)
	}
	// Qayta ishga tushish: jurnaldan o'qiladi, ishorasiz ham yuboriladi, bajarilmaydi.
	a = w.agent()
	w.reportErr = nil
	a.Hint(id("a1"))
	if w.step(a, AccountRetry, "") {
		t.Fatal("qayta bajarildi")
	}
	if len(w.removed) != 1 || w.fetches != 1 || len(w.reports) != 2 || !slices.Equal(w.results, first) {
		t.Fatalf("removed=%v fetches=%d reports=%v results=%+v", w.removed, w.fetches, w.reports, w.results)
	}
	w.step(a, 3*AccountRetry, "")
	if len(w.reports) != 2 {
		t.Fatalf("qabul qilingan natija qayta yuborildi: %v", w.reports)
	}
}

func TestFailedReportIsRetriedAfterDelay(t *testing.T) {
	w := newAccountWorld()
	w.reportErr = &hub.StatusError{Status: http.StatusInternalServerError}
	a := w.agent()
	a.Hint(id("a1"))
	w.step(a, 0, "")
	a.Hint(nil) // hub'da muddati tugagan bo'lsa ham natija yetkaziladi
	w.step(a, AccountRetry-time.Second, "")
	w.step(a, AccountRetry, "")
	if len(w.reports) != 2 {
		t.Fatalf("reports = %v", w.reports)
	}
}

func TestRejectedReportStops(t *testing.T) {
	w := newAccountWorld()
	w.reportErr = &hub.StatusError{Status: http.StatusForbidden, Code: "scope_denied"}
	a := w.agent()
	a.Hint(id("a1"))
	w.step(a, 0, "")
	w.step(a, 2*AccountRetry, "")
	a = w.agent()
	a.Hint(id("a1"))
	w.step(a, 4*AccountRetry, "")
	if len(w.reports) != 1 || len(w.removed) != 1 || w.fetches != 1 || w.logs.count("rad etdi") != 1 {
		t.Fatalf("reports=%v removed=%v fetches=%d", w.reports, w.removed, w.fetches)
	}
}

// Rad etilmagan, lekin vaqtinchalik 4xx (soat, tezlik cheklovi) natijani tashlamaydi.
func TestTransientStatusIsNotRejection(t *testing.T) {
	for _, status := range []int{401, 408, 429, 503} {
		if rejected(&hub.StatusError{Status: status}) {
			t.Fatalf("%d rad etish deb olindi", status)
		}
	}
	if rejected(errors.New("tarmoq")) || !rejected(&hub.StatusError{Status: 400}) {
		t.Fatal("rejected noto'g'ri")
	}
}

func TestAccountFetchAndJournalErrorsExecuteNothing(t *testing.T) {
	w := newAccountWorld()
	w.openErr = errors.New("jurnal buzuq")
	a := w.agent()
	a.Hint(id("a1"))
	w.step(a, 0, "")
	w.step(a, time.Second, "")
	if w.opens != 1 || w.fetches != 0 {
		t.Fatalf("opens=%d fetches=%d", w.opens, w.fetches)
	}
	w.openErr, w.fetchErr = nil, errors.New("tarmoq")
	w.step(a, AccountRetry, "")
	w.step(a, AccountRetry+time.Second, "")
	if w.fetches != 1 || len(w.removed) != 0 {
		t.Fatalf("fetches=%d removed=%v", w.fetches, w.removed)
	}
	w.fetchErr = nil
	if !w.step(a, 2*AccountRetry, "") {
		t.Fatal("qayta urinishda bajarilmadi")
	}
}

func TestServiceRunsAccountActionAndRefreshesInventory(t *testing.T) {
	w := newAccountWorld()
	dir := &fakeDir{}
	collected := 0
	h := newHarnessWith(t, func(h *harness) {
		w.worker = h.svc.d.Worker
		h.svc.d.Accounts = w.agent()
		h.svc.d.DataDir = dir
		h.svc.d.Inventory = func(Session, bool) (*hub.Inventory, error) { collected++; return &hub.Inventory{}, nil }
		h.hub.state.AccountAction = id("a1")
	})
	h.steps(2)
	if w.opens != 0 || len(w.removed) != 0 {
		t.Fatal("tekshirilmagan katalog bilan hisob amali bajarildi")
	}
	before := collected
	dir.ok = true
	// Amal worker'da bajariladi, keyingi Step natijani yuboradi va inventarni so'raydi, undan keyingisi qo'llaydi.
	h.steps(3)
	if !slices.Equal(w.removed, []string{sidA}) || collected != before+1 {
		t.Fatalf("removed=%v inventar=%d (oldin %d)", w.removed, collected, before)
	}
	// Jurnaldagi o'tkazilgan hisob inventarda: qayta o'rnatilgan helper'da ham qaytarish taklif qilinadi.
	if inv := h.lastReport().Inventory; inv == nil || !slices.Equal(inv.Demoted, []string{"student"}) {
		t.Fatalf("inventar = %+v", inv)
	}
	if w.results[0].Code != "relogon_required" {
		t.Fatalf("results = %+v", w.results)
	}
}

type fakeDir struct{ ok bool }

func (d *fakeDir) Verified() bool { return d.ok }
