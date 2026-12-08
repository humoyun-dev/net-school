package service

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/accounts"
	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
	"github.com/humoyun-dev/net-school/native/helper/internal/osrules"
)

// blockingSystem javob bermayotgan domen kontrollerini kutayotgan Windows: har chaqiruv gate yopilguncha turadi.
// Hisoblar accountWorld'dan (student konsolda, teacher ham admin).
type blockingSystem struct {
	*accountWorld
	gate    chan struct{}
	entered chan string
}

func newBlockingSystem(w *accountWorld) *blockingSystem {
	return &blockingSystem{accountWorld: w, gate: make(chan struct{}), entered: make(chan string, 16)}
}

func (b *blockingSystem) wait(call string) {
	b.entered <- call
	<-b.gate
}

func (b *blockingSystem) Admins() ([]hub.AdminMember, error) {
	b.wait("Admins")
	return b.accountWorld.Admins()
}

func (b *blockingSystem) Console(uint32) (hub.ConsoleUser, error) {
	b.wait("Console")
	return hub.ConsoleUser{SID: sidA, Name: "student"}, nil
}

func (b *blockingSystem) Host() (bool, string, int, error) { return false, "Pro", 19045, nil }

// stepWhileBlocked Step'ni xizmat tsikli kabi alohida goroutine'da n marta chaqiradi: System bloklangan bo'lsa
// ham tugashi kerak.
func (h *harness) stepWhileBlocked(n int) {
	h.t.Helper()
	done := make(chan struct{})
	go func() {
		defer close(done)
		for range n {
			h.svc.Step(h.ctx)
			h.clock.t += time.Second
		}
	}()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		h.t.Fatal("Step bloklandi: DC kutilayotganda lock-state so'ralmadi va Lock.Tick ishlamadi")
	}
}

// DC kutayotgan chaqiruv paytida ham lock-state so'raladi, Lock.Tick ishlaydi va dars bloki yoqiladi.
func TestLockKeepsWorkingWhileSystemBlocks(t *testing.T) {
	for name, setup := range map[string]func(h *harness, sys *blockingSystem){
		"inventar": func(h *harness, sys *blockingSystem) {
			h.svc.d.Inventory = func(s Session, has bool) (*hub.Inventory, error) {
				return accounts.Collect(sys, s.ID, has)
			}
		},
		"konsol tekshiruvi": func(h *harness, sys *blockingSystem) {
			w := &policyWorld{raw: rawPolicy(1, false, "")}
			a := w.agent()
			a.d.OS = osPort(osrules.NewEngine(osrules.Deps{}), sys.Console, h.svc.d.Worker, func(string, ...any) {})
			h.svc.d.Baseline = a
		},
		"hisob amali": func(h *harness, sys *blockingSystem) {
			sys.accountWorld.worker = h.svc.d.Worker
			h.svc.d.Accounts = sys.accountWorld.agentWith(sys)
			h.hub.state.AccountAction = id("a1")
		},
	} {
		t.Run(name, func(t *testing.T) {
			var sys *blockingSystem
			h := newHarnessWith(t, func(h *harness) {
				sys = newBlockingSystem(newAccountWorld())
				setup(h, sys)
			})
			defer close(sys.gate)
			h.stepWhileBlocked(1)
			select {
			case <-sys.entered:
			case <-time.After(5 * time.Second):
				t.Fatal("System chaqirilmadi")
			}
			polls, ticks := h.hub.polls, h.lock.ticks
			h.hub.lock(120)
			h.stepWhileBlocked(int(HubPollInterval/time.Second) + 1)
			if h.hub.polls <= polls || h.lock.ticks < ticks+int(HubPollInterval/time.Second)+1 || !h.guard.locked {
				t.Fatalf("polls %d -> %d, ticks %d -> %d, guard=%v", polls, h.hub.polls, ticks, h.lock.ticks, h.guard.locked)
			}
		})
	}
}

// agentWith hisob agenti boshqa System bilan (masalan bloklanadigani).
func (w *accountWorld) agentWith(sys accounts.System) *AccountAgent {
	a := w.agent()
	a.d.System = sys
	return a
}

// wait (test) berilgan ish tugaguncha kutadi; natijasi keyingi Poll'da qo'llanadi.
func (w *Worker) wait() {
	if w.busy {
		f := <-w.results
		w.results <- f
	}
}

// settle (test) berilgan ish tugaguncha kutadi va natijasini darhol qo'llaydi.
func (w *Worker) settle() {
	if w.busy {
		f := <-w.results
		w.busy = false
		f()
	}
}

// Amal bajarilayotganda ikkinchisi olinmaydi va natija yuborilmaydi; Stop amal tugashini (jurnal yozilishini)
// kutadi.
func TestAccountActionRunsOnWorkerAndStopWaitsForIt(t *testing.T) {
	w := newAccountWorld()
	sys := newBlockingSystem(w)
	h := newHarnessWith(t, func(h *harness) {
		w.worker = h.svc.d.Worker
		h.svc.d.Accounts = w.agentWith(sys)
		h.hub.state.AccountAction = id("a1")
	})
	h.stepWhileBlocked(1)
	<-sys.entered
	// Hub boshqa amalni ko'rsatsa ham, birinchisi tugaguncha olinmaydi.
	h.hub.state.AccountAction = id("a2")
	h.stepWhileBlocked(int(2 * AccountRetry / time.Second))
	if w.fetches != 1 || len(w.reports) != 0 {
		t.Fatalf("fetches=%d reports=%v", w.fetches, w.reports)
	}
	go func() {
		time.Sleep(50 * time.Millisecond)
		close(sys.gate)
	}()
	h.svc.Stop()
	// Stop qaytgach amal jurnalga tushgan (worker goroutine'i tugagan, poyga yo'q).
	if !slices.Equal(w.removed, []string{sidA}) || !strings.Contains(string(w.journal), `"id":"a1"`) {
		t.Fatalf("removed=%v journal=%s", w.removed, w.journal)
	}
}

func TestWorkerIsSingleFlightAndStopIsBounded(t *testing.T) {
	w := NewWorker()
	gate := make(chan struct{})
	done := false
	if !w.Go(func() func() { <-gate; return func() { done = true } }) {
		t.Fatal("bo'sh worker ishni olmadi")
	}
	if w.Go(func() func() { return func() {} }) {
		t.Fatal("band worker ikkinchi ishni oldi")
	}
	w.Poll()
	if done || !w.Busy() {
		t.Fatal("tugamagan ishning natijasi qo'llandi")
	}
	start := time.Now()
	if w.Stop(20 * time.Millisecond) {
		t.Fatal("tugamagan ish bilan Stop true qaytardi")
	}
	if time.Since(start) > time.Second {
		t.Fatal("Stop chegaralanmagan")
	}
	close(gate)
}

// ActiveConsole hech qachon muvaffaqiyatli bo'lmagan: OS qoidalari detect_failed, "hech kim kirmagan" degan inventar
// (consoleUser: null) yuborilmaydi.
func TestUnknownSessionIsNotReportedAsNobody(t *testing.T) {
	collected := 0
	w := &policyWorld{raw: rawPolicy(1, false, "")}
	h := newHarnessWith(t, func(h *harness) {
		h.sessions.err = errors.New("WTS yiqildi")
		h.svc.d.Inventory = func(Session, bool) (*hub.Inventory, error) { collected++; return &hub.Inventory{}, nil }
		a := w.agent()
		a.d.OS = osPort(osrules.NewEngine(osrules.Deps{}), func(uint32) (hub.ConsoleUser, error) {
			return hub.ConsoleUser{SID: sidA}, nil
		}, h.svc.d.Worker, func(string, ...any) {})
		a.Hint(&hub.Revision{Org: 1}, nil)
		h.svc.d.Baseline = a
	})
	h.steps(3)
	got := w.receipts[len(w.receipts)-1].Rules["os.standardUser"]
	if got != (hub.RuleResult{State: hub.RuleFailed, Code: "detect_failed"}) || collected != 0 || h.lastReport().Inventory != nil {
		t.Fatalf("standardUser=%+v inventar=%d status=%+v", got, collected, h.lastReport())
	}
	h.sessions.err = nil
	h.svc.NotifySessionChange()
	h.steps(3)
	got = w.receipts[len(w.receipts)-1].Rules["os.standardUser"]
	if got.State != hub.RuleApplied || collected != 1 || h.lastReport().Inventory == nil {
		t.Fatalf("standardUser=%+v inventar=%d", got, collected)
	}
}
