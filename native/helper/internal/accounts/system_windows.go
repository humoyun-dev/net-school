//go:build windows

package accounts

import (
	"errors"
	"fmt"
	"strings"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

var (
	netapi32                    = windows.NewLazySystemDLL("netapi32.dll")
	procNetLocalGroupGetMembers = netapi32.NewProc("NetLocalGroupGetMembers")
	procNetLocalGroupAddMembers = netapi32.NewProc("NetLocalGroupAddMembers")
	procNetLocalGroupDelMembers = netapi32.NewProc("NetLocalGroupDelMembers")
)

const (
	maxPreferredLength = 0xFFFFFFFF // MAX_PREFERRED_LENGTH: hamma yozuv bitta chaqiruvda
	ufAccountDisable   = 0x0002     // UF_ACCOUNTDISABLE
	ridAdministrator   = "-500"
	nerrUserNotFound   = windows.Errno(2221) // NERR_UserNotFound
)

// localGroupMember — LOCALGROUP_MEMBERS_INFO_2.
type localGroupMember struct {
	sid           *windows.SID
	sidUse        uint32
	domainAndName *uint16
}

// userInfo1 — USER_INFO_1.
type userInfo1 struct {
	name, password    *uint16
	passwordAge, priv uint32
	homeDir, comment  *uint16
	flags             uint32
	scriptPath        *uint16
}

type windowsSystem struct{}

// NewSystem haqiqiy Windows portlari (holatsiz).
func NewSystem() System { return windowsSystem{} }

// builtinGroup lokal guruh nomi SID bo'yicha (nomi tilga bog'liq: "Администраторы").
func builtinGroup(kind windows.WELL_KNOWN_SID_TYPE) (*uint16, error) {
	sid, err := windows.CreateWellKnownSid(kind)
	if err != nil {
		return nil, err
	}
	name, _, _, err := sid.LookupAccount("")
	if err != nil {
		return nil, fmt.Errorf("%s guruhi nomi topilmadi: %w", sid, err)
	}
	return windows.UTF16PtrFromString(name)
}

func (windowsSystem) Admins() ([]hub.AdminMember, error) {
	return members(windows.WinBuiltinAdministratorsSid)
}

// members lokal guruhning bevosita a'zolari.
func members(kind windows.WELL_KNOWN_SID_TYPE) ([]hub.AdminMember, error) {
	group16, err := builtinGroup(kind)
	if err != nil {
		return nil, err
	}
	computer, err := windows.ComputerName()
	if err != nil {
		return nil, fmt.Errorf("kompyuter nomi o'qilmadi: %w", err)
	}

	var buf *byte
	var read, total uint32
	r, _, _ := procNetLocalGroupGetMembers.Call(0, uintptr(unsafe.Pointer(group16)), 2,
		uintptr(unsafe.Pointer(&buf)), maxPreferredLength,
		uintptr(unsafe.Pointer(&read)), uintptr(unsafe.Pointer(&total)), 0)
	if r != 0 {
		return nil, fmt.Errorf("guruh a'zolari o'qilmadi: %w", windows.Errno(r))
	}
	defer windows.NetApiBufferFree(buf)

	var out []hub.AdminMember
	for _, m := range unsafe.Slice((*localGroupMember)(unsafe.Pointer(buf)), read) {
		member := hub.AdminMember{SID: m.sid.String(), Enabled: true}
		member.Kind, member.Name = classify(computer, windows.UTF16PtrToString(m.domainAndName), m.sidUse)
		// Yoqilganlik faqat lokal hisobda tekshiriladi: domen hisobi uchun DC kerak, u yoqilgan deb olinadi.
		if member.Kind == KindLocal {
			member.Builtin = strings.HasSuffix(member.SID, ridAdministrator)
			if m.sidUse != sidTypeUser {
				member.Enabled = false
			} else if member.Enabled, err = userEnabled(member.Name); err != nil {
				return nil, err
			}
		}
		out = append(out, member)
	}
	return out, nil
}

func userEnabled(name string) (bool, error) {
	name16, err := windows.UTF16PtrFromString(name)
	if err != nil {
		return false, err
	}
	var buf *byte
	if err := windows.NetUserGetInfo(nil, name16, 1, &buf); err != nil {
		return false, fmt.Errorf("%s hisobi o'qilmadi: %w", name, err)
	}
	defer windows.NetApiBufferFree(buf)
	return (*userInfo1)(unsafe.Pointer(buf)).flags&ufAccountDisable == 0, nil
}

// Lookup avval lokal SAM'dan foydalanuvchini qidiradi; topilmasa nom guruh yoki domen hisobi ekani aniqlanadi
// (ular o'zgartirilmaydi, lekin "topilmadi" ham deyilmaydi).
func (windowsSystem) Lookup(name string) (hub.AdminMember, bool, error) {
	none := hub.AdminMember{}
	computer, err := windows.ComputerName()
	if err != nil {
		return none, false, fmt.Errorf("kompyuter nomi o'qilmadi: %w", err)
	}
	enabled, err := userEnabled(name)
	if err == nil {
		sid, _, use, err := windows.LookupSID("", computer+`\`+name)
		if err != nil {
			return none, false, fmt.Errorf("%s hisobining SID'i topilmadi: %w", name, err)
		}
		if use != sidTypeUser {
			return none, false, fmt.Errorf("%s foydalanuvchi emas (SID turi %d)", name, use)
		}
		s := sid.String()
		return hub.AdminMember{SID: s, Name: name, Kind: KindLocal, Enabled: enabled,
			Builtin: strings.HasSuffix(s, ridAdministrator)}, true, nil
	}
	if !errors.Is(err, nerrUserNotFound) {
		return none, false, err
	}
	sid, domain, use, err := windows.LookupSID("", name)
	if errors.Is(err, windows.ERROR_NONE_MAPPED) {
		return none, false, nil
	}
	if err != nil {
		return none, false, fmt.Errorf("%s nomi aniqlanmadi: %w", name, err)
	}
	kind, full := classify(computer, domain+`\`+name, use)
	if kind == KindLocal { // lokal SAM'da bunday foydalanuvchi yo'q (masalan, kompyuter nomining o'zi)
		return none, false, nil
	}
	return hub.AdminMember{SID: sid.String(), Name: full, Kind: kind}, true, nil
}

func (windowsSystem) AddUser(sid string) error {
	return changeMember(procNetLocalGroupAddMembers, windows.WinBuiltinUsersSid, sid, windows.ERROR_MEMBER_IN_ALIAS)
}

func (windowsSystem) AddAdmin(sid string) error {
	return changeMember(procNetLocalGroupAddMembers, windows.WinBuiltinAdministratorsSid, sid, windows.ERROR_MEMBER_IN_ALIAS)
}

func (windowsSystem) RemoveAdmin(sid string) error {
	return changeMember(procNetLocalGroupDelMembers, windows.WinBuiltinAdministratorsSid, sid, windows.ERROR_MEMBER_NOT_IN_ALIAS)
}

// changeMember bitta SID'ni lokal guruhga qo'shadi yoki chiqaradi (LOCALGROUP_MEMBERS_INFO_0). noop — a'zolik
// allaqachon kerakli holatda.
func changeMember(proc *windows.LazyProc, group windows.WELL_KNOWN_SID_TYPE, sid string, noop windows.Errno) error {
	member, err := windows.StringToSid(sid)
	if err != nil {
		return fmt.Errorf("SID %q yaroqsiz: %w", sid, err)
	}
	group16, err := builtinGroup(group)
	if err != nil {
		return err
	}
	info := struct{ sid *windows.SID }{member}
	r, _, _ := proc.Call(0, uintptr(unsafe.Pointer(group16)), 0, uintptr(unsafe.Pointer(&info)), 1)
	if r != 0 && windows.Errno(r) != noop {
		return fmt.Errorf("%s a'zoligi o'zgartirilmadi (%s): %w", sid, proc.Name, windows.Errno(r))
	}
	return nil
}

// Console SYSTEM'dan chaqiriladi (WTSQueryUserToken SeTcbPrivilege talab qiladi).
func (windowsSystem) Console(sessionID uint32) (hub.ConsoleUser, error) {
	var tok windows.Token
	if err := windows.WTSQueryUserToken(sessionID, &tok); err != nil {
		return hub.ConsoleUser{}, fmt.Errorf("sessiya %d tokeni olinmadi: %w", sessionID, err)
	}
	defer tok.Close()
	u, err := tok.GetTokenUser()
	if err != nil {
		return hub.ConsoleUser{}, fmt.Errorf("token foydalanuvchisi o'qilmadi: %w", err)
	}
	admin, err := tokenIsAdmin(tok)
	if err != nil {
		return hub.ConsoleUser{}, err
	}
	user := hub.ConsoleUser{SID: u.User.Sid.String(), Admin: admin}
	// Nom faqat ko'rsatish uchun: aniqlanmasa (domen oflayn) admin tekshiruvi baribir kuchda.
	user.Name = user.SID
	if account, domain, use, err := u.User.Sid.LookupAccount(""); err == nil {
		if computer, err := windows.ComputerName(); err == nil {
			_, user.Name = classify(computer, domain+`\`+account, use)
		}
	}
	return user, nil
}

// tokenIsAdmin token guruhlarida (ichma-ich a'zolik logon paytida yoyilgan) Administrators borligini atributidan
// qat'i nazar tekshiradi: UAC filtrlangan tokenda u deny-only. Filtrlangan tokenning to'liq juftligi ham qaraladi.
func tokenIsAdmin(tok windows.Token) (bool, error) {
	adminsSID, err := windows.CreateWellKnownSid(windows.WinBuiltinAdministratorsSid)
	if err != nil {
		return false, err
	}
	has := func(t windows.Token) (bool, error) {
		groups, err := t.GetTokenGroups()
		if err != nil {
			return false, fmt.Errorf("token guruhlari o'qilmadi: %w", err)
		}
		for _, g := range groups.AllGroups() {
			if g.Sid.Equals(adminsSID) {
				return true, nil
			}
		}
		return false, nil
	}
	if admin, err := has(tok); err != nil || admin {
		return admin, err
	}
	var elevation, n uint32
	if err := windows.GetTokenInformation(tok, windows.TokenElevationType,
		(*byte)(unsafe.Pointer(&elevation)), uint32(unsafe.Sizeof(elevation)), &n); err != nil {
		return false, fmt.Errorf("token elevation turi o'qilmadi: %w", err)
	}
	const elevationLimited = 3 // TokenElevationTypeLimited
	if elevation != elevationLimited {
		return false, nil
	}
	linked, err := tok.GetLinkedToken()
	if err != nil {
		return false, fmt.Errorf("linked token olinmadi: %w", err)
	}
	defer linked.Close()
	return has(linked)
}

// Host domainJoined faqat klassik domen (Entra'ga ulanish bu yerda ko'rinmaydi).
func (windowsSystem) Host() (bool, string, int, error) {
	var name *uint16
	var status uint32
	if err := windows.NetGetJoinInformation(nil, &name, &status); err != nil {
		return false, "", 0, fmt.Errorf("domen holati o'qilmadi: %w", err)
	}
	_ = windows.NetApiBufferFree((*byte)(unsafe.Pointer(name)))
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Microsoft\Windows NT\CurrentVersion`,
		registry.QUERY_VALUE|registry.WOW64_64KEY)
	if err != nil {
		return false, "", 0, fmt.Errorf("Windows nashri o'qilmadi: %w", err)
	}
	defer k.Close()
	edition, _, err := k.GetStringValue("EditionID")
	if err != nil && !errors.Is(err, registry.ErrNotExist) {
		return false, "", 0, fmt.Errorf("Windows nashri o'qilmadi: %w", err)
	}
	return status == windows.NetSetupDomainName, edition, int(windows.RtlGetVersion().BuildNumber), nil
}
