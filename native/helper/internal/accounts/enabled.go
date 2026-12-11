package accounts

import "time"

const (
	ufAccountDisable = 0x0002     // UF_ACCOUNTDISABLE
	timeqForever     = 0xFFFFFFFF // TIMEQ_FOREVER: hisob muddatsiz
)

// userInfo2 — USER_INFO_2 (lmaccess.h) acct_expires'gacha bo'lgan qismi; faqat o'qiladi. Build tag'siz: maydon
// siljishlari har OS'da test qilinadi.
type userInfo2 struct {
	name, password                            *uint16
	passwordAge, priv                         uint32
	homeDir, comment                          *uint16
	flags                                     uint32
	scriptPath                                *uint16
	authFlags                                 uint32
	fullName, usrComment, parms, workstations *uint16
	lastLogon, lastLogoff, acctExpires        uint32
}

// accountEnabled hisob bilan hozir kirish mumkinmi: o'chirilmagan va muddati (1970'dan soniyalar) o'tmagan.
// Muddati o'tgan admin "boshqa admin" hisoblanmaydi. Bloklanish (lockout) va muddati o'tgan parol e'tiborga olinmaydi, hisob yoqilgan sanaladi.
func accountEnabled(flags, acctExpires uint32, now time.Time) bool {
	if flags&ufAccountDisable != 0 {
		return false
	}
	return acctExpires == timeqForever || now.Unix() < int64(acctExpires)
}
