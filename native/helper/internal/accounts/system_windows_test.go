//go:build windows

package accounts

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// CI runner foydalanuvchisi lokal admin.
func TestAdminsContainsCurrentUser(t *testing.T) {
	u, err := windows.GetCurrentProcessToken().GetTokenUser()
	if err != nil {
		t.Fatal(err)
	}
	admins, err := NewSystem().Admins()
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range admins {
		if m.SID == u.User.Sid.String() {
			if m.Kind != KindLocal || !m.Enabled || m.Name == "" {
				t.Fatalf("a'zo = %+v", m)
			}
			return
		}
	}
	t.Fatalf("%s Administrators'da yo'q: %+v", u.User.Sid, admins)
}

func TestCurrentTokenIsAdmin(t *testing.T) {
	var tok windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_QUERY|windows.TOKEN_DUPLICATE, &tok); err != nil {
		t.Fatal(err)
	}
	defer tok.Close()
	if admin, err := tokenIsAdmin(tok); err != nil || !admin {
		t.Fatalf("admin=%v err=%v", admin, err)
	}
}

func TestHost(t *testing.T) {
	_, edition, build, err := NewSystem().Host()
	if err != nil || build <= 0 || edition == "" {
		t.Fatalf("edition=%q build=%d err=%v", edition, build, err)
	}
}

var (
	procNetUserAdd     = netapi32.NewProc("NetUserAdd")
	procNetUserDel     = netapi32.NewProc("NetUserDel")
	procNetUserSetInfo = netapi32.NewProc("NetUserSetInfo")
)

// userInfo1 — USER_INFO_1 (NetUserAdd uchun).
type userInfo1 struct {
	name, password    *uint16
	passwordAge, priv uint32
	homeDir, comment  *uint16
	flags             uint32
	scriptPath        *uint16
}

// setExpiry test hisobining amal qilish muddatini o'rnatadi (USER_INFO_1017).
func setExpiry(t *testing.T, name string, expires uint32) {
	t.Helper()
	name16, err := windows.UTF16PtrFromString(name)
	if err != nil {
		t.Fatal(err)
	}
	if r, _, _ := procNetUserSetInfo.Call(0, uintptr(unsafe.Pointer(name16)), 1017,
		uintptr(unsafe.Pointer(&expires)), 0); r != 0 {
		t.Fatalf("%s muddati o'rnatilmadi: %v", name, windows.Errno(r))
	}
}

func randomHex(t *testing.T, n int) string {
	t.Helper()
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		t.Fatal(err)
	}
	return hex.EncodeToString(b)
}

// newTestAdmin tasodifiy parolli vaqtinchalik lokal admin yaratadi va test oxirida o'chiradi. Haqiqiy hisob
// testlari faqat NETSCHOOL_ACCOUNT_TESTS=1 bo'lganda ishlaydi (CI: helper-windows); o'shanda elevated bo'lmagan
// jarayon xato: testlar jimgina o'tkazib yuborilmasin.
func newTestAdmin(t *testing.T) hub.AdminMember {
	t.Helper()
	if os.Getenv("NETSCHOOL_ACCOUNT_TESTS") != "1" {
		t.Skip("haqiqiy hisob testi: NETSCHOOL_ACCOUNT_TESTS=1 kerak")
	}
	if !windows.GetCurrentProcessToken().IsElevated() {
		t.Fatal("NETSCHOOL_ACCOUNT_TESTS=1, lekin jarayon elevated emas")
	}
	name := "nst" + randomHex(t, 5)
	name16, err := windows.UTF16PtrFromString(name)
	if err != nil {
		t.Fatal(err)
	}
	password, err := windows.UTF16PtrFromString("Aa1!" + randomHex(t, 16))
	if err != nil {
		t.Fatal(err)
	}
	const userPrivUser, ufScript = 1, 0x0001
	info := userInfo1{name: name16, password: password, priv: userPrivUser, flags: ufScript}
	if r, _, _ := procNetUserAdd.Call(0, 1, uintptr(unsafe.Pointer(&info)), 0); r != 0 {
		t.Fatalf("test hisobi yaratilmadi: %v", windows.Errno(r))
	}
	t.Cleanup(func() {
		if r, _, _ := procNetUserDel.Call(0, uintptr(unsafe.Pointer(name16))); r != 0 {
			t.Errorf("test hisobi %s o'chirilmadi: %v", name, windows.Errno(r))
		}
	})
	sys := NewSystem()
	m, found, err := sys.Lookup(name)
	if err != nil || !found {
		t.Fatalf("found=%v err=%v", found, err)
	}
	if err := sys.AddAdmin(m.SID); err != nil {
		t.Fatal(err)
	}
	// O'chirilgan hisobning a'zoligi qolmasin.
	t.Cleanup(func() { _ = sys.RemoveAdmin(m.SID) })
	return m
}

// ownOnly himoya to'siq: test o'zi yaratmagan hisobni hech qachon o'zgartirmaydi (kod xato qilsa ham). isolated
// true bo'lsa Admins faqat test hisoblarini ko'rsatadi: "boshqa admin yo'q" holati runner'ga bog'liq bo'lmaydi.
type ownOnly struct {
	System
	t        *testing.T
	own      []string
	isolated bool
}

func (o ownOnly) Admins() ([]hub.AdminMember, error) {
	all, err := o.System.Admins()
	if o.isolated {
		all = slices.DeleteFunc(all, func(m hub.AdminMember) bool { return !slices.Contains(o.own, m.SID) })
	}
	return all, err
}

func (o ownOnly) change(sid string, f func(string) error) error {
	if !slices.Contains(o.own, sid) {
		o.t.Errorf("begona hisobni o'zgartirishga urinish: %s", sid)
		return errors.New("begona hisob")
	}
	return f(sid)
}

func (o ownOnly) AddUser(sid string) error     { return o.change(sid, o.System.AddUser) }
func (o ownOnly) AddAdmin(sid string) error    { return o.change(sid, o.System.AddAdmin) }
func (o ownOnly) RemoveAdmin(sid string) error { return o.change(sid, o.System.RemoveAdmin) }

func isMember(t *testing.T, group windows.WELL_KNOWN_SID_TYPE, sid string) bool {
	t.Helper()
	list, err := members(group)
	if err != nil {
		t.Fatal(err)
	}
	return slices.ContainsFunc(list, func(m hub.AdminMember) bool { return m.SID == sid })
}

func testJournal(t *testing.T) *Journal {
	t.Helper()
	j, err := OpenJournal(filepath.Join(t.TempDir(), "accounts-journal.json"))
	if err != nil {
		t.Fatal(err)
	}
	j.Log = t.Logf
	return j
}

func TestRealDemoteAndRestore(t *testing.T) {
	target, keeper := newTestAdmin(t), newTestAdmin(t)
	sys := ownOnly{System: NewSystem(), t: t, own: []string{target.SID, keeper.SID}}
	j := testJournal(t)
	if got := Execute(sys, j, demote(target.Name), ""); got[0] != done(target.Name, "") {
		t.Fatalf("demote = %+v", got)
	}
	if isMember(t, windows.WinBuiltinAdministratorsSid, target.SID) || !isMember(t, windows.WinBuiltinUsersSid, target.SID) {
		t.Fatal("hisob Administrators'dan chiqmadi yoki Users'ga qo'shilmadi")
	}
	// Takroriy a'zolik o'zgarishi xato emas.
	if err := errors.Join(sys.AddUser(target.SID), sys.RemoveAdmin(target.SID), sys.AddAdmin(keeper.SID)); err != nil {
		t.Fatal(err)
	}
	if got := Execute(sys, j, restore(strings.ToUpper(target.Name)), ""); got[0] != done(strings.ToUpper(target.Name), "") {
		t.Fatalf("restore = %+v", got)
	}
	if !isMember(t, windows.WinBuiltinAdministratorsSid, target.SID) || len(j.Demoted()) != 0 {
		t.Fatal("hisob qaytmadi")
	}
}

func TestRealDemoteOfEveryAdminChangesNothing(t *testing.T) {
	a, b := newTestAdmin(t), newTestAdmin(t)
	sys := ownOnly{System: NewSystem(), t: t, own: []string{a.SID, b.SID}, isolated: true}
	got := Execute(sys, testJournal(t), demote(a.Name, b.Name), "")
	want(t, got, fail(a.Name, codeNoOtherAdmin), fail(b.Name, codeNoOtherAdmin))
	for _, m := range []hub.AdminMember{a, b} {
		if !isMember(t, windows.WinBuiltinAdministratorsSid, m.SID) {
			t.Fatalf("%s Administrators'dan chiqarildi", m.Name)
		}
	}
}

func TestRealLookup(t *testing.T) {
	user := newTestAdmin(t)
	sys := NewSystem()
	m, found, err := sys.Lookup(strings.ToUpper(user.Name))
	if err != nil || !found || m.SID != user.SID || m.Kind != KindLocal || !m.Enabled || m.Builtin {
		t.Fatalf("m=%+v found=%v err=%v", m, found, err)
	}
}

func TestRealExpiredAdminIsNotEnabled(t *testing.T) {
	target, other := newTestAdmin(t), newTestAdmin(t)
	sys := ownOnly{System: NewSystem(), t: t, own: []string{target.SID, other.SID}, isolated: true}
	enabled := func() bool {
		t.Helper()
		m, found, err := sys.Lookup(other.Name)
		if err != nil || !found {
			t.Fatalf("found=%v err=%v", found, err)
		}
		return m.Enabled
	}
	setExpiry(t, other.Name, uint32(time.Now().Add(48*time.Hour).Unix()))
	if !enabled() {
		t.Fatal("muddati kelajakdagi hisob yoqilmagan deb o'qildi")
	}
	setExpiry(t, other.Name, uint32(time.Now().Add(-48*time.Hour).Unix()))
	if enabled() {
		t.Fatal("muddati o'tgan hisob yoqilgan deb o'qildi")
	}
	admins, err := sys.Admins()
	if err != nil || !slices.ContainsFunc(admins, func(m hub.AdminMember) bool { return m.SID == other.SID && !m.Enabled }) {
		t.Fatalf("admins=%+v err=%v", admins, err)
	}
	want(t, Execute(sys, testJournal(t), demote(target.Name), ""), fail(target.Name, codeNoOtherAdmin))
	if !isMember(t, windows.WinBuiltinAdministratorsSid, target.SID) {
		t.Fatal("oxirgi ishlaydigan admin chiqarildi")
	}
}

// Faqat o'qiydi, shuning uchun muhit o'zgaruvchisisiz ham ishlaydi.
func TestLookupGroupAndUnknownName(t *testing.T) {
	sys := NewSystem()
	group, err := builtinGroup(windows.WinBuiltinAdministratorsSid)
	if err != nil {
		t.Fatal(err)
	}
	m, found, err := sys.Lookup(windows.UTF16PtrToString(group))
	if err != nil || !found || m.Kind != KindGroup {
		t.Fatalf("guruh: m=%+v found=%v err=%v", m, found, err)
	}
	if m, found, err = sys.Lookup("nst-yoq-" + randomHex(t, 4)); err != nil || found {
		t.Fatalf("yo'q nom: m=%+v found=%v err=%v", m, found, err)
	}
}
