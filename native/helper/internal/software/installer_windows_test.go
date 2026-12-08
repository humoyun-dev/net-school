//go:build windows

package software

import (
	"os"
	"os/exec"
	"strings"
	"testing"
)

// Imzo fayl ichida bo'lgan tizim dasturlari; birortasi bo'lmasa test o'tkazib yuboriladi.
var signedFiles = []string{
	`C:\Program Files\PowerShell\7\pwsh.exe`,
	`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
}

// Thumbprint PowerShell ko'rsatadigani bilan bir xil bo'lishi kerak: admin ro'yxatga shuni yozadi.
func TestVerifyReturnsTheSignerThumbprint(t *testing.T) {
	for _, path := range signedFiles {
		if _, err := os.Stat(path); err != nil {
			continue
		}
		got, err := NewInstaller().Verify(path)
		if err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		out, err := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
			"(Get-AuthenticodeSignature -LiteralPath '"+path+"').SignerCertificate.Thumbprint").Output()
		if err != nil {
			t.Skipf("PowerShell: %v", err)
		}
		if want := strings.ToLower(strings.TrimSpace(string(out))); got != want {
			t.Fatalf("%s: %q, kutilgan %q", path, got, want)
		}
		return
	}
	t.Skip("imzolangan fayl topilmadi")
}

func TestVerifyRejectsAnUnsignedFile(t *testing.T) {
	path := t.TempDir() + `\bare.msi`
	if err := os.WriteFile(path, []byte("imzosiz"), 0o600); err != nil {
		t.Fatal(err)
	}
	if signer, err := NewInstaller().Verify(path); err == nil || signer != "" {
		t.Fatalf("%q %v", signer, err)
	}
}
