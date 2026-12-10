package applocker

import (
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// pending Async'da natija hali yo'q: engine receipt yubormay kutadi.
var pending = hub.RuleResult{State: hub.RulePending}

// gatedSystem birinchi Build'da entered'ni yopadi va gate yopilguncha kutadi: ish "yo'lda" turadi.
type gatedSystem struct {
	*fakeSystem
	gate, entered chan struct{}
	once          sync.Once
}

func (g *gatedSystem) Build() (int, error) {
	g.once.Do(func() { close(g.entered) })
	<-g.gate
	return g.fakeSystem.Build()
}

func gated(w *world) *gatedSystem {
	return &gatedSystem{fakeSystem: w.sys, gate: make(chan struct{}), entered: make(chan struct{})}
}

// newAsync sys ustidagi Async; test oxirida fon ishi tugashi kutiladi.
func newAsync(t *testing.T, w *world, sys System) *Async {
	t.Helper()
	a := NewAsync(New(sys, w.journal(), w.snapshot(), func() time.Time { return w.now }))
	t.Cleanup(func() { waitIdle(t, a) })
	return a
}

// waitIdle fon ishi (navbatdagisi bilan) tugashini kutadi; mu orqali uning yozganlari testga ko'rinadi.
func waitIdle(t *testing.T, a *Async) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(time.Millisecond) {
		a.mu.Lock()
		running := a.running
		a.mu.Unlock()
		if !running {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("fon ishi tugamadi")
		}
	}
}

func TestAsyncApplyReturnsWhileWorkInFlight(t *testing.T) {
	w := newWorld(t)
	g := gated(w)
	a := newAsync(t, w, g)
	// Birinchi qo'llash hali tekshirilmagan: applied emas.
	if got, changed := a.Apply(nil); got != pending || changed {
		t.Fatalf("%+v %v", got, changed)
	}
	<-g.entered
	for range 3 {
		if got, _ := a.Apply(nil); got != pending {
			t.Fatalf("ish yo'lda: %+v", got)
		}
	}
	if w.sys.calls != nil {
		t.Fatalf("ish yo'ldaligida System chaqirildi: %v", w.sys.calls)
	}
	close(g.gate)
	waitIdle(t, a)
	if got, changed := a.Apply(nil); got != applied || changed {
		t.Fatalf("%+v %v", got, changed)
	}
}

func TestAsyncResultAndDriftAppearOnLaterCall(t *testing.T) {
	w := newWorld(t)
	a := newAsync(t, w, w.sys)
	a.Apply(nil)
	waitIdle(t, a)
	if got, changed := a.Apply(nil); got != applied || changed {
		t.Fatalf("%+v %v", got, changed)
	}
	waitIdle(t, a)
	w.sys.inst = slices.DeleteFunc(w.sys.inst, func(in Instance) bool { return in.InstanceID == "EXE" })
	w.now = w.now.Add(6 * time.Minute)
	// Drift tuzatilishi fonda: hozircha oxirgi tekshirilgan holat.
	if got, changed := a.Apply(nil); got != applied || changed {
		t.Fatalf("%+v %v", got, changed)
	}
	waitIdle(t, a)
	if got, changed := a.Apply(nil); got != applied || !changed {
		t.Fatalf("drift keyingi chaqiruvda ko'rinmadi: %+v %v", got, changed)
	}
	waitIdle(t, a)
	if got, changed := a.Apply(nil); got != applied || changed {
		t.Fatalf("drift ikki marta berildi: %+v %v", got, changed)
	}
}

func TestAsyncSuspendRestoreDuringApplyDoNotRace(t *testing.T) {
	w := newWorld(t)
	g := gated(w)
	a := newAsync(t, w, g)
	a.Apply(nil)
	<-g.entered
	if err := a.Suspend(); err != nil || w.sys.calls != nil {
		t.Fatalf("%v %v", err, w.sys.calls)
	}
	close(g.gate)
	waitIdle(t, a)
	// Yo'ldagi Apply tugagach Suspend bajarildi; uning `applied`i olib turishdan keyin berilmaydi.
	if _, ok := w.sys.ours("EXE"); ok || !slices.Contains(w.sys.calls, "remove") {
		t.Fatalf("Suspend bajarilmadi: %v", w.sys.calls)
	}
	if got, _ := a.Apply(nil); got != pending {
		t.Fatalf("olib turishdan keyin eski natija: %+v", got)
	}
	waitIdle(t, a)
	if got, changed := a.Apply(nil); got != applied || changed {
		t.Fatalf("%+v %v", got, changed)
	}

	w = newWorld(t)
	g = gated(w)
	a = newAsync(t, w, g)
	a.Apply(nil)
	<-g.entered
	if err := a.Restore(); err != nil || w.sys.calls != nil {
		t.Fatalf("%v %v", err, w.sys.calls)
	}
	close(g.gate)
	waitIdle(t, a)
	if len(w.sys.inst) != 0 || exists(w.journal()) {
		t.Fatalf("Restore bajarilmadi: inst=%v calls=%v", w.sys.inst, w.sys.calls)
	}
}

func TestAsyncSuspendErrorSurfacesLater(t *testing.T) {
	w := newWorld(t)
	a := newAsync(t, w, w.sys)
	a.Apply(nil)
	waitIdle(t, a)
	w.sys.removeErr = errors.New("kirish rad etildi")
	if err := a.Suspend(); err != nil {
		t.Fatalf("birinchi chaqiruv kutmasligi kerak: %v", err)
	}
	waitIdle(t, a)
	if err := a.Suspend(); err == nil {
		t.Fatal("fon Suspend xatosi keyingi chaqiruvda ko'rinmadi")
	}
}

// Olib turishdan oldingi `applied` qaytishda berilmaydi: qoidalar qayta yozilib tekshirilguncha natija yo'q.
func TestAsyncNoStaleAppliedAfterSuspend(t *testing.T) {
	w := newWorld(t)
	a := newAsync(t, w, w.sys)
	a.Apply(nil)
	waitIdle(t, a)
	if got, _ := a.Apply(nil); got != applied {
		t.Fatalf("%+v", got)
	}
	waitIdle(t, a)
	if err := a.Suspend(); err != nil {
		t.Fatal(err)
	}
	waitIdle(t, a)
	if got, _ := a.Apply(nil); got != pending {
		t.Fatalf("olib turishdan oldingi natija berildi: %+v", got)
	}
}

// Ro'yxat o'zgargach eski `applied` ushlab turilmaydi: yangisi tekshirilguncha pending (receipt yo'q), keyin applied.
func TestAsyncAllowListChangeInvalidatesResult(t *testing.T) {
	w := newWorld(t)
	a := newAsync(t, w, w.sys)
	a.Apply(nil)
	waitIdle(t, a)
	if got, _ := a.Apply(nil); got != applied {
		t.Fatalf("%+v", got)
	}
	waitIdle(t, a)
	if got, changed := a.Apply(telegram); got != pending || changed {
		t.Fatalf("eski natija qoldi: %+v %v", got, changed)
	}
	waitIdle(t, a)
	if got, changed := a.Apply(telegram); got != applied || changed {
		t.Fatalf("%+v %v", got, changed)
	}
	if exe, _ := w.sys.ours("EXE"); !strings.Contains(exe.Policy, "TELEGRAM") {
		t.Fatalf("EXE: %s", exe.Policy)
	}
}

// Ish yo'lda turganda ro'yxat o'zgarsa: eski ro'yxat uchun tugagan natija yangisiga berilmaydi, ish yangi ro'yxat bilan
// qayta yuradi va oxirida yangi qoidalar yozilgan.
func TestAsyncAllowListChangeWhileRunInFlight(t *testing.T) {
	w := newWorld(t)
	g := gated(w)
	a := newAsync(t, w, g)
	a.Apply(nil)
	<-g.entered
	if got, _ := a.Apply(telegram); got != pending {
		t.Fatalf("ish yo'lda: %+v", got)
	}
	close(g.gate)
	waitIdle(t, a)
	if exe, ok := w.sys.ours("EXE"); !ok || !strings.Contains(exe.Policy, "TELEGRAM") {
		t.Fatalf("yangi ro'yxat yozilmadi: %+v", exe)
	}
	if got, changed := a.Apply(telegram); got != applied || changed {
		t.Fatalf("%+v %v", got, changed)
	}
	// Eski ro'yxatga qaytish ham yangi natija talab qiladi.
	if got, _ := a.Apply(nil); got != pending {
		t.Fatalf("eski natija qoldi: %+v", got)
	}
}

// Natija cheksiz kutilmaydi: ~5 daqiqadan keyin rost `failed`, fon ishi davom etadi va tugagach natija ko'rinadi.
func TestAsyncPendingDeadline(t *testing.T) {
	w := newWorld(t)
	g := gated(w)
	a := newAsync(t, w, g)
	if got, _ := a.Apply(nil); got != pending {
		t.Fatalf("%+v", got)
	}
	<-g.entered
	w.now = w.now.Add(pendingDeadline - time.Second)
	if got, _ := a.Apply(nil); got != pending {
		t.Fatalf("muddatdan oldin: %+v", got)
	}
	w.now = w.now.Add(time.Second)
	if got, changed := a.Apply(nil); got != unavailable || changed {
		t.Fatalf("muddat tugadi: %+v %v", got, changed)
	}
	close(g.gate)
	waitIdle(t, a)
	if got, _ := a.Apply(nil); got != applied {
		t.Fatalf("natija kelgach: %+v", got)
	}
	// Yangi kutish davri yangidan sanaladi.
	if got, _ := a.Apply(telegram); got != pending {
		t.Fatalf("yangi davr: %+v", got)
	}
}

// Kutish davri yangi so'rov (ro'yxat o'zgarishi, Suspend/Restore) bilan yangidan boshlanadi: eski davr yangi pending'ni
// darhol `failed` qilmaydi.
func TestAsyncPendingWindowResetsOnNewRequest(t *testing.T) {
	w := newWorld(t)
	a := newAsync(t, w, w.sys)
	a.Apply(nil) // pending, davr boshlandi
	waitIdle(t, a)
	w.now = w.now.Add(pendingDeadline + time.Minute)
	if got, _ := a.Apply(telegram); got != pending {
		t.Fatalf("ro'yxat o'zgargach: %+v", got)
	}
	waitIdle(t, a)
	a.Apply(telegram) // natijani oladi
	if err := a.Suspend(); err != nil {
		t.Fatal(err)
	}
	waitIdle(t, a)
	a.Apply(nil) // Suspend'dan keyin birinchi pending
	waitIdle(t, a)
	w.now = w.now.Add(pendingDeadline + time.Minute)
	if err := a.Restore(); err != nil {
		t.Fatal(err)
	}
	waitIdle(t, a)
	if got, _ := a.Apply(nil); got != pending {
		t.Fatalf("Restore'dan keyin: %+v", got)
	}
}
