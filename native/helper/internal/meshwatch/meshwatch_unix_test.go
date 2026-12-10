//go:build linux || darwin

package meshwatch

import (
	"errors"
	"strings"
	"testing"
)

type fakeRun struct {
	out   map[string]string
	err   map[string]error
	calls []string
}

func (f *fakeRun) run(name string, args ...string) (string, error) {
	cmd := strings.TrimSpace(name + " " + strings.Join(args, " "))
	f.calls = append(f.calls, cmd)
	if err, ok := f.err[cmd]; ok {
		return "", err
	}
	return f.out[cmd], nil
}

func (f *fakeRun) ran(sub string) int {
	n := 0
	for _, c := range f.calls {
		if strings.Contains(c, sub) {
			n++
		}
	}
	return n
}

const (
	showCmd  = "systemctl show meshagent.service -p LoadState -p ActiveState"
	printCmd = "launchctl print system/meshagent"
)

func linuxWatch(state string) (*fakeRun, *Watcher) {
	f := &fakeRun{out: map[string]string{showCmd: state}}
	return f, New("linux", f.run)
}

func TestLinuxRunningServiceIsLeftAlone(t *testing.T) {
	for _, st := range []string{"active", "activating", "reloading"} {
		f, w := linuxWatch("LoadState=loaded\nActiveState=" + st + "\n")
		if got, err := w.Check(); got != StateRunning || err != nil || len(f.calls) != 1 {
			t.Fatalf("%s: got=%q err=%v calls=%v", st, got, err, f.calls)
		}
	}
}

func TestLinuxStoppedServiceIsStarted(t *testing.T) {
	for _, st := range []string{"inactive", "failed"} {
		f, w := linuxWatch("LoadState=loaded\nActiveState=" + st + "\n")
		if got, err := w.Check(); got != StateRestarted || err != nil || f.ran("systemctl start meshagent") != 1 {
			t.Fatalf("%s: got=%q err=%v calls=%v", st, got, err, f.calls)
		}
	}
	f, w := linuxWatch("LoadState=loaded\nActiveState=inactive\n")
	f.err = map[string]error{"systemctl start meshagent": errors.New("start yiqildi")}
	if got, err := w.Check(); got != StateStopped || err == nil {
		t.Fatalf("got=%q err=%v", got, err)
	}
}

func TestLinuxDeactivatingIsWaitedFor(t *testing.T) {
	f, w := linuxWatch("LoadState=loaded\nActiveState=deactivating\n")
	if got, err := w.Check(); got != StateStopped || err != nil || f.ran("start") != 0 {
		t.Fatalf("got=%q err=%v calls=%v", got, err, f.calls)
	}
}

// Unit yo'q (MeshAgent o'rnatilmagan): hech qachon start/restart urinilmaydi; xato har safar bir xil matn bilan
// qaytadi, shuning uchun orkestr (service.note) uni bir marta jurnalga yozadi.
func TestLinuxMissingUnitNeverStartsOrRestarts(t *testing.T) {
	f, w := linuxWatch("LoadState=not-found\nActiveState=inactive\n")
	var first string
	for i := 0; i < 3; i++ {
		got, err := w.Check()
		if got != StateStopped || !errors.Is(err, ErrNotInstalled) {
			t.Fatalf("got=%q err=%v", got, err)
		}
		if i == 0 {
			first = err.Error()
		} else if err.Error() != first {
			t.Fatalf("xato matni o'zgardi: %q != %q", err, first)
		}
	}
	if err := w.Restart(); !errors.Is(err, ErrNotInstalled) {
		t.Fatalf("restart err=%v", err)
	}
	if f.ran("systemctl start") != 0 || f.ran("systemctl restart") != 0 {
		t.Fatalf("calls=%v", f.calls)
	}
}

func TestLinuxRestartRestartsInstalledService(t *testing.T) {
	f, w := linuxWatch("LoadState=loaded\nActiveState=active\n")
	if err := w.Restart(); err != nil || f.ran("systemctl restart meshagent") != 1 {
		t.Fatalf("err=%v calls=%v", err, f.calls)
	}
}

func TestDarwinRunningDaemonIsLeftAlone(t *testing.T) {
	f := &fakeRun{out: map[string]string{printCmd: "system/meshagent = {\n\tactive count = 1\n\tstate = running\n}\n"}}
	if got, err := New("darwin", f.run).Check(); got != StateRunning || err != nil || len(f.calls) != 1 {
		t.Fatalf("got=%q err=%v calls=%v", got, err, f.calls)
	}
}

func TestDarwinStoppedDaemonIsKickstarted(t *testing.T) {
	f := &fakeRun{out: map[string]string{printCmd: "system/meshagent = {\n\tstate = not running\n}\n"}}
	if got, err := New("darwin", f.run).Check(); got != StateRestarted || err != nil || f.ran("launchctl kickstart -k system/meshagent") != 1 {
		t.Fatalf("got=%q err=%v calls=%v", got, err, f.calls)
	}
}

func TestDarwinMissingLabelNeverKickstarts(t *testing.T) {
	f := &fakeRun{err: map[string]error{printCmd: errors.New("exit status 113: Could not find service")}}
	w := New("darwin", f.run)
	for i := 0; i < 3; i++ {
		if got, err := w.Check(); got != StateStopped || !errors.Is(err, ErrNotInstalled) {
			t.Fatalf("got=%q err=%v", got, err)
		}
	}
	if err := w.Restart(); !errors.Is(err, ErrNotInstalled) || f.ran("kickstart") != 0 {
		t.Fatalf("err=%v calls=%v", err, f.calls)
	}
}

func TestDarwinRestartKillsAndStarts(t *testing.T) {
	f := &fakeRun{out: map[string]string{printCmd: "state = running"}}
	if err := New("darwin", f.run).Restart(); err != nil || f.ran("launchctl kickstart -k system/meshagent") != 1 {
		t.Fatalf("err=%v calls=%v", err, f.calls)
	}
}
