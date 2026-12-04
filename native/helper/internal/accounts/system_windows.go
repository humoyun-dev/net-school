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

var procNetLocalGroupGetMembers = windows.NewLazySystemDLL("netapi32.dll").NewProc("NetLocalGroupGetMembers")

const (
	maxPreferredLength = 0xFFFFFFFF // MAX_PREFERRED_LENGTH: hamma yozuv bitta chaqiruvda
	ufAccountDisable   = 0x0002     // UF_ACCOUNTDISABLE
	ridAdministrator   = "-500"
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

// Admins guruh SID bilan topiladi (nomi tilga bog'liq: "Администраторы").
func (windowsSystem) Admins() ([]hub.AdminMember, error) {
	adminsSID, err := windows.CreateWellKnownSid(windows.WinBuiltinAdministratorsSid)
	if err != nil {
		return nil, err
	}
	group, _, _, err := adminsSID.LookupAccount("")
	if err != nil {
		return nil, fmt.Errorf("Administrators guruhi nomi topilmadi: %w", err)
	}
	group16, err := windows.UTF16PtrFromString(group)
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
		return nil, fmt.Errorf("Administrators a'zolari o'qilmadi: %w", windows.Errno(r))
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
