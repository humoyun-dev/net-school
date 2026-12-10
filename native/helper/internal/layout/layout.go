// Package layout helper va Companion fayllarining joylashuvi. Windows yo'llari (`New`) Known Folders'dan olingan
// ildizlardan yasaladi (muhit o'zgaruvchilariga ishonilmaydi, ajratuvchi `\`); Linux va macOS yo'llari (`ForOS`)
// qat'iy, ajratuvchi `/`. `install` va xizmat (`run`) bir xil jadvaldan foydalanadi. Toza: har host'da har OS
// uchun test qilinadi.
package layout

import (
	"fmt"
	"strings"
)

// CompanionExe Companion paketidagi exe nomi (apps/companion/scripts/pack-win.mjs `EXE`).
const CompanionExe = "NetSchool Companion.exe"

// CompanionExe'ning Linux va macOS'dagi muqobillari: Companion katalogiga nisbatan yo'l (P2e paketi shu yerga qo'yadi).
const (
	companionExeLinux  = "netschool-companion"
	companionExeDarwin = "NetSchool Companion.app/Contents/MacOS/NetSchool Companion"
)

// HelperExe helper binary'sining Windows'dagi o'rnatilgan nomi; boshqa OS uchun `HelperExeName`.
const HelperExe = "netschool-helper.exe"

// HelperExeName goos (runtime.GOOS qiymati) uchun helper binary'sining nomi.
func HelperExeName(goos string) string {
	if goos == "windows" {
		return HelperExe
	}
	return "netschool-helper"
}

// Paths helper ishlatadigan hamma yo'l.
//
//   - `%ProgramFiles%\NetSchool\{helper,companion}` — o'rnatilgan dasturlar (faqat SYSTEM/Administrators yozadi);
//   - `%ProgramData%\NetSchool\helper\` — helper ma'lumoti (faqat SYSTEM/Administrators, o'qish ham): device.json,
//     hub-ca.pem, helper.key, lock.json, policy-journal.json, cad-journal.json, baseline.json, os-state.json,
//     wallpaper-<SID>.json, accounts-journal.json, applocker-journal.json, appx-snapshot.json,
//     applocker-restore.txt;
//   - `%ProgramData%\NetSchool\companion\` — Companion `enroll` yozadigan katalog (install undan nusxa oladi).
type Paths struct {
	InstallRoot, HelperDir, HelperExe, CompanionDir, CompanionExe string

	DataRoot, HelperData                                          string
	DeviceJSON, HubCA, HelperKey, Lock, PolicyJournal, CADJournal string
	// P2c: bazaviy siyosat keshi (helper katalogida) va native messaging host manifest'i katalogi (Users o'qiydi).
	BaselineCache, BrowserDir string
	// P2h: OS cheklovlarining oxirgi tekshirilgan holati.
	OSState string
	// P2h: AppLocker jurnali (AppIDSvc avvalgi start turi, yozilgan kolleksiyalar), birinchi qo'llashdagi paketli
	// ilovalar ro'yxati va uninstall'ning SYSTEM vazifasi (`applocker-restore`) natijasi.
	AppLockerJournal, AppxSnapshot, AppLockerRestoreResult string
	// P2h: o'tkazilgan hisoblar va bajarilgan hisob amallari jurnali; uninstall'dan keyin ham qoladi.
	AccountsJournal string
	// P2g: bajarilgan dastur amallari jurnali va vaqtinchalik yuklanmalar (faqat SYSTEM/Administrators).
	SoftwareJournal, Packages string
	// O'zini yangilash: ochilgan paket, kutilayotgan natija, "hub'ga yetdim" belgisi va o'rnatuvchi jurnali.
	UpdateDir, UpdatePending, UpdateAlive, UpdateLog string
	// HelperKeyPending `helper-key` yangi kalitni shu yerga yozadi; hub claim'ni qabul qilgach `set-hub` uni
	// helper.key o'rniga qo'yadi (claim yiqilsa ishlayotgan kalit buzilmaydi).
	HelperKeyPending string

	EnrollDir string

	Explorer string
}

func join(base string, parts ...string) string { return joinSep(`\`, base, parts...) }

func joinSep(sep, base string, parts ...string) string {
	return strings.Join(append([]string{strings.TrimRight(base, sep)}, parts...), sep)
}

// ForOS Unix (linux, darwin) uchun qat'iy yo'llar (spec §4). Windows ildizlari Known Folders'dan olinadi, shuning
// uchun u yerda `New` ishlatiladi. Toza: har host'da har OS uchun test qilinadi. Windows'ga xos va hali Unix'da
// ishlatilmaydigan maydonlar (Explorer, CADJournal, ...) bo'sh: ularni ishlatuvchi kod bo'shligini tekshirishi shart.
func ForOS(goos string) (Paths, error) {
	var root, dataRoot, companionExe string
	switch goos {
	case "linux":
		root, dataRoot, companionExe = "/opt/netschool", "/var/lib/netschool", companionExeLinux
	case "darwin":
		root, dataRoot, companionExe = "/Library/NetSchool", "/Library/Application Support/NetSchool", companionExeDarwin
	default:
		return Paths{}, fmt.Errorf("layout: %q uchun qat'iy yo'llar yo'q", goos)
	}
	j := func(base string, parts ...string) string { return joinSep("/", base, parts...) }
	data := j(dataRoot, "helper")
	return Paths{
		InstallRoot:      root,
		HelperDir:        j(root, "helper"),
		HelperExe:        j(root, "helper", HelperExeName(goos)),
		CompanionDir:     j(root, "companion"),
		CompanionExe:     j(root, "companion", companionExe),
		DataRoot:         dataRoot,
		HelperData:       data,
		DeviceJSON:       j(data, "device.json"),
		HubCA:            j(data, "hub-ca.pem"),
		HelperKey:        j(data, "helper.key"),
		HelperKeyPending: j(data, "helper.key.pending"),
		Lock:             j(data, "lock.json"),
		PolicyJournal:    j(data, "policy-journal.json"),
		BaselineCache:    j(data, "baseline.json"),
		OSState:          j(data, "os-state.json"),
		BrowserDir:       j(dataRoot, "browser"),
		SoftwareJournal:  j(data, "software-journal.json"),
		Packages:         j(data, "packages"),
		UpdateDir:        j(data, "update"),
		UpdatePending:    j(data, "update-pending.json"),
		UpdateAlive:      j(data, "update-alive"),
		UpdateLog:        j(data, "update.log"),
		EnrollDir:        j(dataRoot, "companion"),
	}, nil
}

// New programFiles, programData va windowsDir (FOLDERID_ProgramFiles, FOLDERID_ProgramData, FOLDERID_Windows)
// ildizlaridan yo'llarni yasaydi.
func New(programFiles, programData, windowsDir string) Paths {
	root := join(programFiles, "NetSchool")
	dataRoot := join(programData, "NetSchool")
	data := join(dataRoot, "helper")
	return Paths{
		InstallRoot:            root,
		HelperDir:              join(root, "helper"),
		HelperExe:              join(root, "helper", HelperExe),
		CompanionDir:           join(root, "companion"),
		CompanionExe:           join(root, "companion", CompanionExe),
		DataRoot:               dataRoot,
		HelperData:             data,
		DeviceJSON:             join(data, "device.json"),
		HubCA:                  join(data, "hub-ca.pem"),
		HelperKey:              join(data, "helper.key"),
		HelperKeyPending:       join(data, "helper.key.pending"),
		Lock:                   join(data, "lock.json"),
		PolicyJournal:          join(data, "policy-journal.json"),
		CADJournal:             join(data, "cad-journal.json"),
		BaselineCache:          join(data, "baseline.json"),
		BrowserDir:             join(dataRoot, "browser"),
		OSState:                join(data, "os-state.json"),
		AppLockerJournal:       join(data, "applocker-journal.json"),
		AppxSnapshot:           join(data, "appx-snapshot.json"),
		AppLockerRestoreResult: join(data, "applocker-restore.txt"),
		AccountsJournal:        join(data, "accounts-journal.json"),
		SoftwareJournal:        join(data, "software-journal.json"),
		Packages:               join(data, "packages"),
		UpdateDir:              join(data, "update"),
		UpdatePending:          join(data, "update-pending.json"),
		UpdateAlive:            join(data, "update-alive"),
		UpdateLog:              join(data, "update.log"),
		EnrollDir:              join(dataRoot, "companion"),
		Explorer:               join(windowsDir, "explorer.exe"),
	}
}
