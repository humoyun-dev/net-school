package osrules

import (
	"errors"
	"reflect"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

var (
	all      = hub.OSRules{StandardUser: true, BlockAppInstall: true, LockWallpaper: true}
	student  = &hub.ConsoleUser{SID: "S-1-5-21-1-2-3-1001", Name: "student"}
	itAdmin  = &hub.ConsoleUser{SID: "S-1-5-21-1-2-3-1002", Name: "itadmin", Admin: true}
	applied  = hub.RuleResult{State: hub.RuleApplied}
	notYet   = hub.RuleResult{State: hub.RuleFailed, Code: "no_user_yet"}
	isAdmin  = hub.RuleResult{State: hub.RuleFailed, Code: "user_is_admin"}
	noDetect = hub.RuleResult{State: hub.RuleFailed, Code: "detect_failed"}
	noApply  = hub.RuleResult{State: hub.RuleFailed, Code: "apply_failed"}
)

type fakeWallpaper struct {
	calls   []string
	changed bool
	lockErr error
}

func (w *fakeWallpaper) Lock(sid string) (bool, error) {
	w.calls = append(w.calls, "lock "+sid)
	return w.changed, w.lockErr
}
func (w *fakeWallpaper) Unlock(sid string) error {
	w.calls = append(w.calls, "unlock "+sid)
	return nil
}
func (w *fakeWallpaper) UnlockAll() error { w.calls = append(w.calls, "unlockAll"); return nil }

type fakeApps struct {
	allowed    []hub.AllowedApp
	calls      []string
	result     hub.RuleResult
	changed    bool
	suspendErr error
	restoreErr error
}

func (a *fakeApps) Apply(allowed []hub.AllowedApp) (hub.RuleResult, bool) {
	a.allowed = allowed
	a.calls = append(a.calls, "apply")
	return a.result, a.changed
}
func (a *fakeApps) Suspend() error { a.calls = append(a.calls, "suspend"); return a.suspendErr }
func (a *fakeApps) Restore() error { a.calls = append(a.calls, "restore"); return a.restoreErr }

type world struct {
	wall  *fakeWallpaper
	apps  *fakeApps
	state []byte
	saves int
	logs  int
}

func newWorld() *world {
	return &world{wall: &fakeWallpaper{}, apps: &fakeApps{result: applied}}
}

func (w *world) engine() *Engine {
	return NewEngine(Deps{
		Wallpaper: w.wall, AppBlock: w.apps,
		LoadState: func() ([]byte, error) { return w.state, nil },
		SaveState: func(b []byte) error { w.state = b; w.saves++; return nil },
		Log:       func(string, ...any) { w.logs++ },
	})
}

func every(r hub.RuleResult) map[string]hub.RuleResult {
	return map[string]hub.RuleResult{"os.standardUser": r, "os.blockAppInstall": r, "os.lockWallpaper": r}
}

// blocked foydalanuvchiga bog'liq qoidalar r bilan; dastur taqiqi mashina darajasida va administratorga ham amal
// qiladi (egasi 2026-12-10), shuning uchun AppLocker tasdiqlangan bo'lsa u konsol foydalanuvchisidan qat'i nazar applied.
func blocked(r hub.RuleResult) map[string]hub.RuleResult {
	m := every(r)
	m["os.blockAppInstall"] = applied
	return m
}

func want(t *testing.T, got, expected map[string]hub.RuleResult) {
	t.Helper()
	if !reflect.DeepEqual(got, expected) {
		t.Fatalf("rules = %+v, kutilgan %+v", got, expected)
	}
}

func TestStandardUserAppliedForNonAdmin(t *testing.T) {
	rules, _ := NewEngine(Deps{}).Apply(hub.OSRules{StandardUser: true}, student, false)
	want(t, rules, map[string]hub.RuleResult{"os.standardUser": applied})
}

func TestStandardUserFailsForAdmin(t *testing.T) {
	rules, _ := NewEngine(Deps{}).Apply(hub.OSRules{StandardUser: true}, itAdmin, false)
	want(t, rules, map[string]hub.RuleResult{"os.standardUser": isAdmin})
}

func TestNoUserYet(t *testing.T) {
	w := newWorld()
	rules, repaired := w.engine().Apply(all, nil, false)
	want(t, rules, blocked(notYet))
	// AppLocker mashina darajasida: hech kim kirmagan bo'lsa ham qo'llanadi; oboi hive'iga tegilmaydi.
	if !reflect.DeepEqual(w.apps.calls, []string{"apply"}) || w.wall.calls != nil || repaired != nil {
		t.Fatalf("apps=%v wall=%v repaired=%v", w.apps.calls, w.wall.calls, repaired)
	}
}

func TestLoggedOffKeepsLastResult(t *testing.T) {
	w := newWorld()
	rules, _ := w.engine().Apply(all, student, false)
	want(t, rules, every(applied))
	rules, _ = w.engine().Apply(all, nil, false)
	want(t, rules, every(applied))

	w.engine().Apply(all, itAdmin, false)
	rules, _ = w.engine().Apply(all, nil, false)
	want(t, rules, map[string]hub.RuleResult{"os.standardUser": isAdmin, "os.blockAppInstall": applied, "os.lockWallpaper": applied})
}

// Oboi qulfi administratorga ham yoziladi (egasi 2026-12-11); faqat os.standardUser admin haqida xabar beradi.
func TestWallpaperLockedForAdminToo(t *testing.T) {
	w := newWorld()
	rules, _ := w.engine().Apply(all, itAdmin, false)
	want(t, rules, map[string]hub.RuleResult{"os.standardUser": isAdmin, "os.blockAppInstall": applied, "os.lockWallpaper": applied})
	if !reflect.DeepEqual(w.wall.calls, []string{"lock " + itAdmin.SID}) {
		t.Fatalf("wall = %v", w.wall.calls)
	}
}

func TestLoggedOffKeepsWallpaperFailure(t *testing.T) {
	w := newWorld()
	w.wall.lockErr = errors.New("hive")
	w.engine().Apply(all, student, false)
	rules, _ := w.engine().Apply(all, nil, false)
	if rules["os.lockWallpaper"] != noApply || rules["os.standardUser"] != applied {
		t.Fatalf("rules = %+v", rules)
	}
}

// Oboi qoidasi foydalanuvchi chiqqandan keyin yoqildi: tekshirilmagan qulf `applied` emas.
func TestWallpaperEnabledAfterLogoffIsNotApplied(t *testing.T) {
	w := newWorld()
	w.engine().Apply(all, student, false)
	w.engine().Apply(hub.OSRules{StandardUser: true}, student, false)
	rules, _ := w.engine().Apply(all, nil, false)
	if rules["os.lockWallpaper"] != notYet {
		t.Fatalf("rules = %+v", rules)
	}
}

func TestDisabledRuleIsOmitted(t *testing.T) {
	w := newWorld()
	rules, repaired := w.engine().Apply(hub.OSRules{}, student, true)
	want(t, rules, map[string]hub.RuleResult{})
	if !reflect.DeepEqual(w.apps.calls, []string{"restore"}) || !reflect.DeepEqual(w.wall.calls, []string{"unlockAll"}) || repaired != nil {
		t.Fatalf("apps=%v wall=%v repaired=%v", w.apps.calls, w.wall.calls, repaired)
	}
}

func TestRestoreFailureIsLogged(t *testing.T) {
	w := newWorld()
	w.apps.restoreErr = errors.New("xizmat")
	w.engine().Apply(hub.OSRules{}, nil, false)
	if w.logs != 1 {
		t.Fatalf("logs = %d", w.logs)
	}
}

func TestMissingPortsAreUnsupported(t *testing.T) {
	rules, _ := NewEngine(Deps{}).Apply(hub.OSRules{BlockAppInstall: true, LockWallpaper: true}, student, false)
	unsupported := hub.RuleResult{State: hub.RuleUnsupported}
	want(t, rules, map[string]hub.RuleResult{"os.blockAppInstall": unsupported, "os.lockWallpaper": unsupported})
}

func TestWallpaperFollowsConsoleUser(t *testing.T) {
	w := newWorld()
	w.wall.changed = true
	_, repaired := w.engine().Apply(hub.OSRules{LockWallpaper: true}, student, false)
	if !reflect.DeepEqual(repaired, []string{"os.lockWallpaper"}) {
		t.Fatalf("repaired = %v", repaired)
	}
	w.engine().Apply(hub.OSRules{LockWallpaper: true}, itAdmin, false)
	if !reflect.DeepEqual(w.wall.calls, []string{"lock " + student.SID, "lock " + itAdmin.SID}) {
		t.Fatalf("wall = %v", w.wall.calls)
	}
}

func TestAppBlockResultPriority(t *testing.T) {
	only := hub.OSRules{BlockAppInstall: true}
	conflict := hub.RuleResult{State: hub.RuleFailed, Code: "existing_policy"}
	suspended := hub.RuleResult{State: hub.RuleFailed, Code: "suspended"}
	for name, c := range map[string]struct {
		console    *hub.ConsoleUser
		block      hub.RuleResult
		suspend    bool
		suspendErr error
		want       hub.RuleResult
		calls      []string
	}{
		"applied":           {student, applied, false, nil, applied, []string{"apply"}},
		"admin blocked too": {itAdmin, applied, false, nil, applied, []string{"apply"}},
		"port failure wins": {itAdmin, conflict, false, nil, conflict, []string{"apply"}},
		"no user":           {nil, applied, false, nil, applied, []string{"apply"}},
		"suspended wins":    {itAdmin, conflict, true, nil, suspended, []string{"suspend"}},
		"suspend fails":     {student, applied, true, errors.New("x"), noApply, []string{"suspend"}},
	} {
		w := newWorld()
		w.apps.result, w.apps.suspendErr = c.block, c.suspendErr
		rules, _ := w.engine().Apply(only, c.console, c.suspend)
		if rules["os.blockAppInstall"] != c.want || !reflect.DeepEqual(w.apps.calls, c.calls) {
			t.Fatalf("%s: rules=%+v calls=%v", name, rules, w.apps.calls)
		}
	}
}

func TestAppBlockDriftReported(t *testing.T) {
	w := newWorld()
	w.apps.changed = true
	_, repaired := w.engine().Apply(hub.OSRules{BlockAppInstall: true}, itAdmin, false)
	if !reflect.DeepEqual(repaired, []string{"os.blockAppInstall"}) {
		t.Fatalf("repaired = %v", repaired)
	}
	w.apps.result = noApply
	if _, repaired = w.engine().Apply(hub.OSRules{BlockAppInstall: true}, student, false); repaired != nil {
		t.Fatalf("yiqilgan qo'llash tuzatilgan deb sanaldi: %v", repaired)
	}
}

// Istisno tugagach qoidalarni qayta yozish drift emas (Async'da yozish natijasi keyingi chaqiruvda keladi); birinchi
// `applied`dan keyingisi esa drift.
func TestSuspensionLiftIsNotDrift(t *testing.T) {
	w := newWorld()
	e := w.engine()
	only := hub.OSRules{BlockAppInstall: true}
	e.Apply(only, student, true)
	w.apps.result, w.apps.changed = hub.RuleResult{State: hub.RuleFailed, Code: "applocker_unavailable"}, true
	for i, result := range []hub.RuleResult{w.apps.result, applied} {
		w.apps.result = result
		if _, repaired := e.Apply(only, student, false); repaired != nil {
			t.Fatalf("%d: istisno tugashi drift deb sanaldi: %v", i, repaired)
		}
	}
	if _, repaired := e.Apply(only, student, false); !reflect.DeepEqual(repaired, []string{"os.blockAppInstall"}) {
		t.Fatalf("repaired = %v", repaired)
	}
}

// Ruxsat ro'yxati AppBlock'ga yetadi va uni o'zgartirish drift emas (changed AppBlock'dan keladi).
func TestAllowedAppsReachAppBlock(t *testing.T) {
	w := newWorld()
	apps := []hub.AllowedApp{{Name: "Telegram", Publisher: "O=TELEGRAM FZ-LLC", Product: "TELEGRAM DESKTOP"}}
	w.engine().Apply(hub.OSRules{BlockAppInstall: true, AllowedApps: apps}, student, false)
	if !reflect.DeepEqual(w.apps.allowed, apps) {
		t.Fatalf("allowed = %+v", w.apps.allowed)
	}
}

// AppBlock natijasi hali tekshirilmoqda (pending): receiptga hech narsa tushmaydi, drift ham hisoblanmaydi; keyingi
// applied birinchi natija sifatida keladi (istisnodan keyingidek).
func TestAppBlockPendingSendsNothing(t *testing.T) {
	w := newWorld()
	e := w.engine()
	only := hub.OSRules{BlockAppInstall: true}
	w.apps.result = hub.RuleResult{State: hub.RulePending}
	rules, repaired := e.Apply(only, student, false)
	if _, ok := rules["os.blockAppInstall"]; ok || repaired != nil || !e.Pending() {
		t.Fatalf("pending: rules=%+v repaired=%v pending=%v", rules, repaired, e.Pending())
	}
	w.apps.result, w.apps.changed = applied, true
	rules, _ = e.Apply(only, student, false)
	if rules["os.blockAppInstall"] != applied || e.Pending() {
		t.Fatalf("applied: rules=%+v pending=%v", rules, e.Pending())
	}
}

func TestDetectFailed(t *testing.T) {
	w := newWorld()
	w.engine().Apply(all, student, false)
	w.apps.calls, w.wall.calls = nil, nil
	rules, _ := w.engine().DetectFailed(student.SID, all, false)
	want(t, rules, blocked(noDetect))
	if !reflect.DeepEqual(w.apps.calls, []string{"apply"}) || w.wall.calls != nil {
		t.Fatalf("apps=%v wall=%v", w.apps.calls, w.wall.calls)
	}
}

// Boshqa foydalanuvchining admin holati aniqlanmadi: u chiqqach oldingisining `applied`i qaytmaydi, restartda ham.
func TestDetectFailureForAnotherUserDropsLastResult(t *testing.T) {
	w := newWorld()
	w.engine().Apply(all, student, false)
	e := w.engine()
	e.DetectFailed(itAdmin.SID, all, false)
	rules, _ := e.Apply(all, nil, false)
	want(t, rules, blocked(noDetect))
	rules, _ = w.engine().Apply(all, nil, false)
	want(t, rules, blocked(noDetect))
	// Keyingi muvaffaqiyatli tekshiruv belgini olib tashlaydi.
	w.engine().Apply(all, student, false)
	rules, _ = w.engine().Apply(all, nil, false)
	want(t, rules, every(applied))
}

func TestDetectFailureForSameUserKeepsLastResult(t *testing.T) {
	w := newWorld()
	w.engine().Apply(all, student, false)
	w.engine().DetectFailed(student.SID, all, false)
	rules, _ := w.engine().Apply(all, nil, false)
	want(t, rules, every(applied))
}

// Holat o'qilmay turgan paytdagi aniqlash xatosi keyin o'qilgan eski natija bilan bosilib ketmaydi.
func TestDetectFailureWhileStateUnreadable(t *testing.T) {
	w := newWorld()
	w.engine().Apply(all, student, false)
	loadErr := errors.New("band")
	e := NewEngine(Deps{
		LoadState: func() ([]byte, error) { return w.state, loadErr },
		SaveState: func(b []byte) error { w.state = b; return nil },
	})
	only := hub.OSRules{StandardUser: true}
	e.DetectFailed(itAdmin.SID, only, false)
	loadErr = nil
	rules, _ := e.Apply(only, nil, false)
	want(t, rules, map[string]hub.RuleResult{"os.standardUser": noDetect})
}

func TestStateSavedOnlyOnChange(t *testing.T) {
	w := newWorld()
	e := w.engine()
	e.Apply(all, student, false)
	e.Apply(all, student, false)
	if w.saves != 1 {
		t.Fatalf("saves = %d", w.saves)
	}
}

// O'qilmagan holat bo'sh deb yozib yuborilmaydi va keyingi safar qayta o'qiladi.
func TestUnreadableStateIsRetriedNotOverwritten(t *testing.T) {
	w := newWorld()
	w.engine().Apply(all, student, false)
	var loadErr = errors.New("band")
	saves := 0
	e := NewEngine(Deps{
		LoadState: func() ([]byte, error) { return w.state, loadErr },
		SaveState: func([]byte) error { saves++; return nil },
	})
	rules, _ := e.Apply(hub.OSRules{StandardUser: true}, nil, false)
	if rules["os.standardUser"] != notYet || saves != 0 {
		t.Fatalf("rules=%+v saves=%d", rules, saves)
	}
	loadErr = nil
	rules, _ = e.Apply(hub.OSRules{StandardUser: true}, nil, false)
	if rules["os.standardUser"] != applied {
		t.Fatalf("rules = %+v", rules)
	}
}
