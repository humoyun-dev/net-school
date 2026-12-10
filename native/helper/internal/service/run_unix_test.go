//go:build linux || darwin

package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
	"github.com/humoyun-dev/net-school/native/helper/internal/layout"
	"github.com/humoyun-dev/net-school/native/helper/internal/software"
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
	action   *hub.SoftwareAction
	body     []byte
	results  []string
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
	pkgs  string
	svc   *Service
}

func newUnixWorld(t *testing.T, opts ...func(*unixEnv)) *unixWorld {
	t.Helper()
	dir, proc, fs := t.TempDir(), t.TempDir(), t.TempDir()
	w := &unixWorld{t: t, clock: &fakeClock{t: time.Hour}, hub: &unixHub{raw: rawPolicy(1, true, "")}, logs: &logRecorder{}, proc: proc, fs: fs, pkgs: filepath.Join(dir, "packages")}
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
	env := unixEnv{
		GOOS: "linux",
		Paths: layout.Paths{
			CompanionExe: testCompanionExe, Lock: filepath.Join(dir, "lock.json"), BaselineCache: filepath.Join(dir, "baseline.json"),
			SoftwareJournal: filepath.Join(dir, "software-journal.json"), Packages: w.pkgs,
		},
		Run:       w.run.run,
		ProcRoot:  proc,
		FSRoot:    fs,
		Clock:     bootClock{w.clock},
		LoadHub:   func() (Hub, error) { return w.hub, nil },
		VerifyDir: func() bool { return true },
		Log:       w.logs.log,
	}
	for _, o := range opts {
		o(&env)
	}
	w.svc = newUnixService(env)
	w.svc.Start(context.Background())
	return w
}

const showCmdLinux = "systemctl show meshagent.service -p LoadState -p ActiveState"

// Dastur amali: unixHub dastur yo'llari (SoftwareHub) bilan.
func (h *unixHub) SoftwareAction(context.Context) (*hub.SoftwareAction, error) { return h.action, nil }
func (h *unixHub) ReportSoftwareResult(_ context.Context, id string, r any) error {
	h.results = append(h.results, fmt.Sprintf("%s %+v", id, r))
	return nil
}
func (h *unixHub) Download(_ context.Context, _ string, w io.Writer) error {
	_, err := w.Write(h.body)
	return err
}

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

// fakeUnixInstaller software.UnixInstaller: chaqirilgan amallarni yozadi.
type fakeUnixInstaller struct {
	refuse *software.Result
	run    software.Result
	ran    []string
}

func (f *fakeUnixInstaller) Refuse(software.Package) *software.Result { return f.refuse }
func (f *fakeUnixInstaller) Run(_ context.Context, p software.Package, path string) (software.Result, error) {
	f.ran = append(f.ran, p.Type+" "+p.Format+" "+filepath.Base(path))
	return f.run, nil
}

// settleSoftware amal natijasi hub'ga yetguncha Step'larni aylantiradi (agent o'z worker'ida ishlaydi).
func (w *unixWorld) settleSoftware() {
	w.t.Helper()
	for range 400 {
		w.steps(1)
		if len(w.hub.results) > 0 {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	w.t.Fatal("dastur amali natijasi yuborilmadi")
}

func softwareAction(format string, body []byte) (*hub.SoftwareAction, *string) {
	sum := sha256.Sum256(body)
	id := "act1"
	return &hub.SoftwareAction{ID: id, Type: "install", Format: format, SHA256: hex.EncodeToString(sum[:]), Size: int64(len(body))}, &id
}

// Unix helper o'rnatuvchi porti bilan `software`ni e'lon qiladi va hub amalini ExecuteUnix orqali bajaradi;
// natija jurnalga yoziladi va qisqa kod bilan hub'ga ketadi.
func TestUnixSoftwareActionIsInstalledAndReported(t *testing.T) {
	ins := &fakeUnixInstaller{run: software.Result{Outcome: software.Done}}
	w := newUnixWorld(t, func(e *unixEnv) { e.Installer = ins })
	defer w.svc.d.Software.Stop()
	w.hub.body = []byte("deb baytlari")
	var id *string
	w.hub.action, id = softwareAction("deb", w.hub.body)
	w.hub.state.SoftwareAction = id
	w.settleSoftware()
	if len(ins.ran) != 1 || ins.ran[0] != "install deb "+w.hub.action.SHA256+".deb" {
		t.Fatalf("ran=%q", ins.ran)
	}
	if len(w.hub.results) != 1 || !strings.Contains(w.hub.results[0], "act1 {Outcome:done") {
		t.Fatalf("results=%q", w.hub.results)
	}
	if got := w.last().Features; len(got) != 1 || got[0] != "software" {
		t.Fatalf("features = %v", got)
	}
	if left, _ := os.ReadDir(w.pkgs); len(left) != 0 {
		t.Fatalf("yuklangan fayl qoldi: %v", left)
	}
}

func TestUnixSoftwareHashMismatchAndRefusalNeverRun(t *testing.T) {
	refused := software.Result{Outcome: software.Failed, Code: "unsupported_os"}
	for name, c := range map[string]struct {
		ins  *fakeUnixInstaller
		body func(*unixHub)
		want string
	}{
		"sha256 mos emas": {&fakeUnixInstaller{}, func(h *unixHub) { h.body = []byte("boshqa") }, "checksum_mismatch"},
		"rad etildi":      {&fakeUnixInstaller{refuse: &refused}, func(*unixHub) {}, "unsupported_os"},
	} {
		w := newUnixWorld(t, func(e *unixEnv) { e.Installer = c.ins })
		body := []byte("paket")
		w.hub.body = body
		var id *string
		w.hub.action, id = softwareAction("pkg", body)
		w.hub.state.SoftwareAction = id
		c.body(w.hub)
		w.settleSoftware()
		w.svc.d.Software.Stop()
		if len(c.ins.ran) != 0 || len(w.hub.results) != 1 || !strings.Contains(w.hub.results[0], "Code:"+c.want) {
			t.Errorf("%s: ran=%q results=%q", name, c.ins.ran, w.hub.results)
		}
	}
}
