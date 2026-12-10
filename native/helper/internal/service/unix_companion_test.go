//go:build linux || darwin

package service

import (
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/supervise"
)

const testCompanionExe = "/opt/netschool/companion/netschool-companion"

// addProc soxta /proc/<pid>: exe symlink (maqsad mavjud bo'lishi shart emas), status va cmdline.
func addProc(t *testing.T, root string, pid int, exe string, uid int, cmdline string) {
	t.Helper()
	dir := filepath.Join(root, strconv.Itoa(pid))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if exe != "" {
		if err := os.Symlink(exe, filepath.Join(dir, "exe")); err != nil {
			t.Fatal(err)
		}
	}
	status := "Name:\tx\nUmask:\t0022\nUid:\t" + strconv.Itoa(uid) + "\t" + strconv.Itoa(uid) + "\t" + strconv.Itoa(uid) + "\t" + strconv.Itoa(uid) + "\nGid:\t1\t1\t1\t1\n"
	if err := os.WriteFile(filepath.Join(dir, "status"), []byte(status), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "cmdline"), []byte(cmdline), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestProcScanFindsCompanionOfConsoleUser(t *testing.T) {
	root := t.TempDir()
	addProc(t, root, 100, "/usr/bin/bash", 1000, "bash\x00")
	addProc(t, root, 200, testCompanionExe, 1001, testCompanionExe+"\x00")        // boshqa foydalanuvchi
	addProc(t, root, 300, testCompanionExe, 1000, testCompanionExe+"\x00--x\x00") // shu foydalanuvchi
	if err := os.MkdirAll(filepath.Join(root, "self"), 0o755); err != nil {
		t.Fatal(err)
	}
	scan := scanProcFS(root, testCompanionExe)
	if ok, err := scan(1000); err != nil || !ok {
		t.Fatalf("ok=%v err=%v", ok, err)
	}
	if ok, err := scan(1002); err != nil || ok {
		t.Fatalf("ok=%v err=%v: boshqa foydalanuvchining Companion'i sanalmaydi", ok, err)
	}
}

func TestProcScanIgnoresChildProcessesAndDeletedSuffix(t *testing.T) {
	root := t.TempDir()
	// Electron renderer/zygote bolalari: asosiy jarayon emas.
	addProc(t, root, 10, testCompanionExe, 1000, testCompanionExe+"\x00--type=renderer\x00")
	scan := scanProcFS(root, testCompanionExe)
	if ok, _ := scan(1000); ok {
		t.Fatal("--type= jarayoni Companion emas")
	}
	// Yangilanishdan keyin ishlayotgan eski nusxa: yo'l " (deleted)" bilan tugaydi, baribir Companion.
	addProc(t, root, 11, testCompanionExe+" (deleted)", 1000, testCompanionExe+"\x00")
	if ok, err := scan(1000); err != nil || !ok {
		t.Fatalf("ok=%v err=%v", ok, err)
	}
}

func TestProcScanReportsUnreadableRoot(t *testing.T) {
	if _, err := scanProcFS(filepath.Join(t.TempDir(), "yo'q"), testCompanionExe)(1000); err == nil {
		t.Fatal("xato kutilgan")
	}
}

const darwinExe = "/Library/NetSchool/companion/NetSchool Companion.app/Contents/MacOS/NetSchool Companion"

func TestPSScanFindsCompanionWithSpacesInPath(t *testing.T) {
	out := "    1     0 /sbin/launchd\n" +
		"  400   501 /Applications/Safari.app/Contents/MacOS/Safari\n" +
		"  500   502 " + darwinExe + "\n" +
		"  600   501 " + darwinExe + " Helper (Renderer)\n"
	f := &fakeRun{out: map[string]string{"ps -axo pid=,uid=,comm=": out}}
	scan := scanPS(f.run, darwinExe)
	if ok, err := scan(502); err != nil || !ok {
		t.Fatalf("ok=%v err=%v", ok, err)
	}
	if ok, err := scan(501); err != nil || ok {
		t.Fatalf("ok=%v err=%v: boshqa yo'lli jarayon Companion emas", ok, err)
	}
}

func TestCompanionWatchStates(t *testing.T) {
	clock := &fakeClock{t: time.Hour}
	running, scans := false, 0
	w := newCompanionWatch(func(uint32) (bool, error) { scans++; return running, nil }, clock)
	if w.State() != supervise.StateStopped {
		t.Fatalf("sessiyasiz holat %q", w.State())
	}
	w.Move(Session{ID: 1000, UserSID: "uid:1000"}, true)
	if w.State() != supervise.StateRestarting {
		t.Fatalf("Companion yo'q: %q", w.State())
	}
	// Tez-tez skanerlanmaydi, lekin interval o'tgach topiladi.
	running = true
	w.State()
	if scans != 1 {
		t.Fatalf("scans=%d", scans)
	}
	clock.t += companionScanEvery
	if w.State() != supervise.StateRunning {
		t.Fatalf("Companion bor: %q", w.State())
	}
	// Sessiya almashsa darhol qayta skanerlanadi.
	running = false
	w.Move(Session{ID: 1001, UserSID: "uid:1001"}, true)
	if w.State() != supervise.StateRestarting {
		t.Fatalf("yangi sessiya: %q", w.State())
	}
	w.Move(Session{}, false)
	if w.State() != supervise.StateStopped {
		t.Fatalf("sessiya yo'q: %q", w.State())
	}
}

func removeProc(root string, pid int) error {
	return os.RemoveAll(filepath.Join(root, strconv.Itoa(pid)))
}
