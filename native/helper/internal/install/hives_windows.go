//go:build windows

package install

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"github.com/humoyun-dev/net-school/native/helper/internal/fsacl"
)

const profileListKey = `SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\`

var (
	procRegLoadKey   = windows.NewLazySystemDLL("advapi32.dll").NewProc("RegLoadKeyW")
	procRegUnLoadKey = windows.NewLazySystemDLL("advapi32.dll").NewProc("RegUnLoadKeyW")
)

// userHives osrules.Hives'ning Windows realizatsiyasi (elevated: hive yuklash SeBackup/SeRestore talab qiladi).
type userHives struct{}

func (userHives) Loaded(sid string) (bool, error) {
	k, err := registry.OpenKey(registry.USERS, sid, registry.QUERY_VALUE)
	if errors.Is(err, registry.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("HKU\\%s ochilmadi: %w", sid, err)
	}
	k.Close()
	return true, nil
}

func (userHives) Profile(sid string) (string, bool, error) { return resolveProfile(profileList{}, sid) }

// profileList profileStore'ning Windows realizatsiyasi.
type profileList struct{}

func (profileList) Exists(key string) (bool, error) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, profileListKey+key, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if errors.Is(err, registry.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	k.Close()
	return true, nil
}

func (profileList) ImagePath(key string) (string, bool, error) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, profileListKey+key, registry.QUERY_VALUE|registry.WOW64_64KEY)
	if errors.Is(err, registry.ErrNotExist) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("ProfileList ochilmadi: %w", err)
	}
	defer k.Close()
	raw, _, err := k.GetStringValue("ProfileImagePath")
	if err != nil {
		return "", false, fmt.Errorf("ProfileImagePath o'qilmadi: %w", err)
	}
	dir, err := registry.ExpandString(raw)
	// Nisbiy yoki ochilmagan yo'l "fayl yo'q" deb o'qilib, jurnal tashlanib ketmasin.
	if err != nil || !filepath.IsAbs(dir) {
		return "", false, fmt.Errorf("ProfileImagePath yaroqsiz: %q (%v)", raw, err)
	}
	return dir, true, nil
}

func (profileList) Stat(path string) error {
	_, err := os.Stat(path)
	return err
}

func (userHives) Load(sid, path string) (func() error, error) {
	restore := fsacl.EnablePrivileges()
	sidPtr, err := windows.UTF16PtrFromString(sid)
	if err != nil {
		restore()
		return nil, err
	}
	pathPtr, err := windows.UTF16PtrFromString(path)
	if err != nil {
		restore()
		return nil, err
	}
	// Reg* funksiyalari xato kodini qaytaradi (GetLastError emas).
	if r, _, _ := procRegLoadKey.Call(uintptr(registry.USERS), uintptr(unsafe.Pointer(sidPtr)),
		uintptr(unsafe.Pointer(pathPtr))); r != 0 {
		restore()
		return nil, fmt.Errorf("%s yuklanmadi: %w", path, syscall.Errno(r))
	}
	return func() error {
		defer restore()
		// Boshqa jarayon (masalan antivirus) kalitni ochib turgan bo'lsa tushirish vaqtincha rad etiladi.
		return retry(func() error {
			if r, _, _ := procRegUnLoadKey.Call(uintptr(registry.USERS), uintptr(unsafe.Pointer(sidPtr))); r != 0 {
				return fmt.Errorf("HKU\\%s tushirilmadi: %w", sid, syscall.Errno(r))
			}
			return nil
		})
	}, nil
}
