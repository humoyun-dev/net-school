//go:build linux

package service

import (
	"strconv"
	"strings"
	"time"

	"os"

	"golang.org/x/sys/unix"
)

// uptime CLOCK_BOOTTIME: monoton, uyqu vaqtini ham o'z ichiga oladi (Windows GetTickCount64 kabi).
func uptime() time.Duration {
	var ts unix.Timespec
	if err := unix.ClockGettime(unix.CLOCK_BOOTTIME, &ts); err != nil {
		return 0
	}
	return time.Duration(ts.Nano())
}

// readBootID kernel boot_id'si; o'qilmasa boot payti (bir daqiqaga yaxlitlangan) — Windows zaxirasi kabi.
func readBootID() string {
	if raw, err := os.ReadFile("/proc/sys/kernel/random/boot_id"); err == nil {
		if id := strings.TrimSpace(string(raw)); id != "" {
			return "boot:" + id
		}
	}
	return "t:" + strconv.FormatInt(time.Now().Add(-uptime()).Round(time.Minute).Unix(), 10)
}
