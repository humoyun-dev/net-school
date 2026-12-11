//go:build darwin

package service

import (
	"strconv"
	"time"

	"golang.org/x/sys/unix"
)

// uptime joriy vaqt minus kern.boottime. Yadro soat o'zgartirilganda boottime'ni ham suradi, shuning uchun farq
// devor soati o'zgarishidan ta'sirlanmaydi va uyqu vaqtini ham o'z ichiga oladi.
func uptime() time.Duration {
	tv, err := unix.SysctlTimeval("kern.boottime")
	if err != nil {
		return 0
	}
	return time.Since(time.Unix(int64(tv.Sec), int64(tv.Usec)*1000))
}

// readBootID kern.bootsessionuuid; o'qilmasa boot payti (bir daqiqaga yaxlitlangan).
func readBootID() string {
	if id, err := unix.Sysctl("kern.bootsessionuuid"); err == nil && id != "" {
		return "boot:" + id
	}
	return "t:" + strconv.FormatInt(time.Now().Add(-uptime()).Round(time.Minute).Unix(), 10)
}
