//go:build windows

package software

import (
	"context"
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
func (windowsInstaller) Verify(path string) error {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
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
	data.StateAction = windows.WTD_STATEACTION_CLOSE
	_ = windows.WinVerifyTrustEx(windows.InvalidHWND, &action, &data)
	if verifyErr != nil {
		return fmt.Errorf("imzo ishonchli emas: %w", verifyErr)
	}
	return nil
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
