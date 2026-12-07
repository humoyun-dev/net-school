package osrules

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/humoyun-dev/net-school/native/helper/internal/policy"
)

// Oboi qulfi jurnali nomi: `wallpaper-<SID>.json`.
const (
	journalPrefix = "wallpaper-"
	journalSuffix = ".json"
)

type wallpaper struct {
	reg policy.Registry
	dir string
}

// NewWallpaper oboi qulfi porti: dir (helper ma'lumot katalogi) ichida har SID uchun alohida jurnal.
func NewWallpaper(reg policy.Registry, dir string) Wallpaper { return wallpaper{reg: reg, dir: dir} }

func (w wallpaper) open(name string) *policy.Policy {
	return policy.NewWallpaperPolicy(w.reg, filepath.Join(w.dir, name))
}

func (w wallpaper) user(sid string) (*policy.Policy, error) {
	if !policy.ValidSID(sid) {
		return nil, fmt.Errorf("foydalanuvchi SID'i yaroqsiz: %q", sid)
	}
	return w.open(journalPrefix + sid + journalSuffix), nil
}

// Lock qiymatlarni yozadi va qayta o'qib tekshiradi; changed — chaqiruvgacha qulf to'liq emas edi.
func (w wallpaper) Lock(sid string) (bool, error) {
	p, err := w.user(sid)
	if err != nil {
		return false, err
	}
	// O'qish xatosi bu yerda hisobga olinmaydi: Apply va keyingi tekshiruv uni qaytaradi.
	before, _ := p.Applied(sid)
	if err := p.Apply(sid); err != nil {
		return false, err
	}
	after, err := p.Applied(sid)
	if err != nil {
		return false, err
	}
	if !after {
		return false, errors.New("oboi qulfi yozilgandan keyin tekshiruvdan o'tmadi")
	}
	return !before, nil
}

func (w wallpaper) Unlock(sid string) error {
	p, err := w.user(sid)
	if err != nil {
		return err
	}
	return p.Restore()
}

// UnlockAll hamma jurnalni qaytaradi; qaytmagani (masalan, hive yuklanmagan) qoladi va xato beriladi. Katalog
// o'qilmasa ham xato: uninstall jurnallarni "yo'q" deb o'chirib yubormasin.
func (w wallpaper) UnlockAll() error {
	names, err := w.journals()
	if err != nil {
		return err
	}
	var errs []error
	for _, name := range names {
		errs = append(errs, w.open(name).Restore())
	}
	return errors.Join(errs...)
}

// journals dir ichidagi oboi qulfi jurnallarining nomlari (katalog yo'q bo'lsa bo'sh).
func (w wallpaper) journals() ([]string, error) {
	entries, err := os.ReadDir(w.dir)
	if errors.Is(err, fs.ErrNotExist) {
		// Windows'da katalog o'rnidagi fayl ham ErrNotExist beradi (ENOTDIR = ERROR_PATH_NOT_FOUND), shuning uchun
		// "yo'q" ekani alohida tekshiriladi.
		if _, statErr := os.Stat(w.dir); errors.Is(statErr, fs.ErrNotExist) {
			return nil, nil
		}
	}
	if err != nil {
		return nil, fmt.Errorf("oboi qulfi jurnallari o'qilmadi: %w", err)
	}
	var names []string
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), journalPrefix) && strings.HasSuffix(e.Name(), journalSuffix) {
			names = append(names, e.Name())
		}
	}
	return names, nil
}
