package applocker

import (
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

const (
	demandStart  = 3
	calculator   = "Microsoft.WindowsCalculator"
	msPublisher  = "CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US"
	intuneParent = "./Vendor/MSFT/AppLocker/ApplicationLaunchRestrictions/Intune"
)

var (
	applied     = hub.RuleResult{State: hub.RuleApplied}
	unavailable = hub.RuleResult{State: hub.RuleFailed, Code: "applocker_unavailable"}
	existing    = hub.RuleResult{State: hub.RuleFailed, Code: "existing_policy"}
	conflict    = hub.RuleResult{State: hub.RuleFailed, Code: "domain_policy_conflict"}
)

// fakeSystem MDM bridge, AppIDSvc va diskdagi MDM fayllarining xotiradagi nusxasi.
type fakeSystem struct {
	build    int
	domain   bool
	srp      bool
	inst     []Instance
	files    *int // nil — har yozuvga bitta fayl
	packages []Package
	start    uint32
	running  bool

	noStart    bool  // StartService xizmatni ishga tushirmaydi
	dropWrites bool  // Write "muvaffaqiyatli", lekin yozuv paydo bo'lmaydi
	raw        bool  // bridge Policy'ni decode qilib qaytaradi
	blind      bool  // SYSTEM bo'lmagan jarayon: bridge hech narsani ko'rmaydi va o'chirmaydi
	removeErr  error // RemoveOurs xatosi
	filesErr   error // PolicyFiles xatosi (MDM katalogini sanab bo'lmadi)
	instErr    error // Instances xatosi (bridge buzuq yoki javob bermayapti)
	restoreErr error // RestoreService xatosi
	onWrite    func()
	calls      []string
}

func (f *fakeSystem) call(s string) { f.calls = append(f.calls, s) }

func (f *fakeSystem) Build() (int, error)         { return f.build, nil }
func (f *fakeSystem) DomainJoined() (bool, error) { return f.domain, nil }
func (f *fakeSystem) SrpV2Rules() (bool, error)   { return f.srp, nil }

func (f *fakeSystem) Instances() ([]Instance, error) {
	f.call("instances")
	if f.instErr != nil {
		return nil, f.instErr
	}
	if f.blind {
		return nil, nil
	}
	out := slices.Clone(f.inst)
	if f.raw {
		for i := range out {
			out[i].Policy = html.UnescapeString(out[i].Policy)
		}
	}
	return out, nil
}

func (f *fakeSystem) Write(id, policy string) error {
	f.call("write " + id)
	if f.onWrite != nil {
		f.onWrite()
	}
	if f.dropWrites {
		return nil
	}
	f.inst = slices.DeleteFunc(f.inst, func(in Instance) bool { return in.ParentID == ParentID && in.InstanceID == id })
	f.inst = append(f.inst, Instance{Class: class(id), ParentID: ParentID, InstanceID: id, Policy: policy})
	return nil
}

func (f *fakeSystem) RemoveOurs() error {
	f.call("remove")
	if f.removeErr != nil || f.blind {
		return f.removeErr
	}
	f.inst = slices.DeleteFunc(f.inst, func(in Instance) bool { return in.ParentID == ParentID })
	return nil
}

func (f *fakeSystem) PolicyFiles() (int, error) {
	if f.filesErr != nil {
		return 0, f.filesErr
	}
	if f.files != nil {
		return *f.files, nil
	}
	return len(f.inst), nil
}

func (f *fakeSystem) Packages() ([]Package, error) {
	f.call("packages")
	return f.packages, nil
}

func (f *fakeSystem) Service() (uint32, bool, error) { return f.start, f.running, nil }

func (f *fakeSystem) StartService() error {
	f.call("start")
	f.start, f.running = autoStart, !f.noStart
	return nil
}

func (f *fakeSystem) RestoreService(start uint32) error {
	f.call(fmt.Sprintf("restore-service %d", start))
	if f.restoreErr != nil {
		return f.restoreErr
	}
	f.start = start
	return nil
}

func (f *fakeSystem) ours(id string) (Instance, bool) {
	i := slices.IndexFunc(f.inst, func(in Instance) bool { return in.ParentID == ParentID && in.InstanceID == id })
	if i < 0 {
		return Instance{}, false
	}
	return f.inst[i], true
}

// changes — tizimni o'zgartiradigan chaqiruvlar (yo'q bo'lsa nil).
func (f *fakeSystem) changes() []string {
	var out []string
	for _, c := range f.calls {
		if c != "instances" && c != "packages" {
			out = append(out, c)
		}
	}
	return out
}

type world struct {
	sys  *fakeSystem
	dir  string
	now  time.Time
	logs []string
}

func newWorld(t *testing.T) *world {
	return &world{
		sys: &fakeSystem{build: 26300, start: demandStart,
			packages: []Package{{msPublisher, calculator}, {msPublisher, "Microsoft.WindowsStore"}}},
		dir: t.TempDir(),
		now: time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC),
	}
}

func (w *world) journal() string  { return filepath.Join(w.dir, "applocker-journal.json") }
func (w *world) snapshot() string { return filepath.Join(w.dir, "appx-snapshot.json") }

func (w *world) block() *Block {
	b := New(w.sys, w.journal(), w.snapshot(), func() time.Time { return w.now })
	b.Log = func(format string, args ...any) { w.logs = append(w.logs, fmt.Sprintf(format, args...)) }
	return b
}

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func mustApply(t *testing.T, b *Block, want hub.RuleResult, wantChanged bool) {
	t.Helper()
	got, changed := b.Apply(nil)
	if got != want || changed != wantChanged {
		t.Fatalf("Apply = %+v, %v; kutilgan %+v, %v", got, changed, want, wantChanged)
	}
}

func TestOldBuildUnsupported(t *testing.T) {
	w := newWorld(t)
	w.sys.build = 18363
	mustApply(t, w.block(), hub.RuleResult{State: hub.RuleUnsupported, Code: "os_version"}, false)
	if w.sys.calls != nil {
		t.Fatalf("calls = %v", w.sys.calls)
	}
}

func TestForeignInstanceUntouched(t *testing.T) {
	foreign := Instance{Class: class("EXE"), ParentID: intuneParent, InstanceID: "EXE", Policy: "&lt;RuleCollection/&gt;"}

	w := newWorld(t)
	w.sys.inst = []Instance{foreign}
	mustApply(t, w.block(), existing, false)
	if c := w.sys.changes(); c != nil || exists(w.journal()) {
		t.Fatalf("o'zgartirildi: %v", c)
	}

	// Biz qo'llagandan keyin paydo bo'lgan begona yozuv ham: o'zimiznikiga ham tegilmaydi.
	w = newWorld(t)
	b := w.block()
	mustApply(t, b, applied, false)
	w.sys.inst = append(w.sys.inst, foreign)
	w.sys.calls, w.now = nil, w.now.Add(6*time.Minute)
	mustApply(t, b, existing, false)
	if c := w.sys.changes(); c != nil {
		t.Fatalf("o'zgartirildi: %v", c)
	}
}

// Begona yozuv olib tashlangach Restore/Suspend keshlangan existing_policy hukmini tashlaydi (jurnal yo'q — remove
// chaqirilmaydi), readInterval kutilmaydi.
func TestRestoreClearsCachedVerdict(t *testing.T) {
	foreign := Instance{Class: class("EXE"), ParentID: intuneParent, InstanceID: "EXE", Policy: "&lt;RuleCollection/&gt;"}
	for name, reset := range map[string]func(*Block) error{
		"Restore": (*Block).Restore,
		"Suspend": (*Block).Suspend,
	} {
		w := newWorld(t)
		w.sys.inst = []Instance{foreign}
		b := w.block()
		mustApply(t, b, existing, false)
		w.sys.inst = nil
		if err := reset(b); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		// Soat siljimaydi: eski hukm keshdan qaytsa, natija existing_policy bo'lib qolardi.
		mustApply(t, b, applied, false)
	}
}

func TestSrpV2Rules(t *testing.T) {
	for _, c := range []struct {
		domain bool
		want   hub.RuleResult
	}{{false, existing}, {true, conflict}} {
		w := newWorld(t)
		w.sys.srp, w.sys.domain = true, c.domain
		mustApply(t, w.block(), c.want, false)
		if ch := w.sys.changes(); ch != nil {
			t.Fatalf("domain=%v: o'zgartirildi: %v", c.domain, ch)
		}
	}
}

func TestFilesBeforeFirstWriteAreForeign(t *testing.T) {
	w := newWorld(t)
	three := 3
	w.sys.files = &three
	mustApply(t, w.block(), existing, false)
	if c := w.sys.changes(); c != nil {
		t.Fatalf("o'zgartirildi: %v", c)
	}
}

func TestEmptyPackagesWritesNothing(t *testing.T) {
	for _, pkgs := range [][]Package{nil, {{"", calculator}, {msPublisher, ""}}} {
		w := newWorld(t)
		w.sys.packages = pkgs
		mustApply(t, w.block(), unavailable, false)
		if c := w.sys.changes(); c != nil || exists(w.journal()) || exists(w.snapshot()) {
			t.Fatalf("%v: o'zgartirildi: %v", pkgs, c)
		}
	}
}

func TestAppliedOnlyWhenReadBackFilesAndServiceRunning(t *testing.T) {
	zero := 0
	for name, c := range map[string]struct {
		setup func(*fakeSystem)
		want  hub.RuleResult
	}{
		"hammasi bor":                   {func(*fakeSystem) {}, applied},
		"bridge decode qilib qaytaradi": {func(f *fakeSystem) { f.raw = true }, applied},
		"yozuv o'qilmadi":               {func(f *fakeSystem) { f.dropWrites = true }, unavailable},
		"fayl yo'q":                     {func(f *fakeSystem) { f.files = &zero }, unavailable},
		"xizmat ishlamayapti":           {func(f *fakeSystem) { f.noStart = true }, unavailable},
	} {
		w := newWorld(t)
		c.setup(w.sys)
		if got, changed := w.block().Apply(nil); got != c.want || changed {
			t.Fatalf("%s: %+v, %v", name, got, changed)
		}
		if !slices.Contains(w.sys.calls, "write EXE") || !slices.Contains(w.sys.calls, "start") {
			t.Fatalf("%s: calls = %v", name, w.sys.calls)
		}
	}
}

// Bridge xatosi yoki qayta o'qib bo'lmaslik har Step'da PowerShell'ni qayta ishga tushirmaydi (Step goroutine'i band
// bo'lardi): keyingi urinish 5 daqiqadan keyin.
func TestBridgeFailureRetriedAfterFiveMinutes(t *testing.T) {
	for name, c := range map[string]struct {
		setup func(*fakeSystem)
		retry string
	}{
		"qayta o'qilmadi":  {func(f *fakeSystem) { f.dropWrites = true }, "write EXE"},
		"Instances xatosi": {func(f *fakeSystem) { f.instErr = errors.New("WMI javob bermadi") }, "instances"},
	} {
		w := newWorld(t)
		c.setup(w.sys)
		b := w.block()
		mustApply(t, b, unavailable, false)
		w.sys.calls, w.now = nil, w.now.Add(time.Minute)
		mustApply(t, b, unavailable, false)
		if w.sys.calls != nil {
			t.Fatalf("%s: 1 daqiqada: %v", name, w.sys.calls)
		}
		w.now = w.now.Add(5 * time.Minute)
		mustApply(t, b, unavailable, false)
		if !slices.Contains(w.sys.calls, c.retry) {
			t.Fatalf("%s: 6 daqiqada qayta urinilmadi: %v", name, w.sys.calls)
		}
	}
}

func TestJournalWrittenBeforeFirstWrite(t *testing.T) {
	w := newWorld(t)
	var seen *journal
	w.sys.onWrite = func() {
		if seen != nil {
			return
		}
		raw, err := os.ReadFile(w.journal())
		if err != nil {
			t.Fatalf("birinchi Write'da jurnal yo'q: %v", err)
		}
		seen = &journal{}
		if err := json.Unmarshal(raw, seen); err != nil {
			t.Fatal(err)
		}
		if !exists(w.snapshot()) {
			t.Fatal("birinchi Write'da paketlar ro'yxati yo'q")
		}
	}
	mustApply(t, w.block(), applied, false)
	if seen == nil || seen.StartType != demandStart || len(seen.Written) != 4 {
		t.Fatalf("jurnal = %+v", seen)
	}
}

func TestDriftReapplied(t *testing.T) {
	w := newWorld(t)
	b := w.block()
	mustApply(t, b, applied, false)
	w.sys.inst = slices.DeleteFunc(w.sys.inst, func(in Instance) bool { return in.InstanceID == "EXE" })
	w.sys.calls, w.now = nil, w.now.Add(6*time.Minute)
	mustApply(t, b, applied, true)
	if c := w.sys.changes(); !slices.Equal(c, []string{"write EXE"}) {
		t.Fatalf("o'zgarishlar = %v", c)
	}
	// Helper qayta ishga tushganda ham (xotira bo'sh) jurnal bo'yicha drift.
	w.sys.inst = slices.DeleteFunc(w.sys.inst, func(in Instance) bool { return in.InstanceID == "MSI" })
	mustApply(t, w.block(), applied, true)
}

var telegram = []hub.AllowedApp{{Name: "Telegram", Publisher: "O=TELEGRAM FZ-LLC, L=DUBAI, C=AE", Product: "TELEGRAM DESKTOP"}}

// Ruxsat ro'yxati o'zgarishi: keshlangan natija ushlab turmaydi (5 daqiqa kutilmaydi), qayta yozish drift emas;
// ro'yxat o'zgarmaganda mashinadagi o'zgarish esa drift.
func TestAllowListChangeRewritesWithoutDrift(t *testing.T) {
	w := newWorld(t)
	b := w.block()
	mustApply(t, b, applied, false)

	w.sys.calls, w.now = nil, w.now.Add(time.Minute)
	if got, changed := b.Apply(telegram); got != applied || changed {
		t.Fatalf("ro'yxat qo'shilganda: %+v %v", got, changed)
	}
	if c := w.sys.changes(); !slices.Equal(c, []string{"write EXE", "write MSI"}) {
		t.Fatalf("o'zgarishlar = %v", c)
	}
	exe, _ := w.sys.ours("EXE")
	if !strings.Contains(html.UnescapeString(exe.Policy), "TELEGRAM DESKTOP") {
		t.Fatalf("EXE: %s", exe.Policy)
	}

	// Helper qayta ishga tushgan (xotira bo'sh): ro'yxat o'zgarmagan, mashinada kimdir qoidani olib tashlagan: drift.
	w.sys.inst = slices.DeleteFunc(w.sys.inst, func(in Instance) bool { return in.InstanceID == "EXE" })
	if got, changed := w.block().Apply(telegram); got != applied || !changed {
		t.Fatalf("drift: %+v %v", got, changed)
	}

	// Ro'yxatdan olib tashlash ham drift emas.
	w.sys.calls = nil
	b = w.block()
	if got, changed := b.Apply(nil); got != applied || changed {
		t.Fatalf("ro'yxat bo'shatilganda: %+v %v", got, changed)
	}
	exe, _ = w.sys.ours("EXE")
	if strings.Contains(html.UnescapeString(exe.Policy), "TELEGRAM") {
		t.Fatalf("EXE'da qoida qoldi: %s", exe.Policy)
	}
}

func TestSteadyStateReadsAtMostEveryFiveMinutes(t *testing.T) {
	w := newWorld(t)
	b := w.block()
	mustApply(t, b, applied, false)
	w.sys.calls, w.now = nil, w.now.Add(time.Minute)
	mustApply(t, b, applied, false)
	if slices.Contains(w.sys.calls, "instances") {
		t.Fatalf("1 daqiqada Instances o'qildi: %v", w.sys.calls)
	}
	w.now = w.now.Add(5 * time.Minute)
	mustApply(t, b, applied, false)
	if !slices.Contains(w.sys.calls, "instances") {
		t.Fatalf("6 daqiqada Instances o'qilmadi: %v", w.sys.calls)
	}
}

func TestAppxSnapshotSurvivesSuspend(t *testing.T) {
	w := newWorld(t)
	b := w.block()
	mustApply(t, b, applied, false)
	if err := b.Suspend(); err != nil {
		t.Fatal(err)
	}
	if _, ok := w.sys.ours("EXE"); ok || !slices.Contains(w.sys.calls, "remove") {
		t.Fatalf("Suspend qoidalarni olib tashlamadi: %v", w.sys.calls)
	}
	// Har Step'dagi keyingi Suspend hech narsa chaqirmaydi.
	w.sys.calls = nil
	if err := b.Suspend(); err != nil || w.sys.calls != nil {
		t.Fatalf("%v %v", err, w.sys.calls)
	}

	w.sys.packages = append(w.sys.packages, Package{"CN=O'quvchi", "Student.Game"})
	// Olib turishdan qaytish drift emas.
	mustApply(t, b, applied, false)
	store, _ := w.sys.ours("StoreApps")
	if strings.Contains(html.UnescapeString(store.Policy), "Student.Game") || !strings.Contains(store.Policy, calculator) {
		t.Fatalf("StoreApps: %s", store.Policy)
	}
	if slices.Contains(w.sys.calls, "packages") {
		t.Fatalf("paketlar qayta o'qildi: %v", w.sys.calls)
	}
}

func TestRestoreRemovesOursAndServiceErrorIsNotFatal(t *testing.T) {
	w := newWorld(t)
	b := w.block()
	mustApply(t, b, applied, false)
	w.sys.restoreErr = errors.New("kirish rad etildi")
	if err := b.Restore(); err != nil {
		t.Fatal(err)
	}
	if len(w.sys.inst) != 0 || !slices.Contains(w.sys.calls, "remove") || !slices.Contains(w.sys.calls, "restore-service 3") {
		t.Fatalf("inst=%v calls=%v", w.sys.inst, w.sys.calls)
	}
	if len(w.logs) == 0 || exists(w.snapshot()) {
		t.Fatalf("logs=%v snapshot=%v", w.logs, exists(w.snapshot()))
	}
	// Avvalgi start turi jurnalda qoladi; har Step'da qayta urinilmaydi.
	raw, err := os.ReadFile(w.journal())
	if err != nil || !strings.Contains(string(raw), `"startType":3`) {
		t.Fatalf("jurnal: %s %v", raw, err)
	}
	w.sys.calls = nil
	if err := b.Restore(); err != nil || w.sys.calls != nil {
		t.Fatalf("%v %v", err, w.sys.calls)
	}

	// Qayta yoqilganda avvalgi start turi o'zgarmaydi (xizmat endi Automatic).
	mustApply(t, b, applied, false)
	w.sys.restoreErr = nil
	if err := w.block().Restore(); err != nil || !slices.Contains(w.sys.calls, "restore-service 3") || exists(w.journal()) {
		t.Fatalf("%v calls=%v journal=%v", err, w.sys.calls, exists(w.journal()))
	}
}

// Olib tashlash isbotlanmasa (xato yoki bridge hech narsani ko'rmayapti, fayllar esa bor) jurnal va paketlar
// ro'yxati qoladi.
func TestRestoreFailureKeepsJournal(t *testing.T) {
	for name, setup := range map[string]func(*fakeSystem){
		"RemoveOurs xatosi":  func(f *fakeSystem) { f.removeErr = errors.New("kirish rad etildi") },
		"bridge ko'rmayapti": func(f *fakeSystem) { f.blind = true },
	} {
		w := newWorld(t)
		mustApply(t, w.block(), applied, false)
		setup(w.sys)
		if err := w.block().Restore(); err == nil {
			t.Fatalf("%s: Restore xatosiz", name)
		}
		if !exists(w.journal()) || !exists(w.snapshot()) || slices.ContainsFunc(w.sys.calls, func(c string) bool {
			return strings.HasPrefix(c, "restore-service")
		}) {
			t.Fatalf("%s: journal=%v snapshot=%v calls=%v", name, exists(w.journal()), exists(w.snapshot()), w.sys.calls)
		}
	}
}

func TestRestoreWithoutJournalDoesNothing(t *testing.T) {
	w := newWorld(t)
	b := w.block()
	if err := b.Restore(); err != nil || w.sys.calls != nil {
		t.Fatalf("%v %v", err, w.sys.calls)
	}
	if err := b.Suspend(); err != nil || w.sys.calls != nil {
		t.Fatalf("%v %v", err, w.sys.calls)
	}
}

// Uninstall administrator sifatida: yozilgan qoidalarni faqat SYSTEM vazifasi (asSystem) olib tashlaydi, natija
// jurnaldan qayta o'qiladi.
func TestRestoreViaSystemTask(t *testing.T) {
	w := newWorld(t)
	called := false
	if err := w.block().RestoreVia(func() error { called = true; return nil }); err != nil || called {
		t.Fatalf("jurnalsiz: %v called=%v", err, called)
	}

	// SYSTEM vazifasi (`applocker-restore`) qoidalarni olib tashladi.
	w = newWorld(t)
	mustApply(t, w.block(), applied, false)
	if err := w.block().RestoreVia(func() error { return w.block().Restore() }); err != nil {
		t.Fatal(err)
	}
	if len(w.sys.inst) != 0 || exists(w.journal()) || exists(w.snapshot()) {
		t.Fatalf("inst=%v journal=%v", w.sys.inst, exists(w.journal()))
	}

	// Vazifa yiqildi, vaqti tugadi yoki "muvaffaqiyatli", lekin jurnalda hali yozilgan: jurnal va ro'yxat qoladi.
	for name, asSystem := range map[string]func() error{
		"xato":            func() error { return errors.New("SYSTEM vazifasi tugamadi") },
		"olib tashlamadi": func() error { return nil },
	} {
		w = newWorld(t)
		mustApply(t, w.block(), applied, false)
		w.sys.calls = nil
		if err := w.block().RestoreVia(asSystem); err == nil {
			t.Fatalf("%s: xatosiz", name)
		}
		if !exists(w.journal()) || !exists(w.snapshot()) || w.sys.calls != nil {
			t.Fatalf("%s: journal=%v snapshot=%v calls=%v", name, exists(w.journal()), exists(w.snapshot()), w.sys.calls)
		}
	}

	// Qoidalar allaqachon olib tashlangan (panelda o'chirilgan), faqat xizmat qaytmagan: vazifa kerak emas.
	w = newWorld(t)
	b := w.block()
	mustApply(t, b, applied, false)
	w.sys.restoreErr = errors.New("rad etildi")
	if err := b.Restore(); err != nil {
		t.Fatal(err)
	}
	w.sys.restoreErr, w.sys.calls, called = nil, nil, false
	if err := w.block().RestoreVia(func() error { called = true; return nil }); err != nil || called {
		t.Fatalf("%v called=%v", err, called)
	}
	if !slices.Equal(w.sys.calls, []string{"restore-service 3"}) || exists(w.journal()) {
		t.Fatalf("calls=%v journal=%v", w.sys.calls, exists(w.journal()))
	}
}

// Jurnalsiz qolgan bizning yozuvlar (masalan, to'xtatilgan xizmatning yozuvi uninstall tozalagandan keyin tushdi)
// begona emas: qoida yoqilsa jurnalga olinadi, o'chirilsa olib tashlanadi. Bizning yozuvsiz fayllar — begona.
func TestOrphanRulesWithoutJournalAreAdopted(t *testing.T) {
	w := newWorld(t)
	mustApply(t, w.block(), applied, false)
	if err := os.Remove(w.journal()); err != nil {
		t.Fatal(err)
	}
	w.sys.calls = nil
	b := w.block()
	mustApply(t, b, applied, false)
	if !exists(w.journal()) {
		t.Fatal("yetim yozuvlar jurnalga olinmadi")
	}
	if err := b.Restore(); err != nil {
		t.Fatal(err)
	}
	if len(w.sys.inst) != 0 || exists(w.journal()) {
		t.Fatalf("yetim yozuvlar olib tashlanmadi: %v", w.sys.inst)
	}
}

// Jurnal yo'qolgan (eski helper'ga qaytilib, uning uninstall'i jurnalni o'chirgan): `applocker-restore` (RestoreAll)
// ParentID ostidagi yozuvlarni baribir olib tashlaydi, begonasiga tegmaydi va jurnal yozmaydi. Bridge ko'rmaydigan
// (SYSTEM bo'lmagan) jarayonda fayllar qolsa — xato, soxta muvaffaqiyat emas.
func TestRestoreAllWithoutJournal(t *testing.T) {
	foreign := Instance{Class: class("EXE"), ParentID: intuneParent, InstanceID: "EXE", Policy: "&lt;RuleCollection/&gt;"}
	w := newWorld(t)
	mustApply(t, w.block(), applied, false)
	w.sys.inst = append(w.sys.inst, foreign)
	if err := os.Remove(w.journal()); err != nil {
		t.Fatal(err)
	}
	if err := w.block().RestoreAll(); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(w.sys.inst, []Instance{foreign}) || exists(w.journal()) {
		t.Fatalf("inst=%v journal=%v", w.sys.inst, exists(w.journal()))
	}

	// Hech narsa yo'q: xato yo'q, jurnal yozilmaydi.
	w = newWorld(t)
	if err := w.block().RestoreAll(); err != nil || exists(w.journal()) {
		t.Fatalf("%v journal=%v", err, exists(w.journal()))
	}

	w = newWorld(t)
	mustApply(t, w.block(), applied, false)
	if err := os.Remove(w.journal()); err != nil {
		t.Fatal(err)
	}
	w.sys.blind = true
	if err := w.block().RestoreAll(); err == nil {
		t.Fatal("bridge ko'rmayapti, fayllar bor: xatosiz")
	}

	// Jurnal bor — avvalgidek Restore (xizmat start turi ham).
	w = newWorld(t)
	mustApply(t, w.block(), applied, false)
	if err := w.block().RestoreAll(); err != nil || len(w.sys.inst) != 0 || exists(w.journal()) ||
		!slices.Contains(w.sys.calls, "restore-service 3") {
		t.Fatalf("%v inst=%v journal=%v calls=%v", err, w.sys.inst, exists(w.journal()), w.sys.calls)
	}
}

// Uninstall (administrator, bridge ko'rmaydi) jurnalsiz: MDM fayllari bo'lsa yoki ularni sanab bo'lmasa SYSTEM
// vazifasi ishga tushadi va uning xatosi qaytadi; fayl yo'q bo'lsa vazifa kerak emas.
func TestRestoreViaWithoutJournal(t *testing.T) {
	w := newWorld(t)
	mustApply(t, w.block(), applied, false)
	if err := os.Remove(w.journal()); err != nil {
		t.Fatal(err)
	}
	w.sys.blind = true
	asSystem := func() error {
		w.sys.blind = false
		defer func() { w.sys.blind = true }()
		return w.block().RestoreAll()
	}
	if err := w.block().RestoreVia(asSystem); err != nil {
		t.Fatal(err)
	}
	if len(w.sys.inst) != 0 || exists(w.journal()) {
		t.Fatalf("inst=%v journal=%v", w.sys.inst, exists(w.journal()))
	}

	for name, c := range map[string]struct {
		setup    func(*fakeSystem)
		asSystem func() error
		wantErr  bool
	}{
		"fayllarni sanab bo'lmadi": {func(f *fakeSystem) { f.filesErr = errors.New("kirish rad etildi") }, nil, false},
		"vazifa xatosi":            {func(*fakeSystem) {}, func() error { return errors.New("SYSTEM vazifasi tugamadi") }, true},
	} {
		w := newWorld(t)
		two := 2
		w.sys.files = &two
		c.setup(w.sys)
		called := false
		err := w.block().RestoreVia(func() error {
			called = true
			if c.asSystem != nil {
				return c.asSystem()
			}
			return nil
		})
		if !called || (err != nil) != c.wantErr {
			t.Fatalf("%s: err=%v called=%v", name, err, called)
		}
	}
}
