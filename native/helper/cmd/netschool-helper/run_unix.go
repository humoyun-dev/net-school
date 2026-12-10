//go:build linux || darwin

package main

import (
	"fmt"
	"io"
	"os"

	"github.com/humoyun-dev/net-school/native/helper/internal/install"
	"github.com/humoyun-dev/net-school/native/helper/internal/service"
)

// runService xizmat kirish nuqtasi: systemd/launchd `netschool-helper run` ni root sifatida ishga tushiradi va
// SIGTERM/SIGINT'da tozalab chiqadi (0).
func runService(args []string, _, stderr io.Writer) int {
	return runServiceWith(args, os.Geteuid, service.Run, stderr)
}

func runServiceWith(args []string, euid func() int, serve func() error, stderr io.Writer) int {
	if len(args) != 0 {
		fmt.Fprintln(stderr, "usage: netschool-helper run")
		return install.ExitUsage
	}
	if euid() != 0 {
		fmt.Fprintf(stderr, "run: %v\n", install.ErrNotRoot)
		return install.ExitNotAdmin
	}
	if err := serve(); err != nil {
		fmt.Fprintf(stderr, "run: %v\n", err)
		return install.ExitFailed
	}
	return install.ExitOK
}
