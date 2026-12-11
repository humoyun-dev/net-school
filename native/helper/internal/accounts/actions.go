package accounts

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// P2h (dizayn §5.3): lokal admin hisobni standartga o'tkazish va qaytarish. Qaror faqat jonli tizimdan (System)
// olinadi: hub inventari va yuborilgan (qisqartirilishi mumkin) hisobot hisobga olinmaydi. Domen/Entra hisoblari,
// guruhlar va ichki Administrator o'zgartirilmaydi.

// Natija kodlari (accountResultCodeSchema).
const (
	codeRelogon         = "relogon_required"
	codeAlreadyStandard = "already_standard"
	codeNotLocal        = "not_local"
	codeBuiltin         = "builtin_account"
	codeNoOtherAdmin    = "no_other_admin"
	codeNotFound        = "account_not_found"
	codeNotJournaled    = "not_journaled"
	codeSystem          = "system_error"
)

// maxProcessed jurnalda saqlanadigan oxirgi amallar (qayta yetkazilganini takrorlamaslik uchun).
const maxProcessed = 50

// Demoted helper o'zi standartga o'tkazgan hisob; faqat shular qaytariladi.
type Demoted struct {
	SID  string `json:"sid"`
	Name string `json:"name"`
}

// Processed bajarilgan amal va uning natijasi; Reported — hub javob bergan (qabul yoki rad).
type Processed struct {
	ID       string              `json:"id"`
	Results  []hub.AccountResult `json:"results"`
	Reported bool                `json:"reported"`
}

type journalData struct {
	Demoted   []Demoted   `json:"demoted"`
	Processed []Processed `json:"processed"`
}

// Journal `accounts-journal.json`. Execute Worker goroutine'ida ishlaydi; Step esa `running` bayrog'i bilan chetlatiladi, shuning uchun ikkalasi bir vaqtda tegmaydi.
type Journal struct {
	data journalData
	save func([]byte) error
	// Log system_error sabablarini yozadi (hub'ga faqat kod boradi); nil — yozilmaydi.
	Log func(format string, args ...any)
}

// NewJournal raw'dan jurnalni o'qiydi (nil — hali yo'q). Buzuq jurnal "bo'sh" deb o'qilmaydi: u qaytarishning
// yagona manbasi, ustiga yozib yuborilmasligi kerak.
func NewJournal(raw []byte, save func([]byte) error) (*Journal, error) {
	j := &Journal{save: save}
	if raw == nil {
		return j, nil
	}
	if err := json.Unmarshal(raw, &j.data); err != nil {
		return nil, fmt.Errorf("hisoblar jurnali buzuq: %w", err)
	}
	for _, d := range j.data.Demoted {
		if d.SID == "" || d.Name == "" {
			return nil, errors.New("hisoblar jurnali buzuq: bo'sh SID yoki nom")
		}
	}
	return j, nil
}

// OpenJournal path'dagi fayl jurnali (yo'q bo'lsa bo'sh). Katalog va uning ACL'i chaqiruvchining ishi.
func OpenJournal(path string) (*Journal, error) {
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		raw = nil
	} else if err != nil {
		return nil, fmt.Errorf("hisoblar jurnali o'qilmadi: %w", err)
	} else if raw == nil {
		raw = []byte{}
	}
	return NewJournal(raw, func(data []byte) error { return writeSynced(path, data) })
}

// writeSynced vaqtinchalik fayl, fsync va rename: yarim yozilgan jurnal ko'rinmaydi.
func writeSynced(path string, data []byte) (err error) {
	tmp, err := os.CreateTemp(filepath.Dir(path), ".accounts-*.tmp")
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			tmp.Close()
			os.Remove(tmp.Name())
		}
	}()
	if _, err = tmp.Write(data); err != nil {
		return err
	}
	if err = tmp.Sync(); err != nil {
		return err
	}
	if err = tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

// Demoted o'tkazilgan va hali qaytarilmagan hisoblar.
func (j *Journal) Demoted() []Demoted { return slices.Clone(j.data.Demoted) }

// Done amal allaqachon bajarilganmi.
func (j *Journal) Done(id string) bool { return j.processed(id) >= 0 }

// Unreported natijasi hali hub'ga yetmagan amallar, eskisidan boshlab.
func (j *Journal) Unreported() []Processed {
	var out []Processed
	for _, p := range j.data.Processed {
		if !p.Reported {
			out = append(out, p)
		}
	}
	return out
}

// MarkReported natija qayta yuborilmasligini belgilaydi. Saqlash yiqilsa ham xotirada belgilanadi.
func (j *Journal) MarkReported(id string) error {
	i := j.processed(id)
	if i < 0 {
		return nil
	}
	j.data.Processed[i].Reported = true
	return j.persist()
}

func (j *Journal) processed(id string) int {
	return slices.IndexFunc(j.data.Processed, func(p Processed) bool { return p.ID == id })
}

func (j *Journal) persist() error {
	raw, err := json.Marshal(j.data)
	if err != nil {
		return err
	}
	if err := j.save(raw); err != nil {
		return fmt.Errorf("hisoblar jurnali saqlanmadi: %w", err)
	}
	return nil
}

func (j *Journal) logf(format string, args ...any) {
	if j.Log != nil {
		j.Log(format, args...)
	}
}

func (j *Journal) systemError(name string, err error) hub.AccountResult {
	j.logf("hisob amali, %q: %v", name, err)
	return failed(name, codeSystem)
}

// Execute amalni bajaradi, har so'ralgan hisob uchun bitta natija qaytaradi va amalni jurnalga bajarilgan deb
// yozadi. Qadamlar takrorlanishga chidamli: yozuvdan oldin uzilib qayta bajarilsa natija `done` bo'lib qoladi.
// consoleSID — konsolga kirgan foydalanuvchi ("" — hech kim).
func Execute(sys System, j *Journal, a hub.AccountAction, consoleSID string) []hub.AccountResult {
	results := make([]hub.AccountResult, len(a.Accounts))
	switch a.Type {
	case hub.AccountDemote:
		demoteAll(sys, j, a.Accounts, consoleSID, results)
	case hub.AccountRestore:
		for i, name := range a.Accounts {
			results[i] = restoreOne(sys, j, name)
		}
	default:
		for i, name := range a.Accounts {
			results[i] = j.systemError(name, fmt.Errorf("noma'lum amal turi %q", a.Type))
		}
	}
	j.data.Processed = append(j.data.Processed, Processed{ID: a.ID, Results: results})
	j.data.Processed = j.data.Processed[max(0, len(j.data.Processed)-maxProcessed):]
	// Restore'da jurnaldan o'chirish shu bitta saqlashda: u natijasiz diskka tushmaydi.
	if err := j.persist(); err != nil {
		j.logf("%v", err)
	}
	return results
}

func demoteAll(sys System, j *Journal, names []string, consoleSID string, results []hub.AccountResult) {
	admins, err := sys.Admins()
	if err != nil {
		for i, name := range names {
			results[i] = j.systemError(name, err)
		}
		return
	}
	isAdmin := map[string]bool{}
	for _, m := range admins {
		isAdmin[m.SID] = true
	}
	// Avval hamma nishon aniqlanadi: "boshqa admin qoladimi" butun to'plam bo'yicha tekshiriladi.
	targets := map[int]hub.AdminMember{}
	demoted := map[string]bool{}
	for i, name := range names {
		m, found, err := sys.Lookup(name)
		switch {
		case err != nil:
			results[i] = j.systemError(name, err)
		case !found:
			results[i] = failed(name, codeNotFound)
		case m.Kind != KindLocal:
			results[i] = failed(name, codeNotLocal)
		case m.Builtin:
			results[i] = failed(name, codeBuiltin)
		case !isAdmin[m.SID]:
			results[i] = succeeded(name, codeAlreadyStandard)
		default:
			targets[i], demoted[m.SID] = m, true
		}
	}
	// Domen hisoblari va guruhlar hisobga olinmaydi: hub yoki DC'siz ularga kirib bo'lmasligi mumkin.
	remains := slices.ContainsFunc(admins, func(m hub.AdminMember) bool {
		return m.Kind == KindLocal && m.Enabled && !demoted[m.SID]
	})
	for i, name := range names {
		m, ok := targets[i]
		switch {
		case !ok:
		case !remains:
			results[i] = failed(name, codeNoOtherAdmin)
		default:
			results[i] = demoteOne(sys, j, name, m.SID, consoleSID)
		}
	}
}

// demoteOne tartibi muhim: Users'ga qo'shish, jurnalga yozish, shundan keyingina Administrators'dan chiqarish.
// Chiqarish yiqilsa jurnal yozuvi qoladi (qaytarish zararsiz).
func demoteOne(sys System, j *Journal, name, sid, consoleSID string) hub.AccountResult {
	if err := sys.AddUser(sid); err != nil {
		return j.systemError(name, err)
	}
	if !slices.ContainsFunc(j.data.Demoted, func(d Demoted) bool { return d.SID == sid }) {
		j.data.Demoted = append(j.data.Demoted, Demoted{SID: sid, Name: name})
		if err := j.persist(); err != nil {
			j.data.Demoted = j.data.Demoted[:len(j.data.Demoted)-1]
			return j.systemError(name, err)
		}
	}
	if err := sys.RemoveAdmin(sid); err != nil {
		return j.systemError(name, err)
	}
	// Ochiq sessiya admin tokenini kirishdan chiqquncha saqlaydi; majburiy logoff yo'q.
	if sid == consoleSID {
		return succeeded(name, codeRelogon)
	}
	return succeeded(name, "")
}

// restoreOne jurnaldagi SID bo'yicha: shu nomli, lekin boshqa (qayta yaratilgan) hisob admin qilinmaydi.
func restoreOne(sys System, j *Journal, name string) hub.AccountResult {
	m, found, err := sys.Lookup(name)
	if err != nil {
		return j.systemError(name, err)
	}
	i := slices.IndexFunc(j.data.Demoted, func(d Demoted) bool {
		if found {
			return d.SID == m.SID
		}
		return strings.EqualFold(d.Name, name)
	})
	switch {
	case i < 0:
		return failed(name, codeNotJournaled)
	case !found:
		return failed(name, codeNotFound)
	case m.Kind != KindLocal || m.Builtin:
		return failed(name, codeNotLocal)
	}
	if err := sys.AddAdmin(m.SID); err != nil {
		return j.systemError(name, err)
	}
	j.data.Demoted = slices.Delete(j.data.Demoted, i, i+1)
	return succeeded(name, "")
}

func succeeded(name, code string) hub.AccountResult {
	return hub.AccountResult{Account: name, Outcome: hub.OutcomeDone, Code: code}
}

func failed(name, code string) hub.AccountResult {
	return hub.AccountResult{Account: name, Outcome: hub.OutcomeFailed, Code: code}
}
