//go:build !windows

package osrules

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

func rd(t *testing.T, root, rel string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(root, rel))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func wr(t *testing.T, root, rel, data string) {
	t.Helper()
	p := filepath.Join(root, rel)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(data), 0o644); err != nil {
		t.Fatal(err)
	}
}

func haveAll(string) bool  { return true }
func haveNone(string) bool { return false }

// pkVer `pkaction --version` ga shu versiyani beradigan Runner.
func pkVer(v string) Runner {
	return func(string, ...string) (string, error) { return "pkaction version " + v + "\n", nil }
}

var pk124 = pkVer("124")

func TestPolkitRuleExcludesRootAndBlocksPackageActions(t *testing.T) {
	rootCheck := strings.Index(PolkitRule, `subject.user === "root"`)
	no := strings.Index(PolkitRule, "polkit.Result.NO;")
	if rootCheck < 0 || no < 0 || rootCheck > no {
		t.Fatalf("root istisnosi taqiqdan oldin bo'lishi kerak:\n%s", PolkitRule)
	}
	for _, id := range []string{"org.freedesktop.packagekit.", "org.freedesktop.Flatpak.", "io.snapcraft."} {
		if !strings.Contains(PolkitRule, `"`+id+`"`) {
			t.Errorf("%s taqiqlanmagan", id)
		}
	}
}

func TestPolkitApplyWritesRuleReadsBackAndIsStable(t *testing.T) {
	root := t.TempDir()
	b := NewPolkitBlock(root, haveAll, pk124, nil)
	res, changed := b.Apply(nil)
	if res != applied || !changed {
		t.Fatalf("%+v %v", res, changed)
	}
	if got := rd(t, root, polkitRulePath); got != PolkitRule {
		t.Fatalf("fayl matni: %q", got)
	}
	if fi, _ := os.Stat(filepath.Join(root, polkitRulePath)); fi.Mode().Perm() != 0o644 {
		t.Fatalf("ruxsat %v", fi.Mode())
	}
	if res, changed := b.Apply(nil); res != applied || changed {
		t.Fatalf("ikkinchi chaqiruv o'zgarmasligi kerak: %+v %v", res, changed)
	}
}

func TestPolkitMissingIsFailedAndWritesNothing(t *testing.T) {
	root := t.TempDir()
	res, _ := NewPolkitBlock(root, haveNone, pk124, nil).Apply(nil)
	if res.State != hub.RuleFailed || res.Code != "polkit_missing" {
		t.Fatalf("%+v", res)
	}
	if exists(root, polkitRulePath) {
		t.Fatal("polkit yo'q: qoida fayli yozilmasligi kerak")
	}
}

// pkaction yo'q: polkitd bor, lekin versiya noma'lum — fail-closed, fayl yozilmaydi.
func TestPolkitDaemonWithoutPkactionIsUnknownVersionAndFailsClosed(t *testing.T) {
	root := t.TempDir()
	wr(t, root, "usr/lib/polkit-1/polkitd", "")
	res, _ := NewPolkitBlock(root, haveNone, pk124, nil).Apply(nil)
	if res.State != hub.RuleFailed || res.Code != "polkit_too_old" || exists(root, polkitRulePath) {
		t.Fatalf("%+v", res)
	}
}

func TestPolkitVersionGate(t *testing.T) {
	for v, ok := range map[string]bool{"0.105": false, "0.106": true, "0.120": true, "0.99": false, "121": true, "124": true, "120": false, "1.5": false, "x": false} {
		root := t.TempDir()
		res, _ := NewPolkitBlock(root, haveAll, pkVer(v), nil).Apply(nil)
		if (res == applied) != ok || (!ok && (res.Code != "polkit_too_old" || exists(root, polkitRulePath))) {
			t.Errorf("%s: %+v (qoida yozildi=%v)", v, res, exists(root, polkitRulePath))
		}
	}
}

func TestPolkitUnreadableVersionFailsClosed(t *testing.T) {
	bad := func(string, ...string) (string, error) { return "", errors.New("pkaction ishlamadi") }
	res, _ := NewPolkitBlock(t.TempDir(), haveAll, bad, nil).Apply(nil)
	if res.State != hub.RuleFailed || res.Code != "polkit_too_old" {
		t.Fatalf("%+v", res)
	}
}

func TestPolkitSuspendRemovesFileAndApplyReturnsIt(t *testing.T) {
	root := t.TempDir()
	b := NewPolkitBlock(root, haveAll, pk124, nil)
	b.Apply(nil)
	if err := b.Suspend(); err != nil || exists(root, polkitRulePath) {
		t.Fatalf("olib turish: %v, fayl bor=%v", err, exists(root, polkitRulePath))
	}
	if err := b.Suspend(); err != nil {
		t.Fatalf("fayl yo'q bo'lsa ham xato emas: %v", err)
	}
	if res, _ := b.Apply(nil); res != applied || !exists(root, polkitRulePath) {
		t.Fatalf("qaytmadi: %+v", res)
	}
	if err := b.Restore(); err != nil || exists(root, polkitRulePath) {
		t.Fatalf("qoida o'chganda fayl olib tashlanishi kerak: %v", err)
	}
}

func TestDeletedPolkitFileIsRewrittenAndEngineReportsRepaired(t *testing.T) {
	root := t.TempDir()
	e := NewEngine(Deps{AppBlock: NewPolkitBlock(root, haveAll, pk124, nil)})
	r := hub.OSRules{BlockAppInstall: true}
	if _, repaired := e.Apply(r, student, false); len(repaired) != 1 {
		t.Fatalf("birinchi qo'llash ham qayta yozish: %v", repaired)
	}
	if _, repaired := e.Apply(r, student, false); len(repaired) != 0 {
		t.Fatalf("o'zgarmagan: %v", repaired)
	}
	if err := os.Remove(filepath.Join(root, polkitRulePath)); err != nil {
		t.Fatal(err)
	}
	rules, repaired := e.Apply(r, student, false)
	if rules[keyBlockAppInstall] != applied || len(repaired) != 1 || repaired[0] != keyBlockAppInstall || !exists(root, polkitRulePath) {
		t.Fatalf("%+v %v", rules, repaired)
	}
}

func TestSuspensionLiftRestoresPolkitRuleWithoutRepaired(t *testing.T) {
	root := t.TempDir()
	e := NewEngine(Deps{AppBlock: NewPolkitBlock(root, haveAll, pk124, nil)})
	r := hub.OSRules{BlockAppInstall: true}
	e.Apply(r, student, false)
	if rules, _ := e.Apply(r, student, true); rules[keyBlockAppInstall].Code != "suspended" || exists(root, polkitRulePath) {
		t.Fatalf("olib turilmadi: %+v", rules)
	}
	rules, repaired := e.Apply(r, student, false)
	if rules[keyBlockAppInstall] != applied || len(repaired) != 0 || !exists(root, polkitRulePath) {
		t.Fatalf("%+v %v", rules, repaired)
	}
}

// fakeDconf `dconf update` chaqiruvlarini yozadi.
type fakeDconf struct {
	calls []string
	err   error
}

func (f *fakeDconf) run(name string, args ...string) (string, error) {
	f.calls = append(f.calls, strings.Join(append([]string{name}, args...), " "))
	return "", f.err
}

// gnome GNOME Shell va sxemasi bor ildiz.
func gnome(t *testing.T) string {
	root := t.TempDir()
	wr(t, root, "usr/bin/gnome-shell", "")
	wr(t, root, "usr/share/glib-2.0/schemas/org.gnome.desktop.background.gschema.xml", "")
	return root
}

func TestDconfWallpaperWritesProfileLocksAndUpdates(t *testing.T) {
	root, f := gnome(t), &fakeDconf{}
	w := NewDconfWallpaper(root, f.run, haveAll, nil)
	changed, err := w.Lock("uid:1000")
	if err != nil || !changed {
		t.Fatalf("%v %v", changed, err)
	}
	if got := rd(t, root, dconfProfilePath); got != "user-db:user\nsystem-db:local\n" {
		t.Fatalf("profil: %q", got)
	}
	lock := rd(t, root, dconfLockPath)
	for _, k := range []string{"/org/gnome/desktop/background/picture-uri\n", "/org/gnome/desktop/background/picture-uri-dark\n", "/org/gnome/desktop/background/picture-options\n"} {
		if !strings.Contains(lock, k) {
			t.Errorf("%s qulflanmagan: %q", k, lock)
		}
	}
	if len(f.calls) != 1 || f.calls[0] != "dconf update" {
		t.Fatalf("buyruqlar: %v", f.calls)
	}
	// Ikkinchi chaqiruv: o'zgarish yo'q, dconf update qayta ishlamaydi.
	if changed, err := w.Lock("uid:1000"); err != nil || changed || len(f.calls) != 1 {
		t.Fatalf("%v %v %v", changed, err, f.calls)
	}
}

func TestDconfProfileKeepsOtherLinesAndAddsMissingOne(t *testing.T) {
	root, f := gnome(t), &fakeDconf{}
	wr(t, root, dconfProfilePath, "user-db:user\nsystem-db:site")
	if _, err := NewDconfWallpaper(root, f.run, haveAll, nil).Lock("uid:1000"); err != nil {
		t.Fatal(err)
	}
	if got := rd(t, root, dconfProfilePath); got != "user-db:user\nsystem-db:site\nsystem-db:local\n" {
		t.Fatalf("%q", got)
	}
}

func TestDconfProfileWithoutUserDbIsCodedConflict(t *testing.T) {
	root, f := gnome(t), &fakeDconf{}
	wr(t, root, dconfProfilePath, "system-db:site\n")
	_, err := NewDconfWallpaper(root, f.run, haveAll, nil).Lock("uid:1000")
	var ce *CodedError
	if !errors.As(err, &ce) || ce.Code != "dconf_profile_conflict" {
		t.Fatalf("%v", err)
	}
	if rd(t, root, dconfProfilePath) != "system-db:site\n" || exists(root, dconfLockPath) || len(f.calls) != 0 {
		t.Fatal("ziddiyatli profilga tegilmasligi kerak")
	}
}

func TestDconfMissingOrNotGnomeIsUnsupported(t *testing.T) {
	if NewDconfWallpaper(gnome(t), (&fakeDconf{}).run, haveNone, nil) != nil {
		t.Fatal("dconf yo'q: nil (engine `unsupported` beradi)")
	}
	if NewDconfWallpaper(t.TempDir(), (&fakeDconf{}).run, haveAll, nil) != nil {
		t.Fatal("GNOME emas: nil")
	}
	// KDE/Cinnamon: sxema paketi (gsettings-desktop-schemas) bor, gnome-shell yo'q.
	kde := t.TempDir()
	wr(t, kde, "usr/share/glib-2.0/schemas/org.gnome.desktop.background.gschema.xml", "")
	if NewDconfWallpaper(kde, (&fakeDconf{}).run, haveAll, nil) != nil {
		t.Fatal("gnome-shell yo'q: nil")
	}
	e := NewEngine(Deps{Wallpaper: NewDconfWallpaper(t.TempDir(), nil, haveNone, nil)})
	rules, _ := e.Apply(hub.OSRules{LockWallpaper: true}, student, false)
	if rules[keyLockWallpaper].State != hub.RuleUnsupported {
		t.Fatalf("%+v", rules)
	}
}

func TestDconfUnlockAllRemovesOurLockOnly(t *testing.T) {
	root, f := gnome(t), &fakeDconf{}
	w := NewDconfWallpaper(root, f.run, haveAll, nil)
	w.Lock("uid:1000")
	// Admin konsoli: mashina darajasidagi qulf qoladi (per-SID Unlock hech narsa qilmaydi).
	if err := w.Unlock("uid:1000"); err != nil || !exists(root, dconfLockPath) {
		t.Fatalf("Unlock qulfni olmasligi kerak: %v", err)
	}
	if err := w.UnlockAll(); err != nil || exists(root, dconfLockPath) {
		t.Fatalf("UnlockAll: %v", err)
	}
	if !exists(root, dconfProfilePath) {
		t.Fatal("profilga tegilmaydi")
	}
	if len(f.calls) != 2 {
		t.Fatalf("qulf olingach dconf update: %v", f.calls)
	}
	if err := w.UnlockAll(); err != nil || len(f.calls) != 2 {
		t.Fatalf("qulf yo'q: update kerak emas: %v %v", err, f.calls)
	}
}

func TestDconfUpdateFailureIsApplyFailed(t *testing.T) {
	root := gnome(t)
	f := &fakeDconf{err: errors.New("boom")}
	e := NewEngine(Deps{Wallpaper: NewDconfWallpaper(root, f.run, haveAll, nil)})
	rules, _ := e.Apply(hub.OSRules{LockWallpaper: true}, student, false)
	if rules[keyLockWallpaper] != noApply {
		t.Fatalf("%+v", rules)
	}
}

func TestEngineUsesCodedErrorForWallpaper(t *testing.T) {
	root, f := gnome(t), &fakeDconf{}
	wr(t, root, dconfProfilePath, "system-db:site\n")
	e := NewEngine(Deps{Wallpaper: NewDconfWallpaper(root, f.run, haveAll, nil)})
	rules, _ := e.Apply(hub.OSRules{LockWallpaper: true}, student, false)
	if got := rules[keyLockWallpaper]; got.State != hub.RuleFailed || got.Code != "dconf_profile_conflict" {
		t.Fatalf("%+v", got)
	}
}

func TestLinuxStandardUserFollowsEngineSemantics(t *testing.T) {
	root := t.TempDir()
	e := NewEngine(Deps{AppBlock: NewPolkitBlock(root, haveAll, pk124, nil)})
	unixAdmin := &hub.ConsoleUser{SID: "uid:1000", Name: "alice", Admin: true}
	rules, _ := e.Apply(all, unixAdmin, false)
	if rules[keyStandardUser] != isAdmin {
		t.Fatalf("%+v", rules)
	}
	// Taqiq administratorga ham amal qiladi; root o'rnatishi polkit'dan o'tmaydi (qoida root'ni istisno qiladi).
	if rules[keyBlockAppInstall] != applied {
		t.Fatalf("%+v", rules)
	}
}

func TestRemoveLinuxDeletesBothFilesAndRecompilesOnce(t *testing.T) {
	root, f := gnome(t), &fakeDconf{}
	NewPolkitBlock(root, haveAll, pk124, nil).Apply(nil)
	NewDconfWallpaper(root, f.run, haveAll, nil).Lock("uid:1")
	f.calls = nil
	if err := RemoveLinux(root, f.run, haveAll); err != nil {
		t.Fatal(err)
	}
	if exists(root, polkitRulePath) || exists(root, dconfLockPath) || len(f.calls) != 1 {
		t.Fatalf("%v", f.calls)
	}
	if err := RemoveLinux(root, f.run, haveAll); err != nil || len(f.calls) != 1 {
		t.Fatalf("ikkinchi marta hech narsa qilmaydi: %v %v", err, f.calls)
	}
}

// failOnce birinchi `dconf update`da yiqiladi.
type failOnce struct {
	fakeDconf
	failed bool
}

func (f *failOnce) run(name string, args ...string) (string, error) {
	out, _ := f.fakeDconf.run(name, args...)
	if !f.failed {
		f.failed = true
		return out, errors.New("boom")
	}
	return out, nil
}

func TestFailedDconfUpdateOnUnlockIsRetriedUntilItConverges(t *testing.T) {
	root := gnome(t)
	f := &failOnce{}
	w := NewDconfWallpaper(root, (&fakeDconf{}).run, haveAll, nil)
	if _, err := w.Lock("uid:1"); err != nil {
		t.Fatal(err)
	}
	w = NewDconfWallpaper(root, f.run, haveAll, nil)
	if err := w.UnlockAll(); err == nil {
		t.Fatal("update yiqildi: xato kerak")
	}
	if !exists(root, dconfLockPath) {
		t.Fatal("update yiqilsa qulf fayli qaytishi kerak (keyingi tekshiruv qayta urinadi)")
	}
	if err := w.UnlockAll(); err != nil || exists(root, dconfLockPath) || len(f.calls) != 2 {
		t.Fatalf("%v %v", err, f.calls)
	}
	if err := w.UnlockAll(); err != nil || len(f.calls) != 2 {
		t.Fatalf("yaqinlashgach update kerak emas: %v %v", err, f.calls)
	}
}

func TestRemoveLinuxWithoutDconfJustRemovesTheFile(t *testing.T) {
	root, f := t.TempDir(), &fakeDconf{err: errors.New("dconf yo'q")}
	wr(t, root, dconfLockPath, "x")
	if err := RemoveLinux(root, f.run, haveNone); err != nil || exists(root, dconfLockPath) || len(f.calls) != 0 {
		t.Fatalf("%v %v", err, f.calls)
	}
}
