//go:build !windows

package nativehost

import (
	"net"
	"os"
	"path/filepath"
	"testing"
)

func TestSocketPath(t *testing.T) {
	got, err := SocketPath("linux", "/run/user/1000", "/home/a")
	if err != nil || got != "/run/user/1000/netschool/web.sock" {
		t.Fatalf("linux: %q %v", got, err)
	}
	got, err = SocketPath("darwin", "", "/Users/a")
	if err != nil || got != "/Users/a/Library/Application Support/NetSchool/web.sock" {
		t.Fatalf("darwin: %q %v", got, err)
	}
	if _, err := SocketPath("linux", "", "/home/a"); err == nil {
		t.Fatal("XDG_RUNTIME_DIR yo'q — xato kutilgan")
	}
	if _, err := SocketPath("linux", "run/relative", ""); err == nil {
		t.Fatal("nisbiy XDG_RUNTIME_DIR qabul qilindi")
	}
}

// listen 0700 papkada soket ochadi.
func listen(t *testing.T, mode os.FileMode) (dir, sock string) {
	t.Helper()
	dir = filepath.Join(t.TempDir(), "netschool")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	sock = filepath.Join(dir, "web.sock")
	l, err := net.Listen("unix", sock)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	go func() {
		for {
			c, err := l.Accept()
			if err != nil {
				return
			}
			c.Write([]byte("hi\n"))
			c.Close()
		}
	}()
	if err := os.Chmod(dir, mode); err != nil {
		t.Fatal(err)
	}
	return dir, sock
}

func TestDialSocketConnectsToOwnedPrivateDir(t *testing.T) {
	_, sock := listen(t, 0o700)
	c, err := dialSocket(sock, uint32(os.Getuid()))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	buf := make([]byte, 3)
	if _, err := c.Read(buf); err != nil || string(buf) != "hi\n" {
		t.Fatalf("o'qildi %q %v", buf, err)
	}
}

func TestDialSocketRefusesLooseDir(t *testing.T) {
	_, sock := listen(t, 0o755)
	if _, err := dialSocket(sock, uint32(os.Getuid())); err == nil {
		t.Fatal("0755 papkadagi soketga ulandi")
	}
}

func TestDialSocketRefusesOtherOwner(t *testing.T) {
	_, sock := listen(t, 0o700)
	if _, err := dialSocket(sock, uint32(os.Getuid())+1); err == nil {
		t.Fatal("boshqa foydalanuvchi papkasidagi soketga ulandi")
	}
}

func TestDialSocketRefusesSymlinks(t *testing.T) {
	dir, sock := listen(t, 0o700)
	link := filepath.Join(dir, "link.sock")
	if err := os.Symlink(sock, link); err != nil {
		t.Fatal(err)
	}
	if _, err := dialSocket(link, uint32(os.Getuid())); err == nil {
		t.Fatal("symlink soketga ulandi")
	}
	dirLink := filepath.Join(filepath.Dir(dir), "alias")
	if err := os.Symlink(dir, dirLink); err != nil {
		t.Fatal(err)
	}
	if _, err := dialSocket(filepath.Join(dirLink, "web.sock"), uint32(os.Getuid())); err == nil {
		t.Fatal("symlink papka orqali ulandi")
	}
}

func TestDialSocketRefusesPlainFile(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "netschool")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	f := filepath.Join(dir, "web.sock")
	if err := os.WriteFile(f, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := dialSocket(f, uint32(os.Getuid())); err == nil {
		t.Fatal("oddiy fayl soket deb olindi")
	}
}
