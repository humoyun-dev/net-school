package applocker

import (
	"slices"
	"sync"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// Async osrules.AppBlock: Block ishini (PowerShell va MDM bridge, har chaqiruv psTimeout'gacha) o'z goroutine'ida
// bajaradi. Engine'ni dars blokini ham yurituvchi Step goroutine'i chaqiradi; umumiy Worker ham emas — konsol
// foydalanuvchisi tekshiruvi PowerShell ortida kutmasin. Apply, Suspend va Restore darhol qaytadi: so'nggi tugagan
// ishning natijasi, ish esa fonda boshlanadi (ish paytida so'ralsa tugagach yana bir marta). Natija hali yo'q
// (birinchi qo'llash, ruxsat ro'yxati o'zgargandan, olib turish yoki qaytarishdan keyin) — `pending`: engine receipt
// yubormay kutadi (soxta `failed` ham, soxta `applied` ham emas); haqiqiy xato `failed/applocker_unavailable`.
type Async struct {
	b *Block

	mu      sync.Mutex
	want    op
	allowed []hub.AllowedApp // so'nggi so'ralgan ruxsat ro'yxati
	// pendingSince natija kutilayotgan uzluksiz davr boshlanishi (nol — kutilmayapti).
	pendingSince time.Time
	running      bool // fon goroutine'i Block ustida ishlayapti (bir vaqtda bitta)
	again        bool // ish paytida yana so'raldi
	// result va changed — want opApply bo'lgandan beri tugagan so'nggi Apply natijasi (changed bir marta beriladi);
	// err — want o'rnatilgandan beri tugagan so'nggi Suspend yoki Restore xatosi.
	result  *hub.RuleResult
	changed bool
	err     error
}

// pendingDeadline Async natijasi shuncha kutilsa `pending` o'rniga `failed/applocker_unavailable`.
const pendingDeadline = 5 * time.Minute

type op int

const (
	opApply op = iota + 1
	opSuspend
	opRestore
)

func NewAsync(b *Block) *Async { return &Async{b: b} }

func (a *Async) Apply(allowed []hub.AllowedApp) (hub.RuleResult, bool) {
	a.mu.Lock()
	defer a.mu.Unlock()
	// Ro'yxat o'zgargach eski natija rost emas: yangisi tekshirilguncha `applied` berilmaydi.
	if !slices.Equal(a.allowed, allowed) {
		a.allowed, a.result, a.changed, a.pendingSince = slices.Clone(allowed), nil, false, time.Time{}
	}
	a.request(opApply)
	if a.result == nil {
		// Cheksiz kutish yo'q: PowerShell/bridge osilib qolsa ham ~5 daqiqadan keyin rost `failed` beriladi (ish fonda
		// davom etadi va natijasi keyingi chaqiruvlarda ko'rinadi).
		now := a.b.now()
		if a.pendingSince.IsZero() {
			a.pendingSince = now
		}
		if now.Sub(a.pendingSince) >= pendingDeadline {
			return failed(codeUnavailable), false
		}
		return hub.RuleResult{State: hub.RulePending}, false
	}
	a.pendingSince = time.Time{}
	changed := a.changed
	a.changed = false
	return *a.result, changed
}

// Suspend fondagi olib tashlash xatosi keyingi chaqiruvlarda qaytadi (engine: apply_failed).
func (a *Async) Suspend() error { return a.requestErr(opSuspend) }

func (a *Async) Restore() error { return a.requestErr(opRestore) }

func (a *Async) requestErr(o op) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.request(o)
	return a.err
}

// request (mu ostida) amalni fonda boshlaydi. Amal almashsa oldingi natija bekor: masalan, olib turishdan keyin eski
// `applied` endi rost emas.
func (a *Async) request(o op) {
	if a.want != o {
		a.want, a.result, a.changed, a.err, a.pendingSince = o, nil, false, nil, time.Time{}
	}
	if a.running {
		a.again = true
		return
	}
	a.running = true
	go a.run()
}

func (a *Async) run() {
	a.mu.Lock()
	for {
		o, allowed := a.want, a.allowed
		a.again = false
		a.mu.Unlock()
		var res hub.RuleResult
		var changed bool
		var err error
		switch o {
		case opApply:
			res, changed = a.b.Apply(allowed)
		case opSuspend:
			err = a.b.Suspend()
		case opRestore:
			err = a.b.Restore()
		}
		a.mu.Lock()
		// Ish paytida boshqa amal so'ralgan bo'lsa bu natija eskirgan.
		if a.want == o && slices.Equal(allowed, a.allowed) {
			if o == opApply {
				a.result, a.changed = &res, a.changed || changed
			} else {
				a.err = err
			}
		}
		if !a.again {
			a.running = false
			a.mu.Unlock()
			return
		}
	}
}
