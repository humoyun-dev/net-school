package osrules

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/humoyun-dev/net-school/native/helper/internal/policy"
)

// Hives kirmagan foydalanuvchilarning hive'lari; faqat uninstall ishlatadi (xizmat hive yuklamaydi).
type Hives interface {
	// Loaded `HKU\<sid>` hozir yuklanganmi.
	Loaded(sid string) (bool, error)
	// Profile sid'ning NTUSER.DAT yo'li; ok false — profil yo'q (ProfileList kaliti ham, `<SID>.bak` ham yo'q).
	// Noaniqlik (`.bak`, NTUSER.DAT yo'q yoki tarmoq yo'li yetmadi) xato: jurnal qoladi.
	Profile(sid string) (path string, ok bool, err error)
	// Load faylni `HKU\<sid>`ga yuklaydi; unload uni tushiradi.
	Load(sid, path string) (unload func() error, err error)
}

// UnlockForUninstall dir'dagi hamma oboi qulfi jurnalini qaytaradi, kerak bo'lsa foydalanuvchi hive'ini yuklab.
// Profili o'chirilgan foydalanuvchining jurnali tashlanadi va say bilan aytiladi. Qaytmagan jurnal qoladi va xato
// beriladi.
func UnlockForUninstall(reg policy.Registry, dir string, hives Hives, say func(format string, args ...any)) error {
	w := wallpaper{reg: reg, dir: dir}
	names, err := w.journals()
	if err != nil {
		return err
	}
	var errs []error
	var pending []string
	for _, name := range names {
		sid := strings.TrimSuffix(strings.TrimPrefix(name, journalPrefix), journalSuffix)
		if !policy.ValidSID(sid) {
			errs = append(errs, fmt.Errorf("%s: fayl nomidagi SID yaroqsiz", name))
			continue
		}
		p := w.open(name)
		// Buzuq jurnal uchun hive yuklanmaydi va profil yo'q deb o'chirilmaydi.
		if err := p.Check(); err != nil {
			errs = append(errs, err)
			continue
		}
		gone, err, unloadErr := unlockUser(p, sid, hives)
		if unloadErr != nil {
			errs = append(errs, fmt.Errorf("SID %s hive'i yuklanganicha qoldi, kompyuterni qayta ishga tushiring: %w", sid, unloadErr))
		}
		if err != nil {
			errs = append(errs, fmt.Errorf("SID %s: %w", sid, err))
			pending = append(pending, sid)
			continue
		}
		if gone {
			if err := os.Remove(filepath.Join(dir, name)); err != nil {
				errs = append(errs, fmt.Errorf("%s o'chirilmadi: %w", name, err))
				continue
			}
			say("SID %s profili topilmadi: oboi qulfi jurnali o'chirildi", sid)
		}
	}
	if len(pending) > 0 {
		errs = append(errs, fmt.Errorf("oboi qulfi qaytmagan SID'lar: %s. O'sha foydalanuvchi sifatida tizimga kiring va "+
			"uning sessiyasi ochiq turganda uninstall'ni administrator huquqi bilan qayta ishga tushiring", strings.Join(pending, ", ")))
	}
	return errors.Join(errs...)
}

// unlockUser bitta foydalanuvchi qulfini qaytaradi. gone — profil yo'q, qaytaradigan hive ham yo'q. Bu yerda
// yuklangan hive har holda tushiriladi.
func unlockUser(p *policy.Policy, sid string, hives Hives) (gone bool, err, unloadErr error) {
	loaded, err := hives.Loaded(sid)
	if err != nil {
		return false, err, nil
	}
	if loaded {
		return false, p.Restore(), nil
	}
	path, ok, err := hives.Profile(sid)
	if err != nil || !ok {
		return err == nil, err, nil
	}
	unload, err := hives.Load(sid, path)
	if err != nil {
		return false, err, nil
	}
	defer func() { unloadErr = unload() }()
	return false, p.Restore(), nil
}
