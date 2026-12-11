package accounts

import (
	"testing"
	"time"
	"unsafe"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

func TestAccountEnabled(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	for _, c := range []struct {
		flags, expires uint32
		want           bool
	}{
		{0, timeqForever, true},
		{ufAccountDisable, timeqForever, false},
		{ufAccountDisable | 1, 1_900_000_000, false},
		{0, 1_800_000_001, true},
		{0, 1_800_000_000, false},
		{0, 1_700_000_000, false},
		{0, 0, false},
		// Lockout (0x10) va muddati o'tgan parol (0x800000) e'tiborga olinmaydi, hisob yoqilgan sanaladi.
		{0x10 | 0x800000, timeqForever, true},
	} {
		if got := accountEnabled(c.flags, c.expires, now); got != c.want {
			t.Fatalf("flags=%#x expires=%d: %v", c.flags, c.expires, got)
		}
	}
}

// USER_INFO_2 maydon siljishlari (lmaccess.h, 64-bit): noto'g'ri struct boshqa maydonni muddat deb o'qirdi.
func TestUserInfo2Layout(t *testing.T) {
	if unsafe.Sizeof(uintptr(0)) != 8 {
		t.Skip("siljishlar 64-bit uchun")
	}
	var u userInfo2
	if f, e := unsafe.Offsetof(u.flags), unsafe.Offsetof(u.acctExpires); f != 40 || e != 104 {
		t.Fatalf("flags=%d acctExpires=%d", f, e)
	}
}

func TestExpiredAdminDoesNotCountAsOtherAdmin(t *testing.T) {
	expired := teacher
	expired.Enabled = accountEnabled(0, 1, time.Now())
	w := newWorld([]hub.AdminMember{student, expired})
	want(t, Execute(w, w.journal(t), demote("student"), ""), fail("student", codeNoOtherAdmin))
	w.untouched(t)
}
