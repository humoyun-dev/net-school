//go:build linux || darwin

package service

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/syscmd"
)

// Runner buyruq bajaradi va stdout'ni qaytaradi; testlarda soxta.
type Runner = func(name string, args ...string) (string, error)

// execTimeout tizim buyrug'i osilib qolsa Step tsikli kutmasligi uchun.
const execTimeout = 10 * time.Second

func execRunner(name string, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), execTimeout)
	defer cancel()
	exe, err := syscmd.Resolve(name)
	if err != nil {
		return "", err
	}
	out, err := exec.CommandContext(ctx, exe, args...).Output()
	if err != nil {
		return "", fmt.Errorf("%s %s: %w", name, strings.Join(args, " "), err)
	}
	return string(out), nil
}

func unixSession(uid uint32) Session {
	return Session{ID: uid, UserSID: "uid:" + strconv.FormatUint(uint64(uid), 10)}
}

// consoleSessions konsol foydalanuvchisi: Linux'da seat0'ning faol sessiyasi (loginctl), macOS'da /dev/console
// egasi. Hech kim yo'q yoki root (kirish oynasi, greeter) — `ok` false.
type consoleSessions struct {
	goos  string
	run   Runner
	owner func() (uint32, error) // /dev/console egasi (macOS)
}

func (c consoleSessions) ActiveConsole() (Session, bool, error) {
	if c.goos == "darwin" {
		uid, err := c.owner()
		if err != nil {
			return Session{}, false, err
		}
		if uid == 0 {
			return Session{}, false, nil
		}
		return unixSession(uid), true, nil
	}
	return activeLinuxConsole(c.run)
}

// devConsoleOwner macOS'da /dev/console egasi: kirgan foydalanuvchi.
func devConsoleOwner() (uint32, error) {
	fi, err := os.Stat("/dev/console")
	if err != nil {
		return 0, err
	}
	st, ok := fi.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, errors.New("/dev/console egasi o'qilmadi")
	}
	return st.Uid, nil
}

// parseSessionList `loginctl list-sessions --no-legend` (SESSION UID USER SEAT ...) dan seat0 sessiyalari ID'lari.
func parseSessionList(out string) []string {
	var ids []string
	for _, line := range strings.Split(out, "\n") {
		if f := strings.Fields(line); len(f) >= 4 && f[3] == "seat0" {
			ids = append(ids, f[0])
		}
	}
	return ids
}

// parseProps `Key=Value` qatorlari (loginctl/systemctl show).
func parseProps(out string) map[string]string {
	props := map[string]string{}
	for _, line := range strings.Split(out, "\n") {
		if k, v, ok := strings.Cut(strings.TrimSpace(line), "="); ok {
			props[k] = v
		}
	}
	return props
}

// activeLinuxConsole seat0'dagi faol, mahalliy, `user` sinfidagi sessiya (greeter va ssh emas) egasi. Sessiya
// o'qilmasa xato: "hech kim yo'q" deb da'vo qilinmaydi.
func activeLinuxConsole(run Runner) (Session, bool, error) {
	out, err := run("loginctl", "list-sessions", "--no-legend")
	if err != nil {
		return Session{}, false, err
	}
	for _, id := range parseSessionList(out) {
		out, err := run("loginctl", "show-session", id, "-p", "User", "-p", "Active", "-p", "Class", "-p", "Remote")
		if err != nil {
			return Session{}, false, err
		}
		p := parseProps(out)
		if p["Active"] != "yes" || p["Class"] != "user" || p["Remote"] != "no" {
			continue
		}
		uid, err := strconv.ParseUint(p["User"], 10, 32)
		if err != nil {
			return Session{}, false, fmt.Errorf("loginctl show-session %s: User=%q", id, p["User"])
		}
		if uid == 0 {
			continue
		}
		return unixSession(uint32(uid)), true, nil
	}
	return Session{}, false, nil
}
