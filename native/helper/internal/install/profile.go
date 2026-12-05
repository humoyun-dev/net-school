package install

import (
	"fmt"
	"path/filepath"
)

// profileStore ProfileList va fayl tizimi porti (Windows'da registr va os.Stat, testda soxta).
type profileStore interface {
	// Exists `ProfileList\<key>` kaliti bormi.
	Exists(key string) (bool, error)
	// ImagePath `ProfileList\<key>`ning kengaytirilgan, absolyut ProfileImagePath'i; found false — kalit yo'q.
	ImagePath(key string) (dir string, found bool, err error)
	// Stat fayl tekshiruvi: yo'q fayl ham, yetib bo'lmaydigan tarmoq yo'li (ERROR_BAD_NETPATH) ham xato.
	Stat(path string) error
}

// resolveProfile osrules.Hives.Profile qarori. Profil yo'q (ok false, jurnal tashlanadi) faqat ProfileList kaliti
// ham, `<SID>.bak` ham yo'q bo'lsa. `.bak` (vaqtinchalik yoki buzuq profil) yoki kalit bor-u NTUSER.DAT tekshirilmadi
// (yo'q, tarmoq yo'li yetmadi) — xato: jurnal qoladi va SID kutilayotganlar ichida aytiladi.
func resolveProfile(st profileStore, sid string) (path string, ok bool, err error) {
	bak, err := st.Exists(sid + ".bak")
	if err != nil {
		return "", false, fmt.Errorf("ProfileList ochilmadi: %w", err)
	}
	if bak {
		return "", false, fmt.Errorf("ProfileList\\%s.bak bor (vaqtinchalik yoki buzuq profil): profil tiklangach qayta urining", sid)
	}
	dir, found, err := st.ImagePath(sid)
	if err != nil || !found {
		return "", false, err
	}
	path = filepath.Join(dir, "NTUSER.DAT")
	if err := st.Stat(path); err != nil {
		return "", false, fmt.Errorf("%s tekshirilmadi (profil yo'q deb olinmaydi): %w", path, err)
	}
	return path, true, nil
}
