// Package accounts kompyuterdagi hisoblar haqida: lokal Administrators a'zolari, konsol foydalanuvchisi va hub'ga
// yuboriladigan inventar. Windows chaqiruvlari `system_windows.go`da, qolgani toza va har OS'da test qilinadi.
package accounts

import (
	"strings"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// AdminMember.Kind qiymatlari.
const (
	KindLocal  = "local"
	KindDomain = "domain"
	KindGroup  = "group"
)

// SID_NAME_USE qiymatlari (winnt.h).
const (
	sidTypeUser           = 1
	sidTypeGroup          = 2
	sidTypeAlias          = 4
	sidTypeWellKnownGroup = 5
)

// helperInventorySchema chegaralari.
const (
	maxAdmins  = 100
	maxName    = 256
	maxEdition = 64
)

// System Windows portlari.
type System interface {
	// Admins lokal Administrators guruhining bevosita a'zolari.
	Admins() ([]hub.AdminMember, error)
	// Console sessiya foydalanuvchisi; Admin — sessiya tokenida (linked token bilan) S-1-5-32-544 bor, deny-only ham.
	Console(sessionID uint32) (hub.ConsoleUser, error)
	Host() (domainJoined bool, edition string, build int, err error)
	// Lookup bare nom bo'yicha hisob yoki guruh (registrga sezgir emas); found false — bunday nom yo'q.
	Lookup(name string) (member hub.AdminMember, found bool, err error)
	// AddUser, AddAdmin va RemoveAdmin lokal Users/Administrators a'zoligini o'zgartiradi (guruh SID bilan
	// topiladi); allaqachon o'sha holatda bo'lsa xato emas.
	AddUser(sid string) error
	AddAdmin(sid string) error
	RemoveAdmin(sid string) error
}

// Collect inventarni yig'adi. hasSession false — konsolda hech kim yo'q. Birorta ham manba o'qilmasa inventar
// yuborilmaydi: bo'sh ro'yxat yoki `consoleUser: null` noto'g'ri da'vo bo'lardi.
func Collect(sys System, sessionID uint32, hasSession bool) (*hub.Inventory, error) {
	admins, err := sys.Admins()
	if err != nil {
		return nil, err
	}
	domain, edition, build, err := sys.Host()
	if err != nil {
		return nil, err
	}
	// shortcut: sxema 100 tagacha a'zo qabul qiladi, ortig'i tashlanadi; sig'maydigan maktab chiqsa chegarani oshiring.
	admins = admins[:min(len(admins), maxAdmins)]
	inv := &hub.Inventory{Admins: make([]hub.AdminMember, len(admins)), DomainJoined: domain,
		Edition: clip(edition, maxEdition), Build: build}
	for i, m := range admins {
		if m.Name == "" { // o'chirilgan yoki hozir aniqlanmaydigan SID
			m.Name = m.SID
		}
		m.Name = clip(m.Name, maxName)
		inv.Admins[i] = m
	}
	if hasSession {
		user, err := sys.Console(sessionID)
		if err != nil {
			return nil, err
		}
		user.Name = clip(user.Name, maxName)
		inv.ConsoleUser = &user
	}
	return inv, nil
}

func clip(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// classify `DOMEN\nom` va SID turidan a'zo turini aniqlaydi. Lokal hisob nomi domen qismisiz qaytadi (panel va
// hisob amallari shu nom bilan ishlaydi); domen/Entra hisoblari va guruhlari to'liq nom bilan.
func classify(computer, domainAndName string, sidUse uint32) (kind, name string) {
	switch sidUse {
	case sidTypeGroup, sidTypeAlias, sidTypeWellKnownGroup:
		return KindGroup, domainAndName
	}
	if domain, user, ok := strings.Cut(domainAndName, `\`); ok && strings.EqualFold(domain, computer) {
		return KindLocal, user
	}
	return KindDomain, domainAndName
}
