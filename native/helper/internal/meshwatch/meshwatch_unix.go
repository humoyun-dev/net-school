//go:build linux || darwin

// Package meshwatch MeshAgent xizmatini kuzatadi: u to'xtab qolsa qayta ishga tushiradi. Linux'da systemd unit
// `meshagent` (MeshCentral o'rnatuvchisi shu nomni beradi), macOS'da launchd `system/meshagent`. Unit yoki label
// yo'q bo'lsa (MeshAgent o'rnatilmagan) hech narsa ishga tushirilmaydi: Check har safar bir xil ErrNotInstalled
// xatosini qaytaradi (orkestr uni bir marta jurnalga yozadi).
package meshwatch

import (
	"errors"
	"fmt"
	"strings"
	"time"
)

// Interval xizmat (orkestr) Check'ni shu oraliqda chaqiradi.
const Interval = 15 * time.Second

// Holatlar (hub.MeshAgent* bilan bir xil).
const (
	StateRunning   = "running"
	StateRestarted = "restarted"
	StateStopped   = "stopped"
)

// ErrNotInstalled MeshAgent unit'i (Linux) yoki label'i (macOS) yo'q.
var ErrNotInstalled = errors.New("meshagent o'rnatilmagan (systemd unit yoki launchd label yo'q): qayta ishga tushirilmaydi")

// Watcher MeshAgent'ni goos (runtime.GOOS) tizim xizmatlari menejeri orqali kuzatadi.
type Watcher struct {
	goos string
	run  func(name string, args ...string) (string, error)
}

// New run buyruq bajaradi va stdout'ni qaytaradi (testlarda soxta).
func New(goos string, run func(name string, args ...string) (string, error)) *Watcher {
	return &Watcher{goos: goos, run: run}
}

// Check MeshAgent holatini qaytaradi; to'xtagan bo'lsa ishga tushiradi va `restarted` qaytaradi.
func (w *Watcher) Check() (string, error) {
	state, err := w.state()
	switch {
	case err != nil:
		return StateStopped, err
	case state == stateUp:
		return StateRunning, nil
	case state == stateStopping:
		// To'xtash tugagach keyingi Check uni ishga tushiradi.
		return StateStopped, nil
	}
	if err := w.start(); err != nil {
		return StateStopped, err
	}
	return StateRestarted, nil
}

// Restart ishlayotgan, lekin hub'ga ulanmagan xizmatni qayta ishga tushiradi. O'rnatilmagan bo'lsa hech narsa
// bajarilmaydi.
func (w *Watcher) Restart() error {
	if _, err := w.state(); err != nil {
		return err
	}
	if w.goos == "darwin" {
		return w.exec("launchctl", "kickstart", "-k", "system/meshagent")
	}
	return w.exec("systemctl", "restart", "meshagent")
}

type svcState int

const (
	stateDown svcState = iota
	stateUp
	stateStopping
)

func (w *Watcher) state() (svcState, error) {
	if w.goos == "darwin" {
		// `launchctl print` label yuklanmagan bo'lsa nolga teng bo'lmagan kod bilan chiqadi.
		out, err := w.run("launchctl", "print", "system/meshagent")
		if err != nil {
			return stateDown, ErrNotInstalled
		}
		if strings.Contains(out, "state = running") {
			return stateUp, nil
		}
		return stateDown, nil
	}
	// `is-active` yo'q unit uchun ham `inactive` deydi, shuning uchun LoadState bilan birga so'raladi.
	out, err := w.run("systemctl", "show", "meshagent.service", "-p", "LoadState", "-p", "ActiveState")
	if err != nil {
		return stateDown, fmt.Errorf("systemctl: %w", err)
	}
	props := map[string]string{}
	for _, line := range strings.Split(out, "\n") {
		if k, v, ok := strings.Cut(strings.TrimSpace(line), "="); ok {
			props[k] = v
		}
	}
	switch props["LoadState"] {
	case "not-found":
		return stateDown, ErrNotInstalled
	case "":
		return stateDown, errors.New("systemctl javobida LoadState yo'q")
	}
	switch props["ActiveState"] {
	case "active", "activating", "reloading":
		return stateUp, nil
	case "deactivating":
		return stateStopping, nil
	}
	return stateDown, nil
}

func (w *Watcher) start() error {
	if w.goos == "darwin" {
		return w.exec("launchctl", "kickstart", "-k", "system/meshagent")
	}
	return w.exec("systemctl", "start", "meshagent")
}

func (w *Watcher) exec(name string, args ...string) error {
	if _, err := w.run(name, args...); err != nil {
		return fmt.Errorf("meshagent ishga tushmadi: %w", err)
	}
	return nil
}
