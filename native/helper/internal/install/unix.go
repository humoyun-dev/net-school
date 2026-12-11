//go:build !windows

package install

import (
	"crypto/ed25519"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/humoyun-dev/net-school/native/helper/internal/browser"
	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
	"github.com/humoyun-dev/net-school/native/helper/internal/layout"
	"github.com/humoyun-dev/net-school/native/helper/internal/osrules"
	"github.com/humoyun-dev/net-school/native/helper/internal/syscmd"
)

// Unix Linux (systemd) va macOS (launchd) uchun o'rnatuvchi. Windows `Install`idan farqli, OS ish vaqtida `OS`
// maydoni bilan tanlanadi, shuning uchun ikkala OS ham Linux'da test qilinadi.
type Unix struct {
	OS    string       // "linux" yoki "darwin"
	Root  string       // fayllar yoziladigan ildiz prefiksi; haqiqiy tizimda "" (testlarda t.TempDir())
	Paths layout.Paths // prefikssiz, haqiqiy tizim yo'llari (unit/plist ichiga shular yoziladi)
	Euid  func() int
	Cmd   Commander
	// Have buyruq bormi; nil — syscmd bilan tekshiriladi (testlar uchun).
	Have func(name string) bool
	Self string // o'rnatilayotgan helper binary'si
}

// Commander tizim buyruqlari (systemctl, launchctl) porti: testlarda soxta.
type Commander interface {
	Run(name string, args ...string) error
}

type execCommander struct{}

func (execCommander) Run(name string, args ...string) error {
	exe, err := syscmd.Resolve(name)
	if err != nil {
		return err
	}
	if out, err := exec.Command(exe, args...).CombinedOutput(); err != nil {
		return fmt.Errorf("%s %s: %w: %s", name, strings.Join(args, " "), err, strings.TrimSpace(string(out)))
	}
	return nil
}

// NewUnix joriy tizim uchun o'rnatuvchi (goos — runtime.GOOS).
func NewUnix(goos string) (*Unix, error) {
	p, err := layout.ForOS(goos)
	if err != nil {
		return nil, err
	}
	self, err := os.Executable()
	if err != nil {
		return nil, err
	}
	if self, err = filepath.EvalSymlinks(self); err != nil {
		return nil, err
	}
	return &Unix{OS: goos, Paths: p, Euid: os.Geteuid, Cmd: execCommander{}, Self: self}, nil
}

// ErrNotRoot o'rnatuvchi buyruqlari root (euid 0) talab qiladi.
var ErrNotRoot = errors.New("root huquqi kerak: buyruqni root sifatida ishga tushiring (masalan, sudo netschool-helper ...)")

// Servis nomlari va yo'llari (spec §4).
const (
	systemdUnitPath = "/etc/systemd/system/netschool-helper.service"
	systemdUnitName = "netschool-helper.service"
	desktopPath     = "/etc/xdg/autostart/netschool-companion.desktop"
	daemonLabel     = "uz.netschool.helper"
	daemonPlistPath = "/Library/LaunchDaemons/uz.netschool.helper.plist"
	agentLabel      = "uz.netschool.companion"
	agentPlistPath  = "/Library/LaunchAgents/uz.netschool.companion.plist"
)

// SystemdUnit helper xizmati unit'i. StartLimitIntervalSec=0: 1 s kechikish bilan qayta ishga tushish systemd'ning
// start chegarasiga (10 s'da 5) tushib to'xtab qolmasin.
func SystemdUnit(exe string) string {
	return "[Unit]\nDescription=NetSchool Helper\nAfter=network-online.target\nWants=network-online.target\nStartLimitIntervalSec=0\n\n" +
		"[Service]\nType=simple\nUser=root\nExecStart=" + exe + " run\nRestart=always\nRestartSec=1\n\n" +
		"[Install]\nWantedBy=multi-user.target\n"
}

// DesktopEntry Linux'da har foydalanuvchi sessiyasida Companion'ni ishga tushiradi (XDG autostart).
func DesktopEntry(companionExe string) string {
	return "[Desktop Entry]\nType=Application\nName=NetSchool Companion\nExec=" + companionExe +
		"\nX-GNOME-Autostart-enabled=true\nNoDisplay=true\n"
}

func plist(label string, extra string, args ...string) string {
	var b strings.Builder
	esc := func(s string) string {
		var e strings.Builder
		_ = xml.EscapeText(&e, []byte(s))
		return e.String()
	}
	b.WriteString("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n<dict>\n")
	b.WriteString("\t<key>Label</key>\n\t<string>" + esc(label) + "</string>\n\t<key>ProgramArguments</key>\n\t<array>\n")
	for _, a := range args {
		b.WriteString("\t\t<string>" + esc(a) + "</string>\n")
	}
	b.WriteString("\t</array>\n\t<key>RunAtLoad</key>\n\t<true/>\n\t<key>KeepAlive</key>\n\t<true/>\n" + extra + "</dict>\n</plist>\n")
	return b.String()
}

// LaunchdDaemonPlist helper uchun root daemon plist'i. ThrottleInterval=1: Linux'dagi RestartSec=1 bilan bir xil.
func LaunchdDaemonPlist(exe string) string {
	return plist(daemonLabel, "\t<key>ThrottleInterval</key>\n\t<integer>1</integer>\n", exe, "run")
}

// LaunchAgentPlist Companion'ni har Aqua (grafik) sessiyada ishga tushiradi.
func LaunchAgentPlist(companionExe string) string {
	return plist(agentLabel, "\t<key>LimitLoadToSessionType</key>\n\t<string>Aqua</string>\n", companionExe)
}

// mkdirAll MkdirAll kabi, lekin yangi yaratilgan papkalarni umask'dan qat'i nazar 0755 qiladi (root umask 077
// bo'lsa /etc/xdg/autostart 0700 bo'lib qolib, autostart jimgina ishlamay qolardi).
func mkdirAll(dir string) error {
	if _, err := os.Stat(dir); err == nil {
		return nil
	}
	if err := mkdirAll(filepath.Dir(dir)); err != nil {
		return err
	}
	if err := os.Mkdir(dir, 0o755); err != nil && !errors.Is(err, fs.ErrExist) {
		return err
	}
	return os.Chmod(dir, 0o755)
}

func (u *Unix) abs(p string) string { return filepath.Join(u.Root, p) }

func (u *Unix) requireRoot() error {
	if u.Euid() != 0 {
		return ErrNotRoot
	}
	return nil
}

// secureDir dir'ni yaratadi (yo'q bo'lsa), uning oddiy papka (havola emas) va root yoki joriy jarayon egaligida
// ekanini tekshiradi, so'ng ruxsatni mode qiladi: oddiy foydalanuvchi egalik qilgan papka orqali fayl almashtira olmasin.
func (u *Unix) secureDir(dir string, mode fs.FileMode) error {
	full := u.abs(dir)
	if err := mkdirAll(filepath.Dir(full)); err != nil {
		return err
	}
	if err := os.Mkdir(full, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return err
	}
	fi, err := os.Lstat(full)
	if err != nil {
		return err
	}
	if !fi.IsDir() {
		return fmt.Errorf("%s oddiy papka emas (simvolik havola yoki fayl)", dir)
	}
	if uid, ok := ownerUID(fi); ok && uid != 0 && int(uid) != os.Geteuid() {
		return fmt.Errorf("%s egasi root emas (uid %d)", dir, uid)
	}
	return os.Chmod(full, mode)
}

// writeFile data'ni shu papkadagi vaqtinchalik fayl + rename bilan yozadi: yarim fayl ko'rinmaydi, mode umask'siz.
func writeFile(path string, data []byte, mode fs.FileMode) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".ns-*")
	if err != nil {
		return fmt.Errorf("%s yozilmadi: %w", path, err)
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err == nil {
		err = tmp.Chmod(mode)
	}
	if err == nil {
		err = tmp.Sync()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp.Name(), path)
	}
	if err != nil {
		return fmt.Errorf("%s yozilmadi: %w", path, err)
	}
	return nil
}

func (u *Unix) writeSystemFile(path string, data string) error {
	full := u.abs(path)
	if err := mkdirAll(filepath.Dir(full)); err != nil {
		return err
	}
	return writeFile(full, []byte(data), 0o644)
}

// copyBinary Self'ni dst'ga 0755 bilan nusxalaydi (bir xil fayl bo'lsa tegmaydi).
func copyBinary(src, dst string) error {
	if a, aerr := os.Stat(src); aerr == nil {
		if b, berr := os.Stat(dst); berr == nil && os.SameFile(a, b) {
			return os.Chmod(dst, 0o755)
		}
	}
	data, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return writeFile(dst, data, 0o755)
}

// copyTree src daraxtini dst'ga nusxalaydi: papkalar 0755, fayllar egasi/guruhi yozadigan bitlarsiz (ijro biti
// saqlanadi), simvolik havolalar havola bo'lib qoladi (macOS .app paketi ularga tayanadi).
func copyTree(src, dst string) error {
	return filepath.WalkDir(src, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dst, rel)
		switch {
		case d.IsDir():
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			return os.Chmod(target, 0o755)
		case d.Type()&fs.ModeSymlink != 0:
			link, err := os.Readlink(path)
			if err != nil {
				return err
			}
			return os.Symlink(link, target)
		case d.Type().IsRegular():
			fi, err := d.Info()
			if err != nil {
				return err
			}
			data, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			return writeFile(target, data, fi.Mode().Perm()&0o755|0o444)
		default:
			return fmt.Errorf("%s: qo'llab-quvvatlanmaydigan fayl turi", path)
		}
	})
}

// sameDir a va b bitta papkami (symlink'lar yechilgach). Biri yo'q bo'lsa false.
func sameDir(a, b string) bool {
	ra, errA := filepath.EvalSymlinks(a)
	rb, errB := filepath.EvalSymlinks(b)
	return errA == nil && errB == nil && ra == rb
}

// swapDir staged papkani dir o'rniga qo'yadi; eskisi muvaffaqiyatdan keyin o'chiriladi.
func swapDir(staged, dir string) error {
	old := dir + ".old"
	if err := os.RemoveAll(old); err != nil {
		return err
	}
	hadOld := true
	if err := os.Rename(dir, old); err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		hadOld = false
	}
	if err := os.Rename(staged, dir); err != nil {
		if hadOld {
			_ = os.Rename(old, dir)
		}
		return err
	}
	return os.RemoveAll(old)
}

func (u *Unix) checkPaths() error {
	p := u.Paths
	for name, v := range map[string]string{
		"InstallRoot": p.InstallRoot, "HelperDir": p.HelperDir, "HelperExe": p.HelperExe, "CompanionDir": p.CompanionDir,
		"CompanionExe": p.CompanionExe, "DataRoot": p.DataRoot, "HelperData": p.HelperData, "DeviceJSON": p.DeviceJSON,
		"HubCA": p.HubCA, "HelperKey": p.HelperKey, "HelperKeyPending": p.HelperKeyPending,
	} {
		if !strings.HasPrefix(v, "/") {
			return fmt.Errorf("layout.%s=%q: mutlaq yo'l emas", name, v)
		}
	}
	return nil
}

// Install helper'ni va Companion paketini (companionSrc) joyiga qo'yadi, daemon va Companion autostart'ini yozadi
// va daemon'ni ishga tushiradi. Helper konfiguratsiyasi (device.json, helper.key, hub-ca.pem) enroll'dan: yo'q
// bo'lsa daemon baribir o'rnatiladi va ogohlantirish chiqadi.
func (u *Unix) Install(companionSrc string, out io.Writer) error {
	if err := u.requireRoot(); err != nil {
		return err
	}
	if err := u.checkPaths(); err != nil {
		return err
	}
	p := u.Paths
	companionSrc, err := filepath.Abs(companionSrc)
	if err != nil {
		return err
	}
	rel := strings.TrimPrefix(p.CompanionExe, p.CompanionDir+"/")
	if fi, err := os.Stat(filepath.Join(companionSrc, rel)); err != nil || !fi.Mode().IsRegular() {
		return fmt.Errorf("--companion-dir'da %q yo'q", rel)
	}
	for dir, mode := range map[string]fs.FileMode{p.InstallRoot: 0o755, p.HelperDir: 0o755, p.DataRoot: 0o755, p.HelperData: 0o700} {
		if err := u.secureDir(dir, mode); err != nil {
			return err
		}
	}
	if err := copyBinary(u.Self, u.abs(p.HelperExe)); err != nil {
		return fmt.Errorf("helper nusxalanmadi: %w", err)
	}
	// Manba allaqachon o'rnatilgan Companion papkasi bo'lsa (paket menejeri uni joylagan: `install --companion-dir
	// /opt/netschool/companion`) nusxalamaymiz: copyTree setuid'ni (chrome-sandbox) tashlaydi va paket fayllarini qayta yozadi.
	if !sameDir(companionSrc, u.abs(p.CompanionDir)) {
		staged := u.abs(p.CompanionDir) + ".new"
		if err := os.RemoveAll(staged); err != nil {
			return err
		}
		if err := copyTree(companionSrc, staged); err != nil {
			_ = os.RemoveAll(staged)
			return fmt.Errorf("Companion nusxalanmadi: %w", err)
		}
		if err := swapDir(staged, u.abs(p.CompanionDir)); err != nil {
			return fmt.Errorf("Companion almashtirilmadi: %w", err)
		}
	}
	if _, err := os.Stat(u.abs(p.DeviceJSON)); err != nil {
		fmt.Fprintln(out, "ogohlantirish: qurilma hub'ga ulanmagan (device.json yo'q): keyin enroll'ni ishga tushiring")
	}
	if u.OS == "darwin" {
		return u.installDarwin(out)
	}
	return u.installLinux(out)
}

func (u *Unix) installLinux(out io.Writer) error {
	p := u.Paths
	// ExecStart=/Exec= qo'shtirnoqsiz yoziladi: bo'sh joy yoki `%` (systemd specifier) buzadi.
	for _, exe := range []string{p.HelperExe, p.CompanionExe} {
		if strings.ContainsAny(exe, " \t%\"\\") {
			return fmt.Errorf("%q: Linux'da yo'lda bo'sh joy, %% yoki qo'shtirnoq bo'lmasligi kerak", exe)
		}
	}
	_, statErr := os.Stat(u.abs(systemdUnitPath))
	if err := u.writeSystemFile(systemdUnitPath, SystemdUnit(p.HelperExe)); err != nil {
		return err
	}
	if err := u.writeSystemFile(desktopPath, DesktopEntry(p.CompanionExe)); err != nil {
		return err
	}
	for _, args := range [][]string{{"daemon-reload"}, {"enable", "--now", systemdUnitName}} {
		if err := u.Cmd.Run("systemctl", args...); err != nil {
			return err
		}
	}
	if statErr == nil { // `enable --now` ishlayotgan eski jarayonni yangi binary bilan almashtirmaydi
		if err := u.Cmd.Run("systemctl", "restart", systemdUnitName); err != nil {
			return err
		}
	}
	fmt.Fprintln(out, "NetSchool Helper o'rnatildi (systemd: "+systemdUnitName+")")
	return nil
}

func (u *Unix) installDarwin(out io.Writer) error {
	p := u.Paths
	if err := u.writeSystemFile(daemonPlistPath, LaunchdDaemonPlist(p.HelperExe)); err != nil {
		return err
	}
	if err := u.writeSystemFile(agentPlistPath, LaunchAgentPlist(p.CompanionExe)); err != nil {
		return err
	}
	// Qayta o'rnatishda eski daemon yuklangan bo'lishi mumkin: bootstrap uni rad etardi. Yuklanmagan bo'lsa xato normal.
	_ = u.Cmd.Run("launchctl", "bootout", "system/"+daemonLabel)
	if err := u.Cmd.Run("launchctl", "bootstrap", "system", u.abs(daemonPlistPath)); err != nil {
		return err
	}
	fmt.Fprintln(out, "NetSchool Helper o'rnatildi (launchd: "+daemonLabel+")")
	return nil
}

// have buyruq tizim papkalarida bormi (testda Unix.Have bilan almashtiriladi).
func (u *Unix) have(name string) bool {
	if u.Have != nil {
		return u.Have(name)
	}
	_, err := syscmd.Resolve(name)
	return err == nil
}

// Uninstall faqat Install va helper-key/set-hub yaratgan fayllarni olib tashlaydi (begona fayllar va Companion
// enrollment'i tegilmaydi). Daemon to'xtamasa holat fayllari (kalit, jurnallar) o'chirilmaydi.
func (u *Unix) Uninstall(out io.Writer) error {
	if err := u.requireRoot(); err != nil {
		return err
	}
	if err := u.checkPaths(); err != nil {
		return err
	}
	p := u.Paths
	var errs []error
	owned := []string{systemdUnitPath, desktopPath}
	if u.OS == "darwin" {
		owned = []string{daemonPlistPath, agentPlistPath}
	}
	if _, err := os.Stat(u.abs(owned[0])); err == nil {
		// Daemon yuklangan bo'lishi mumkin: avval to'xtatiladi (systemd'da xato — to'xtamadi, launchd'da bootout
		// xatosidan keyin daemon hali yuklanganmi tekshiriladi).
		if u.OS == "darwin" {
			// bootout yuklanmagan daemon uchun ham xato beradi: xato bo'lsa daemon haqiqatan yuklanmaganini tekshiramiz.
			if err := u.Cmd.Run("launchctl", "bootout", "system/"+daemonLabel); err != nil {
				if u.Cmd.Run("launchctl", "print", "system/"+daemonLabel) == nil {
					return errors.Join(err, errors.New("daemon to'xtamadi: fayllar o'chirilmadi"))
				}
				fmt.Fprintf(out, "ogohlantirish: daemon yuklanmagan edi: %v\n", err)
			}
		} else if err := u.Cmd.Run("systemctl", "disable", "--now", systemdUnitName); err != nil {
			return errors.Join(err, errors.New("daemon to'xtamadi: fayllar o'chirilmadi"))
		}
	}
	unitRemoved := false
	for _, f := range owned {
		if err := os.Remove(u.abs(f)); err == nil {
			unitRemoved = unitRemoved || f == systemdUnitPath
		} else if !errors.Is(err, fs.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	if unitRemoved {
		if err := u.Cmd.Run("systemctl", "daemon-reload"); err != nil {
			errs = append(errs, err)
		}
	}
	// Daemon to'xtagan: brauzer siyosati va native host manifestlari (o'chirilgan helper'ga ishora qiladi) olib tashlanadi.
	// Begona macOS plist'i (markersiz, MDM) tegilmaydi.
	if files, err := browser.UnixFiles(u.OS, hub.BaselinePolicy{}, p.HelperExe); err != nil {
		errs = append(errs, err)
	} else {
		for i := range files {
			files[i].Data = nil
		}
		if _, err := browser.ApplyUnix(u.Root, files); err != nil {
			errs = append(errs, err)
		}
	}
	// Linux: NetSchool'ning polkit taqiqi va dconf oboi qulfi ham olinadi (helper yo'q — ularni tiklovchi ham yo'q).
	if u.OS == "linux" {
		run := func(name string, args ...string) (string, error) { return "", u.Cmd.Run(name, args...) }
		errs = append(errs, osrules.RemoveLinux(u.Root, run, u.have))
	}
	for _, d := range []string{p.HelperDir, p.CompanionDir, p.CompanionDir + ".new", p.CompanionDir + ".old", p.UpdateDir} {
		if d == "" {
			continue
		}
		if err := os.RemoveAll(u.abs(d)); err != nil {
			errs = append(errs, err)
		}
	}
	for _, f := range []string{p.HelperKey, p.HelperKeyPending, p.DeviceJSON, p.HubCA, p.Lock, p.PolicyJournal, p.BaselineCache, p.UpdatePending, p.UpdateAlive, p.UpdateLog} {
		if f == "" {
			continue
		}
		if err := os.Remove(u.abs(f)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	// Bo'sh papkalargina olib tashlanadi: begona fayl yoki Companion enrollment'i qolsa, papka ham qoladi.
	for _, d := range []string{p.HelperData, p.DataRoot, p.InstallRoot} {
		if err := os.Remove(u.abs(d)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			fmt.Fprintf(out, "saqlab qolindi: %s (boshqa fayllar bor)\n", d)
			break // ota papka ham bo'sh bo'lmaydi
		}
	}
	if len(errs) == 0 {
		fmt.Fprintln(out, "NetSchool Helper olib tashlandi")
	}
	return errors.Join(errs...)
}

// HelperKey (`helper-key`) enroll claim'dan oldin chaqiradi: Windows bilan bir xil shartnoma. rotate=false va
// yaroqli helper.key bor bo'lsa o'sha kalit; aks holda yangi kalit helper.key.pending'ga yoziladi, set-hub uni
// faollashtiradi.
func (u *Unix) HelperKey(token string, rotate bool) (HelperKeyResult, error) {
	if err := u.requireRoot(); err != nil {
		return HelperKeyResult{}, err
	}
	if err := ValidateToken(token); err != nil {
		return HelperKeyResult{}, err
	}
	if err := u.checkPaths(); err != nil {
		return HelperKeyResult{}, err
	}
	p := u.Paths
	if err := u.secureDir(p.DataRoot, 0o755); err != nil {
		return HelperKeyResult{}, err
	}
	if err := u.secureDir(p.HelperData, 0o700); err != nil {
		return HelperKeyResult{}, fmt.Errorf("helper katalogi himoyalanmadi: %w", err)
	}
	var key ed25519.PrivateKey
	if !rotate {
		key, _ = hub.LoadKey(u.abs(p.HelperKey))
	}
	if key == nil {
		pemBytes, k, err := hub.GenerateKeyPEM()
		if err != nil {
			return HelperKeyResult{}, err
		}
		if err := writeFile(u.abs(p.HelperKeyPending), pemBytes, 0o600); err != nil {
			return HelperKeyResult{}, err
		}
		key = k
	} else if err := os.Remove(u.abs(p.HelperKeyPending)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return HelperKeyResult{}, err
	}
	pub, err := hub.EncodePublicKey(key.Public().(ed25519.PublicKey))
	if err != nil {
		return HelperKeyResult{}, err
	}
	return HelperKeyResult{HelperPublicKey: pub, HelperProof: hub.ClaimProof(key, token, pub)}, nil
}

// SetHub (`set-hub`) enroll claim muvaffaqiyatidan keyin: device.json, hub-ca.pem (ca nil — eskisi o'chadi) va
// kutayotgan kalit helper.key'ga aylanadi.
func (u *Unix) SetHub(origin, deviceID string, ca []byte) error {
	if err := u.requireRoot(); err != nil {
		return err
	}
	deviceJSON, err := ValidateHub(origin, deviceID, ca)
	if err != nil {
		return err
	}
	if err := u.checkPaths(); err != nil {
		return err
	}
	p := u.Paths
	if err := u.secureDir(p.DataRoot, 0o755); err != nil {
		return err
	}
	if err := u.secureDir(p.HelperData, 0o700); err != nil {
		return fmt.Errorf("helper katalogi himoyalanmadi: %w", err)
	}
	if _, err := os.Stat(u.abs(p.HelperKeyPending)); err == nil {
		if _, err := hub.LoadKey(u.abs(p.HelperKeyPending)); err != nil {
			return err
		}
		if err := os.Rename(u.abs(p.HelperKeyPending), u.abs(p.HelperKey)); err != nil {
			return fmt.Errorf("helper kaliti o'rnatilmadi: %w", err)
		}
	}
	if _, err := hub.LoadKey(u.abs(p.HelperKey)); err != nil {
		return fmt.Errorf("helper.key yo'q (avval helper-key): %w", err)
	}
	if err := writeFile(u.abs(p.DeviceJSON), deviceJSON, 0o600); err != nil {
		return err
	}
	if ca != nil {
		return writeFile(u.abs(p.HubCA), ca, 0o600)
	}
	if err := os.Remove(u.abs(p.HubCA)); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}
