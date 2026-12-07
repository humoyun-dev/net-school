package install

import (
	"errors"
	"io/fs"
	"path/filepath"
	"testing"
)

// fakeProfiles ProfileList kalitlari (kalit → ProfileImagePath) va mavjud fayllar.
type fakeProfiles struct {
	keys    map[string]string
	files   map[string]bool
	statErr error // fayl bor-yo'qligidan qat'i nazar (masalan ERROR_BAD_NETPATH)
	keyErr  error
}

func (f *fakeProfiles) Exists(key string) (bool, error) {
	_, ok := f.keys[key]
	return ok, f.keyErr
}

func (f *fakeProfiles) ImagePath(key string) (string, bool, error) {
	dir, ok := f.keys[key]
	return dir, ok, f.keyErr
}

func (f *fakeProfiles) Stat(path string) error {
	if f.statErr != nil {
		return f.statErr
	}
	if !f.files[path] {
		return fs.ErrNotExist
	}
	return nil
}

// Faqat "ProfileList kaliti ham, .bak ham yo'q" — profil yo'q (jurnal tashlanadi); qolgan har noaniqlik xato
// (jurnal qoladi, SID kutilayotganlar ichida aytiladi).
func TestProfileDecision(t *testing.T) {
	const sid = "S-1-5-21-1-2-3-1001"
	dir := filepath.Join(t.TempDir(), "student")
	hive := filepath.Join(dir, "NTUSER.DAT")
	for name, c := range map[string]struct {
		store    fakeProfiles
		wantPath string
		wantOK   bool
		wantErr  bool
	}{
		"profil bor":              {fakeProfiles{keys: map[string]string{sid: dir}, files: map[string]bool{hive: true}}, hive, true, false},
		"kalit ham .bak ham yo'q": {fakeProfiles{keys: map[string]string{}}, "", false, false},
		"faqat .bak":              {fakeProfiles{keys: map[string]string{sid + ".bak": dir}}, "", false, true},
		"kalit va .bak (vaqtinchalik profil)": {fakeProfiles{keys: map[string]string{sid: dir, sid + ".bak": dir},
			files: map[string]bool{hive: true}}, "", false, true},
		"NTUSER.DAT yo'q":      {fakeProfiles{keys: map[string]string{sid: dir}}, "", false, true},
		"tarmoq yo'li yetmadi": {fakeProfiles{keys: map[string]string{sid: dir}, statErr: errors.New("ERROR_BAD_NETPATH")}, "", false, true},
		"registr o'qilmadi":    {fakeProfiles{keys: map[string]string{}, keyErr: errors.New("access denied")}, "", false, true},
	} {
		t.Run(name, func(t *testing.T) {
			path, ok, err := resolveProfile(&c.store, sid)
			if path != c.wantPath || ok != c.wantOK || (err != nil) != c.wantErr {
				t.Fatalf("(%q, %v, %v)", path, ok, err)
			}
		})
	}
}
