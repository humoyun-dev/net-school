//go:build linux || darwin

package service

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
	"github.com/humoyun-dev/net-school/native/helper/internal/layout"
)

// bootClock lock.Clock: fakeClock'ga Now va BootID qo'shilgan.
type bootClock struct{ *fakeClock }

func (bootClock) Now() time.Time { return time.Unix(1_800_000_000, 0) }
func (bootClock) BootID() string { return "boot" }

// unixHub siyosat yo'llari bor soxta hub.
type unixHub struct {
	fakeHub
	raw      []byte
	receipts []hub.Receipt
}

func (h *unixHub) BaselinePolicyRaw(context.Context) (hub.BaselinePolicy, []byte, error) {
	return hub.BaselinePolicy{}, h.raw, nil
}

func (h *unixHub) ReportPolicyReceipt(_ context.Context, r hub.Receipt) error {
	h.receipts = append(h.receipts, r)
	return nil
}

// unixWorld soxta Linux: loginctl, /proc, /etc, systemctl.
type unixWorld struct {
	t     *testing.T
	clock *fakeClock
	hub   *unixHub
	run   *fakeRun
	logs  *logRecorder
	proc  string
	fs    string
	svc   *Service
}

func newUnixWorld(t *testing.T) *unixWorld {
	t.Helper()
	dir, proc, fs := t.TempDir(), t.TempDir(), t.TempDir()
	w := &unixWorld{t: t, clock: &fakeClock{t: time.Hour}, hub: &unixHub{raw: rawPolicy(1, true, "")}, logs: &logRecorder{}, proc: proc, fs: fs}
	w.hub.state = hub.LockState{LeaseSeconds: 120}
	writeFS(t, fs, "etc/passwd", "alice:x:1000:1000::/home/alice:/bin/bash\n")
	writeFS(t, fs, "etc/group", "sudo:x:27:alice\n")
	writeFS(t, fs, "etc/os-release", "PRETTY_NAME=\"Debian GNU/Linux 12\"\nVERSION_ID=\"12\"\n")
	w.run = &fakeRun{out: map[string]string{
		"loginctl list-sessions --no-legend":                           "3 1000 alice seat0 tty2\n",
		"loginctl show-session 3 -p User -p Active -p Class -p Remote": showSession("1000", "yes", "user", "no"),
		showCmdLinux: "LoadState=loaded\nActiveState=active\n",
	}}
	addProc(t, proc, 77, testCompanionExe, 1000, testCompanionExe+"\x00")
	w.svc = newUnixService(unixEnv{
		GOOS:      "linux",
		Paths:     layout.Paths{CompanionExe: testCompanionExe, Lock: filepath.Join(dir, "lock.json"), BaselineCache: filepath.Join(dir, "baseline.json")},
		Run:       w.run.run,
		ProcRoot:  proc,
		FSRoot:    fs,
		Clock:     bootClock{w.clock},
		LoadHub:   func() (Hub, error) { return w.hub, nil },
		VerifyDir: func() bool { return true },
		Log:       w.logs.log,
	})
	w.svc.Start(context.Background())
	return w
}

const showCmdLinux = "systemctl show meshagent.service -p LoadState -p ActiveState"

func (w *unixWorld) steps(n int) {
	for range n {
		w.svc.Step(context.Background())
		w.svc.d.Worker.wait()
		w.clock.t += time.Second
	}
}

func (w *unixWorld) last() hub.Status {
	w.t.Helper()
	if len(w.hub.reports) == 0 {
		w.t.Fatal("status yuborilmagan")
	}
	return w.hub.reports[len(w.hub.reports)-1]
}

func TestUnixStatusReportsOnlyWhatIsEnforced(t *testing.T) {
	w := newUnixWorld(t)
	w.hub.lock(3600) // dars bloki: Unix'da helperda majburlanadigan hech narsa yo'q
	w.steps(12)
	st := w.last()
	if st.Hook != hub.ComponentOff || st.ProcessGuard != hub.ComponentOff || st.CAD != hub.CADOff || st.Policy != hub.ComponentOff {
		t.Fatalf("status = %+v", st)
	}
	if len(st.Features) != 0 {
		t.Fatalf("features = %v", st.Features)
	}
	if st.Companion != hub.CompanionRunning || st.MeshAgent != hub.MeshAgentRunning {
		t.Fatalf("status = %+v", st)
	}
	inv := st.Inventory
	if inv == nil || inv.ConsoleUser == nil || inv.ConsoleUser.SID != "uid:1000" || !inv.ConsoleUser.Admin ||
		len(inv.Admins) != 1 || inv.Admins[0].SID != "uid:1000" || inv.Edition != "Debian GNU/Linux 12" || inv.Build != 12 {
		t.Fatalf("inventory = %+v", inv)
	}
}

func (w *unixWorld) lastReceipt() hub.Receipt {
	w.t.Helper()
	if len(w.hub.receipts) == 0 {
		w.t.Fatal("receipt yuborilmagan")
	}
	return w.hub.receipts[len(w.hub.receipts)-1]
}

// Chrome/Edge o'rnatilmagan (katalog yo'q) Linux: fayl yoziladi va receipt `applied`; hech narsa o'rnatilmagan
// OS qoidasi esa `applied` bo'lmaydi.
func TestUnixBrowserPolicyAppliedOnlyAfterFileIsWritten(t *testing.T) {
	w := newUnixWorld(t)
	w.hub.raw = rawPolicy(1, true, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
	w.steps(5)
	r := w.lastReceipt()
	for _, key := range []string{"browser.managed", "browser.incognito"} {
		if got := r.Rules[key]; got.State != hub.RuleApplied {
			t.Fatalf("%s = %+v (hamma qoida %+v)", key, got, r.Rules)
		}
	}
	b, err := os.ReadFile(filepath.Join(w.fs, "etc/opt/chrome/policies/managed/netschool.json"))
	if err != nil || !strings.Contains(string(b), "ExtensionInstallForcelist") {
		t.Fatalf("siyosat fayli: %q %v", b, err)
	}
	for key, want := range map[string]string{"browser.onlyManaged": hub.RuleUnsupported, "os.standardUser": hub.RuleUnsupported} {
		if got := r.Rules[key]; got.State != want {
			t.Fatalf("%s = %+v", key, got)
		}
	}
	for key, got := range r.Rules {
		if strings.HasPrefix(key, "os.") && got.State == hub.RuleApplied {
			t.Fatalf("%s `applied` deb xabar qilindi", key)
		}
	}
}

func TestUnixBrowserWriteFailureIsFailedReceipt(t *testing.T) {
	w := newUnixWorld(t)
	w.hub.raw = rawPolicy(1, true, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
	if err := os.WriteFile(filepath.Join(w.fs, "etc/opt"), nil, 0o644); err != nil { // /etc/opt fayl: katalog yaratib bo'lmaydi
		t.Fatal(err)
	}
	w.steps(5)
	r := w.lastReceipt()
	if got := r.Rules["browser.managed"]; got.State != hub.RuleFailed || got.Code != "apply_failed" {
		t.Fatalf("browser.managed = %+v", got)
	}
}

func TestUnixCompanionStates(t *testing.T) {
	w := newUnixWorld(t)
	w.steps(3)
	if w.last().Companion != hub.CompanionRunning {
		t.Fatalf("status = %+v", w.last())
	}
	// Companion yiqildi: konsol foydalanuvchisi bor, jarayon yo'q.
	if err := removeProc(w.proc, 77); err != nil {
		t.Fatal(err)
	}
	w.steps(int(companionScanEvery/time.Second) + 2)
	if w.last().Companion != hub.CompanionRestarting {
		t.Fatalf("status = %+v", w.last())
	}
	// Konsolda hech kim yo'q.
	w.run.out["loginctl list-sessions --no-legend"] = ""
	w.steps(int(SessionPollInterval/time.Second) + 2)
	if w.last().Companion != hub.CompanionNoSession || w.last().Inventory.ConsoleUser != nil {
		t.Fatalf("status = %+v", w.last())
	}
}

func TestUnixStoppedMeshAgentIsStarted(t *testing.T) {
	w := newUnixWorld(t)
	w.run.out[showCmdLinux] = "LoadState=loaded\nActiveState=inactive\n"
	w.steps(3)
	if w.run.ran("systemctl start meshagent") != 1 || w.last().MeshAgent != hub.MeshAgentRestarted {
		t.Fatalf("calls=%v status=%+v", w.run.calls, w.last())
	}
}

func TestUnixMissingMeshAgentIsLoggedOnceAndNeverRestarted(t *testing.T) {
	w := newUnixWorld(t)
	w.run.out[showCmdLinux] = "LoadState=not-found\nActiveState=inactive\n"
	off := false
	w.hub.state.MeshAgentOnline = &off // hub ham oflayn deydi: meshrecovery Restart'ni chaqiradi
	w.steps(int((meshOutage + 2*MeshInterval) / time.Second))
	if w.run.ran("systemctl start") != 0 || w.run.ran("systemctl restart") != 0 {
		t.Fatalf("calls=%v", w.run.calls)
	}
	if w.logs.count("o'rnatilmagan") != 1 {
		t.Fatalf("logs=%v", w.logs.lines)
	}
	if w.last().MeshAgent != hub.MeshAgentStopped {
		t.Fatalf("status = %+v", w.last())
	}
}

func TestHelperDataDirMustBeRootOnly(t *testing.T) {
	if os.Geteuid() != 0 {
		t.Skip("egasi root bo'lgan katalog yaratish uchun root kerak")
	}
	dir := filepath.Join(t.TempDir(), "helper")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := checkTrustedDir(dir); err != nil {
		t.Fatalf("0700 root katalogi: %v", err)
	}
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := checkTrustedDir(dir); err == nil {
		t.Fatal("0755 katalog ishonchli deb topildi")
	}
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(dir, link); err != nil {
		t.Fatal(err)
	}
	if err := checkTrustedDir(link); err == nil {
		t.Fatal("symlink ishonchli deb topildi")
	}
}
