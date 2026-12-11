//go:build linux || darwin

package service

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"

	"github.com/humoyun-dev/net-school/native/helper/internal/accounts"
	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// unixSystem accounts.System'ning Linux va macOS realizatsiyasi (faqat inventar uchun): admin a'zolari `uid:<n>`
// bilan. Hisob amallari (demote, Lookup) yo'q: AccountAgent Unix'da ishga tushirilmaydi.
type unixSystem struct {
	goos string
	root string // fayl tizimi ildizi (Linux); haqiqiy tizimda ""
	run  Runner
}

type unixUser struct {
	uid     uint32
	gid     uint32
	name    string
	enabled bool
}

// adminGroups Linux'da administrator huquqi beruvchi guruhlar.
var adminGroups = []string{"sudo", "wheel", "admin"}

func (s unixSystem) Admins() ([]hub.AdminMember, error) {
	users, err := s.users()
	if err != nil {
		return nil, err
	}
	var names []string
	if s.goos == "darwin" {
		out, err := s.run("dscl", ".", "-read", "/Groups/admin", "GroupMembership")
		if err != nil {
			return nil, err
		}
		names = strings.Fields(strings.TrimPrefix(strings.TrimSpace(out), "GroupMembership:"))
	} else {
		raw, err := os.ReadFile(filepath.Join(s.root, "etc/group"))
		if err != nil {
			return nil, err
		}
		names = linuxAdminNames(string(raw), users)
	}
	var admins []hub.AdminMember
	for _, name := range names {
		if u, ok := users[name]; ok {
			admins = append(admins, hub.AdminMember{SID: uidSID(u.uid), Name: u.name, Kind: accounts.KindLocal, Enabled: u.enabled, Builtin: u.uid == 0})
		}
	}
	// uid bo'yicha raqamli tartib (barqaror hisobot), bir necha guruhdagi a'zo bir marta.
	slices.SortFunc(admins, func(a, b hub.AdminMember) int { return uidOf(a.SID) - uidOf(b.SID) })
	return slices.CompactFunc(admins, func(a, b hub.AdminMember) bool { return a.SID == b.SID }), nil
}

func uidSID(uid uint32) string { return "uid:" + strconv.FormatUint(uint64(uid), 10) }

func uidOf(sid string) int {
	n, _ := strconv.Atoi(strings.TrimPrefix(sid, "uid:"))
	return n
}

// linuxAdminNames sudo/wheel/admin guruhlarining a'zolari va asosiy guruhi shular bo'lgan foydalanuvchilar.
func linuxAdminNames(group string, users map[string]unixUser) []string {
	gids := map[uint32]bool{}
	var names []string
	for _, line := range strings.Split(group, "\n") {
		f := strings.Split(line, ":")
		if len(f) < 4 || !slices.Contains(adminGroups, f[0]) {
			continue
		}
		if gid, err := strconv.ParseUint(f[2], 10, 32); err == nil {
			gids[uint32(gid)] = true
		}
		for _, m := range strings.Split(f[3], ",") {
			if m = strings.TrimSpace(m); m != "" {
				names = append(names, m)
			}
		}
	}
	for name, u := range users {
		if gids[u.gid] {
			names = append(names, name)
		}
	}
	return names
}

// users foydalanuvchilar nomi bo'yicha: Linux'da /etc/passwd, macOS'da `dscl . -list /Users UniqueID`.
func (s unixSystem) users() (map[string]unixUser, error) {
	users := map[string]unixUser{}
	if s.goos == "darwin" {
		out, err := s.run("dscl", ".", "-list", "/Users", "UniqueID")
		if err != nil {
			return nil, err
		}
		for _, line := range strings.Split(out, "\n") {
			if f := strings.Fields(line); len(f) == 2 {
				if uid, err := strconv.ParseUint(f[1], 10, 32); err == nil {
					// shortcut: macOS'da root hisobi odatda o'chirilgan; haqiqiy holat o'qilmaydi.
					users[f[0]] = unixUser{uid: uint32(uid), name: f[0], enabled: uid != 0}
				}
			}
		}
		return users, nil
	}
	raw, err := os.ReadFile(filepath.Join(s.root, "etc/passwd"))
	if err != nil {
		return nil, err
	}
	for _, line := range strings.Split(string(raw), "\n") {
		f := strings.Split(line, ":")
		if len(f) < 7 {
			continue
		}
		uid, err1 := strconv.ParseUint(f[2], 10, 32)
		gid, err2 := strconv.ParseUint(f[3], 10, 32)
		if err1 != nil || err2 != nil || f[0] == "" {
			continue
		}
		// shortcut: kirish qobig'i nologin/false bo'lmasa yoqilgan hisoblanadi (parol qulfi /etc/shadow'da tekshirilmaydi).
		enabled := !strings.HasSuffix(f[6], "/nologin") && !strings.HasSuffix(f[6], "/false")
		users[f[0]] = unixUser{uid: uint32(uid), gid: uint32(gid), name: f[0], enabled: enabled}
	}
	return users, nil
}

// Console konsol foydalanuvchisi (sessionID — uid); Admin — admin guruhlarida.
func (s unixSystem) Console(uid uint32) (hub.ConsoleUser, error) {
	admins, err := s.Admins()
	if err != nil {
		return hub.ConsoleUser{}, err
	}
	sid := uidSID(uid)
	u := hub.ConsoleUser{SID: sid, Name: sid}
	users, err := s.users()
	if err != nil {
		return hub.ConsoleUser{}, err
	}
	for _, usr := range users {
		if usr.uid == uid {
			u.Name = usr.name
		}
	}
	for _, a := range admins {
		if a.SID == sid {
			u.Admin = true
		}
	}
	return u, nil
}

// Host domainJoined doim false (domen a'zoligi Unix'da aniqlanmaydi); edition va build — best effort.
func (s unixSystem) Host() (bool, string, int, error) {
	if s.goos == "darwin" {
		out, err := s.run("sw_vers")
		if err != nil {
			return false, "", 0, err
		}
		p := map[string]string{}
		for _, line := range strings.Split(out, "\n") {
			if k, v, ok := strings.Cut(line, ":"); ok {
				p[strings.TrimSpace(k)] = strings.TrimSpace(v)
			}
		}
		return false, strings.TrimSpace(p["ProductName"] + " " + p["ProductVersion"]), leadingInt(p["ProductVersion"]), nil
	}
	raw, err := os.ReadFile(filepath.Join(s.root, "etc/os-release"))
	if err != nil {
		return false, "Linux", 0, nil
	}
	p := map[string]string{}
	for _, line := range strings.Split(string(raw), "\n") {
		if k, v, ok := strings.Cut(line, "="); ok {
			p[k] = strings.Trim(strings.TrimSpace(v), `"'`)
		}
	}
	edition := p["PRETTY_NAME"]
	if edition == "" {
		edition = strings.TrimSpace(p["NAME"] + " " + p["VERSION_ID"])
	}
	if edition == "" {
		edition = "Linux"
	}
	return false, edition, leadingInt(p["VERSION_ID"]), nil
}

// leadingInt "22.04" -> 22; raqam bo'lmasa 0.
func leadingInt(v string) int {
	end := 0
	for end < len(v) && v[end] >= '0' && v[end] <= '9' {
		end++
	}
	n, _ := strconv.Atoi(v[:end])
	return n
}

var errNoAccountActions = fmt.Errorf("hisob amallari: %w", ErrUnsupported)

func (unixSystem) Lookup(string) (hub.AdminMember, bool, error) {
	return hub.AdminMember{}, false, errNoAccountActions
}
func (unixSystem) AddUser(string) error     { return errNoAccountActions }
func (unixSystem) AddAdmin(string) error    { return errNoAccountActions }
func (unixSystem) RemoveAdmin(string) error { return errNoAccountActions }
