//go:build !windows

package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"runtime"

	"github.com/humoyun-dev/net-school/native/helper/internal/install"
)

// unixInstaller joriy tizim uchun o'rnatuvchi (Linux yoki macOS); boshqa Unix'da xato.
func unixInstaller() (*install.Unix, error) { return install.NewUnix(runtime.GOOS) }

func runInstall(args []string, stdout, stderr io.Writer) int {
	return withUnix(stderr, func(u *install.Unix) int { return installCmd(u, args, stdout, stderr) })
}

func runUninstall(args []string, stdout, stderr io.Writer) int {
	return withUnix(stderr, func(u *install.Unix) int { return uninstallCmd(u, args, stdout, stderr) })
}

func runHelperKey(args []string, stdout, stderr io.Writer) int {
	return withUnix(stderr, func(u *install.Unix) int { return helperKeyCmd(u, args, os.Stdin, stdout, stderr) })
}

func runSetHub(args []string, stdout, stderr io.Writer) int {
	return withUnix(stderr, func(u *install.Unix) int { return setHubCmd(u, args, os.Stdin, stdout, stderr) })
}

func withUnix(stderr io.Writer, f func(*install.Unix) int) int {
	u, err := unixInstaller()
	if err != nil {
		fmt.Fprintln(stderr, err)
		return install.ExitFailed
	}
	return f(u)
}

// exitCode xatoni chiqish kodiga aylantiradi (Windows bilan bir xil: 5 — root/administrator emas).
func exitCode(err error, stderr io.Writer, prefix string) int {
	if err == nil {
		return install.ExitOK
	}
	if errors.Is(err, install.ErrNotRoot) {
		fmt.Fprintf(stderr, "%s: %v\n", prefix, err)
		return install.ExitNotAdmin
	}
	fmt.Fprintf(stderr, "%s: %v\n", prefix, err)
	return install.ExitFailed
}

// installCmd `install --companion-dir <dir>`. Argumentlar root tekshiruvidan oldin tekshiriladi (Windows kabi).
func installCmd(u *install.Unix, args []string, stdout, stderr io.Writer) int {
	dir, confirm, err := parseInstallArgs(args)
	if err != nil || confirm {
		if err == nil {
			err = fmt.Errorf("--confirm Unix'da yo'q")
		}
		fmt.Fprintln(stderr, err)
		return install.ExitUsage
	}
	return exitCode(u.Install(dir, stdout), stderr, "install")
}

func uninstallCmd(u *install.Unix, args []string, stdout, stderr io.Writer) int {
	if len(args) != 0 {
		fmt.Fprintln(stderr, "usage: netschool-helper uninstall")
		return install.ExitUsage
	}
	return exitCode(u.Uninstall(stdout), stderr, "uninstall")
}

// helperKeyCmd `helper-key --token-stdin [--rotate]`: token stdin'dan, stdout'ga faqat JSON (Windows shartnomasi).
func helperKeyCmd(u *install.Unix, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	rotate, err := parseHelperKeyArgs(args)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return install.ExitUsage
	}
	if u.Euid() != 0 {
		return exitCode(install.ErrNotRoot, stderr, "helper-key")
	}
	token, err := readTokenLine(stdin)
	if err != nil {
		fmt.Fprintf(stderr, "helper-key: stdin'dagi token yaroqsiz: %v\n", err)
		return install.ExitUsage
	}
	res, err := u.HelperKey(token, rotate)
	if err != nil {
		return exitCode(err, stderr, "helper-key")
	}
	if err := json.NewEncoder(stdout).Encode(res); err != nil {
		return exitCode(err, stderr, "helper-key")
	}
	return install.ExitOK
}

// setHubCmd `set-hub --origin <url> --device-id <id> [--ca-stdin]`: CA PEM stdin'dan.
func setHubCmd(u *install.Unix, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	a, err := parseSetHubArgs(args)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return install.ExitUsage
	}
	if u.Euid() != 0 {
		return exitCode(install.ErrNotRoot, stderr, "set-hub")
	}
	var ca []byte
	if a.caStdin {
		if ca, err = io.ReadAll(io.LimitReader(stdin, install.MaxCABytes+1)); err != nil {
			fmt.Fprintf(stderr, "set-hub: CA o'qilmadi: %v\n", err)
			return install.ExitFailed
		}
	}
	if err := u.SetHub(a.origin, a.deviceID, ca); err != nil {
		return exitCode(err, stderr, "set-hub")
	}
	fmt.Fprintln(stdout, "helper hub konfiguratsiyasi yozildi")
	return install.ExitOK
}
