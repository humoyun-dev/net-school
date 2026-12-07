package osrules

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

const loginHint = "tizimga kiring"

// fakeHives memRegistry'dagi yuklanmagan hive'ni yuklaydi va tushiradi.
type fakeHives struct {
	reg                            *memRegistry
	gone                           map[string]bool
	profileErr, loadErr, unloadErr error
	brokenLoad                     bool // Load "muvaffaqiyatli", lekin hive'ga yozib bo'lmaydi
	calls                          []string
}

func (h *fakeHives) Loaded(sid string) (bool, error) { return h.reg.unloaded != sid, nil }

func (h *fakeHives) Profile(sid string) (string, bool, error) {
	h.calls = append(h.calls, "profile "+sid)
	if h.profileErr != nil || h.gone[sid] {
		return "", false, h.profileErr
	}
	return sid + "/NTUSER.DAT", true, nil
}

func (h *fakeHives) Load(sid, path string) (func() error, error) {
	h.calls = append(h.calls, "load "+path)
	if h.loadErr != nil {
		return nil, h.loadErr
	}
	if !h.brokenLoad {
		h.reg.unloaded = ""
	}
	return func() error {
		h.calls = append(h.calls, "unload "+sid)
		h.reg.unloaded = sid
		return h.unloadErr
	}, nil
}

// uninstallWorld A va B qulflangan, A'ning hive'i yuklanmagan.
func uninstallWorld(t *testing.T) (*memRegistry, string, *fakeHives) {
	t.Helper()
	reg, dir, w, _ := newWallpaperWorld(t)
	mustLock(t, w, sidA)
	mustLock(t, w, sidB)
	reg.unloaded = sidA
	return reg, dir, &fakeHives{reg: reg, gone: map[string]bool{}}
}

func uninstall(reg *memRegistry, dir string, h Hives) (said []string, err error) {
	err = UnlockForUninstall(reg, dir, h, func(f string, a ...any) { said = append(said, fmt.Sprintf(f, a...)) })
	return said, err
}

func journalA() string { return "wallpaper-" + sidA + ".json" }

// Yuklangan hive (B) qayta yuklanmaydi; yuklanmagani (A) yuklanadi, qaytariladi va tushiriladi.
func TestUninstallLoadsOnlyUnloadedHives(t *testing.T) {
	reg, dir, h := uninstallWorld(t)
	said, err := uninstall(reg, dir, h)
	if err != nil || said != nil {
		t.Fatalf("err=%v said=%v", err, said)
	}
	want := []string{"profile " + sidA, "load " + sidA + "/NTUSER.DAT", "unload " + sidA}
	if !reflect.DeepEqual(h.calls, want) || len(reg.values) != 0 || journals(t, dir) != nil {
		t.Fatalf("calls=%v values=%v journals=%v", h.calls, reg.values, journals(t, dir))
	}
}

func TestUninstallDropsJournalOfMissingProfile(t *testing.T) {
	reg, dir, h := uninstallWorld(t)
	h.gone[sidA] = true
	said, err := uninstall(reg, dir, h)
	if err != nil || len(said) != 1 || !strings.Contains(said[0], sidA) {
		t.Fatalf("err=%v said=%v", err, said)
	}
	if !reflect.DeepEqual(h.calls, []string{"profile " + sidA}) || journals(t, dir) != nil {
		t.Fatalf("calls=%v journals=%v", h.calls, journals(t, dir))
	}
}

func TestUninstallKeepsPendingJournals(t *testing.T) {
	boom := errors.New("band")
	for name, c := range map[string]struct {
		set    func(*fakeHives)
		unload bool
	}{
		"profil o'qilmadi": {func(h *fakeHives) { h.profileErr = boom }, false},
		"yuklanmadi":       {func(h *fakeHives) { h.loadErr = boom }, false},
		"qaytarilmadi":     {func(h *fakeHives) { h.brokenLoad = true }, true},
	} {
		t.Run(name, func(t *testing.T) {
			reg, dir, h := uninstallWorld(t)
			c.set(h)
			_, err := uninstall(reg, dir, h)
			if err == nil || !strings.Contains(err.Error(), sidA) || !strings.Contains(err.Error(), loginHint) {
				t.Fatalf("err = %v", err)
			}
			if strings.Contains(err.Error(), sidB) {
				t.Fatalf("qaytgan SID kutayotganlar ichida: %v", err)
			}
			if got := h.calls[len(h.calls)-1] == "unload "+sidA; got != c.unload {
				t.Fatalf("calls = %v", h.calls)
			}
			// A'ning jurnali qoladi, B baribir qaytadi.
			if !reflect.DeepEqual(journals(t, dir), []string{journalA()}) || len(reg.values) != 3 {
				t.Fatalf("journals=%v values=%v", journals(t, dir), reg.values)
			}
		})
	}
}

// Tushirilmagan hive xato, lekin "o'sha foydalanuvchi bo'lib kiring" maslahati unga tegishli emas.
func TestUninstallReportsUnloadFailure(t *testing.T) {
	reg, dir, h := uninstallWorld(t)
	h.unloadErr = errors.New("kalit ochiq")
	_, err := uninstall(reg, dir, h)
	if !errors.Is(err, h.unloadErr) || strings.Contains(err.Error(), loginHint) {
		t.Fatalf("err = %v", err)
	}
}

// Buzuq jurnal yoki o'qilmagan katalog: hive'ga tegilmaydi, jurnal o'chirilmaydi, maslahat yo'q.
func TestUninstallOtherErrorsHaveNoLoginHint(t *testing.T) {
	reg := &memRegistry{values: map[string]uint32{}, unloaded: sidA}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, journalA()), []byte("buzuq"), 0o600); err != nil {
		t.Fatal(err)
	}
	h := &fakeHives{reg: reg, gone: map[string]bool{sidA: true}}
	for _, d := range []string{dir, filepath.Join(dir, journalA())} {
		_, err := uninstall(reg, d, h)
		if err == nil || strings.Contains(err.Error(), loginHint) {
			t.Fatalf("%s: err = %v", d, err)
		}
	}
	if h.calls != nil || !reflect.DeepEqual(journals(t, dir), []string{journalA()}) {
		t.Fatalf("calls=%v journals=%v", h.calls, journals(t, dir))
	}
}
