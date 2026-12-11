package osrules

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/humoyun-dev/net-school/native/helper/internal/browser"
	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// Linux portlari (P2d 2-bo'lak): dastur taqiqi — polkit, oboi qulfi — GNOME dconf. Hamma yo'l root ostida (haqiqiy
// tizimda root ""), buyruqlar absolyut yo'l bilan (syscmd) service tomonidan beriladi.

const (
	polkitRulePath   = "etc/polkit-1/rules.d/49-netschool.rules"
	dconfProfilePath = "etc/dconf/profile/user"
	dconfLockPath    = "etc/dconf/db/local.d/locks/netschool"
	// gnomeShell GNOME ish stoli o'rnatilganini bildiradi: sxema fayli (gsettings-desktop-schemas) KDE/Cinnamon'da
	// ham bor, shuning uchun u yolg'iz yetmaydi (oboi qulfi o'sha muhitlarda ta'sirsiz bo'lardi).
	gnomeShell  = "usr/bin/gnome-shell"
	gnomeSchema = "usr/share/glib-2.0/schemas/org.gnome.desktop.background.gschema.xml"

	codePolkitMissing   = "polkit_missing"
	codePolkitTooOld    = "polkit_too_old"
	codeDconfConflict   = "dconf_profile_conflict"
	dconfUserDB         = "user-db:user"
	dconfLocalDB        = "system-db:local"
	dconfWallpaperKeys  = "/org/gnome/desktop/background/picture-uri\n/org/gnome/desktop/background/picture-uri-dark\n/org/gnome/desktop/background/picture-options\n"
	dconfDefaultProfile = dconfUserDB + "\n" + dconfLocalDB + "\n"
)

// polkitDaemons polkitd'ning ma'lum joylari (distributivlarga qarab); pkaction topilsa ham o'rnatilgan hisoblanadi.
var polkitDaemons = []string{
	"usr/lib/polkit-1/polkitd", "usr/libexec/polkitd", "usr/libexec/polkit-1/polkitd",
}

// PolkitRule root bo'lmagan foydalanuvchiga paket menejeri (PackageKit), Flatpak va Snap amallarini taqiqlaydi.
// Root istisno: helper o'zi (root) markaziy o'rnatishni apt/dnf bilan bevosita bajaradi, polkit'dan o'tmaydi.
// shortcut: `sudo apt` polkit'dan o'tmaydi — sudo huquqi bor foydalanuvchi (admin) baribir o'rnata oladi.
const PolkitRule = `// NetSchool: root bo'lmagan foydalanuvchiga dastur o'rnatish taqiqlangan (qo'lda tahrirlamang).
polkit.addRule(function(action, subject) {
    if (subject.user === "root") {
        return polkit.Result.NOT_HANDLED;
    }
    var prefixes = ["org.freedesktop.packagekit.", "org.freedesktop.Flatpak.", "io.snapcraft."];
    for (var i = 0; i < prefixes.length; i++) {
        if (action.id.indexOf(prefixes[i]) === 0) {
            return polkit.Result.NO;
        }
    }
    return polkit.Result.NOT_HANDLED;
});
`

// CodedError portning xatosi receipt'da o'z kodi bilan ketadi (`apply_failed` o'rniga).
type CodedError struct {
	Code string
	Err  error
}

func (e *CodedError) Error() string { return e.Code + ": " + e.Err.Error() }
func (e *CodedError) Unwrap() error { return e.Err }

// Runner tizim buyrug'ini bajaradi (service.Runner bilan bir xil shakl).
type Runner = func(name string, args ...string) (string, error)

// put faylni atomik (0644) yozadi va qaytib o'qib tekshiradi; data nil — o'chiradi. changed — fayl o'zgardi.
func put(root, path string, data []byte) (bool, error) {
	changed, err := browser.ApplyUnix(root, []browser.UnixFile{{Path: path, Data: data, Rules: []string{path}}})
	return len(changed) > 0, err
}

func exists(root, rel string) bool {
	_, err := os.Stat(filepath.Join(root, rel))
	return err == nil
}

type polkitBlock struct {
	root   string
	have   func(name string) bool
	log    func(format string, args ...any)
	modern bool // polkit JS qoidalarini o'qiydi (ishga tushganda bir marta aniqlanadi)
}

var pkactionVersion = regexp.MustCompile(`(\d+)(?:\.(\d+))?\s*$`)

// jsRulesSupported `pkaction --version` chiqishidan: 0.N (N >= 106) yoki butun son (>= 121). 0.105 va undan eski
// polkit JS qoidalarini e'tiborsiz qoldiradi (faqat .pkla): taqiq "qo'llandi" deb yolg'on aytmasin. Noma'lum — eski.
func jsRulesSupported(out string) bool {
	m := pkactionVersion.FindStringSubmatch(strings.TrimSpace(out))
	if m == nil {
		return false
	}
	major, _ := strconv.Atoi(m[1])
	if m[2] == "" {
		return major >= 121
	}
	minor, _ := strconv.Atoi(m[2])
	return major == 0 && minor >= 106
}

// NewPolkitBlock Linux dastur taqiqi porti. have — buyruq tizim papkalarida bormi (syscmd), run — `pkaction --version`
// uchun (bir marta, shu yerda). pkaction yo'q yoki versiya o'qilmasa — fail-closed (`polkit_too_old`).
// `os.allowedApps` Linux'da ta'sirsiz: imzo modeli yo'q, istisnolar polkit qoidasiga kirmaydi.
// shortcut: versiya ishga tushganda bir marta o'qiladi; polkit keyin yangilansa helper qayta ishga tushguncha ko'rinmaydi.
func NewPolkitBlock(root string, have func(name string) bool, run Runner, log func(string, ...any)) AppBlock {
	if log == nil {
		log = func(string, ...any) {}
	}
	p := polkitBlock{root: root, have: have, log: log}
	if have("pkaction") && run != nil {
		out, err := run("pkaction", "--version")
		p.modern = err == nil && jsRulesSupported(out)
		if !p.modern {
			log("polkit versiyasi JS qoidalari uchun yaroqsiz yoki o'qilmadi: %q %v", strings.TrimSpace(out), err)
		}
	}
	return p
}

func (p polkitBlock) installed() bool {
	if p.have("pkaction") {
		return true
	}
	for _, d := range polkitDaemons {
		if exists(p.root, d) {
			return true
		}
	}
	return false
}

// Apply faylni yozadi/qaytadan yozadi (changed — fayl yo'q yoki o'zgargan edi); polkit yo'q — `polkit_missing`, eski/noma'lum — `polkit_too_old`.
func (p polkitBlock) Apply([]hub.AllowedApp) (hub.RuleResult, bool) {
	if !p.installed() {
		return failed(codePolkitMissing), false
	}
	if !p.modern {
		return failed(codePolkitTooOld), false
	}
	changed, err := put(p.root, polkitRulePath, []byte(PolkitRule))
	if err != nil {
		p.log("polkit qoidasi: %v", err)
		return failed(codeApplyFailed), changed
	}
	return hub.RuleResult{State: hub.RuleApplied}, changed
}

func (p polkitBlock) remove() error {
	_, err := put(p.root, polkitRulePath, nil)
	return err
}

// Suspend (istisno) va Restore (qoida o'chirilgan) ikkalasi ham faylni olib tashlaydi; istisno tugagach engine
// Apply'ni chaqiradi.
func (p polkitBlock) Suspend() error { return p.remove() }
func (p polkitBlock) Restore() error { return p.remove() }

type dconfWallpaper struct {
	root string
	run  Runner
	have func(name string) bool
	log  func(format string, args ...any)
}

// NewDconfWallpaper GNOME oboi qulfi porti. dconf, GNOME Shell yoki GNOME sxemasi yo'q — nil (engine `unsupported` beradi).
// shortcut: GNOME bilan birga boshqa ish stoli (KDE) o'rnatilgan mashinada qulf faqat GNOME seansiga ta'sir qiladi.
// shortcut: bu tekshiruv ishga tushganda bir marta; keyin o'rnatilgan dconf helper qayta ishga tushguncha ko'rinmaydi.
//
// Qulf mashina darajasida (foydalanuvchi bo'yicha emas): engine'ning per-SID chaqiruvlari shu bitta qulfga
// tushadi. Admin konsolda Unlock hech narsa qilmaydi (qulf turadi, spec), qoida o'chganda UnlockAll olib tashlaydi.
func NewDconfWallpaper(root string, run Runner, have func(name string) bool, log func(string, ...any)) Wallpaper {
	if !have("dconf") || !exists(root, gnomeShell) || !exists(root, gnomeSchema) {
		return nil
	}
	if log == nil {
		log = func(string, ...any) {}
	}
	return dconfWallpaper{root: root, run: run, have: have, log: log}
}

// profile mavjud profilni buzmay `system-db:local` qatorini qo'shadi. `user-db:user` yo'q profil — ziddiyat:
// uni o'zgartirish foydalanuvchi sozlamalarini yashirib qo'yishi mumkin.
func ensureProfile(cur []byte) ([]byte, error) {
	if len(cur) == 0 {
		return []byte(dconfDefaultProfile), nil
	}
	var user, local bool
	for _, line := range strings.Split(string(cur), "\n") {
		switch strings.TrimSpace(line) {
		case dconfUserDB:
			user = true
		case dconfLocalDB:
			local = true
		}
	}
	if !user {
		return nil, &CodedError{codeDconfConflict, errors.New("/etc/dconf/profile/user'da user-db:user yo'q, tegilmadi")}
	}
	out := strings.TrimRight(string(cur), "\n") + "\n"
	if !local {
		out += dconfLocalDB + "\n"
	}
	return []byte(out), nil
}

func (d dconfWallpaper) Lock(string) (bool, error) {
	cur, err := os.ReadFile(filepath.Join(d.root, dconfProfilePath))
	if err != nil && !os.IsNotExist(err) {
		return false, err
	}
	profile, err := ensureProfile(cur)
	if err != nil {
		return false, err
	}
	pc, err := put(d.root, dconfProfilePath, profile)
	if err != nil {
		return false, err
	}
	lc, err := put(d.root, dconfLockPath, []byte(dconfWallpaperKeys))
	if err != nil {
		return false, err
	}
	if pc || lc {
		// shortcut: kompilyatsiya qilingan /etc/dconf/db/local tashqaridan o'chirilsa drift sifatida ko'rinmaydi.
		if _, err := d.run("dconf", "update"); err != nil {
			// Qulf fayli olinadi: keyingi tekshiruv uni o'zgargan deb ko'rib `dconf update`ni qayta urinadi.
			_, rmErr := put(d.root, dconfLockPath, nil)
			return true, errors.Join(err, rmErr)
		}
	}
	return pc || lc, nil
}

func (dconfWallpaper) Unlock(string) error { return nil }

func (d dconfWallpaper) UnlockAll() error { return removeDconfLock(d.root, d.run, d.have) }

// removeDconfLock qulf faylini olib tashlab `dconf update`ni ishlatadi. Update yiqilsa fayl qaytariladi: eski
// kompilyatsiya qilingan qulf bilan bir xil holat qoladi va keyingi chaqiruv (engine har tekshiruvda) qayta urinadi.
// dconf yo'q — kompilyatsiya qiladigan narsa yo'q: fayl shunchaki olinadi.
func removeDconfLock(root string, run Runner, have func(string) bool) error {
	prev, rerr := os.ReadFile(filepath.Join(root, dconfLockPath))
	if rerr != nil {
		if os.IsNotExist(rerr) {
			return nil
		}
		return rerr
	}
	if _, err := put(root, dconfLockPath, nil); err != nil {
		return err
	}
	if !have("dconf") {
		return nil
	}
	if _, err := run("dconf", "update"); err != nil {
		_, putErr := put(root, dconfLockPath, prev)
		return errors.Join(err, putErr)
	}
	return nil
}

// RemoveLinux uninstall'da NetSchool'ning polkit qoidasi va dconf qulfini olib tashlaydi (profilga tegilmaydi).
func RemoveLinux(root string, run Runner, have func(string) bool) error {
	_, err := put(root, polkitRulePath, nil)
	return errors.Join(err, removeDconfLock(root, run, have))
}
