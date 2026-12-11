package applocker

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// ParentID bizning MDM yozuvlarimiz guruhi. Boshqa ParentID'li har AppLocker yozuvi — begona.
const ParentID = "./Vendor/MSFT/AppLocker/ApplicationLaunchRestrictions/NetSchool"

const (
	// minBuild Windows 10 2004: undan eskisida `unsupported/os_version`.
	minBuild = 19041
	// readInterval barqaror holatda Instances() (PowerShell) shundan tez-tez o'qilmaydi.
	readInterval = 5 * time.Minute
	// autoStart SERVICE_AUTO_START.
	autoStart = 2
)

// Receipt kodlari (spec 5.2).
const (
	codeOSVersion   = "os_version"
	codeUnavailable = "applocker_unavailable"
	codeExisting    = "existing_policy"
	codeDomain      = "domain_policy_conflict"
)

// Instance MDM bridge'dagi bitta AppLocker yozuvi (CSP tuguni).
type Instance struct{ Class, ParentID, InstanceID, Policy string }

// System Windows porti (system_windows.go; testda soxta).
type System interface {
	Build() (int, error)
	DomainJoined() (bool, error)
	// SrpV2Rules HKLM\SOFTWARE\Policies\Microsoft\Windows\SrpV2 ostida qoida bormi (lokal yoki GPO).
	SrpV2Rules() (bool, error)
	// Instances to'rt klassdagi hamma yozuv.
	Instances() ([]Instance, error)
	// Write bizning ParentID ostida yaratadi yoki almashtiradi; policy — HTML-encode qilingan RuleCollection XML.
	Write(instanceID, policy string) error
	RemoveOurs() error
	// PolicyFiles %WINDIR%\System32\AppLocker\MDM ichidagi fayllar soni.
	PolicyFiles() (int, error)
	Packages() ([]Package, error)
	// Service AppIDSvc start turi va ishlayaptimi; StartService uni Automatic qilib ishga tushiradi.
	Service() (startType uint32, running bool, err error)
	StartService() error
	RestoreService(startType uint32) error
}

// journal birinchi o'zgarishdan OLDIN diskka tushadi va Restore'gacha qoladi.
type journal struct {
	// StartType AppIDSvc'ning biz tekkunga qadar start turi; bir marta yoziladi.
	StartType uint32 `json:"startType"`
	// Written yozilgan (hozir bo'lishi mumkin) kolleksiyalar; olib tashlash tekshirilgach bo'shatiladi.
	Written []string `json:"written,omitempty"`
	// Want oxirgi muvaffaqiyatli qo'llangan kutilgan XML'ning hash'i: qoidalar shundan farq qilsa — mashinada kimdir
	// o'zgartirgan (drift); hash o'zgargan bo'lsa — siyosat (ruxsat ro'yxati, paketlar) o'zgargan, drift emas.
	Want string `json:"want,omitempty"`
}

// Block osrules.AppBlock: bitta goroutine'dan (Async'ning fon goroutine'i) chaqiriladi.
type Block struct {
	sys                       System
	journalPath, snapshotPath string
	now                       func() time.Time
	// Log xatolar uchun (Restore'ning xizmat xatosi ham); nil — yozilmaydi.
	Log func(format string, args ...any)

	// last — oxirgi Instances() o'qilgan tekshiruvning applied, begona yozuv yoki bridge xatosi natijasi, readAt —
	// vaqti.
	last   *hub.RuleResult
	readAt time.Time
	// allowKey oxirgi so'ralgan ruxsat ro'yxati: o'zgarsa keshlangan natija eskirgan.
	allowKey string
	// serviceTried shu jarayonda AppIDSvc start turini qaytarishga urinilgan (spike: rad etiladi; har Step'da emas).
	serviceTried bool
}

// New journalPath — AppIDSvc avvalgi holati va yozilgan kolleksiyalar; snapshotPath — birinchi qo'llashdagi
// paketlar ro'yxati (olib turishdan keyin ham o'sha ro'yxat: o'quvchi o'rnatgan ilova ruxsat olmaydi).
func New(sys System, journalPath, snapshotPath string, now func() time.Time) *Block {
	return &Block{sys: sys, journalPath: journalPath, snapshotPath: snapshotPath, now: now}
}

func failed(code string) hub.RuleResult { return hub.RuleResult{State: hub.RuleFailed, Code: code} }

// Apply qoidalarni qo'llaydi va tekshiradi; changed — avval yozilgan qoidalar drift'dan keyin qayta yozildi (ruxsat
// ro'yxati o'zgargani uchun qayta yozish drift emas). `applied` faqat o'qib olingan to'rt yozuv yozilgani bilan teng,
// MDM fayllari bor va AppIDSvc ishlayotganda.
func (b *Block) Apply(allowed []hub.AllowedApp) (hub.RuleResult, bool) {
	if key := allowedRules("Exe", allowed); key != b.allowKey {
		b.allowKey, b.last = key, nil
	}
	res, changed, err := b.apply(allowed)
	if err != nil {
		b.log("dastur taqiqi qo'llanmadi: %v", err)
		return failed(codeUnavailable), false
	}
	return res, changed
}

func (b *Block) apply(allowed []hub.AllowedApp) (hub.RuleResult, bool, error) {
	build, err := b.sys.Build()
	if err != nil {
		return hub.RuleResult{}, false, err
	}
	if build < minBuild {
		return hub.RuleResult{State: hub.RuleUnsupported, Code: codeOSVersion}, false, nil
	}
	j, err := b.load()
	if err != nil {
		return hub.RuleResult{}, false, err
	}
	written := j != nil && len(j.Written) > 0
	srp, err := b.sys.SrpV2Rules()
	if err != nil {
		return hub.RuleResult{}, false, err
	}
	if srp {
		domain, err := b.sys.DomainJoined()
		if err != nil {
			return hub.RuleResult{}, false, err
		}
		if domain {
			return failed(codeDomain), false, nil
		}
		return failed(codeExisting), false, nil
	}
	files := 0
	if !written {
		if files, err = b.sys.PolicyFiles(); err != nil {
			return hub.RuleResult{}, false, err
		}
	}
	if b.last != nil && b.now().Sub(b.readAt) < readInterval {
		if b.last.State != hub.RuleApplied {
			return *b.last, false, nil
		}
		if ok, err := b.effective(); err != nil || ok {
			return *b.last, false, err
		}
	}
	b.last = nil

	inst, err := b.sys.Instances()
	if err != nil {
		return b.later(err)
	}
	for _, in := range inst {
		if !ours(in) {
			return b.remember(failed(codeExisting)), false, nil
		}
	}
	// Jurnalsiz bizning yozuvlar (masalan, to'xtatilgan xizmatning yozuvi uninstall tozalagandan keyin tushgan) —
	// bizniki: jurnalga olinadi, qoida o'chirilsa olib tashlanadi. Biz hali hech narsa yozmagan bo'lsak, bizning
	// yozuvsiz MDM fayllari begona siyosatniki.
	adopt := !written && slices.ContainsFunc(inst, ours)
	if files > 0 && !adopt {
		return b.remember(failed(codeExisting)), false, nil
	}
	appx, fresh, err := b.packages()
	if err != nil {
		return b.later(err)
	}
	if len(appx) == 0 {
		// Bo'sh Appx kolleksiyasi standart foydalanuvchiga Start menyuni ham yopadi.
		return hub.RuleResult{}, false, errors.New("o'rnatilgan paketlar ro'yxati bo'sh: hech narsa yozilmadi")
	}
	want := Collections(appx, allowed)
	wantHash := hashOf(want)
	var drift []string
	for _, c := range collections {
		if !matches(inst, c.instanceID, want[c.instanceID]) {
			drift = append(drift, c.instanceID)
		}
	}
	start, running, err := b.sys.Service()
	if err != nil {
		return hub.RuleResult{}, false, err
	}
	if len(drift) > 0 || adopt || start != autoStart || !running {
		// Jurnal va paketlar ro'yxati birinchi o'zgarishdan OLDIN diskka tushadi; avvalgi start turi bir marta.
		if j == nil {
			j = &journal{StartType: start}
		}
		if len(drift) > 0 || adopt {
			j.Written = nil
			for _, c := range collections {
				j.Written = append(j.Written, c.instanceID)
			}
		}
		if err := writeJSON(b.journalPath, j); err != nil {
			return hub.RuleResult{}, false, err
		}
		if fresh {
			if err := writeJSON(b.snapshotPath, appx); err != nil {
				return hub.RuleResult{}, false, err
			}
		}
	}
	for _, id := range drift {
		if err := b.sys.Write(id, encode(want[id])); err != nil {
			return b.later(fmt.Errorf("%s yozilmadi: %w", id, err))
		}
	}
	if start != autoStart || !running {
		if err := b.sys.StartService(); err != nil {
			return hub.RuleResult{}, false, fmt.Errorf("AppIDSvc ishga tushmadi: %w", err)
		}
	}
	if len(drift) > 0 {
		if inst, err = b.sys.Instances(); err != nil {
			return b.later(err)
		}
		for _, c := range collections {
			if !matches(inst, c.instanceID, want[c.instanceID]) {
				return b.later(fmt.Errorf("%s yozuvi qayta o'qilganda yozilganiga teng emas", c.instanceID))
			}
		}
	}
	if ok, err := b.effective(); err != nil || !ok {
		if err == nil {
			err = errors.New("MDM siyosat fayllari yo'q yoki AppIDSvc ishlamayapti")
		}
		return hub.RuleResult{}, false, err
	}
	// Drift: kutilgan XML o'zgarmagan, qoidalar esa mashinada boshqacha bo'lgan (jurnal Want'i bo'sh — eski jurnal).
	repaired := len(drift) > 0 && written && (j.Want == "" || j.Want == wantHash)
	if j.Want != wantHash {
		j.Want = wantHash
		if err := writeJSON(b.journalPath, j); err != nil {
			return hub.RuleResult{}, false, err
		}
	}
	return b.remember(hub.RuleResult{State: hub.RuleApplied}), repaired, nil
}

// hashOf kutilgan to'rt kolleksiya XML'ining hash'i (barqaror tartibda).
func hashOf(want map[string]string) string {
	h := sha256.New()
	for _, c := range collections {
		h.Write([]byte(want[c.instanceID] + "\x00"))
	}
	return hex.EncodeToString(h.Sum(nil))
}

// effective qoidalar amalda: MDM siyosat fayllari bor va AppIDSvc ishlayapti.
func (b *Block) effective() (bool, error) {
	n, err := b.sys.PolicyFiles()
	if err != nil {
		return false, err
	}
	_, running, err := b.sys.Service()
	return n > 0 && running, err
}

func (b *Block) remember(r hub.RuleResult) hub.RuleResult {
	b.last, b.readAt = &r, b.now()
	return r
}

// later bridge (PowerShell) xatosi yoki qayta o'qib bo'lmaslik: har chaqiruvda qayta urinilmaydi (har chaqiruv
// psTimeout'gacha Async'ning fon goroutine'ini band qiladi, Step'ni emas), keyingisi readInterval'dan keyin.
func (b *Block) later(err error) (hub.RuleResult, bool, error) {
	b.remember(failed(codeUnavailable))
	return hub.RuleResult{}, false, err
}

// Suspend taqiqni vaqtincha olib turadi: qoidalar olib tashlanadi, jurnal (avvalgi start turi) va paketlar ro'yxati
// qoladi. Yozilgan hech narsa bo'lmasa hech narsa chaqirilmaydi (har Step'da chaqiriladi).
func (b *Block) Suspend() error {
	b.last = nil // jurnal yo'q bo'lsa remove chaqirilmaydi: keshlangan hukm shu yerda tashlanadi
	j, err := b.load()
	if err != nil || j == nil {
		return err
	}
	return b.remove(j)
}

// Restore o'zimiz yozganini qaytaradi: qoidalar olib tashlanadi, keyin AppIDSvc start turi — best effort (spike:
// admin ham, SYSTEM ham rad etildi). Xizmat xatosi logga yoziladi, Restore yiqilmaydi, avvalgi qiymat jurnalda
// qoladi. Qoidalar olib tashlanmasa jurnal va paketlar ro'yxati saqlanadi.
func (b *Block) Restore() error {
	b.last = nil // jurnal yo'q bo'lsa remove chaqirilmaydi: keshlangan hukm shu yerda tashlanadi
	j, err := b.load()
	if err != nil || j == nil {
		return err
	}
	if err := b.remove(j); err != nil {
		return err
	}
	if err := removeFile(b.snapshotPath); err != nil {
		return err
	}
	if b.serviceTried {
		return nil
	}
	if err := b.sys.RestoreService(j.StartType); err != nil {
		b.serviceTried = true
		b.log("AppIDSvc start turi (%d) qaytarilmadi, jurnalda qoldi: %v", j.StartType, err)
		return nil
	}
	return removeFile(b.journalPath)
}

// RestoreAll `applocker-restore` (SYSTEM) uchun: jurnal bo'lsa Restore. Jurnal yo'q bo'lsa ham ParentID ostidagi
// yozuvlar bizniki va olib tashlanadi (eski helper'ga qaytilib, uning uninstall'i jurnalni o'chirgan bo'lishi
// mumkin); jurnal yozilmaydi, begona yozuvlarga tegilmaydi. SYSTEM bo'lmagan jarayonda (bridge hech narsani
// ko'rsatmaydi, MDM fayllari esa bor) — xato, soxta muvaffaqiyat emas. Xizmatning Restore'i bunday qilmaydi: u qoida
// o'chiq har Step'da chaqiriladi.
func (b *Block) RestoreAll() error {
	j, err := b.load()
	if err != nil {
		return err
	}
	if j != nil {
		return b.Restore()
	}
	return b.removeOurs()
}

// RestoreVia uninstall uchun: u administrator sifatida ishlaydi, MDM bridge esa faqat SYSTEM'ga. Yozilgan qoidalar
// bo'lsa ularni asSystem (SYSTEM vazifasidagi `applocker-restore`, ya'ni RestoreAll) olib tashlaydi va natija
// jurnaldan qayta o'qiladi; xato, vaqt tugashi yoki jurnalda hali yozilgan bo'lsa — xato, jurnal qoladi. Keyin
// Restore bridge'ga endi tegmaydi: paketlar ro'yxati, AppIDSvc start turi va jurnal.
func (b *Block) RestoreVia(asSystem func() error) error {
	j, err := b.load()
	if err != nil {
		return err
	}
	if j == nil {
		// Jurnal yo'q, lekin bizning yozuvlar qolgan bo'lishi mumkin. Bridge administratorga ko'rinmaydi, MDM
		// katalogidagi fayllar esa ko'rinadi: fayl bor (yoki sanab bo'lmadi) — SYSTEM vazifasi. Fayllar begona
		// siyosatniki bo'lsa vazifa ularga tegmaydi; natija faqat vazifa xatosidan (fayllar sonidan emas).
		if n, err := b.sys.PolicyFiles(); err == nil && n == 0 {
			return nil
		}
		return asSystem()
	}
	if len(j.Written) > 0 {
		if err := asSystem(); err != nil {
			return err
		}
		if j, err = b.load(); err != nil {
			return err
		}
		if j != nil && len(j.Written) > 0 {
			return errors.New("SYSTEM vazifasidan keyin ham jurnalda yozilgan AppLocker qoidalari bor")
		}
	}
	return b.Restore()
}

// remove qoidalarimizni olib tashlaydi va tekshiradi, keyin jurnalda Written bo'shatiladi.
func (b *Block) remove(j *journal) error {
	b.last = nil
	if len(j.Written) == 0 {
		return nil
	}
	if err := b.removeOurs(); err != nil {
		return err
	}
	j.Written = nil
	return writeJSON(b.journalPath, j)
}

// removeOurs ParentID ostidagi hamma yozuvni olib tashlaydi va olib tashlanganini tekshiradi.
func (b *Block) removeOurs() error {
	if err := b.sys.RemoveOurs(); err != nil {
		return fmt.Errorf("AppLocker qoidalari olib tashlanmadi: %w", err)
	}
	inst, err := b.sys.Instances()
	if err != nil {
		return fmt.Errorf("AppLocker qoidalari olib tashlangani tekshirilmadi: %w", err)
	}
	if slices.ContainsFunc(inst, ours) {
		return errors.New("AppLocker qoidalari olib tashlangandan keyin ham bor")
	}
	if len(inst) == 0 {
		// Bridge SYSTEM bo'lmagan jarayonga hech narsa ko'rsatmasligi mumkin: fayllar qolgan bo'lsa olib tashlandi
		// deb hisoblanmaydi.
		n, err := b.sys.PolicyFiles()
		if err != nil {
			return err
		}
		if n > 0 {
			return fmt.Errorf("AppLocker qoidalari olib tashlangani tasdiqlanmadi: MDM katalogida %d ta fayl qoldi", n)
		}
	}
	return nil
}

func ours(in Instance) bool { return strings.EqualFold(in.ParentID, ParentID) }

// matches bizning id yozuvimiz want bilan bir xil XML.
func matches(inst []Instance, id, want string) bool {
	w, err := canonical(want)
	if err != nil {
		return false
	}
	for _, in := range inst {
		if ours(in) && strings.EqualFold(in.InstanceID, id) && in.Class == class(id) {
			got, err := canonical(in.Policy)
			return err == nil && got == w
		}
	}
	return false
}

// packages diskdagi ro'yxat yoki (fresh) hozir o'rnatilganlari.
func (b *Block) packages() (appx []Package, fresh bool, err error) {
	raw, err := os.ReadFile(b.snapshotPath)
	if err == nil {
		if err := json.Unmarshal(raw, &appx); err != nil {
			return nil, false, fmt.Errorf("paketlar ro'yxati buzuq: %w", err)
		}
		return appx, false, nil
	}
	if !errors.Is(err, fs.ErrNotExist) {
		return nil, false, err
	}
	appx, err = b.sys.Packages()
	return usable(appx), true, err
}

// load jurnalni o'qiydi; yo'q bo'lsa nil.
func (b *Block) load() (*journal, error) {
	raw, err := os.ReadFile(b.journalPath)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var j journal
	if err := json.Unmarshal(raw, &j); err != nil {
		return nil, fmt.Errorf("AppLocker jurnali buzuq: %w", err)
	}
	return &j, nil
}

func (b *Block) log(format string, args ...any) {
	if b.Log != nil {
		b.Log(format, args...)
	}
}

// writeJSON yarim yozilgan fayl qolmasligi uchun vaqtincha fayl orqali yozadi.
func writeJSON(path string, v any) error {
	raw, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp := path + ".new"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func removeFile(path string) error {
	if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}
