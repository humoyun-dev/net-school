//go:build windows

package session

import (
	"errors"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// TestActiveConsoleOnRunner faqat chaqiruv ishlashini tekshiradi: CI runner'da konsolda foydalanuvchi bo'lmasligi
// mumkin (false ham qabul), runner SYSTEM emas (WTSQueryUserToken o'rniga zaxira yo'l ishlaydi).
func TestActiveConsoleOnRunner(t *testing.T) {
	s, ok, err := ActiveConsole()
	if err != nil {
		t.Fatalf("ActiveConsole: %v", err)
	}
	if !ok {
		if s != (Session{}) {
			t.Fatalf("foydalanuvchi yo'q, lekin Session = %+v", s)
		}
		t.Log("konsolda foydalanuvchi yo'q")
		return
	}
	if s.ID == noSession {
		t.Fatalf("ID = %#x", s.ID)
	}
	if !strings.HasPrefix(s.UserSID, "S-1-") {
		t.Fatalf("UserSID = %q", s.UserSID)
	}
	t.Logf("sessiya %d, foydalanuvchi %s", s.ID, s.UserSID)
}

func TestStartRejectsRelativeExe(t *testing.T) {
	s := Session{ID: 1, UserSID: "S-1-5-21-1-2-3-1001"}
	if _, err := StartAsUser(s, `companion\NetSchool.exe`, nil, CompanionLaunch); err == nil {
		t.Fatal("StartAsUser nisbiy yo'lni qabul qildi")
	}
	if _, err := StartAsSystemInSession(s, `netschool-helper.exe`, []string{"guard"}); err == nil {
		t.Fatal("StartAsSystemInSession nisbiy yo'lni qabul qildi")
	}
}

// Quyidagi testlar process o'ramini (Wait/Kill) oddiy CreateProcess bilan ishga tushgan haqiqiy jarayonda
// tekshiradi: CreateProcessAsUser SYSTEM huquqini talab qiladi, runner'da u yo'q.

const helperEnv = "NETSCHOOL_SESSION_TEST_HELPER"

// TestHelperProcess test binarining o'zi bola jarayon sifatida ishga tushganda ishlaydi.
func TestHelperProcess(t *testing.T) {
	switch os.Getenv(helperEnv) {
	case "sleep":
		time.Sleep(time.Minute)
		os.Exit(0)
	case "exit3":
		os.Exit(3)
	}
}

func startHelper(t *testing.T, mode string) *process {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv(helperEnv, mode)
	exe16, err := windows.UTF16PtrFromString(exe)
	if err != nil {
		t.Fatal(err)
	}
	cmd16, err := windows.UTF16PtrFromString(windows.ComposeCommandLine([]string{exe, "-test.run=^TestHelperProcess$"}))
	if err != nil {
		t.Fatal(err)
	}
	var si windows.StartupInfo
	si.Cb = uint32(unsafe.Sizeof(si))
	var pi windows.ProcessInformation
	if err := windows.CreateProcess(exe16, cmd16, nil, nil, false, windows.CREATE_NO_WINDOW, nil, nil, &si, &pi); err != nil {
		t.Fatalf("CreateProcess: %v", err)
	}
	_ = windows.CloseHandle(pi.Thread)
	return newProcess(pi.Process)
}

func TestProcessWaitReportsExitCode(t *testing.T) {
	p := startHelper(t, "exit3")
	err := p.Wait()
	var exit *ExitError
	if !errors.As(err, &exit) || exit.Code != 3 {
		t.Fatalf("Wait = %v, kutilgan chiqish kodi 3", err)
	}
	if err := p.Kill(); err != nil {
		t.Fatalf("tugagan jarayonda Kill: %v", err)
	}
	if err := p.Wait(); !errors.Is(err, ErrWaited) {
		t.Fatalf("ikkinchi Wait = %v", err)
	}
}

func TestProcessKillStopsRunningProcess(t *testing.T) {
	p := startHelper(t, "sleep")
	waited := make(chan error, 1)
	go func() { waited <- p.Wait() }()
	if err := p.Kill(); err != nil {
		t.Fatalf("Kill: %v", err)
	}
	select {
	case err := <-waited:
		var exit *ExitError
		if !errors.As(err, &exit) || exit.Code != killExitCode {
			t.Fatalf("Wait = %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("Kill'dan keyin Wait qaytmadi")
	}
	if err := p.Kill(); err != nil {
		t.Fatalf("ikkinchi Kill: %v", err)
	}
}

// Job yopilganda ichidagi jarayon o'ladi (xizmat qulasa Companion va guard yetim qolmaydi).
func TestJobCloseKillsMembers(t *testing.T) {
	job, err := NewJob()
	if err != nil {
		t.Fatalf("NewJob: %v", err)
	}
	p := startHelper(t, "sleep")
	if err := windows.AssignProcessToJobObject(job.h, p.h); err != nil {
		_ = p.Kill()
		_ = p.Wait()
		t.Fatalf("AssignProcessToJobObject: %v", err)
	}
	waited := make(chan error, 1)
	go func() { waited <- p.Wait() }()
	if err := job.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	select {
	case err := <-waited:
		if err == nil {
			t.Fatal("jarayon 0 kodi bilan tugadi, kutilgan: Job o'ldirgan")
		}
	case <-time.After(10 * time.Second):
		_ = p.Kill()
		t.Fatal("Job yopilgach jarayon tugamadi")
	}
}

// os/exec bilan boshlangan jarayon ham AddProcess'dan keyin Job bilan o'ladi (applocker PowerShell'i shunday).
func TestJobAddProcessKillsExecChild(t *testing.T) {
	job, err := NewJob()
	if err != nil {
		t.Fatalf("NewJob: %v", err)
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe, "-test.run=^TestHelperProcess$")
	cmd.Env = append(os.Environ(), helperEnv+"=sleep")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	if err := job.AddProcess(cmd.Process.Pid); err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		t.Fatalf("AddProcess: %v", err)
	}
	waited := make(chan error, 1)
	go func() { waited <- cmd.Wait() }()
	if err := job.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	select {
	case err := <-waited:
		if err == nil {
			t.Fatal("jarayon 0 kodi bilan tugadi, kutilgan: Job o'ldirgan")
		}
	case <-time.After(10 * time.Second):
		_ = cmd.Process.Kill()
		t.Fatal("Job yopilgach jarayon tugamadi")
	}
}

// TestSanitizedEnvOwnToken runner foydalanuvchisining muhit bloki: Known Folders majburan, Electron/Node
// o'zgaruvchilari yo'q, blok ikki NUL bilan tugaydi.
func TestSanitizedEnvOwnToken(t *testing.T) {
	var tok windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_QUERY|windows.TOKEN_DUPLICATE, &tok); err != nil {
		t.Fatal(err)
	}
	defer tok.Close()
	b, err := sanitizedEnv(tok)
	if err != nil {
		t.Fatalf("sanitizedEnv: %v", err)
	}
	if len(b) < 2 || b[len(b)-1] != 0 || b[len(b)-2] != 0 {
		t.Fatal("blok ikki NUL bilan tugamagan")
	}
	vars := ParseEnvBlock(b)
	pd, err := windows.KnownFolderPath(windows.FOLDERID_ProgramData, 0)
	if err != nil {
		t.Fatal(err)
	}
	if got := lookupEnv(vars, "ProgramData"); got != pd {
		t.Fatalf("ProgramData = %q, kutilgan %q", got, pd)
	}
	if lookupEnv(vars, "Path") == "" {
		t.Fatal("Path yo'q")
	}
	for _, v := range vars {
		if n, _ := envName(v); dropped(n) {
			t.Fatalf("%q tashlanmagan", v)
		}
	}
}

// TestSecurityAttributesParse SDDL'lar Windows'da haqiqatan deskriptorga aylanadi va DACL himoyalangan.
func TestSecurityAttributesParse(t *testing.T) {
	for _, sid := range []string{"S-1-5-21-1-2-3-1001", ""} {
		for _, f := range []func(string) (string, error){ProcessSDDL, ThreadSDDL} {
			sddl, err := f(sid)
			if err != nil {
				t.Fatalf("%q: %v", sid, err)
			}
			sa, err := securityAttributes(sddl)
			if err != nil {
				t.Fatalf("%q: %v", sid, err)
			}
			ctrl, _, err := sa.SecurityDescriptor.Control()
			if err != nil {
				t.Fatal(err)
			}
			if ctrl&windows.SE_DACL_PROTECTED == 0 {
				t.Fatalf("%q: DACL himoyalanmagan", sid)
			}
			if !strings.Contains(sa.SecurityDescriptor.String(), "OW") {
				t.Fatalf("%q: OWNER RIGHTS ACE yo'q: %s", sid, sa.SecurityDescriptor)
			}
		}
	}
}

// TestSecurityAttributesEmptyIsDefault bo'sh SDDL (ShellLaunch) — nil SECURITY_ATTRIBUTES, ya'ni token'ning standart SD'si.
func TestSecurityAttributesEmptyIsDefault(t *testing.T) {
	sa, err := securityAttributes("")
	if err != nil || sa != nil {
		t.Fatalf("securityAttributes(\"\") = %v, %v; nil, nil kutilgan", sa, err)
	}
}

// TestFullEnvOwnToken explorer muhiti: CreateEnvironmentBlock bloki o'zgarishsiz (foydalanuvchi Path'i tizimniki bilan
// almashtirilmaydi), blok ikki NUL bilan tugaydi.
func TestFullEnvOwnToken(t *testing.T) {
	var tok windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_QUERY|windows.TOKEN_DUPLICATE, &tok); err != nil {
		t.Fatal(err)
	}
	defer tok.Close()
	b, err := fullEnv(tok)
	if err != nil {
		t.Fatalf("fullEnv: %v", err)
	}
	if len(b) < 2 || b[len(b)-1] != 0 || b[len(b)-2] != 0 {
		t.Fatal("blok ikki NUL bilan tugamagan")
	}
	user, err := envBlock(tok)
	if err != nil {
		t.Fatal(err)
	}
	got := ParseEnvBlock(b)
	if strings.Join(got, "\n") != strings.Join(user, "\n") {
		t.Fatalf("fullEnv CreateEnvironmentBlock'dan farq qiladi:\n%q\n%q", got, user)
	}
}

// Har sessiya o'z Job'ini oladi (Windows Job'ni bitta sessiyaga bog'laydi). Boshqa sessiyaning bo'sh Job'i yopiladi,
// tirik jarayoni bor Job'i esa saqlanadi; Close hammasini o'ldiradi.
func TestSessionJobsOneJobPerSession(t *testing.T) {
	jobs := NewSessionJobs()
	a, err := jobs.job(1)
	if err != nil {
		t.Fatal(err)
	}
	if again, _ := jobs.job(1); again != a {
		t.Fatal("bir sessiyaga ikkinchi Job yaratildi")
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(exe, "-test.run=^TestHelperProcess$")
	cmd.Env = append(os.Environ(), helperEnv+"=sleep")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	if err := a.AddProcess(cmd.Process.Pid); err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		t.Fatalf("AddProcess: %v", err)
	}
	waited := make(chan error, 1)
	go func() { waited <- cmd.Wait() }()

	b, err := jobs.job(2)
	if err != nil || b == a {
		t.Fatalf("2-sessiya Job'i = %v, %v", b, err)
	}
	if len(jobs.jobs) != 2 {
		t.Fatalf("tirik jarayonli 1-sessiya Job'i yopildi: %d", len(jobs.jobs))
	}
	if _, err := jobs.job(3); err != nil {
		t.Fatal(err)
	}
	if _, ok := jobs.jobs[2]; ok {
		t.Fatal("bo'sh 2-sessiya Job'i yopilmadi")
	}
	if err := jobs.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	select {
	case err := <-waited:
		if err == nil {
			t.Fatal("jarayon 0 kodi bilan tugadi, kutilgan: Job o'ldirgan")
		}
	case <-time.After(10 * time.Second):
		_ = cmd.Process.Kill()
		t.Fatal("Close'dan keyin jarayon tugamadi")
	}
}
