package service

import (
	"context"
	"errors"
	"reflect"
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
			return c, nil
		},
		Unmanaged: func(uint32) ([]string, error) { return w.unmanaged, nil },
		OS: func(r hub.OSRules, s Session, hasSession bool) (map[string]hub.RuleResult, []string, bool) {
			sid := ""
			if hasSession {
				sid = s.UserSID
			}
			w.osCalls = append(w.osCalls, sid)
			rules := map[string]hub.RuleResult{}
			if r.StandardUser {
				rules["os.standardUser"] = hub.RuleResult{State: hub.RuleApplied}
			}
			c := w.osRepair
			w.osRepair = nil
			return rules, c, true
		},
	})
}

const chromeID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

func TestPolicyAgentFetchesOnHintAndCaches(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, true, chromeID), changed: []string{"browser.incognito", "browser.managed"}}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1})
	a.Step(context.Background(), 0, Session{ID: 1}, true)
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
	a.Hint(&hub.Revision{Org: 1})
	a.Step(context.Background(), time.Second, Session{ID: 1}, true)
	if w.fetches != 1 {
		t.Fatalf("fetches = %d", w.fetches)
	}
}

func TestPolicyLoopRepairsDriftAndReportsIt(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, true, chromeID), changed: []string{"browser.managed"}}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1})
	a.Step(context.Background(), 0, Session{ID: 1}, true)
	w.changed = []string{"browser.incognito"}
	a.Step(context.Background(), PolicyDriftInterval, Session{ID: 1}, true)
	r := w.receipts[len(w.receipts)-1]
	if !reflect.DeepEqual(r.Repaired, []string{"browser.incognito"}) {
		t.Fatalf("repaired = %v", r.Repaired)
	}
	n := len(w.receipts)
	a.Step(context.Background(), 2*PolicyDriftInterval, Session{ID: 1}, true)
	if len(w.receipts) != n {
		t.Fatal("o'zgarishsiz receipt qayta yuborildi")
	}
}

func TestPolicyLoopUsesCacheOffline(t *testing.T) {
	w := &policyWorld{cache: rawPolicy(2, true, chromeID), fetchErr: errors.New("offline")}
	a := w.agent()
	a.Step(context.Background(), 0, Session{ID: 1}, true)
	if w.applies != 1 {
		t.Fatalf("keshdagi siyosat qo'llanmadi: applies=%d", w.applies)
	}
}

func TestPolicyLoopReportsUnmanagedBrowser(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, true, chromeID), unmanaged: []string{"firefox.exe"}}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1})
	a.Step(context.Background(), 0, Session{ID: 1}, true)
	got := w.receipts[len(w.receipts)-1].Rules["browser.onlyManaged"]
	if got != (hub.RuleResult{State: hub.RuleFailed, Code: "unmanaged_browser"}) {
		t.Fatalf("onlyManaged = %+v", got)
	}
}

func TestPolicyMissingExtensionIDFailsManaged(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, true, "")}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1})
	a.Step(context.Background(), 0, Session{}, false)
	got := w.receipts[len(w.receipts)-1].Rules["browser.managed"]
	if got != (hub.RuleResult{State: hub.RuleFailed, Code: "extension_unpublished"}) {
		t.Fatalf("managed = %+v", got)
	}
}

func TestOSResultsAreAddedToTheReceipt(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, false, "")}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1})
	a.Step(context.Background(), 0, Session{}, false)
	rules := w.receipts[len(w.receipts)-1].Rules
	if len(rules) != 2 || rules["os.standardUser"].State != hub.RuleApplied || rules["browser.incognito"].State != hub.RuleApplied {
		t.Fatalf("rules = %+v", rules)
	}
}

func TestOSRunsOnlyWhenApplying(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, false, ""), osRepair: []string{"os.lockWallpaper"}}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1})
	s := Session{ID: 1, UserSID: sidA}
	for i := range 60 {
		a.Step(context.Background(), time.Duration(i)*time.Second, s, true)
	}
	if len(w.osCalls) != 1 {
		t.Fatalf("OS %d marta chaqirildi", len(w.osCalls))
	}
	// Birinchi qo'llashdagi o'zgarish drift emas.
	if r := w.receipts[0]; r.Repaired != nil {
		t.Fatalf("repaired = %v", r.Repaired)
	}
	w.osRepair = []string{"os.lockWallpaper"}
	a.Step(context.Background(), PolicyDriftInterval, s, true)
	r := w.receipts[len(w.receipts)-1]
	if len(w.osCalls) != 2 || !reflect.DeepEqual(r.Repaired, []string{"os.lockWallpaper"}) {
		t.Fatalf("calls=%d repaired=%v", len(w.osCalls), r.Repaired)
	}
}

func TestOSRunsImmediatelyWhenConsoleUserChanges(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, false, "")}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1})
	a.Step(context.Background(), 0, Session{ID: 1, UserSID: sidA}, true)
	// Yangi foydalanuvchida birinchi yozuv drift emas.
	w.osRepair = []string{"os.lockWallpaper"}
	a.Step(context.Background(), time.Second, Session{ID: 2, UserSID: sidB}, true)
	a.Step(context.Background(), 2*time.Second, Session{}, false)
	a.Step(context.Background(), 3*time.Second, Session{}, false)
	if !reflect.DeepEqual(w.osCalls, []string{sidA, sidB, ""}) {
		t.Fatalf("OS = %q", w.osCalls)
	}
	for _, r := range w.receipts {
		if r.Repaired != nil {
			t.Fatalf("repaired = %v", r.Repaired)
		}
	}
}

func TestOSPortReportsDetectFailure(t *testing.T) {
	var consoleErr error
	port := osPort(osrules.NewEngine(osrules.Deps{}), func(uint32) (hub.ConsoleUser, error) {
		return hub.ConsoleUser{SID: sidA}, consoleErr
	}, func(string, ...any) {})
	on := hub.OSRules{StandardUser: true}
	if rules, _, ok := port(on, Session{ID: 1}, true); !ok || rules["os.standardUser"] != (hub.RuleResult{State: hub.RuleApplied}) {
		t.Fatalf("rules = %+v", rules)
	}
	consoleErr = errors.New("token yo'q")
	want := hub.RuleResult{State: hub.RuleFailed, Code: "detect_failed"}
	if rules, _, ok := port(on, Session{ID: 2, UserSID: sidB}, true); ok || rules["os.standardUser"] != want {
		t.Fatalf("rules = %+v", rules)
	}
	// sidB tekshirilmadi: u chiqqach sidA'ning `applied`i qaytmaydi.
	if rules, _, ok := port(on, Session{}, false); !ok || rules["os.standardUser"] != want {
		t.Fatalf("rules = %+v", rules)
	}
}

func TestPolicyAgentFetchesNewRevisionPromptly(t *testing.T) {
	w := &policyWorld{raw: rawPolicy(1, false, "")}
	a := w.agent()
	a.Hint(&hub.Revision{Org: 1})
	a.Step(context.Background(), 0, Session{}, false)
	w.raw = rawPolicy(2, false, "")
	a.Hint(&hub.Revision{Org: 2})
	a.Step(context.Background(), 5*time.Second, Session{}, false)
	if w.fetches != 2 {
		t.Fatalf("yangi revision olinmadi: fetches=%d", w.fetches)
	}
	// Xatodan keyin darhol qayta urinmaydi (PolicyFetchRetry).
	w.fetchErr = errors.New("offline")
	a.Hint(&hub.Revision{Org: 3})
	a.Step(context.Background(), 10*time.Second, Session{}, false)
	a.Step(context.Background(), 11*time.Second, Session{}, false)
	if w.fetches != 3 {
		t.Fatalf("fetches=%d", w.fetches)
	}
	a.Step(context.Background(), 10*time.Second+PolicyFetchRetry, Session{}, false)
	if w.fetches != 4 {
		t.Fatalf("retry yo'q: fetches=%d", w.fetches)
	}
}

type changingWallpaper struct{ changed bool }

func (w *changingWallpaper) Lock(string) (bool, error) { return w.changed, nil }
func (*changingWallpaper) Unlock(string) error         { return nil }
func (*changingWallpaper) UnlockAll() error            { return nil }

type changingApps struct{ changed bool }

func (a *changingApps) Apply() (hub.RuleResult, bool) {
	return hub.RuleResult{State: hub.RuleApplied}, a.changed
}
func (*changingApps) Suspend() error { return nil }
func (*changingApps) Restore() error { return nil }

// Aniqlash xatosidan keyingi birinchi qulf drift emas; tekshirilgan foydalanuvchidagi vaqtinchalik xato esa
// keyingi haqiqiy drift'ni yashirmaydi. Mashina darajasidagi drift xato paytida ham xabar qilinadi.
func TestOSFirstWriteAfterDetectFailureIsNotDrift(t *testing.T) {
	wall, apps := &changingWallpaper{}, &changingApps{}
	var consoleErr error
	w := &policyWorld{raw: []byte(strings.Replace(string(rawPolicy(1, false, "")),
		`"blockAppInstall":false,"lockWallpaper":false`, `"blockAppInstall":true,"lockWallpaper":true`, 1))}
	a := w.agent()
	a.d.OS = osPort(osrules.NewEngine(osrules.Deps{Wallpaper: wall, AppBlock: apps}),
		func(uint32) (hub.ConsoleUser, error) { return hub.ConsoleUser{SID: sidA}, consoleErr }, func(string, ...any) {})
	a.Hint(&hub.Revision{Org: 1})
	step := 0
	run := func(detect error, wallChanged, appsChanged bool, want ...string) {
		t.Helper()
		consoleErr, wall.changed, apps.changed = detect, wallChanged, appsChanged
		n := len(w.receipts)
		a.Step(context.Background(), time.Duration(step)*PolicyDriftInterval, Session{ID: 1, UserSID: sidA}, true)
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
