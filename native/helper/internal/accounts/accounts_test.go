package accounts

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

type fakeSystem struct {
	System     // hisob amallari Collect testlarida chaqirilmaydi
	admins     []hub.AdminMember
	consoleErr error
}

func (f fakeSystem) Admins() ([]hub.AdminMember, error) { return f.admins, nil }
func (f fakeSystem) Console(uint32) (hub.ConsoleUser, error) {
	return hub.ConsoleUser{SID: "S-1-5-21-1-2-3-1001", Name: "student"}, f.consoleErr
}
func (fakeSystem) Host() (bool, string, int, error) { return false, "Professional", 19045, nil }

// Hub sxemasidan (helperInventorySchema) chiqqan qiymat butun status hisobotini 400 qiladi.
func TestCollectStaysWithinTheContract(t *testing.T) {
	inv, err := Collect(fakeSystem{}, 1, false)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(hub.Status{Inventory: inv})
	if !strings.Contains(string(raw), `"inventory":{"admins":[],"consoleUser":null,"domainJoined":false,"edition":"Professional","build":19045}`) {
		t.Fatalf("json = %s", raw)
	}

	many := make([]hub.AdminMember, 101)
	many[0] = hub.AdminMember{SID: "S-1-5-21-9", Kind: KindDomain}
	many[1] = hub.AdminMember{SID: "S-1-5-21-8", Name: strings.Repeat("ў", 300), Kind: KindGroup}
	inv, err = Collect(fakeSystem{admins: many}, 1, true)
	if err != nil {
		t.Fatal(err)
	}
	if len(inv.Admins) != 100 || inv.Admins[0].Name != "S-1-5-21-9" || len([]rune(inv.Admins[1].Name)) != 256 {
		t.Fatalf("admins = %d %+v", len(inv.Admins), inv.Admins[:2])
	}
	if inv.ConsoleUser == nil || inv.ConsoleUser.Name != "student" {
		t.Fatalf("console = %+v", inv.ConsoleUser)
	}
}

// Konsol foydalanuvchisi aniqlanmasa inventar yuborilmaydi: `consoleUser: null` "hech kim kirmagan" degani.
func TestCollectFailsWhenConsoleUnknown(t *testing.T) {
	inv, err := Collect(fakeSystem{consoleErr: errors.New("token")}, 1, true)
	if err == nil || inv != nil {
		t.Fatalf("inv=%+v err=%v", inv, err)
	}
}

func TestClassify(t *testing.T) {
	for _, c := range []struct {
		full       string
		use        uint32
		kind, name string
	}{
		{`PC-01\student`, sidTypeUser, KindLocal, "student"},
		{`pc-01\student`, sidTypeUser, KindLocal, "student"},
		{`UNI\ali`, sidTypeUser, KindDomain, `UNI\ali`},
		{`UNI\Domain Admins`, sidTypeGroup, KindGroup, `UNI\Domain Admins`},
		{`NT AUTHORITY\INTERACTIVE`, sidTypeWellKnownGroup, KindGroup, `NT AUTHORITY\INTERACTIVE`},
		{"", 8, KindDomain, ""},
	} {
		kind, name := classify("PC-01", c.full, c.use)
		if kind != c.kind || name != c.name {
			t.Fatalf("%q: %s %q", c.full, kind, name)
		}
	}
}
