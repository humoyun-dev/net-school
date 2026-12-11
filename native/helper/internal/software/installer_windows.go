//go:build windows

package software

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"errors"
	"fmt"
	"os/exec"
	"path/filepath"
	"unsafe"

	"golang.org/x/sys/windows"
)

type windowsInstaller struct{}

// NewInstaller WinVerifyTrust va System32'dagi msiexec.
func NewInstaller() Installer { return windowsInstaller{} }

// Verify fayldagi (embedded) Authenticode imzosi tizim ishonadigan nashriyotga zanjirlanishini tekshiradi.
// Bekor qilingan sertifikat tarmoqsiz tekshirilmaydi (maktab tarmog'ida internet bo'lmasligi mumkin).
func (windowsInstaller) Verify(path string) (string, error) {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return "", err
	}
	file := windows.WinTrustFileInfo{Size: uint32(unsafe.Sizeof(windows.WinTrustFileInfo{})), FilePath: p}
	data := windows.WinTrustData{
		Size:                            uint32(unsafe.Sizeof(windows.WinTrustData{})),
		UIChoice:                        windows.WTD_UI_NONE,
		RevocationChecks:                windows.WTD_REVOKE_NONE,
		UnionChoice:                     windows.WTD_CHOICE_FILE,
		StateAction:                     windows.WTD_STATEACTION_VERIFY,
		FileOrCatalogOrBlobOrSgnrOrCert: unsafe.Pointer(&file),
		ProvFlags:                       windows.WTD_CACHE_ONLY_URL_RETRIEVAL,
	}
	action := windows.WINTRUST_ACTION_GENERIC_VERIFY_V2
	verifyErr := windows.WinVerifyTrustEx(windows.InvalidHWND, &action, &data)
	// Noshir aynan tekshirilgan imzodan olinadi, shuning uchun holat yopilishidan oldin.
	var signer string
	var signerErr error
	if verifyErr == nil {
		signer, signerErr = signerThumbprint(data.StateData)
	}
	data.StateAction = windows.WTD_STATEACTION_CLOSE
	_ = windows.WinVerifyTrustEx(windows.InvalidHWND, &action, &data)
	if verifyErr != nil {
		return "", fmt.Errorf("imzo ishonchli emas: %w", verifyErr)
	}
	return signer, signerErr
}

var (
	wintrust          = windows.NewLazySystemDLL("wintrust.dll")
	procProvData      = wintrust.NewProc("WTHelperProvDataFromStateData")
	procSignerInChain = wintrust.NewProc("WTHelperGetProvSignerFromChain")
	procCertInChain   = wintrust.NewProc("WTHelperGetProvCertFromChain")
)

// providerCert CRYPT_PROVIDER_CERT boshlanishi (qolgan maydonlar kerak emas).
type providerCert struct {
	size uint32
	cert *windows.CertContext
}

// signerThumbprint birinchi imzolovchining (vaqt tamg'asi emas) o'z sertifikati SHA-1 qiymati — Windows
// "Thumbprint" deb ko'rsatadigan raqam.
func signerThumbprint(state windows.Handle) (string, error) {
	missing := errors.New("imzolovchi sertifikati o'qilmadi")
	prov, _, _ := procProvData.Call(uintptr(state))
	if prov == 0 {
		return "", missing
	}
	signer, _, _ := procSignerInChain.Call(prov, 0, 0, 0)
	if signer == 0 {
		return "", missing
	}
	ret, _, _ := procCertInChain.Call(signer, 0)
	// Windows ajratgan xotira ko'rsatkichi: Go heap'iga tegishli emas.
	entry := *(**providerCert)(unsafe.Pointer(&ret))
	if entry == nil || entry.cert == nil {
		return "", missing
	}
	sum := sha1.Sum(unsafe.Slice(entry.cert.EncodedCert, entry.cert.Length))
	return hex.EncodeToString(sum[:]), nil
}

// Run `msiexec /i|/x <fayl> /qn /norestart` — boshqa argument yo'q.
func (windowsInstaller) Run(ctx context.Context, uninstall bool, path string) (int, error) {
	system, err := windows.GetSystemDirectory()
	if err != nil {
		return 0, err
	}
	mode := "/i"
	if uninstall {
		mode = "/x"
	}
	err = exec.CommandContext(ctx, filepath.Join(system, "msiexec.exe"), mode, path, "/qn", "/norestart").Run()
	if ctx.Err() != nil {
		return 0, ctx.Err()
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		return exit.ExitCode(), nil
	}
	return 0, err
}
