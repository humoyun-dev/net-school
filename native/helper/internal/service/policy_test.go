package service

import (
	"context"
	"errors"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
	"github.com/humoyun-dev/net-school/native/helper/internal/osrules"
)

const h1 = "1111111111111111111111111111111111111111111111111111111111111111"

func rawPolicy(org int, managed bool, chrome string) []byte {
	ch := "null"
	if chrome != "" {
		ch = `"` + chrome + `"`
	}
	m := "false"
	if managed {
		m = "true"
	}
	return []byte(`{"baseline":{"revision":{"org":` + string(rune('0'+org)) + `,"site":0},"hash":"` + h1 + `",` +
		`"document":{"web":{"blocked":[]},"browser":{"managed":` + m + `,"incognito":"disabled","devTools":"allowed"},` +
		`"os":{"standardUser":true,"blockAppInstall":false,"lockWallpaper":false}}},` +
		`"extensions":{"chrome":` + ch + `,"edge":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"}}`)
}

type policyWorld struct {
	raw       []byte
	fetchErr  error
	fetches   int
	cache     []byte
	receipts  []hub.Receipt
	changed   []string
	applies   int
	unmanaged []string
	osCalls   []string // OS chaqirilgan sessiya SID'lari ("" — sessiya yo'q)
	osRepair  []string
	suspended []bool // har OS chaqiruvidagi istisno belgisi
	applyErr  error  // brauzer siyosatini qo'llash xatosi
}

func (w *policyWorld) agent() *PolicyAgent {
	return NewPolicyAgent(PolicyDeps{
		Fetch: func(context.Context) ([]byte, error) {
			w.fetches++
			return w.raw, w.fetchErr
		},
		Report: func(_ context.Context, r hub.Receipt) error {
			w.receipts = append(w.receipts, r)
			return nil
		},
		LoadCache: func() ([]byte, error) { return w.cache, nil },
		SaveCache: func(b []byte) error { w.cache = b; return nil },
		Apply: func(hub.BaselinePolicy) ([]string, error) {
			w.applies++
			c := w.changed
			w.changed = nil
			return c, w.applyErr
		},
		Unmanaged: func(uint32) ([]string, error) { return w.unmanaged, nil },
		OS: func(r hub.OSRules, s Session, hasSession, _, suspended bool) (map[string]hub.RuleResult, []string, bool, bool) {
			sid := ""
			if hasSession {
				sid = s.UserSID
			}
			w.osCalls = append(w.osCalls, sid)
			w.suspended = append(w.suspended, suspended)
			rules := map[string]hub.RuleResult{}
			if r.StandardUser {
				rules["os.standardUser"] = hub.RuleResult{State: hub.RuleApplied}
			}
			c := w.osRepair
			w.osRepair = nil
			return rules, c, true, true
		},
	})
}

const chromeID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

func TestPolicyAgentFetchesOnHintAndCaches(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, true, chromeID), changed: []string{"browser.incognito", "browser.managed"}}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), 0, Session{ID: 1}, true, true)
	if w.fetches != 1 || string(w.cache) != string(w.raw) || w.applies != 1 {
		t.Fatalf("fetches=%d applies=%d cache=%q", w.fetches, w.applies, w.cache)
	}
	r := w.receipts[len(w.receipts)-1]
	want := map[string]hub.RuleResult{
		"browser.managed":     {State: hub.RuleApplied},
		"browser.onlyManaged": {State: hub.RuleApplied},
		"browser.incognito":   {State: hub.RuleApplied},
		"os.standardUser":     {State: hub.RuleApplied},
	}
	if !reflect.DeepEqual(r.Rules, want) || r.Repaired != nil || r.Revision != (hub.Revision{Org: 1}) {
		t.Fatalf("receipt = %+v", r)
	}
	// Bir xil ishora: qayta olinmaydi.
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), time.Second, Session{ID: 1}, true, true)
	if w.fetches != 1 {
		t.Fatalf("fetches = %d", w.fetches)
	}
}

func TestPolicyLoopRepairsDriftAndReportsIt(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, true, chromeID), changed: []string{"browser.managed"}}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), 0, Session{ID: 1}, true, true)
	w.changed = []string{"browser.incognito"}
	a.Step(context.Background(), PolicyDriftInterval, Session{ID: 1}, true, true)
	r := w.receipts[len(w.receipts)-1]
	if !reflect.DeepEqual(r.Repaired, []string{"browser.incognito"}) {
		t.Fatalf("repaired = %v", r.Repaired)
	}
	n := len(w.receipts)
	a.Step(context.Background(), 2*PolicyDriftInterval, Session{ID: 1}, true, true)
	if len(w.receipts) != n {
		t.Fatal("o'zgarishsiz receipt qayta yuborildi")
	}
}

func TestPolicyLoopUsesCacheOffline(t *testing.T) {
	w := &policyWorld{cache: rawPolicy(2, true, chromeID), fetchErr: errors.New("offline")}
	a := w.agent()
	a.Step(context.Background(), 0, Session{ID: 1}, true, true)
	if w.applies != 1 {
		t.Fatalf("keshdagi siyosat qo'llanmadi: applies=%d", w.applies)
	}
}

func TestPolicyLoopReportsUnmanagedBrowser(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, true, chromeID), unmanaged: []string{"firefox.exe"}}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), 0, Session{ID: 1}, true, true)
	got := w.receipts[len(w.receipts)-1].Rules["browser.onlyManaged"]
	if got != (hub.RuleResult{State: hub.RuleFailed, Code: "unmanaged_browser"}) {
		t.Fatalf("onlyManaged = %+v", got)
	}
}

func TestPolicyMissingExtensionIDFailsManaged(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, true, "")}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), 0, Session{}, false, true)
	got := w.receipts[len(w.receipts)-1].Rules["browser.managed"]
	if got != (hub.RuleResult{State: hub.RuleFailed, Code: "extension_unpublished"}) {
		t.Fatalf("managed = %+v", got)
	}
}

func TestOSResultsAreAddedToTheReceipt(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, false, "")}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), 0, Session{}, false, true)
	rules := w.receipts[len(w.receipts)-1].Rules
	if len(rules) != 2 || rules["os.standardUser"].State != hub.RuleApplied || rules["browser.incognito"].State != hub.RuleApplied {
		t.Fatalf("rules = %+v", rules)
	}
}

func TestOSRunsOnlyWhenApplying(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, false, ""), osRepair: []string{"os.lockWallpaper"}}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1}, nil)
	s := Session{ID: 1, UserSID: sidA}
	for i := range 60 {
		a.Step(context.Background(), time.Duration(i)*time.Second, s, true, true)
	}
	if len(w.osCalls) != 1 {
		t.Fatalf("OS %d marta chaqirildi", len(w.osCalls))
	}
	// Birinchi qo'llashdagi o'zgarish drift emas.
	if r := w.receipts[0]; r.Repaired != nil {
		t.Fatalf("repaired = %v", r.Repaired)
	}
	w.osRepair = []string{"os.lockWallpaper"}
	a.Step(context.Background(), PolicyDriftInterval, s, true, true)
	r := w.receipts[len(w.receipts)-1]
	if len(w.osCalls) != 2 || !reflect.DeepEqual(r.Repaired, []string{"os.lockWallpaper"}) {
		t.Fatalf("calls=%d repaired=%v", len(w.osCalls), r.Repaired)
	}
}

func TestOSRunsImmediatelyWhenConsoleUserChanges(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, false, "")}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), 0, Session{ID: 1, UserSID: sidA}, true, true)
	// Yangi foydalanuvchida birinchi yozuv drift emas.
	w.osRepair = []string{"os.lockWallpaper"}
	a.Step(context.Background(), time.Second, Session{ID: 2, UserSID: sidB}, true, true)
	a.Step(context.Background(), 2*time.Second, Session{}, false, true)
	a.Step(context.Background(), 3*time.Second, Session{}, false, true)
	if !reflect.DeepEqual(w.osCalls, []string{sidA, sidB, ""}) {
		t.Fatalf("OS = %q", w.osCalls)
	}
	for _, r := range w.receipts {
		if r.Repaired != nil {
			t.Fatalf("repaired = %v", r.Repaired)
		}
	}
}

// readyPort osPort'ni chaqiradi; konsol tekshiruvi worker'ga ketgan bo'lsa u tugagach qayta chaqiradi.
func readyPort(t *testing.T, w *Worker, port func(hub.OSRules, Session, bool, bool, bool) (map[string]hub.RuleResult, []string, bool, bool),
	r hub.OSRules, s Session, has bool) (map[string]hub.RuleResult, bool) {
	t.Helper()
	rules, _, ok, ready := port(r, s, has, true, false)
	if !ready {
		w.settle()
		rules, _, ok, ready = port(r, s, has, true, false)
	}
	if !ready {
		t.Fatal("konsol tekshiruvi tugamadi")
	}
	return rules, ok
}

func TestOSPortReportsDetectFailure(t *testing.T) {
	var consoleErr error
	w := NewWorker()
	port := osPort(osrules.NewEngine(osrules.Deps{}), func(uint32) (hub.ConsoleUser, error) {
		return hub.ConsoleUser{SID: sidA}, consoleErr
	}, w, func(string, ...any) {})
	on := hub.OSRules{StandardUser: true}
	if rules, ok := readyPort(t, w, port, on, Session{ID: 1}, true); !ok || rules["os.standardUser"] != (hub.RuleResult{State: hub.RuleApplied}) {
		t.Fatalf("rules = %+v", rules)
	}
	consoleErr = errors.New("token yo'q")
	want := hub.RuleResult{State: hub.RuleFailed, Code: "detect_failed"}
	if rules, ok := readyPort(t, w, port, on, Session{ID: 2, UserSID: sidB}, true); ok || rules["os.standardUser"] != want {
		t.Fatalf("rules = %+v", rules)
	}
	// sidB tekshirilmadi: u chiqqach sidA'ning `applied`i qaytmaydi.
	if rules, ok := readyPort(t, w, port, on, Session{}, false); !ok || rules["os.standardUser"] != want {
		t.Fatalf("rules = %+v", rules)
	}
}

// Konsol tekshiruvi worker'da: natija kelguncha OS qo'llanmaydi va oldingi foydalanuvchining natijasi yangi
// foydalanuvchi uchun yuborilmaydi.
func TestPolicyReceiptWaitsForConsoleCheck(t *testing.T) {
	admin := false
	calls := 0
	w := &policyWorld{raw: rawPolicy(1, false, "")}
	a := w.agent()
	worker := NewWorker()
	a.d.OS = osPort(osrules.NewEngine(osrules.Deps{}), func(uint32) (hub.ConsoleUser, error) {
		calls++
		return hub.ConsoleUser{SID: sidA, Admin: admin}, nil
	}, worker, func(string, ...any) {})
	a.Hint(&hub.Revision{Org: 1}, nil)
	step := func(now time.Duration, s Session) {
		a.Step(context.Background(), now, s, true, true)
	}
	step(0, Session{ID: 1, UserSID: sidA})
	if len(w.receipts) != 0 || w.applies != 0 {
		t.Fatalf("tekshiruvsiz qo'llandi: receipts=%d applies=%d", len(w.receipts), w.applies)
	}
	worker.settle()
	step(time.Second, Session{ID: 1, UserSID: sidA})
	if got := w.receipts[len(w.receipts)-1].Rules["os.standardUser"]; got.State != hub.RuleApplied || w.applies != 1 {
		t.Fatalf("standardUser = %+v applies=%d", got, w.applies)
	}
	// Admin kirdi, receipt'ni yangilash vaqti ham keldi: tekshiruv tugaguncha eski `applied` yuborilmaydi.
	admin = true
	n := len(w.receipts)
	step(PolicyReceiptRefresh, Session{ID: 2, UserSID: sidB})
	if len(w.receipts) != n {
		t.Fatalf("tekshiruvsiz receipt: %+v", w.receipts[len(w.receipts)-1])
	}
	worker.settle()
	step(PolicyReceiptRefresh+time.Second, Session{ID: 2, UserSID: sidB})
	if got := w.receipts[len(w.receipts)-1].Rules["os.standardUser"]; got.Code != "user_is_admin" || calls != 2 {
		t.Fatalf("standardUser = %+v calls=%d", got, calls)
	}
}

// Yangi revision: konsol tekshiruvi worker'da ekan siyosat qo'llanmagan, demak uning receipt'i (`applied`) ham
// yuborilmaydi.
func TestNewRevisionIsNotReportedBeforeItIsApplied(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, true, chromeID)}
	a := w.agent()
	worker := NewWorker()
	a.d.OS = osPort(osrules.NewEngine(osrules.Deps{}), func(uint32) (hub.ConsoleUser, error) {
		return hub.ConsoleUser{SID: sidA}, nil
	}, worker, func(string, ...any) {})
	s := Session{ID: 1, UserSID: sidA}
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), 0, s, true, true)
	worker.settle()
	a.Step(context.Background(), 0, s, true, true)
	if w.applies != 1 || len(w.receipts) != 1 {
		t.Fatalf("applies=%d receipts=%d", w.applies, len(w.receipts))
	}
	w.raw = rawPolicy(2, true, chromeID)
	a.Hint(&hub.Revision{Org: 2}, nil)
	a.Step(context.Background(), time.Second, s, true, true)
	if w.applies != 1 || len(w.receipts) != 1 {
		t.Fatalf("qo'llanmagan revision yuborildi: applies=%d receipt=%+v", w.applies, w.receipts[len(w.receipts)-1])
	}
	worker.settle()
	a.Step(context.Background(), time.Second, s, true, true)
	if r := w.receipts[len(w.receipts)-1]; w.applies != 2 || r.Revision != (hub.Revision{Org: 2}) {
		t.Fatalf("applies=%d receipt=%+v", w.applies, r)
	}
}

// Faol sessiya hali aniqlanmagan: "hech kim kirmagan" deyilmaydi, OS qoidalari detect_failed, konsol so'ralmaydi.
func TestUnknownSessionIsDetectFailed(t *testing.T) {
	calls := 0
	w := &policyWorld{raw: rawPolicy(1, false, "")}
	a := w.agent()
	worker := NewWorker()
	a.d.OS = osPort(osrules.NewEngine(osrules.Deps{}), func(uint32) (hub.ConsoleUser, error) {
		calls++
		return hub.ConsoleUser{SID: sidA}, nil
	}, worker, func(string, ...any) {})
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), 0, Session{}, false, false)
	got := w.receipts[len(w.receipts)-1].Rules["os.standardUser"]
	if got != (hub.RuleResult{State: hub.RuleFailed, Code: "detect_failed"}) || calls != 0 {
		t.Fatalf("standardUser = %+v calls=%d", got, calls)
	}
	// Sessiya aniqlandi: drift oralig'i kutilmaydi, konsol foydalanuvchisi tekshiriladi.
	a.Step(context.Background(), time.Second, Session{ID: 1, UserSID: sidA}, true, true)
	worker.settle()
	a.Step(context.Background(), time.Second, Session{ID: 1, UserSID: sidA}, true, true)
	got = w.receipts[len(w.receipts)-1].Rules["os.standardUser"]
	if calls != 1 || got.State != hub.RuleApplied {
		t.Fatalf("calls=%d standardUser=%+v", calls, got)
	}
}

func TestPolicyAgentFetchesNewRevisionPromptly(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, false, "")}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), 0, Session{}, false, true)
	w.raw = rawPolicy(2, false, "")
	a.Hint(&hub.Revision{Org: 2}, nil)
	a.Step(context.Background(), 5*time.Second, Session{}, false, true)
	if w.fetches != 2 {
		t.Fatalf("yangi revision olinmadi: fetches=%d", w.fetches)
	}
	// Xatodan keyin darhol qayta urinmaydi (PolicyFetchRetry).
	w.fetchErr = errors.New("offline")
	a.Hint(&hub.Revision{Org: 3}, nil)
	a.Step(context.Background(), 10*time.Second, Session{}, false, true)
	a.Step(context.Background(), 11*time.Second, Session{}, false, true)
	if w.fetches != 3 {
		t.Fatalf("fetches=%d", w.fetches)
	}
	a.Step(context.Background(), 10*time.Second+PolicyFetchRetry, Session{}, false, true)
	if w.fetches != 4 {
		t.Fatalf("retry yo'q: fetches=%d", w.fetches)
	}
}

type changingWallpaper struct{ changed bool }

func (w *changingWallpaper) Lock(string) (bool, error) { return w.changed, nil }
func (*changingWallpaper) Unlock(string) error         { return nil }
func (*changingWallpaper) UnlockAll() error            { return nil }

type changingApps struct {
	changed bool
	calls   []string
}

func (a *changingApps) Apply(_ []hub.AllowedApp) (hub.RuleResult, bool) {
	a.calls = append(a.calls, "apply")
	return hub.RuleResult{State: hub.RuleApplied}, a.changed
}
func (a *changingApps) Suspend() error { a.calls = append(a.calls, "suspend"); return nil }
func (*changingApps) Restore() error   { return nil }

// Aniqlash xatosidan keyingi birinchi qulf drift emas; tekshirilgan foydalanuvchidagi vaqtinchalik xato esa
// keyingi haqiqiy drift'ni yashirmaydi. Mashina darajasidagi drift xato paytida ham xabar qilinadi.
func TestOSFirstWriteAfterDetectFailureIsNotDrift(t *testing.T) {
	wall, apps := &changingWallpaper{}, &changingApps{}
	var consoleErr error
	w := &policyWorld{raw: []byte(strings.Replace(string(rawPolicy(1, false, "")),
		`"blockAppInstall":false,"lockWallpaper":false`, `"blockAppInstall":true,"lockWallpaper":true`, 1))}
	a := w.agent()
	worker := NewWorker()
	a.d.OS = osPort(osrules.NewEngine(osrules.Deps{Wallpaper: wall, AppBlock: apps}),
		func(uint32) (hub.ConsoleUser, error) { return hub.ConsoleUser{SID: sidA}, consoleErr }, worker, func(string, ...any) {})
	a.Hint(&hub.Revision{Org: 1}, nil)
	step := 0
	run := func(detect error, wallChanged, appsChanged bool, want ...string) {
		t.Helper()
		consoleErr, wall.changed, apps.changed = detect, wallChanged, appsChanged
		n := len(w.receipts)
		now := time.Duration(step) * PolicyDriftInterval
		a.Step(context.Background(), now, Session{ID: 1, UserSID: sidA}, true, true)
		worker.settle()
		a.Step(context.Background(), now, Session{ID: 1, UserSID: sidA}, true, true)
		step++
		var got []string
		if len(w.receipts) > n {
			got = w.receipts[len(w.receipts)-1].Repaired
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("%d-qadam: repaired = %v, kutilgan %v", step, got, want)
		}
	}
	lost := errors.New("token yo'q")
	run(lost, false, true)
	run(lost, false, true, "os.blockAppInstall")
	run(nil, true, false) // birinchi qulf
	run(nil, true, false, "os.lockWallpaper")
	run(lost, false, false)
	run(nil, true, false, "os.lockWallpaper")
}

const (
	susA = "0b6f3c1e-8f6a-4c2e-9d6b-1a2b3c4d5e6f"
	susB = "5d0c9a7e-2b1f-4e3d-8c6a-9f8e7d6c5b4a"
)

// appBlockPolicy dastur taqiqi yoqilgan siyosat; id bo'sh bo'lmasa remaining soniyalik istisno bilan.
func appBlockPolicy(id string, remaining int) []byte {
	raw := strings.Replace(string(rawPolicy(1, false, "")), `"blockAppInstall":false`, `"blockAppInstall":true`, 1)
	if id == "" {
		return []byte(raw)
	}
	return []byte(strings.TrimSuffix(raw, "}") +
		`,"appBlockSuspension":{"id":"` + id + `","remainingSeconds":` + strconv.Itoa(remaining) + `}}`)
}

// Hub bergan istisno engine'ga yetadi: konsol foydalanuvchisi bor, chiqdi yoki aniqlanmadi — har holda qoidalar
// olib turiladi va receipt `failed/suspended`.
func TestSuspensionAppliesFromLiveFetch(t *testing.T) {
	apps := &changingApps{}
	w := &policyWorld{raw: appBlockPolicy(susA, 600)}
	a := w.agent()
	worker := NewWorker()
	a.d.OS = osPort(osrules.NewEngine(osrules.Deps{AppBlock: apps}), func(uint32) (hub.ConsoleUser, error) {
		return hub.ConsoleUser{SID: sidA}, nil
	}, worker, func(string, ...any) {})
	id := susA
	a.Hint(&hub.Revision{Org: 1}, &id)
	a.Step(context.Background(), 0, Session{ID: 1, UserSID: sidA}, true, true)
	worker.settle()
	want := hub.RuleResult{State: hub.RuleFailed, Code: "suspended"}
	for i, step := range []func(){
		func() { a.Step(context.Background(), 0, Session{ID: 1, UserSID: sidA}, true, true) },
		func() { a.Step(context.Background(), time.Second, Session{}, false, true) },
		func() { a.Step(context.Background(), 2*time.Second, Session{}, false, false) },
	} {
		step()
		if got := w.receipts[len(w.receipts)-1].Rules["os.blockAppInstall"]; got != want || slices.Contains(apps.calls, "apply") {
			t.Fatalf("%d: blockAppInstall = %+v calls=%v", i, got, apps.calls)
		}
	}
	if w.fetches != 1 {
		t.Fatalf("fetches = %d", w.fetches)
	}
}

// Hub yo'q (lock-state ham, siyosat ham olinmaydi): istisno monoton soat bo'yicha aynan muddatida tugaydi va taqiq
// shu Step'da qaytadi, drift oralig'i kutilmaydi.
func TestSuspensionExpiresOnMonotonicClockOffline(t *testing.T) {
	w := &policyWorld{raw: appBlockPolicy(susA, 330)}
	a := w.agent()
	id := susA
	a.Hint(&hub.Revision{Org: 1}, &id)
	a.Step(context.Background(), 0, Session{}, false, true)
	w.fetchErr = errors.New("offline")
	for now := time.Second; now < 330*time.Second; now += time.Second {
		a.Step(context.Background(), now, Session{}, false, true)
	}
	// 300 s'dagi davriy qayta olish yiqildi: istisno bekor bo'lmaydi.
	if w.fetches < 2 || slices.Contains(w.suspended, false) {
		t.Fatalf("fetches=%d suspended=%v", w.fetches, w.suspended)
	}
	n := len(w.suspended)
	a.Step(context.Background(), 330*time.Second, Session{}, false, true)
	if len(w.suspended) != n+1 || w.suspended[n] {
		t.Fatalf("istisno tugamadi: %v", w.suspended[n-1:])
	}
}

// Restart: keshdagi istisno tiklanmaydi, hub qayta tasdiqlamaguncha (ishora bo'lsa ham siyosat olinmadi) taqiq amalda.
func TestCachedSuspensionIsIgnoredAfterRestart(t *testing.T) {
	w := &policyWorld{raw: appBlockPolicy(susA, 600)}
	id := susA
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1}, &id)
	a.Step(context.Background(), 0, Session{}, false, true)
	if !reflect.DeepEqual(w.suspended, []bool{true}) || !strings.Contains(string(w.cache), susA) {
		t.Fatalf("suspended=%v cache=%s", w.suspended, w.cache)
	}
	w.fetchErr, w.suspended = errors.New("offline"), nil
	b := w.agent()
	b.Hint(&hub.Revision{Org: 1}, &id)
	b.Step(context.Background(), 0, Session{}, false, true)
	if !reflect.DeepEqual(w.suspended, []bool{false}) || w.fetches != 2 {
		t.Fatalf("suspended=%v fetches=%d", w.suspended, w.fetches)
	}
}

func TestNilHintCancelsImmediately(t *testing.T) {
	w := &policyWorld{raw: appBlockPolicy(susA, 600)}
	a := w.agent()
	id := susA
	a.Hint(&hub.Revision{Org: 1}, &id)
	a.Step(context.Background(), 0, Session{}, false, true)
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), time.Second, Session{}, false, true)
	if !reflect.DeepEqual(w.suspended, []bool{true, false}) || w.fetches != 1 {
		t.Fatalf("suspended=%v fetches=%d", w.suspended, w.fetches)
	}
}

func TestNewHintFetches(t *testing.T) {
	w := &policyWorld{raw: appBlockPolicy("", 0)}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1}, nil)
	a.Step(context.Background(), 0, Session{}, false, true)
	w.raw = appBlockPolicy(susB, 600)
	id := susB
	a.Hint(&hub.Revision{Org: 1}, &id)
	a.Step(context.Background(), time.Second, Session{}, false, true)
	// Bir xil istisno: qayta olinmaydi.
	a.Hint(&hub.Revision{Org: 1}, &id)
	a.Step(context.Background(), 2*time.Second, Session{}, false, true)
	if !reflect.DeepEqual(w.suspended, []bool{false, true}) || w.fetches != 2 {
		t.Fatalf("suspended=%v fetches=%d", w.suspended, w.fetches)
	}
}

// Xizmat lock-state'dagi istisno ID'sini agentga beradi: istisno poll'lar orasida bekor bo'lmaydi, hub uni olib
// tashlasa keyingi poll'da tugaydi.
func TestServicePassesSuspensionHint(t *testing.T) {
	w := &policyWorld{raw: appBlockPolicy(susA, 600)}
	id := susA
	h := newHarnessWith(t, func(h *harness) {
		h.hub.state.AppBlockSuspension = &id
		h.svc.d.Baseline = w.agent()
	})
	polls := int(HubPollInterval / time.Second)
	h.steps(2 * polls)
	if w.fetches != 1 || slices.Contains(w.suspended, false) {
		t.Fatalf("fetches=%d suspended=%v", w.fetches, w.suspended)
	}
	h.hub.state.AppBlockSuspension = nil
	h.steps(polls)
	if w.suspended[len(w.suspended)-1] {
		t.Fatalf("istisno bekor bo'lmadi: %v", w.suspended)
	}
}

type resultApps struct {
	result hub.RuleResult
	calls  int
}

func (a *resultApps) Apply([]hub.AllowedApp) (hub.RuleResult, bool) {
	a.calls++
	return a.result, false
}
func (*resultApps) Suspend() error { return nil }
func (*resultApps) Restore() error { return nil }

// Dastur taqiqi natijasi hali tekshirilmoqda (birinchi qo'llash yoki ruxsat ro'yxati o'zgargani): receipt yuborilmaydi
// (soxta failed ham, 60 s kutish ham yo'q), konsol tekshiruvi qayta boshlanmaydi, natija kelishi bilan receipt ketadi.
func TestAppBlockPendingSendsNoReceiptAndRechecksSoon(t *testing.T) {
	apps := &resultApps{result: hub.RuleResult{State: hub.RulePending}}
	w := &policyWorld{raw: appBlockPolicy("", 0)}
	a := w.agent()
	worker := NewWorker()
	consoleCalls := 0
	engine := osrules.NewEngine(osrules.Deps{AppBlock: apps})
	a.d.OSPending = engine.Pending
	a.d.OS = osPort(engine, func(uint32) (hub.ConsoleUser, error) {
		consoleCalls++
		return hub.ConsoleUser{SID: sidA}, nil
	}, worker, func(string, ...any) {})
	a.Hint(&hub.Revision{Org: 1}, nil)
	step := func(now time.Duration) {
		a.Step(context.Background(), now, Session{ID: 1, UserSID: sidA}, true, true)
		worker.settle()
	}
	step(0)
	step(time.Second)
	step(2 * time.Second)
	if len(w.receipts) != 0 || apps.calls < 2 || consoleCalls != 1 {
		t.Fatalf("pending: receipts=%v apply=%d console=%d", w.receipts, apps.calls, consoleCalls)
	}
	// AppLocker kutilayotganda brauzer siyosati qo'llanadi (bir marta: drift oralig'igacha qayta emas).
	if w.applies != 1 {
		t.Fatalf("brauzer siyosati pending paytida %d marta qo'llandi", w.applies)
	}
	apps.result = hub.RuleResult{State: hub.RuleApplied}
	step(3 * time.Second)
	if len(w.receipts) != 1 || w.receipts[0].Rules["os.blockAppInstall"].State != hub.RuleApplied {
		t.Fatalf("receipts = %+v", w.receipts)
	}
}

// AppLocker kutilayotganda brauzer siyosati yiqilsa har Step'da qayta urinilmaydi (drift oralig'igacha), yangi siyosat
// esa darhol qo'llanadi.
func TestPendingBrowserFailureIsNotRetriedEveryStep(t *testing.T) {
	apps := &resultApps{result: hub.RuleResult{State: hub.RulePending}}
	w := &policyWorld{raw: appBlockPolicy("", 0), applyErr: errors.New("registry yopiq")}
	a := w.agent()
	worker := NewWorker()
	engine := osrules.NewEngine(osrules.Deps{AppBlock: apps})
	a.d.OSPending = engine.Pending
	a.d.OS = osPort(engine, func(uint32) (hub.ConsoleUser, error) { return hub.ConsoleUser{SID: sidA}, nil },
		worker, func(string, ...any) {})
	a.Hint(&hub.Revision{Org: 1}, nil)
	for i := range 6 {
		a.Step(context.Background(), time.Duration(i)*time.Second, Session{ID: 1, UserSID: sidA}, true, true)
		worker.settle()
	}
	if w.applies != 1 || len(w.receipts) != 0 {
		t.Fatalf("applies=%d receipts=%d", w.applies, len(w.receipts))
	}
}
