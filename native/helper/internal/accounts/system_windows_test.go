//go:build windows

package accounts

import (
	"testing"

	"golang.org/x/sys/windows"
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
