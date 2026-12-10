//go:build windows

package applocker

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"

	"github.com/humoyun-dev/net-school/native/helper/internal/session"
)

const (
	appIDSvc = "AppIDSvc"
	// psTimeout har PowerShell chaqiruvi uchun (`Get-AppxPackage -AllUsers` sekin bo'lishi mumkin).
	psTimeout = 2 * time.Minute
	// psWaitDelay PowerShell o'ldirilgandan keyin bolasi stderr quvurini ushlab tursa ham Wait shundan keyin qaytadi.
	psWaitDelay = 5 * time.Second
	// startWait StartService AppIDSvc `Running` bo'lishini shuncha kutadi.
	startWait = 15 * time.Second
)

// psPrelude har skript boshi. Skriptlar matni qat'iy, ma'lumot faqat helper katalogidagi fayl va muhit
// o'zgaruvchilari orqali. Faqat cmdlet'lar (.NET chaqiruvi yo'q): Script kolleksiyasi amalda bo'lganda
// ConstrainedLanguage'da ham ishlashi kerak. Xato — chiqish kodi 1, matni stderr'da.
var psPrelude = func() string {
	classes := make([]string, len(collections))
	for i, c := range collections {
		classes[i] = "'" + c.class + "'"
	}
	return "$ErrorActionPreference = 'Stop'\n" +
		"$ProgressPreference = 'SilentlyContinue'\n" +
		"trap { Write-Error -ErrorRecord $_ -ErrorAction Continue; exit 1 }\n" +
		"$ns = 'root\\cimv2\\mdm\\dmmap'\n" +
		"$parent = '" + ParentID + "'\n" +
		"$classes = " + strings.Join(classes, ", ") + "\n"
}()

const (
	psInstances = `$all = @(foreach ($c in $classes) {
  Get-CimInstance -Namespace $ns -ClassName $c | Select-Object @{ n = 'Class'; e = { $c } }, ParentID, InstanceID, Policy
})
Set-Content -LiteralPath $env:NETSCHOOL_OUT -Encoding UTF8 -Value (ConvertTo-Json -InputObject $all -Compress)`

	// psWrite spike'da isbotlangan ikki qadam: o'zimizning yozuvni olib tashlash, keyin New-CimInstance.
	psWrite = `$policy = Get-Content -LiteralPath $env:NETSCHOOL_IN -Raw -Encoding UTF8
Get-CimInstance -Namespace $ns -ClassName $env:NETSCHOOL_CLASS |
  Where-Object { $_.ParentID -eq $parent -and $_.InstanceID -eq $env:NETSCHOOL_ID } | Remove-CimInstance
New-CimInstance -Namespace $ns -ClassName $env:NETSCHOOL_CLASS -Property @{
  ParentID = $parent; InstanceID = $env:NETSCHOOL_ID; Policy = $policy } | Out-Null`

	psRemove = `foreach ($c in $classes) {
  Get-CimInstance -Namespace $ns -ClassName $c | Where-Object { $_.ParentID -eq $parent } | Remove-CimInstance
}`

	psPackages = `$all = @(Get-AppxPackage -AllUsers | Select-Object Publisher, Name)
Set-Content -LiteralPath $env:NETSCHOOL_OUT -Encoding UTF8 -Value (ConvertTo-Json -InputObject $all -Compress)`
)

// psJob PowerShell bolalari uchun jarayon umrbod Job (KILL_ON_JOB_CLOSE): helper to'xtasa yoki qulasa kernel
// dastakni yopadi va yarim qolgan yozuv davom etmaydi — uninstall tozalagandan keyin jurnalsiz qoida tushmasin.
// Dastak ataylab yopilmaydi.
var psJob = sync.OnceValues(session.NewJob)

type windowsSystem struct {
	host func() (domainJoined bool, edition string, build int, err error)
	dir  string
}

// NewSystem haqiqiy Windows porti (SYSTEM sifatida: MDM bridge boshqasiga ishlamaydi). host — accounts.System.Host
// (domen va build); dir — PowerShell bilan ma'lumot almashinadigan helper katalogi (faqat SYSTEM/Administrators).
func NewSystem(host func() (bool, string, int, error), dir string) System {
	return windowsSystem{host: host, dir: dir}
}

func (s windowsSystem) Build() (int, error) {
	_, _, build, err := s.host()
	return build, err
}

func (s windowsSystem) DomainJoined() (bool, error) {
	domain, _, _, err := s.host()
	return domain, err
}

func (windowsSystem) SrpV2Rules() (bool, error) {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SOFTWARE\Policies\Microsoft\Windows\SrpV2`,
		registry.ENUMERATE_SUB_KEYS|registry.WOW64_64KEY)
	if errors.Is(err, registry.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("SrpV2 o'qilmadi: %w", err)
	}
	defer k.Close()
	names, err := k.ReadSubKeyNames(0)
	if err != nil {
		return false, fmt.Errorf("SrpV2 o'qilmadi: %w", err)
	}
	// Kolleksiya kalitlari (Exe, Msi, ...) ostidagi har kalit — qoida.
	for _, name := range names {
		c, err := registry.OpenKey(k, name, registry.QUERY_VALUE)
		if err != nil {
			return false, fmt.Errorf(`SrpV2\%s o'qilmadi: %w`, name, err)
		}
		info, err := c.Stat()
		c.Close()
		if err != nil {
			return false, fmt.Errorf(`SrpV2\%s o'qilmadi: %w`, name, err)
		}
		if info.SubKeyCount > 0 {
			return true, nil
		}
	}
	return false, nil
}

func (s windowsSystem) Instances() ([]Instance, error) {
	var out []Instance
	err := s.runJSON(psInstances, &out)
	return out, err
}

func (s windowsSystem) Write(instanceID, policy string) error {
	c := class(instanceID)
	if c == "" {
		return fmt.Errorf("noma'lum kolleksiya: %q", instanceID)
	}
	_, err := s.run(psWrite, policy, "NETSCHOOL_CLASS="+c, "NETSCHOOL_ID="+instanceID)
	return err
}

func (s windowsSystem) RemoveOurs() error {
	_, err := s.run(psRemove, "")
	return err
}

func (windowsSystem) PolicyFiles() (int, error) {
	system, err := windows.GetSystemDirectory()
	if err != nil {
		return 0, err
	}
	n := 0
	err = filepath.WalkDir(filepath.Join(system, "AppLocker", "MDM"), func(_ string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			n++
		}
		return err
	})
	if errors.Is(err, fs.ErrNotExist) {
		return 0, nil
	}
	return n, err
}

func (s windowsSystem) Packages() ([]Package, error) {
	var out []Package
	err := s.runJSON(psPackages, &out)
	return out, err
}

func (windowsSystem) Service() (uint32, bool, error) {
	var start uint32
	var running bool
	err := withService(windows.SERVICE_QUERY_CONFIG|windows.SERVICE_QUERY_STATUS, func(s *mgr.Service) error {
		c, err := s.Config()
		if err != nil {
			return err
		}
		st, err := s.Query()
		start, running = c.StartType, st.State == svc.Running
		return err
	})
	return start, running, err
}

func (w windowsSystem) StartService() error {
	start, running, err := w.Service()
	if err != nil {
		return err
	}
	if start != windows.SERVICE_AUTO_START {
		if err := setStartType(windows.SERVICE_AUTO_START); err != nil {
			return err
		}
	}
	if running {
		return nil
	}
	return withService(windows.SERVICE_START|windows.SERVICE_QUERY_STATUS, func(s *mgr.Service) error {
		if err := s.Start(); err != nil && !errors.Is(err, windows.ERROR_SERVICE_ALREADY_RUNNING) {
			return err
		}
		for deadline := time.Now().Add(startWait); time.Now().Before(deadline); time.Sleep(250 * time.Millisecond) {
			st, err := s.Query()
			if err != nil || st.State == svc.Running {
				return err
			}
		}
		return fmt.Errorf("%s ichida ishga tushmadi", startWait)
	})
}

// RestoreService mgr rad etsa (spike: admin'ga ham, SYSTEM vazifasiga ham) registry'dagi Start qiymatini sinaydi.
func (windowsSystem) RestoreService(start uint32) error {
	if start < windows.SERVICE_AUTO_START || start > windows.SERVICE_DISABLED {
		return fmt.Errorf("%s start turi yaroqsiz: %d", appIDSvc, start)
	}
	err := setStartType(start)
	if err == nil {
		return nil
	}
	k, regErr := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Services\`+appIDSvc,
		registry.SET_VALUE|registry.WOW64_64KEY)
	if regErr == nil {
		regErr = k.SetDWordValue("Start", start)
		k.Close()
	}
	if regErr != nil {
		return errors.Join(err, fmt.Errorf("registry Start: %w", regErr))
	}
	return nil
}

func setStartType(start uint32) error {
	return withService(windows.SERVICE_CHANGE_CONFIG, func(s *mgr.Service) error {
		return windows.ChangeServiceConfig(s.Handle, windows.SERVICE_NO_CHANGE, start, windows.SERVICE_NO_CHANGE,
			nil, nil, nil, nil, nil, nil, nil)
	})
}

// withService AppIDSvc'ni faqat kerakli huquq bilan ochadi (svc/mgr.OpenService SERVICE_ALL_ACCESS so'raydi).
func withService(access uint32, f func(*mgr.Service) error) error {
	scm, err := windows.OpenSCManager(nil, nil, windows.SC_MANAGER_CONNECT)
	if err != nil {
		return fmt.Errorf("xizmatlar boshqaruvchisi ochilmadi: %w", err)
	}
	defer windows.CloseServiceHandle(scm)
	name, err := windows.UTF16PtrFromString(appIDSvc)
	if err != nil {
		return err
	}
	h, err := windows.OpenService(scm, name, access)
	if err != nil {
		return fmt.Errorf("%s ochilmadi: %w", appIDSvc, err)
	}
	s := &mgr.Service{Name: appIDSvc, Handle: h}
	defer s.Close()
	if err := f(s); err != nil {
		return fmt.Errorf("%s: %w", appIDSvc, err)
	}
	return nil
}

func (s windowsSystem) runJSON(script string, v any) error {
	raw, err := s.run(script, "")
	if err != nil {
		return err
	}
	if err := json.Unmarshal(raw, v); err != nil {
		return fmt.Errorf("PowerShell natijasi o'qilmadi: %w", err)
	}
	return nil
}

// run `powershell.exe` (System32, mutlaq yo'l) bilan qat'iy skriptni bajaradi. input — NETSCHOOL_IN fayliga,
// natija — NETSCHOOL_OUT faylidan (UTF-8; stdout kodlash sahifasiga bog'liq).
func (s windowsSystem) run(script, input string, env ...string) ([]byte, error) {
	system, err := windows.GetSystemDirectory()
	if err != nil {
		return nil, err
	}
	in, out := filepath.Join(s.dir, "applocker-in.txt"), filepath.Join(s.dir, "applocker-out.json")
	for _, p := range []string{in, out} {
		if err := removeFile(p); err != nil {
			return nil, err
		}
		defer os.Remove(p)
	}
	if err := os.WriteFile(in, []byte(input), 0o600); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), psTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, filepath.Join(system, `WindowsPowerShell\v1.0\powershell.exe`),
		"-NoProfile", "-NonInteractive", "-EncodedCommand", encodeCommand(psPrelude+script))
	cmd.Env = append(append(os.Environ(), "NETSCHOOL_IN="+in, "NETSCHOOL_OUT="+out), env...)
	// Kill faqat PowerShell'ni o'ldiradi: stderr'ni ushlab turgan bola Wait'ni osib qo'ymasin.
	cmd.WaitDelay = psWaitDelay
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	job, err := psJob()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("PowerShell ishga tushmadi: %w", err)
	}
	// Start va Job orasidagi oraliq qisqa: PowerShell skriptga yuzlab ms'da yetadi.
	if err := job.AddProcess(cmd.Process.Pid); err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		return nil, fmt.Errorf("PowerShell Job'ga qo'shilmadi: %w", err)
	}
	if err := cmd.Wait(); err != nil {
		if ctx.Err() != nil {
			return nil, fmt.Errorf("PowerShell %s ichida tugamadi", psTimeout)
		}
		msg := stderr.String()
		if len(msg) > 1000 {
			msg = msg[:1000] + "..."
		}
		return nil, fmt.Errorf("PowerShell: %w: %s", err, strings.TrimSpace(strings.ToValidUTF8(msg, "?")))
	}
	raw, err := os.ReadFile(out)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	return bytes.TrimPrefix(raw, []byte("\xef\xbb\xbf")), err
}

// encodeCommand `-EncodedCommand` qiymati: UTF-16LE, base64.
func encodeCommand(script string) string {
	u := utf16.Encode([]rune(script))
	b := make([]byte, 2*len(u))
	for i, v := range u {
		binary.LittleEndian.PutUint16(b[2*i:], v)
	}
	return base64.StdEncoding.EncodeToString(b)
}
