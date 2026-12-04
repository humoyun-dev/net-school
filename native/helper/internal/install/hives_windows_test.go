//go:build windows

package install

import (
	"path/filepath"
	"strings"
	"testing"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"github.com/humoyun-dev/net-school/native/helper/internal/fsacl"
	"github.com/humoyun-dev/net-school/native/helper/internal/policy"
)

const (
	hiveSourceKey = `Software\NetSchoolHiveTest`
	// throwawaySID hech bir haqiqiy hisobga tegishli emas.
	throwawaySID = "S-1-5-21-1-2-3-909090"
)

// saveHive HKCU ostidagi vaqtinchalik kalitdan (Sub\Probe = 7) alohida hive fayli yasaydi.
func saveHive(t *testing.T, file string) {
	t.Helper()
	k, _, err := registry.CreateKey(registry.CURRENT_USER, hiveSourceKey+`\Sub`, registry.ALL_ACCESS)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = registry.DeleteKey(registry.CURRENT_USER, hiveSourceKey+`\Sub`)
		_ = registry.DeleteKey(registry.CURRENT_USER, hiveSourceKey)
	})
	err = k.SetDWordValue("Probe", 7)
	k.Close()
	if err != nil {
		t.Fatal(err)
	}
	root, err := registry.OpenKey(registry.CURRENT_USER, hiveSourceKey, registry.ALL_ACCESS)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	defer fsacl.EnablePrivileges()()
	ptr, err := windows.UTF16PtrFromString(file)
	if err != nil {
		t.Fatal(err)
	}
	save := windows.NewLazySystemDLL("advapi32.dll").NewProc("RegSaveKeyW")
	if r, _, _ := save.Call(uintptr(root), uintptr(unsafe.Pointer(ptr)), 0); r != 0 {
		t.Fatalf("RegSaveKey: %v", windows.Errno(r))
	}
}

func TestUserHivesLoadAndUnload(t *testing.T) {
	if !IsElevated() {
		t.Skip("hive yuklash administrator huquqini talab qiladi")
	}
	file := filepath.Join(t.TempDir(), "NTUSER.DAT")
	saveHive(t, file)
	h, reg, root := userHives{}, policy.NewRegistry(), `HKU\`+throwawaySID

	// load yuklaydi; qaytgan funksiya bir marta tushiradi (test yiqilsa t.Cleanup tushiradi: TempDir'dan oldin).
	load := func() func() {
		t.Helper()
		unload, err := h.Load(throwawaySID, file)
		if err != nil {
			t.Fatalf("Load: %v", err)
		}
		done := false
		once := func() {
			t.Helper()
			if done {
				return
			}
			done = true
			if err := unload(); err != nil {
				t.Errorf("unload: %v", err)
			}
		}
		t.Cleanup(once)
		return once
	}
	probe := func(want uint32) {
		t.Helper()
		v, err := reg.Read(root, "Sub", "Probe")
		if err != nil || v == nil || *v != want {
			t.Fatalf("Probe = (%v, %v), kutilgan %d", v, err, want)
		}
	}
	loaded := func(want bool) {
		t.Helper()
		if got, err := h.Loaded(throwawaySID); err != nil || got != want {
			t.Fatalf("Loaded = (%v, %v), kutilgan %v", got, err, want)
		}
	}

	loaded(false)
	unload := load()
	loaded(true)
	probe(7)
	if err := reg.Write(root, "Sub", "Probe", 9); err != nil {
		t.Fatal(err)
	}
	unload()
	loaded(false)
	// Yozuv faylga tushgan.
	unload = load()
	probe(9)
	unload()
}

func TestUserHivesProfile(t *testing.T) {
	user, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	path, ok, err := userHives{}.Profile(user.User.Sid.String())
	if err != nil || !ok || !strings.EqualFold(filepath.Base(path), "NTUSER.DAT") {
		t.Fatalf("joriy foydalanuvchi: (%q, %v, %v)", path, ok, err)
	}
	if path, ok, err := (userHives{}).Profile(throwawaySID); ok || err != nil {
		t.Fatalf("yo'q profil: (%q, %v, %v)", path, ok, err)
	}
}
