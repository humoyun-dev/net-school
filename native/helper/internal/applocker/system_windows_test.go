//go:build windows

package applocker

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/sys/windows"
)

// Collections natijasi bitta AppLockerPolicy'ga yig'ilib Test-AppLockerPolicy bilan tekshiriladi (sxemasi ham):
// Everyone, SYSTEM va Administrators uchun.
// MDM yozish/olib tashlash bu yerda sinalmaydi: SYSTEM kerak, Server runner isbot emas — u laptop sinovida. Cmdlet
// bo'lmasa test yiqiladi (o'tkazib yuborish CI'da qamrovsiz yashil bo'lardi).
func TestCollectionsDenyTempAllowProgramFiles(t *testing.T) {
	system, err := windows.GetSystemDirectory()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir() // %TEMP% ichida
	tempExe := filepath.Join(dir, "x.exe")
	raw, err := os.ReadFile(filepath.Join(system, "whoami.exe"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tempExe, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	pf, err := windows.KnownFolderPath(windows.FOLDERID_ProgramFiles, 0)
	if err != nil {
		t.Fatal(err)
	}
	found, _ := filepath.Glob(filepath.Join(pf, "*", "*.exe"))
	if len(found) == 0 {
		t.Fatalf("%s ichida exe topilmadi", pf)
	}
	pfExe := found[0]

	got := Collections([]Package{{"CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US",
		"Microsoft.WindowsCalculator"}}, nil)
	var b strings.Builder
	b.WriteString(`<AppLockerPolicy Version="1">`)
	for _, c := range collections {
		b.WriteString(got[c.instanceID])
	}
	b.WriteString(`</AppLockerPolicy>`)
	policy := filepath.Join(dir, "policy.xml")
	if err := os.WriteFile(policy, []byte(b.String()), 0o600); err != nil {
		t.Fatal(err)
	}

	cmd := exec.Command(filepath.Join(system, `WindowsPowerShell\v1.0\powershell.exe`), "-NoProfile", "-NonInteractive",
		"-Command", `$ErrorActionPreference = 'Stop'
foreach ($u in 'Everyone', 'S-1-5-18', 'S-1-5-32-544') {
  Test-AppLockerPolicy -XmlPolicy $env:NS_POLICY -Path $env:NS_TEMP, $env:NS_PF -User $u |
    ForEach-Object { '{0}|{1}|{2}' -f $u, $_.FilePath, $_.PolicyDecision }
}`)
	cmd.Env = append(os.Environ(), "NS_POLICY="+policy, "NS_TEMP="+tempExe, "NS_PF="+pfExe)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("Test-AppLockerPolicy: %v\n%s", err, out)
	}
	// Fayl nomi bo'yicha: cmdlet %TEMP%ning 8.3 qisqa yo'lini (RUNNER~1) to'liq yo'lga yoyishi mumkin.
	decisions := map[string]string{} // "user|fayl" → qaror
	for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		if parts := strings.SplitN(strings.TrimSpace(line), "|", 3); len(parts) == 3 {
			decisions[parts[0]+"|"+strings.ToLower(filepath.Base(parts[1]))] = parts[2]
		}
	}
	temp, pfName := strings.ToLower(filepath.Base(tempExe)), strings.ToLower(filepath.Base(pfExe))
	// Administratorlar ham (2026-12-10 egasi qarori): %TEMP%dagi exe ularga ham rad.
	for _, user := range []string{"Everyone", "S-1-5-32-544"} {
		if d := decisions[user+"|"+temp]; d != "Denied" && d != "DeniedByDefault" {
			t.Fatalf("%s: %q (%s uchun rad bo'lishi kerak)\n%s", tempExe, d, user, out)
		}
	}
	// Cmdlet SYSTEM uchun qoidani emas, "AllowedByDefault" qaytaradi (CI windows-latest, 2026-12-11); ikkalasi ham ruxsat.
	if d := decisions["S-1-5-18|"+temp]; d != "Allowed" && d != "AllowedByDefault" {
		t.Fatalf("%s: %q (SYSTEM uchun ruxsat bo'lishi kerak)\n%s", tempExe, d, out)
	}
	if d := decisions["Everyone|"+pfName]; d != "Allowed" {
		t.Fatalf("%s: %q (ruxsat bo'lishi kerak)\n%s", pfExe, d, out)
	}
}

// Faqat o'qiydigan portlar shu mashinada ishlaydi; Packages PowerShell yo'lini (EncodedCommand, natija fayli, BOM)
// to'liq o'tadi.
func TestSystemReadsThisMachine(t *testing.T) {
	sys := NewSystem(func() (bool, string, int, error) { return false, "", 0, nil }, t.TempDir())
	if _, err := sys.SrpV2Rules(); err != nil {
		t.Fatal(err)
	}
	if _, err := sys.PolicyFiles(); err != nil {
		t.Fatal(err)
	}
	if _, _, err := sys.Service(); err != nil {
		t.Fatal(err)
	}
	pkgs, err := sys.Packages()
	if err != nil {
		t.Fatal(err)
	}
	if len(usable(pkgs)) == 0 {
		t.Fatalf("Get-AppxPackage -AllUsers bo'sh: %v", pkgs)
	}
}
