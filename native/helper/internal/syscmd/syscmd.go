// Package syscmd tizim buyruqlarini (ps, dscl, loginctl, systemctl, launchctl) absolyut yo'l bilan topadi.
// Daemon root bo'lib ishlaydi: PATH'dagi (masalan, yozish mumkin bo'lgan) papkadagi soxta nom ishga tushmasligi uchun
// faqat qat'iy tizim papkalari ko'riladi, PATH'ga qaytilmaydi.
package syscmd

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// dirs buyruq turadigan tizim papkalari (distributivlarda `/bin` ba'zan `/usr/bin`ga symlink; macOS'da ps
// `/bin/ps`, dscl `/usr/bin/dscl`, launchctl `/bin/launchctl`).
var dirs = []string{"/usr/bin", "/bin", "/usr/sbin", "/sbin"}

// Resolve name uchun birinchi mavjud oddiy fayl yo'lini qaytaradi; name yo'l bo'lsa (`/` bor) o'zgarishsiz qaytadi.
func Resolve(name string) (string, error) { return resolveIn(dirs, name) }

func resolveIn(search []string, name string) (string, error) {
	if strings.ContainsRune(name, '/') {
		return name, nil
	}
	for _, d := range search {
		p := filepath.Join(d, name)
		if st, err := os.Stat(p); err == nil && st.Mode().IsRegular() {
			return p, nil
		}
	}
	return "", fmt.Errorf("%s tizim papkalarida topilmadi", name)
}
