//go:build linux || darwin

package service

import (
	"bytes"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/supervise"
)

// companionScanEvery Companion jarayoni qayta qidiriladigan oraliq: status har Step'da so'raladi, jarayonlar
// ro'yxati esa har soniyada skanerlanmaydi.
const companionScanEvery = 3 * time.Second

// procScanner uid egasining Companion jarayoni bormi.
type procScanner func(uid uint32) (bool, error)

// scanProcFS Linux: `<root>/<pid>/exe` Companion exe'siga ishora qiladi, `status` Uid'i mos va jarayon Electron
// bolasi (`--type=`) emas. O'chirilgan exe (yangilanishdan keyin ishlayotgan eski nusxa) ham Companion.
func scanProcFS(root, exe string) procScanner {
	return func(uid uint32) (bool, error) {
		entries, err := os.ReadDir(root)
		if err != nil {
			return false, err
		}
		for _, e := range entries {
			if _, err := strconv.Atoi(e.Name()); err != nil {
				continue
			}
			dir := filepath.Join(root, e.Name())
			// Jarayon skan paytida tugashi mumkin: o'qilmagan jarayon o'tkazib yuboriladi.
			link, err := os.Readlink(filepath.Join(dir, "exe"))
			if err != nil || strings.TrimSuffix(link, " (deleted)") != exe {
				continue
			}
			if procUID(dir) != int64(uid) || isElectronChild(dir) {
				continue
			}
			return true, nil
		}
		return false, nil
	}
}

// procUID `status` faylidagi haqiqiy uid; o'qilmasa -1.
func procUID(dir string) int64 {
	raw, err := os.ReadFile(filepath.Join(dir, "status"))
	if err != nil {
		return -1
	}
	for _, line := range strings.Split(string(raw), "\n") {
		if rest, ok := strings.CutPrefix(line, "Uid:"); ok {
			if f := strings.Fields(rest); len(f) > 0 {
				if n, err := strconv.ParseInt(f[0], 10, 64); err == nil {
					return n
				}
			}
		}
	}
	return -1
}

func isElectronChild(dir string) bool {
	raw, err := os.ReadFile(filepath.Join(dir, "cmdline"))
	if err != nil {
		return false
	}
	for _, arg := range bytes.Split(raw, []byte{0}) {
		if bytes.HasPrefix(arg, []byte("--type=")) {
			return true
		}
	}
	return false
}

var psLine = regexp.MustCompile(`^\s*(\d+)\s+(\d+)\s+(.+?)\s*$`)

// scanPS macOS: `ps -axo pid=,uid=,comm=` (comm — to'liq yo'l, bo'shliqlar bilan; oxirgi ustun). Electron
// yordamchi jarayonlari boshqa .app ichida va yo'li farq qiladi.
func scanPS(run Runner, exe string) procScanner {
	return func(uid uint32) (bool, error) {
		out, err := run("ps", "-axo", "pid=,uid=,comm=")
		if err != nil {
			return false, err
		}
		for _, line := range strings.Split(out, "\n") {
			if m := psLine.FindStringSubmatch(line); m != nil && m[2] == strconv.FormatUint(uint64(uid), 10) && m[3] == exe {
				return true, nil
			}
		}
		return false, nil
	}
}

// companionWatch Child'ning Unix realizatsiyasi: helper Companion'ni o'zi ishga tushirmaydi (OS autostart qiladi),
// faqat konsol foydalanuvchisining jarayonlari orasidan topadi.
type companionWatch struct {
	scan  procScanner
	clock Clock

	mu      sync.Mutex
	sess    Session
	ok      bool
	found   bool
	err     error
	scanned bool
	scanAt  time.Duration
}

func newCompanionWatch(scan procScanner, clock Clock) *companionWatch {
	return &companionWatch{scan: scan, clock: clock}
}

func (c *companionWatch) Move(s Session, ok bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.sess, c.ok, c.scanned, c.found = s, ok, false, false
}

func (c *companionWatch) State() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.ok {
		return supervise.StateStopped
	}
	if now := c.clock.Uptime(); !c.scanned || now-c.scanAt >= companionScanEvery {
		c.found, c.err = c.scan(c.sess.ID)
		c.scanned, c.scanAt = true, now
	}
	if c.found {
		return supervise.StateRunning
	}
	return supervise.StateRestarting
}

func (c *companionWatch) LastError() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.err
}
