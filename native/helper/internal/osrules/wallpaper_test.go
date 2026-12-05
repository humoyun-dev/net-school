package osrules

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

var (
	sidA = student.SID
	sidB = itAdmin.SID
	only = hub.OSRules{LockWallpaper: true}
)

const (
	themesTab  = `Software\Microsoft\Windows\CurrentVersion\Policies\Explorer\NoThemesTab`
	noWallpapr = `Software\Microsoft\Windows\CurrentVersion\Policies\ActiveDesktop\NoChangingWallPaper`
)

// memRegistry policy.Registry'ning xotiradagi nusxasi; kalit — `root\key\name`.
type memRegistry struct {
	values     map[string]uint32
	writes     []string
	unloaded   string // shu SID hive'i yuklanmagan: hamma amal xato
	dropWrites bool   // yozuv "muvaffaqiyatli", lekin qiymat o'zgarmaydi
}

func (r *memRegistry) path(root, key, name string) (string, error) {
	if r.unloaded != "" && root == `HKU\`+r.unloaded {
		return "", errors.New("hive yuklanmagan")
	}
	return root + `\` + key + `\` + name, nil
}

func (r *memRegistry) Read(root, key, name string) (*uint32, error) {
	p, err := r.path(root, key, name)
	if v, ok := r.values[p]; ok && err == nil {
		return &v, nil
	}
	return nil, err
}

func (r *memRegistry) Write(root, key, name string, v uint32) error {
	p, err := r.path(root, key, name)
	if err == nil {
		r.writes = append(r.writes, p)
		if !r.dropWrites {
			r.values[p] = v
		}
	}
	return err
}

func (r *memRegistry) Delete(root, key, name string) error {
	p, err := r.path(root, key, name)
	if err == nil {
		delete(r.values, p)
	}
	return err
}

func val(sid, v string) string { return `HKU\` + sid + `\` + v }

func newWallpaperWorld(t *testing.T) (*memRegistry, string, Wallpaper, *Engine) {
	t.Helper()
	reg := &memRegistry{values: map[string]uint32{}}
	dir := t.TempDir()
	w := NewWallpaper(reg, dir)
	return reg, dir, w, NewEngine(Deps{Wallpaper: w})
}

func journals(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		names = append(names, e.Name())
	}
	return names
}

func mustLock(t *testing.T, w Wallpaper, sid string) {
	t.Helper()
	if _, err := w.Lock(sid); err != nil {
		t.Fatalf("Lock(%s): %v", sid, err)
	}
}

func TestLockIsPerUser(t *testing.T) {
	reg, dir, w, _ := newWallpaperWorld(t)
	mustLock(t, w, sidA)
	mustLock(t, w, sidB)
	for _, sid := range []string{sidA, sidB} {
		if reg.values[val(sid, noWallpapr)] != 1 || reg.values[val(sid, themesTab)] != 1 {
			t.Fatalf("%s qulfi yo'q: %v", sid, reg.values)
		}
	}
	want := []string{"wallpaper-" + sidA + ".json", "wallpaper-" + sidB + ".json"}
	if got := journals(t, dir); !reflect.DeepEqual(got, want) {
		t.Fatalf("jurnallar = %v", got)
	}
	if err := w.Unlock(sidA); err != nil {
		t.Fatal(err)
	}
	if len(reg.values) != 3 || reg.values[val(sidB, noWallpapr)] != 1 {
		t.Fatalf("faqat A qaytishi kerak: %v", reg.values)
	}
}

func TestLockRejectsInvalidSID(t *testing.T) {
	reg, dir, w, _ := newWallpaperWorld(t)
	for _, sid := range []string{"", `..\..\x`, "S-1-5-21-1/../../x"} {
		if _, err := w.Lock(sid); err == nil {
			t.Errorf("Lock(%q) qabul qilindi", sid)
		}
		if err := w.Unlock(sid); err == nil {
			t.Errorf("Unlock(%q) qabul qilindi", sid)
		}
	}
	if reg.writes != nil || journals(t, dir) != nil {
		t.Fatalf("writes=%v", reg.writes)
	}
}

func TestUnverifiedLockIsNotApplied(t *testing.T) {
	reg, _, _, e := newWallpaperWorld(t)
	reg.dropWrites = true
	rules, repaired := e.Apply(only, student, false)
	if rules["os.lockWallpaper"] != noApply || repaired != nil {
		t.Fatalf("rules=%+v repaired=%v", rules, repaired)
	}
}

func TestAdminHiveNeverWritten(t *testing.T) {
	reg, _, _, e := newWallpaperWorld(t)
	e.Apply(only, student, false)
	reg.writes = nil
	rules, _ := e.Apply(only, itAdmin, false)
	if rules["os.lockWallpaper"] != isAdmin {
		t.Fatalf("rules = %+v", rules)
	}
	for _, p := range reg.writes {
		if strings.Contains(p, sidB) {
			t.Fatalf("admin hive'iga yozildi: %s", p)
		}
	}
	if reg.values[val(sidA, noWallpapr)] != 1 {
		t.Fatalf("o'quvchi qulfi yo'qoldi: %v", reg.values)
	}
}

func TestUserBecameAdminIsUnlocked(t *testing.T) {
	reg, dir, _, e := newWallpaperWorld(t)
	reg.values[val(sidA, themesTab)] = 0
	e.Apply(only, student, false)
	e.Apply(only, &hub.ConsoleUser{SID: sidA, Admin: true}, false)
	want := map[string]uint32{val(sidA, themesTab): 0}
	if !reflect.DeepEqual(reg.values, want) || journals(t, dir) != nil {
		t.Fatalf("asliga qaytmadi: %v %v", reg.values, journals(t, dir))
	}
}

func TestRuleOffUnlocksAll(t *testing.T) {
	reg, dir, w, e := newWallpaperWorld(t)
	mustLock(t, w, sidA)
	mustLock(t, w, sidB)
	// Begona fayllarga tegilmaydi.
	if err := os.WriteFile(filepath.Join(dir, "policy-journal.json"), []byte("[]"), 0o600); err != nil {
		t.Fatal(err)
	}
	reg.unloaded = sidA
	e.Apply(hub.OSRules{}, nil, false)
	if reg.values[val(sidA, noWallpapr)] != 1 || len(reg.values) != 3 {
		t.Fatalf("B qaytishi, yuklanmagan A qolishi kerak: %v", reg.values)
	}
	want := []string{"policy-journal.json", "wallpaper-" + sidA + ".json"}
	if got := journals(t, dir); !reflect.DeepEqual(got, want) {
		t.Fatalf("jurnallar = %v", got)
	}
	if err := w.UnlockAll(); err == nil {
		t.Fatal("qaytmagan jurnal haqida xato yo'q (uninstall jurnalni o'chirib yuboradi)")
	}
	reg.unloaded = ""
	e.Apply(hub.OSRules{}, nil, false)
	if len(reg.values) != 0 || !reflect.DeepEqual(journals(t, dir), []string{"policy-journal.json"}) {
		t.Fatalf("values=%v jurnallar=%v", reg.values, journals(t, dir))
	}
}

func TestUnlockAllDirectory(t *testing.T) {
	reg := &memRegistry{values: map[string]uint32{}}
	dir := filepath.Join(t.TempDir(), "yoq")
	if err := NewWallpaper(reg, dir).UnlockAll(); err != nil {
		t.Fatalf("katalog yo'q — qaytaradigan narsa yo'q: %v", err)
	}
	// O'qilmaydigan katalog "jurnal yo'q" deb o'qilmaydi.
	if err := os.WriteFile(dir, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := NewWallpaper(reg, dir).UnlockAll(); err == nil {
		t.Fatal("o'qilmagan katalog uchun xato yo'q")
	}
}

func TestDriftReported(t *testing.T) {
	reg, _, _, e := newWallpaperWorld(t)
	e.Apply(only, student, false)
	rules, repaired := e.Apply(only, student, false)
	if rules["os.lockWallpaper"] != applied || repaired != nil {
		t.Fatalf("rules=%+v repaired=%v", rules, repaired)
	}
	delete(reg.values, val(sidA, noWallpapr))
	rules, repaired = e.Apply(only, student, false)
	if rules["os.lockWallpaper"] != applied || !reflect.DeepEqual(repaired, []string{"os.lockWallpaper"}) || reg.values[val(sidA, noWallpapr)] != 1 {
		t.Fatalf("rules=%+v repaired=%v values=%v", rules, repaired, reg.values)
	}
}
