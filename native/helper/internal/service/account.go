package service

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/accounts"
	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// AccountRetry jurnal, amalni olish yoki natijani yuborish xatosidan keyingi qayta urinish.
const AccountRetry = 30 * time.Second

// AccountDeps — hisob agenti portlari.
type AccountDeps struct {
	Fetch  func(ctx context.Context) (*hub.AccountAction, error)
	Report func(ctx context.Context, id string, r []hub.AccountResult) error
	Open   func() (*accounts.Journal, error)
	System accounts.System
	Log    func(format string, args ...any)
}

// AccountAgent P2h hisob amallari: lock-state ishorasi bo'yicha amalni oladi, bir marta bajaradi va natijani hub
// qabul qilguncha (yoki rad etguncha) yuboradi. Jurnal helper katalogida: Step faqat katalog tekshirilgach.
type AccountAgent struct {
	d       AccountDeps
	journal *accounts.Journal
	want    string
	// eng erta keyingi urinishlar (uptime).
	openAt, fetchAt, reportAt time.Duration
}

func NewAccountAgent(d AccountDeps) *AccountAgent {
	if d.Log == nil {
		d.Log = func(string, ...any) {}
	}
	return &AccountAgent{d: d}
}

// Hint lock-state'dagi kutilayotgan amal ID'si (nil — yo'q).
func (a *AccountAgent) Hint(id *string) {
	want := ""
	if id != nil {
		want = *id
	}
	if want != a.want {
		a.want, a.fetchAt = want, 0
	}
}

// Step har xizmat Step'ida. executed — shu chaqiruvda amal bajarildi (inventar eskirdi).
func (a *AccountAgent) Step(ctx context.Context, now time.Duration, consoleSID string) (executed bool) {
	if a.journal == nil {
		if now < a.openAt {
			return false
		}
		j, err := a.d.Open()
		if err != nil {
			a.openAt = now + AccountRetry
			a.d.Log("hisob amallari to'xtatildi: %v", err)
			return false
		}
		j.Log = a.d.Log
		a.journal = j
	}
	a.report(ctx, now)
	if a.want == "" || a.journal.Done(a.want) || now < a.fetchAt {
		return false
	}
	action, err := a.d.Fetch(ctx)
	// Amal olinmasa ham, ishora eskirgan bo'lsa ham hub har soniyada so'ralmaydi.
	a.fetchAt = now + AccountRetry
	if err != nil {
		a.d.Log("hisob amali olinmadi: %v", err)
		return false
	}
	if action == nil || a.journal.Done(action.ID) {
		return false
	}
	results := accounts.Execute(a.d.System, a.journal, *action, consoleSID)
	a.d.Log("hisob amali %s (%s) bajarildi: %+v", action.ID, action.Type, results)
	a.fetchAt, a.reportAt = 0, 0
	a.report(ctx, now)
	return true
}

func (a *AccountAgent) report(ctx context.Context, now time.Duration) {
	if now < a.reportAt {
		return
	}
	for _, p := range a.journal.Unreported() {
		if err := a.d.Report(ctx, p.ID, p.Results); err != nil {
			if !rejected(err) {
				a.reportAt = now + AccountRetry
				a.d.Log("hisob amali %s natijasi yuborilmadi: %v", p.ID, err)
				return
			}
			a.d.Log("hub hisob amali %s natijasini rad etdi, qayta yuborilmaydi: %v", p.ID, err)
		}
		if err := a.journal.MarkReported(p.ID); err != nil {
			a.d.Log("%v", err)
		}
	}
}

// rejected hub so'rovning o'zini rad etdi: qayta yuborish natijani o'zgartirmaydi. 401 (soat yoki kalit), 408 va
// 429 vaqtinchalik.
func rejected(err error) bool {
	var s *hub.StatusError
	if !errors.As(err, &s) {
		return false
	}
	switch s.Status {
	case http.StatusUnauthorized, http.StatusRequestTimeout, http.StatusTooManyRequests:
		return false
	}
	return s.Status >= 400 && s.Status < 500
}
