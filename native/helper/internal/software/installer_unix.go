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

func execRunner(ctx context.Context, env []string, name string, args ...string) (string, string, int, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	cmd.Env = env
	out, errOut := &capped{}, &capped{}
	cmd.Stdout, cmd.Stderr = out, errOut
	// Alohida guruh: ctx tugaganda butun daraxtga (apt -> dpkg) SIGTERM, killDelay'dan keyin SIGKILL.
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	done := make(chan struct{})
	defer close(done)
	cmd.Cancel = func() error {
		pgid := cmd.Process.Pid
		go func() {
			select {
			case <-time.After(killDelay):
				_ = syscall.Kill(-pgid, syscall.SIGKILL)
			case <-done:
			}
		}()
		return syscall.Kill(-pgid, syscall.SIGTERM)
	}
	// Go'ning o'z kill'i (faqat bitta jarayon) guruh kill'idan keyin.
	cmd.WaitDelay = killDelay + 5*time.Second
	err := cmd.Run()
	if ctx.Err() != nil {
		return out.b.String(), errOut.b.String(), -1, ctx.Err()
	}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		return out.b.String(), errOut.b.String(), exit.ExitCode(), nil
	}
	return out.b.String(), errOut.b.String(), 0, err
}

// NewUnixInstaller shu OS uchun o'rnatuvchi (Linux: apt-get/dnf/zypper/rpm, macOS: pkgutil va installer).
func NewUnixInstaller(log func(format string, args ...any)) UnixInstaller {
	if runtime.GOOS == "darwin" {
		return NewDarwinInstaller(execRunner, syscmd.Resolve, log)
	}
	return NewLinuxInstaller(execRunner, syscmd.Resolve, log)
}
