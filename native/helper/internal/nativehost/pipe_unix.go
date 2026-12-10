//go:build !windows

package nativehost

import (
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
)

// SocketPath Companion web soketi: Linux `$XDG_RUNTIME_DIR/netschool/web.sock`, macOS
// `~/Library/Application Support/NetSchool/web.sock` (apps/companion/src/main/web-pipe.ts webSocketPath bilan bir xil).
func SocketPath(goos, xdgRuntimeDir, home string) (string, error) {
	switch {
	case goos == "linux" && filepath.IsAbs(xdgRuntimeDir):
		return filepath.Join(xdgRuntimeDir, "netschool", "web.sock"), nil
	case goos == "darwin" && filepath.IsAbs(home):
		return filepath.Join(home, "Library", "Application Support", "NetSchool", "web.sock"), nil
	}
	return "", fmt.Errorf("nativehost: %s'da soket yo'li aniqlanmadi", goos)
}

// Dial joriy foydalanuvchining Companion soketiga ulanadi (host brauzer bilan bir foydalanuvchi nomidan ishlaydi).
func Dial() (io.ReadWriteCloser, error) {
	home, _ := os.UserHomeDir()
	path, err := SocketPath(runtime.GOOS, os.Getenv("XDG_RUNTIME_DIR"), home)
	if err != nil {
		return nil, err
	}
	return dialSocket(path, uint32(os.Getuid()))
}

// dialSocket soket papkasi shu foydalanuvchiniki va 0700 bo'lmasa, yoki soket oddiy soket bo'lmasa (symlink, boshqa
// tur) ulanmaydi: boshqa foydalanuvchi qo'yib ketgan soket Companion deb olinmasin.
// shortcut: server jarayoni (SO_PEERCRED) tekshirilmaydi, 0700 papka egasi yetarli deb olingan; Windows'dagi kabi jarayon
// tekshiruvi kerak bo'lsa shu yerga qo'shiladi.
func dialSocket(path string, uid uint32) (io.ReadWriteCloser, error) {
	dir, err := os.Lstat(filepath.Dir(path))
	if err != nil {
		return nil, err
	}
	if st, ok := dir.Sys().(*syscall.Stat_t); !ok || !dir.IsDir() || st.Uid != uid || dir.Mode().Perm() != 0o700 {
		return nil, errors.New("nativehost: soket papkasi foydalanuvchiniki va 0700 emas")
	}
	sock, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if st, ok := sock.Sys().(*syscall.Stat_t); !ok || sock.Mode()&os.ModeType != os.ModeSocket || st.Uid != uid {
		return nil, errors.New("nativehost: soket foydalanuvchiniki emas")
	}
	return net.Dial("unix", path)
}
