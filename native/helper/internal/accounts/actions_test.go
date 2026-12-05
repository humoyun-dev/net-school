package accounts

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

const (
	sidStudent = "S-1-5-21-1-2-3-1001"
	sidTeacher = "S-1-5-21-1-2-3-1002"
	sidBuiltin = "S-1-5-21-1-2-3-500"
	sidDomain  = "S-1-5-21-9-9-9-512"
)

var (
	student = hub.AdminMember{SID: sidStudent, Name: "student", Kind: KindLocal, Enabled: true}
	teacher = hub.AdminMember{SID: sidTeacher, Name: "teacher", Kind: KindLocal, Enabled: true}
	builtin = hub.AdminMember{SID: sidBuiltin, Name: "Administrator", Kind: KindLocal, Builtin: true}
	domAdm  = hub.AdminMember{SID: sidDomain, Name: `DOM\admins`, Kind: KindGroup, Enabled: true}
)

// world soxta SAM: hisoblar, Administrators a'zoligi va chaqiruvlar tartibi (o'zgartirishlar va jurnal saqlash).
type world struct {
	System
	users  []hub.AdminMember
	admins map[string]bool // SID
	calls  []string

	saved                                                             []byte
	adminsErr, lookupErr, addUserErr, addAdminErr, removeErr, saveErr error
}

// newWorld admins — Administrators a'zolari; others — a'zo bo'lmagan hisoblar.
func newWorld(admins []hub.AdminMember, others ...hub.AdminMember) *world {
	w := &world{users: slices.Concat(admins, others), admins: map[string]bool{}}
	for _, m := range admins {
		w.admins[m.SID] = true
	}
	return w
}

func (w *world) Admins() ([]hub.AdminMember, error) {
	var out []hub.AdminMember
	for _, u := range w.users {
		if w.admins[u.SID] {
			out = append(out, u)
		}
	}
	return out, w.adminsErr
}

// Lookup Windows kabi registrga sezgir emas.
func (w *world) Lookup(name string) (hub.AdminMember, bool, error) {
	for _, u := range w.users {
		if strings.EqualFold(u.Name, name) || strings.EqualFold(u.Name, `DOM\`+name) {
			return u, true, w.lookupErr
		}
	}
	return hub.AdminMember{}, false, w.lookupErr
}

func (w *world) AddUser(sid string) error {
	w.calls = append(w.calls, "AddUser "+sid)
	return w.addUserErr
}

func (w *world) AddAdmin(sid string) error {
	w.calls = append(w.calls, "AddAdmin "+sid)
	if w.addAdminErr == nil {
		w.admins[sid] = true
	}
	return w.addAdminErr
}

func (w *world) RemoveAdmin(sid string) error {
	w.calls = append(w.calls, "RemoveAdmin "+sid)
	if w.removeErr == nil {
		delete(w.admins, sid)
	}
	return w.removeErr
}

func (w *world) journal(t *testing.T) *Journal {
	t.Helper()
	j, err := NewJournal(w.saved, func(raw []byte) error {
		w.calls = append(w.calls, "save")
		if w.saveErr != nil {
			return w.saveErr
		}
		w.saved = slices.Clone(raw)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return j
}

func demote(names ...string) hub.AccountAction {
	return hub.AccountAction{ID: "a1", Type: hub.AccountDemote, Accounts: names}
}

func restore(names ...string) hub.AccountAction {
	return hub.AccountAction{ID: "r1", Type: hub.AccountRestore, Accounts: names}
}

func done(name, code string) hub.AccountResult {
	return hub.AccountResult{Account: name, Outcome: hub.OutcomeDone, Code: code}
}

func fail(name, code string) hub.AccountResult {
	return hub.AccountResult{Account: name, Outcome: hub.OutcomeFailed, Code: code}
}

func want(t *testing.T, got []hub.AccountResult, exp ...hub.AccountResult) {
	t.Helper()
	if !reflect.DeepEqual(got, exp) {
		t.Fatalf("natija = %+v, kutilgan %+v", got, exp)
	}
}

func (w *world) untouched(t *testing.T) {
	t.Helper()
	for _, c := range w.calls {
		if c != "save" {
			t.Fatalf("hisob o'zgartirildi: %v", w.calls)
		}
	}
}

func TestDemoteAddsUsersThenRemovesAdmin(t *testing.T) {
	w := newWorld([]hub.AdminMember{student, teacher})
	j := w.journal(t)
	want(t, Execute(w, j, demote("student"), ""), done("student", ""))
	exp := []string{"AddUser " + sidStudent, "save", "RemoveAdmin " + sidStudent, "save"}
	if !slices.Equal(w.calls, exp) || w.admins[sidStudent] {
		t.Fatalf("chaqiruvlar = %v", w.calls)
	}
	// Diskdagi jurnal: o'tkazilgan hisob va yuborilmagan natija.
	j = w.journal(t)
	if got := j.Demoted(); !reflect.DeepEqual(got, []Demoted{{SID: sidStudent, Name: "student"}}) {
		t.Fatalf("demoted = %+v", got)
	}
	if p := j.Unreported(); len(p) != 1 || p[0].ID != "a1" || !j.Done("a1") {
		t.Fatalf("processed = %+v", p)
	}
}

func TestDemoteRefusesWhenNoOtherLocalAdmin(t *testing.T) {
	w := newWorld([]hub.AdminMember{student, teacher, builtin})
	want(t, Execute(w, w.journal(t), demote("student", "teacher"), ""),
		fail("student", codeNoOtherAdmin), fail("teacher", codeNoOtherAdmin))
	w.untouched(t)
}

func TestDomainAdminDoesNotCountAsOtherAdmin(t *testing.T) {
	domainUser := hub.AdminMember{SID: "S-1-5-21-9-9-9-1100", Name: `DOM\ali`, Kind: KindDomain, Enabled: true}
	w := newWorld([]hub.AdminMember{student, domAdm, domainUser})
	want(t, Execute(w, w.journal(t), demote("student"), ""), fail("student", codeNoOtherAdmin))
	w.untouched(t)
}

func TestEnabledBuiltinCountsAsOtherAdmin(t *testing.T) {
	enabled := builtin
	enabled.Enabled = true
	w := newWorld([]hub.AdminMember{student, enabled})
	want(t, Execute(w, w.journal(t), demote("student"), ""), done("student", ""))
}

func TestBuiltinAndDomainTargetsAreRefused(t *testing.T) {
	domainUser := hub.AdminMember{SID: "S-1-5-21-9-9-9-1100", Name: `DOM\ali`, Kind: KindDomain, Enabled: true}
	w := newWorld([]hub.AdminMember{teacher, builtin, domainUser, domAdm})
	want(t, Execute(w, w.journal(t), demote("Administrator", "ali", "admins"), ""),
		fail("Administrator", codeBuiltin), fail("ali", codeNotLocal), fail("admins", codeNotLocal))
	want(t, Execute(w, w.journal(t), restore("Administrator", "ali"), ""),
		fail("Administrator", codeNotJournaled), fail("ali", codeNotJournaled))
	w.untouched(t)
}

func TestUnknownAndStandardAccounts(t *testing.T) {
	guest := hub.AdminMember{SID: "S-1-5-21-1-2-3-1005", Name: "guest1", Kind: KindLocal, Enabled: true}
	w := newWorld([]hub.AdminMember{teacher}, guest)
	want(t, Execute(w, w.journal(t), demote("nobody", "guest1"), ""),
		fail("nobody", codeNotFound), done("guest1", codeAlreadyStandard))
	w.untouched(t)
	if d := w.journal(t).Demoted(); len(d) != 0 {
		t.Fatalf("biz o'tkazmagan hisob jurnalda: %+v", d)
	}
}

func TestConsoleUserNeedsRelogon(t *testing.T) {
	w := newWorld([]hub.AdminMember{student, teacher})
	want(t, Execute(w, w.journal(t), demote("student"), sidStudent), done("student", codeRelogon))
}

func TestNameMatchIsCaseInsensitive(t *testing.T) {
	w := newWorld([]hub.AdminMember{student, teacher})
	want(t, Execute(w, w.journal(t), demote("STUDENT"), ""), done("STUDENT", ""))
	want(t, Execute(w, w.journal(t), restore("Student"), ""), done("Student", ""))
	if !w.admins[sidStudent] {
		t.Fatal("hisob qaytmadi")
	}
}

func TestRestoreOnlyJournaled(t *testing.T) {
	w := newWorld([]hub.AdminMember{student, teacher}, hub.AdminMember{SID: "S-1-5-21-1-2-3-1005", Name: "guest1", Kind: KindLocal})
	Execute(w, w.journal(t), demote("student"), "")
	w.calls = nil
	want(t, Execute(w, w.journal(t), restore("guest1", "nobody", "student"), ""),
		fail("guest1", codeNotJournaled), fail("nobody", codeNotJournaled), done("student", ""))
	// Jurnaldan o'chirish va natija bitta saqlashda: orada uzilsa qayta bajarish yana `done` beradi.
	if exp := []string{"AddAdmin " + sidStudent, "save"}; !slices.Equal(w.calls, exp) {
		t.Fatalf("chaqiruvlar = %v", w.calls)
	}
	if d := w.journal(t).Demoted(); len(d) != 0 {
		t.Fatalf("demoted = %+v", d)
	}
}

// Shu nomli yangi hisob (boshqa SID) admin qilinmaydi; o'chirilgan hisob esa account_not_found.
func TestRestoreMatchesTheJournaledSID(t *testing.T) {
	w := newWorld([]hub.AdminMember{student, teacher})
	Execute(w, w.journal(t), demote("student"), "")
	w.calls = nil
	w.users = []hub.AdminMember{teacher}
	want(t, Execute(w, w.journal(t), restore("student"), ""), fail("student", codeNotFound))
	recreated := student
	recreated.SID = "S-1-5-21-1-2-3-2001"
	w.users = []hub.AdminMember{teacher, recreated}
	want(t, Execute(w, w.journal(t), restore("student"), ""), fail("student", codeNotJournaled))
	w.untouched(t)
}

func TestRestoreFailureKeepsTheEntry(t *testing.T) {
	w := newWorld([]hub.AdminMember{student, teacher})
	Execute(w, w.journal(t), demote("student"), "")
	w.addAdminErr = errors.New("sam")
	want(t, Execute(w, w.journal(t), restore("student"), ""), fail("student", codeSystem))
	if d := w.journal(t).Demoted(); len(d) != 1 {
		t.Fatalf("demoted = %+v", d)
	}
}

func TestRemoveFailureIsReported(t *testing.T) {
	w := newWorld([]hub.AdminMember{student, teacher})
	w.removeErr = errors.New("sam")
	want(t, Execute(w, w.journal(t), demote("student"), sidStudent), fail("student", codeSystem))
	if d := w.journal(t).Demoted(); len(d) != 1 || d[0].SID != sidStudent {
		t.Fatalf("demoted = %+v", d)
	}
}

// Users'ga qo'shilmasa yoki jurnal saqlanmasa huquq olinmaydi.
func TestNothingIsRemovedWithoutUsersAndJournal(t *testing.T) {
	for _, broken := range []func(*world){
		func(w *world) { w.addUserErr = errors.New("sam") },
		func(w *world) { w.saveErr = errors.New("disk") },
		func(w *world) { w.adminsErr = errors.New("netapi") },
		func(w *world) { w.lookupErr = errors.New("netapi") },
	} {
		w := newWorld([]hub.AdminMember{student, teacher})
		broken(w)
		j := w.journal(t)
		want(t, Execute(w, j, demote("student"), ""), fail("student", codeSystem))
		if !w.admins[sidStudent] || slices.Contains(w.calls, "RemoveAdmin "+sidStudent) {
			t.Fatalf("chaqiruvlar = %v", w.calls)
		}
		if d := j.Demoted(); len(d) != 0 {
			t.Fatalf("demoted = %+v", d)
		}
	}
}

func TestUnknownTypeChangesNothing(t *testing.T) {
	w := newWorld([]hub.AdminMember{student, teacher})
	want(t, Execute(w, w.journal(t), hub.AccountAction{ID: "x", Type: "delete", Accounts: []string{"student"}}, ""),
		fail("student", codeSystem))
	w.untouched(t)
}

func TestJournalKeepsLastFiftyActions(t *testing.T) {
	w := newWorld([]hub.AdminMember{teacher})
	j := w.journal(t)
	for i := range maxProcessed + 1 {
		a := demote("nobody")
		a.ID = string(rune('A' + i))
		Execute(w, j, a, "")
	}
	j = w.journal(t)
	if len(j.Unreported()) != maxProcessed || j.Done("A") || !j.Done("B") {
		t.Fatalf("processed = %d", len(j.Unreported()))
	}
	if err := j.MarkReported("B"); err != nil {
		t.Fatal(err)
	}
	if j = w.journal(t); len(j.Unreported()) != maxProcessed-1 || !j.Done("B") {
		t.Fatalf("processed = %d", len(j.Unreported()))
	}
}

// Buzuq jurnal "bo'sh" deb o'qilmaydi: u qaytarishning yagona manbasi.
func TestFileJournal(t *testing.T) {
	path := filepath.Join(t.TempDir(), "accounts-journal.json")
	j, err := OpenJournal(path)
	if err != nil {
		t.Fatal(err)
	}
	w := newWorld([]hub.AdminMember{student, teacher})
	want(t, Execute(w, j, demote("student"), ""), done("student", ""))
	if j, err = OpenJournal(path); err != nil || len(j.Demoted()) != 1 {
		t.Fatalf("j=%+v err=%v", j, err)
	}
	if entries, _ := os.ReadDir(filepath.Dir(path)); len(entries) != 1 {
		t.Fatalf("vaqtinchalik fayl qoldi: %v", entries)
	}
	for _, bad := range []string{"", "{", `{"demoted":[{"sid":"","name":"x"}]}`} {
		if err := os.WriteFile(path, []byte(bad), 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := OpenJournal(path); err == nil {
			t.Fatalf("buzuq jurnal o'qildi: %q", bad)
		}
	}
}
