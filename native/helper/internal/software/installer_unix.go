//go:build linux || darwin

package software

import (
	"bytes"
	"context"
	"errors"
	"os/exec"
	"runtime"
	"syscall"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/syscmd"
)

// maxOutput bitta buyruqdan saqlanadigan chiqish (jurnal uchun); ortig'i tashlanadi, quvur esa bo'shatiladi.
const maxOutput = 64 << 10

// killDelay ctx tugagach SIGTERM'dan keyin kutish: paket menejeri dpkg/rpm'ni toza yakunlashi uchun.
const killDelay = 30 * time.Second

type capped struct{ b bytes.Buffer }

func (c *capped) Write(p []byte) (int, error) {
	if room := maxOutput - c.b.Len(); room > 0 {
		c.b.Write(p[:min(len(p), room)])
	}
	return len(p), nil
}

func execRunner(ctx context.Context, env []string, name string, args ...string) (string, int, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Env = env
	out := &capped{}
	cmd.Stdout, cmd.Stderr = out, out
	// Alohida guruh: ctx tugaganda butun daraxtga (apt -> dpkg) SIGTERM, keyin SIGKILL.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM) }
	cmd.WaitDelay = killDelay
	err := cmd.Run()
	if ctx.Err() != nil {
		return out.b.String(), -1, ctx.Err()
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		return out.b.String(), exit.ExitCode(), nil
	}
	return out.b.String(), 0, err
}

// NewUnixInstaller shu OS uchun o'rnatuvchi (Linux: apt-get/dnf/zypper/rpm, macOS: pkgutil va installer).
func NewUnixInstaller(log func(format string, args ...any)) UnixInstaller {
	if runtime.GOOS == "darwin" {
		return NewDarwinInstaller(execRunner, syscmd.Resolve, log)
	}
	return NewLinuxInstaller(execRunner, syscmd.Resolve, log)
}
