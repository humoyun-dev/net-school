package service

import (
	"context"
	"errors"
	"maps"
	"reflect"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
	"github.com/humoyun-dev/net-school/native/helper/internal/osrules"
)

// P2c: bazaviy siyosat agenti. Siyosatni Companion'dan emas, hub'dan o'z kaliti bilan oladi, helper katalogida
// keshlaydi (oflayn ham amalda), brauzer siyosatlarini va OS cheklovlarini (P2h) qo'llaydi va
// PolicyDriftInterval'da drift'ni tuzatadi.
const (
	// PolicyDriftInterval qo'llangan qiymatlarni qayta tekshirish (o'quvchi/admin registrni o'zgartirgan bo'lsa).
	PolicyDriftInterval = 60 * time.Second
	// PolicyRefreshInterval ishorasiz ham to'liq siyosatni qayta olish.
	PolicyRefreshInterval = 300 * time.Second
	// PolicyFetchRetry olish xatosidan keyingi qayta urinish.
	PolicyFetchRetry = 30 * time.Second
	// PolicyReceiptRefresh o'zgarmagan receipt'ni qayta yuborish (hub "tirik" ekanini ko'rsin).
	PolicyReceiptRefresh = 300 * time.Second
)

// PolicyDeps — agent portlari (Windows'da hub mijozi, DirGate'li fayl, registr; testda soxta).
type PolicyDeps struct {
	Fetch     func(ctx context.Context) ([]byte, error)
	Report    func(ctx context.Context, r hub.Receipt) error
	LoadCache func() ([]byte, error)
	SaveCache func([]byte) error
	// Apply rejani qo'llaydi va o'zgargan qoidalarni qaytaradi.
	Apply     func(p hub.BaselinePolicy) ([]string, error)
	Unmanaged func(session uint32) ([]string, error)
	// OS `os.*` qoidalarini qo'llaydi: yoqilganlarining natijasi, qayta yozilgan kalitlar, konsol foydalanuvchisi
	// tekshirilgani (false — aniqlash xatosi, foydalanuvchi hive'iga tegilmagan) va ready (false — tekshiruv hali
	// worker'da, hech narsa qo'llanmagan: keyingi Step'da qayta chaqiriladi). known false — faol sessiya hali bir
	// marta ham aniqlanmagan; suspended — dastur taqiqi istisnosi amalda.
	OS func(r hub.OSRules, s Session, hasSession, known, suspended bool) (rules map[string]hub.RuleResult, repaired []string, verified, ready bool)
	// OSPending OS qoidalari tayyor emas, chunki dastur taqiqi natijasi fonda tekshirilmoqda (konsol tekshiruvi emas):
	// brauzer siyosati kutmasdan qo'llanadi, receipt esa natija kelguncha yuborilmaydi. nil — hech qachon.
	OSPending func() bool
	Log       func(format string, args ...any)
}

// unknownSID PolicyAgent.osSID'da: faol sessiya hali aniqlanmagan (haqiqiy SID ham, "" — hech kim — ham emas).
const unknownSID = "?"

// osPort osrules.Engine'ni PolicyDeps.OS'ga ulaydi. Konsol foydalanuvchisi (console — DC'ni kutishi mumkin) worker'da
// aniqlanadi; natija kelguncha ready false. Aniqlanmasa yoki sessiya noma'lum bo'lsa `detect_failed`. Holat (gen,
// got) faqat Step goroutine'ida: finish ham u yerda bajariladi.
func osPort(e *osrules.Engine, console func(sessionID uint32) (hub.ConsoleUser, error), w *Worker,
	log func(string, ...any)) func(hub.OSRules, Session, bool, bool, bool) (map[string]hub.RuleResult, []string, bool, bool) {
	type result struct {
		s   Session
		u   hub.ConsoleUser
		err error
	}
	// gen oshsa worker'dagi eski so'rov natijasi tashlanadi; got — so'nggi so'rov natijasi, bir marta ishlatiladi.
	var gen int
	var got *result
	return func(r hub.OSRules, s Session, hasSession, known, suspended bool) (map[string]hub.RuleResult, []string, bool, bool) {
		if !known || !hasSession {
			gen, got = gen+1, nil
			if !known {
				rules, repaired := e.DetectFailed("", r, suspended)
				return rules, repaired, false, !e.Pending()
			}
			rules, repaired := e.Apply(r, nil, suspended)
			return rules, repaired, true, !e.Pending()
		}
		if got == nil || got.s != s {
			e.ClearPending()
			my := gen + 1
			if w.Go(func() func() {
				u, err := console(s.ID)
				return func() {
					if my == gen {
						got = &result{s, u, err}
					}
				}
			}) {
				gen, got = my, nil
			}
			return nil, nil, false, false
		}
		res := *got
		got = nil
		// hold: dastur taqiqi natijasi hali tekshirilmoqda — konsol natijasini saqlab, keyingi Step'da qayta urinamiz.
		hold := func(e *osrules.Engine, res *result) bool {
			if !e.Pending() {
				return true
			}
			got = res
			return false
		}
		if res.err != nil {
			log("konsol foydalanuvchisi aniqlanmadi: %v", res.err)
			rules, repaired := e.DetectFailed(s.UserSID, r, suspended)
			return rules, repaired, false, hold(e, &res)
		}
		rules, repaired := e.Apply(r, &res.u, suspended)
		return rules, repaired, true, hold(e, &res)
	}
}

type PolicyAgent struct {
	d PolicyDeps

	loaded    bool
	current   *hub.BaselinePolicy
	want      *hub.Revision
	needFetch bool

	// retryAt — xatodan keyingi eng erta urinish; refreshAt — ishorasiz davriy qayta olish.
	retryAt, refreshAt, nextApply, nextReport time.Duration
	appliedHash                               string
	pendingBrowserAt                          time.Duration
	lastApply                                 []string
	applyErr                                  error
	repaired                                  []string
	lastSent                                  *hub.Receipt
	// oxirgi OS qo'llash: natijasi, qaysi siyosat va qaysi konsol foydalanuvchisi ("" — hech kim) uchun.
	osRules       map[string]hub.RuleResult
	osHash, osSID string
	// osVerified shu siyosat va foydalanuvchi kamida bir marta tekshirib qo'llangan.
	osVerified bool
	// osSuspended oxirgi OS qo'llash istisno bilan bo'lgan.
	osSuspended bool
	// suspension — hub jonli javobda bergan istisno ID'si ("" — yo'q), suspendUntil — uning tugashi (uptime).
	suspension   string
	suspendUntil time.Duration
	// lesson — hub jonli javobda bergan faol dars (nil — yo'q), lessonUntil — lease tugashi (uptime). Kesh
	// restartdan keyin tiklanmaydi: dars hub qayta tasdiqlaguncha yo'q.
	lesson       *hub.LessonPolicy
	lessonUntil  time.Duration
	lessonSentAt time.Duration
	lessonSent   *hub.Receipt
	// hinted — oxirgi lock-state dars ishorasi; badLesson — hub bergan, ammo yaroqsiz bo'lgani uchun tashlangan dars
	// (shu ishora qayta olishni takrorlamaydi); badLogged — yaroqsiz dars logga yozilgan.
	hinted, badLesson *hub.LessonRevision
	badLogged         bool
}

func NewPolicyAgent(d PolicyDeps) *PolicyAgent {
	if d.Log == nil {
		d.Log = func(string, ...any) {}
	}
	return &PolicyAgent{d: d}
}

// Hint lock-state'dagi revision va faol istisno ID'si. Revision farq qilsa yoki istisno yangi bo'lsa keyingi Step
// to'liq siyosatni oladi; istisno nil bo'lsa u darhol bekor (siyosat kutilmaydi). Muddati o'tgan istisno ID'si
// saqlanadi: hub'dagi eski ishora uni qayta olib tiriltirmaydi.
func (a *PolicyAgent) Hint(rev *hub.Revision, suspension *string) {
	if suspension == nil {
		a.suspension = ""
	} else if *suspension != a.suspension {
		a.needFetch = true
	}
	if rev == nil {
		return
	}
	a.want = rev
	if a.current == nil || a.current.Revision != *rev {
		a.needFetch = true
	}
}

// HintLesson lock-state'dagi faol dars ishorasi (nil — dars yo'q). Bir xil dars: lease leaseSeconds'ga uzayadi;
// nil: dars qoidalari darhol olib tashlanadi; boshqa yoki hali olinmagan dars: keyingi Step to'liq siyosatni oladi.
func (a *PolicyAgent) HintLesson(now time.Duration, l *hub.LessonRevision) {
	a.hinted = l
	switch {
	case l == nil:
		a.dropLesson(now)
	case a.lesson != nil && a.lesson.LessonID == l.LessonID && a.lesson.Version == l.Version:
		a.lessonUntil = now + time.Duration(a.lesson.LeaseSeconds)*time.Second
	case a.badLesson != nil && *a.badLesson == *l:
	default:
		a.needFetch = true
	}
}

func sameLesson(a, b *hub.LessonPolicy) bool {
	return a == nil && b == nil || a != nil && b != nil && a.LessonID == b.LessonID && a.Version == b.Version && a.Hash == b.Hash
}

func (a *PolicyAgent) dropLesson(now time.Duration) {
	if a.lesson != nil {
		a.lesson = nil
		a.nextApply = now
		a.pendingBrowserAt = 0 // OS tekshiruvi kutilayotganda ham dars tugashi darhol qo'llanadi
	}
}

// effective brauzerga beriladigan siyosat: bazaviy + (lease'i tugamagan) dars.
func (a *PolicyAgent) effective() hub.BaselinePolicy {
	p := *a.current
	p.Lesson = a.lesson
	return p
}

// applyKey qo'llangan siyosat: dars boshlanishi/tugashi drift deb hisoblanmasin.
func (a *PolicyAgent) applyKey() string {
	if a.lesson == nil {
		return a.current.Hash
	}
	return a.current.Hash + "/" + a.lesson.Hash
}

// Step har xizmat Step'ida. known false — faol sessiya hali aniqlanmagan: OS qoidalari `detect_failed`.
func (a *PolicyAgent) Step(ctx context.Context, now time.Duration, s Session, hasSession, known bool) {
	if !a.loaded {
		a.loaded = true
		if raw, err := a.d.LoadCache(); err == nil && len(raw) > 0 {
			if p, err := hub.ParseBaselinePolicy(raw); err == nil {
				p.Lesson = nil
				a.current = &p
				a.nextApply = 0
			}
		}
		if a.current == nil {
			a.needFetch = true
		}
	}
	if now >= a.retryAt && (a.needFetch || now >= a.refreshAt) {
		a.fetch(ctx, now)
	}
	if a.current == nil {
		return
	}
	if a.lesson != nil && now >= a.lessonUntil {
		a.dropLesson(now)
	}
	sid := ""
	switch {
	case !known:
		sid = unknownSID
	case hasSession:
		sid = s.UserSID
	}
	suspended := a.suspension != "" && now < a.suspendUntil
	// Konsol foydalanuvchisi almashdi yoki istisno boshlandi/tugadi: os.* natijasi eskirgan, drift oralig'i
	// kutilmaydi.
	if sid != a.osSID || suspended != a.osSuspended {
		a.nextApply = now
	}
	if now >= a.nextApply {
		a.apply(now, s, hasSession, known, sid, suspended)
	}
	// Qo'llash navbati keldi-yu konsol tekshiruvi hali worker'da (yangi foydalanuvchi yoki yangi revision):
	// qo'llanmagan siyosat yoki boshqa foydalanuvchining natijasi `applied` deb yuborilmaydi.
	if now >= a.nextApply {
		return
	}
	a.report(ctx, now, s, hasSession)
	a.reportLesson(ctx, now)
}

// apply brauzer siyosatini va os.* qoidalarini qo'llaydi. Konsol tekshiruvi worker'da bo'lsa hech narsa
// qilinmaydi (nextApply surilmaydi: keyingi Step'da qayta).
func (a *PolicyAgent) apply(now time.Duration, s Session, hasSession, known bool, sid string, suspended bool) {
	osRules, osChanged, verified, ready := a.d.OS(a.current.OS, s, hasSession, known, suspended)
	if !ready {
		if a.d.OSPending != nil && a.d.OSPending() {
			a.applyBrowserWhilePending(now)
		}
		return
	}
	a.pendingBrowserAt = 0
	a.nextApply = now + PolicyDriftInterval
	changed, err := a.d.Apply(a.effective())
	a.applyErr = err
	if err != nil && !errors.Is(err, ErrUnsupported) {
		a.d.Log("brauzer siyosati qo'llanmadi: %v", err)
	}
	var repaired []string
	if err == nil && a.appliedHash == a.applyKey() {
		repaired = changed
	}
	if err == nil {
		a.appliedHash = a.applyKey()
	}
	// Yangi siyosat yoki foydalanuvchidagi birinchi yozuv drift emas, aniqlash xatolaridan keyingisi ham.
	same := a.osHash == a.current.Hash && a.osSID == sid
	if same && (a.osVerified || !verified) {
		repaired = append(repaired, osChanged...)
	}
	a.osVerified = verified || same && a.osVerified
	a.osRules, a.osHash, a.osSID, a.osSuspended = osRules, a.current.Hash, sid, suspended
	if len(repaired) > 0 {
		a.repaired = repaired
		a.d.Log("siyosat drift'i tuzatildi: %v", repaired)
	}
}

// applyBrowserWhilePending AppLocker natijasi kutilayotganda brauzer siyosatini kutmay qo'llaydi (MDM chaqiruvlari
// daqiqalarga cho'zilishi mumkin): yangi siyosatda darhol, keyin drift oralig'ida. nextApply surilmaydi, receipt ketmaydi.
func (a *PolicyAgent) applyBrowserWhilePending(now time.Duration) {
	if now < a.pendingBrowserAt { // xato bo'lsa ham drift oralig'idan tez-tez urinilmaydi
		return
	}
	a.pendingBrowserAt = now + PolicyDriftInterval
	changed, err := a.d.Apply(a.effective())
	a.applyErr = err
	if err != nil {
		if !errors.Is(err, ErrUnsupported) {
			a.d.Log("brauzer siyosati qo'llanmadi: %v", err)
		}
		return
	}
	if a.appliedHash == a.applyKey() && len(changed) > 0 {
		a.repaired = append(a.repaired, changed...)
	}
	a.appliedHash = a.applyKey()
}

func (a *PolicyAgent) fetch(ctx context.Context, now time.Duration) {
	raw, err := a.d.Fetch(ctx)
	var p hub.BaselinePolicy
	if err == nil {
		p, err = hub.ParseBaselinePolicy(raw)
	}
	if err != nil {
		a.retryAt = now + PolicyFetchRetry
		a.d.Log("bazaviy siyosat olinmadi: %v", err)
		return
	}
	a.needFetch = false
	a.refreshAt = now + PolicyRefreshInterval
	// Istisno faqat jonli javobdan, so'rov boshlangan paytdan sanaladi (tarmoq kechikishi muddatni uzaytirmaydi):
	// keshdagisi restartdan keyin tiklanmaydi, hub qayta tasdiqlamaguncha taqiq amalda.
	a.suspension = ""
	if sus := p.Suspension; sus != nil {
		a.suspension, a.suspendUntil = sus.ID, now+time.Duration(sus.RemainingSeconds)*time.Second
	}
	if err := a.d.SaveCache(raw); err != nil {
		a.d.Log("bazaviy siyosat keshlanmadi: %v", err)
	}
	// Dars faqat jonli javobdan, so'rov boshlangan paytdan sanaladi; kesh nusxasi a.current'da dars olib yurmaydi.
	lesson := p.Lesson
	p.Lesson = nil
	if !sameLesson(a.lesson, lesson) {
		a.nextApply = now
		a.pendingBrowserAt = 0
	}
	a.badLesson = nil
	if p.LessonDropped {
		a.badLesson = a.hinted
		if !a.badLogged {
			a.badLogged = true
			a.d.Log("hub bergan dars qatlami yaroqsiz va tashlandi (bazaviy siyosat qo'llanadi)")
		}
	} else {
		a.badLogged = false
	}
	a.lesson = lesson
	if lesson != nil {
		a.lessonUntil = now + time.Duration(lesson.LeaseSeconds)*time.Second
	}
	if a.current == nil || a.current.Hash != p.Hash || a.current.Revision != p.Revision {
		a.nextApply = now
		if a.current == nil || a.current.Hash != p.Hash {
			a.pendingBrowserAt = 0 // yangi siyosat kutilayotgan paytda ham darhol qo'llanadi
		}
		if p.DroppedApps > 0 {
			a.d.Log("ruxsat etilgan dasturlardan %d tasi yaroqsiz va tashlandi", p.DroppedApps)
		}
	}
	a.current = &p
}

// browserResult brauzer siyosatini qo'llash natijasi (yozish va qaytib o'qish browser.Apply'da).
func (a *PolicyAgent) browserResult() hub.RuleResult {
	if errors.Is(a.applyErr, ErrUnsupported) {
		return hub.RuleResult{State: hub.RuleUnsupported, Code: "unsupported_os"}
	}
	if a.applyErr != nil {
		return hub.RuleResult{State: hub.RuleFailed, Code: "apply_failed"}
	}
	return hub.RuleResult{State: hub.RuleApplied}
}

func (a *PolicyAgent) rules(s Session, hasSession bool) map[string]hub.RuleResult {
	p := a.current
	rules := map[string]hub.RuleResult{}
	unsupported := errors.Is(a.applyErr, ErrUnsupported)
	result := a.browserResult
	if p.Browser.Managed {
		managed := result()
		if managed.State == hub.RuleApplied && (p.Extensions.Chrome == "" || p.Extensions.Edge == "") {
			managed = hub.RuleResult{State: hub.RuleFailed, Code: "extension_unpublished"}
		}
		rules["browser.managed"] = managed
		only := hub.RuleResult{State: hub.RuleApplied}
		if unsupported || a.d.Unmanaged == nil {
			only = hub.RuleResult{State: hub.RuleUnsupported, Code: "unsupported_os"}
		} else if hasSession {
			names, err := a.d.Unmanaged(s.ID)
			switch {
			case err != nil:
				only = hub.RuleResult{State: hub.RuleFailed, Code: "detect_failed"}
			case len(names) > 0:
				only = hub.RuleResult{State: hub.RuleFailed, Code: "unmanaged_browser"}
			}
		}
		rules["browser.onlyManaged"] = only
	}
	if len(p.Web.Blocked) > 0 {
		rules["web.blocked"] = result()
	}
	if p.Browser.Incognito == "disabled" {
		rules["browser.incognito"] = result()
	}
	if p.Browser.DevTools == "disabled" {
		rules["browser.devTools"] = result()
	}
	maps.Copy(rules, a.osRules)
	return rules
}

func (a *PolicyAgent) report(ctx context.Context, now time.Duration, s Session, hasSession bool) {
	r := hub.Receipt{Revision: a.current.Revision, Hash: a.current.Hash, Rules: a.rules(s, hasSession), Repaired: a.repaired}
	same := a.lastSent != nil && reflect.DeepEqual(a.lastSent.Rules, r.Rules) &&
		a.lastSent.Hash == r.Hash && a.lastSent.Revision == r.Revision
	if same && r.Repaired == nil && now < a.nextReport {
		return
	}
	if err := a.d.Report(ctx, r); err != nil {
		a.d.Log("siyosat receipt'i yuborilmadi: %v", err)
		return
	}
	a.lastSent = &r
	a.repaired = nil
	a.nextReport = now + PolicyReceiptRefresh
}

// reportLesson faol dars (veb rejimi `off` emas) natijasini yuboradi; dars tugagach receipt yuborilmaydi.
func (a *PolicyAgent) reportLesson(ctx context.Context, now time.Duration) {
	l := a.lesson
	if l == nil || l.Mode == "off" {
		a.lessonSent = nil
		return
	}
	r := hub.Receipt{Lesson: &hub.LessonRevision{LessonID: l.LessonID, Version: l.Version}, Hash: l.Hash,
		Rules: map[string]hub.RuleResult{"web.lesson": a.browserResult()}}
	if a.lessonSent != nil && reflect.DeepEqual(*a.lessonSent, r) && now < a.lessonSentAt {
		return
	}
	if err := a.d.Report(ctx, r); err != nil {
		a.d.Log("dars receipt'i yuborilmadi: %v", err)
		return
	}
	a.lessonSent = &r
	a.lessonSentAt = now + PolicyReceiptRefresh
}
