//go:build !windows

package main

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/install"
	"github.com/humoyun-dev/net-school/native/helper/internal/layout"
)

type noCmd struct{}

func (noCmd) Run(string, ...string) error { return nil }

func testUnix(t *testing.T, euid int) (*install.Unix, string) {
	t.Helper()
	p, err := layout.ForOS("linux")
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	return &install.Unix{OS: "linux", Root: root, Paths: p, Euid: func() int { return euid }, Cmd: noCmd{}, Self: os.Args[0]}, root
}

// Companion enroll helper-key/set-hub'ni aynan shu stdin/stdout/chiqish kodi bilan chaqiradi (core/helper.ts).
func TestHelperKeyAndSetHubKeepTheEnrollContract(t *testing.T) {
	u, root := testUnix(t, 0)
	var stdout, stderr bytes.Buffer
	if code := helperKeyCmd(u, []string{"--token-stdin"}, strings.NewReader("nse_abc123\n"), &stdout, &stderr); code != 0 {
		t.Fatalf("helper-key exit %d: %s", code, stderr.String())
	}
	var claim map[string]any
	if err := json.Unmarshal(stdout.Bytes(), &claim); err != nil {
		t.Fatalf("stdout JSON emas: %q", stdout.String())
	}
	for _, k := range []string{"helperPublicKey", "helperProof", "dataRootReplaced"} {
		if _, ok := claim[k]; !ok {
			t.Errorf("stdout'da %s yo'q: %v", k, claim)
		}
	}
	if len(claim) != 3 || strings.Contains(stdout.String(), "nse_abc123") {
		t.Errorf("stdout'da ortiqcha yoki token: %s", stdout.String())
	}

	stdout.Reset()
	args := []string{"--origin", "https://hub.school.uz", "--device-id", "11111111-1111-4111-8111-111111111111"}
	if code := setHubCmd(u, args, strings.NewReader(""), &stdout, &stderr); code != 0 {
		t.Fatalf("set-hub exit %d: %s", code, stderr.String())
	}
	for _, f := range []string{u.Paths.DeviceJSON, u.Paths.HelperKey} {
		if _, err := os.Stat(filepath.Join(root, f)); err != nil {
			t.Errorf("set-hub'dan keyin %s yo'q: %v", f, err)
		}
	}
}

func TestEnrollCommandsExitCodes(t *testing.T) {
	var out, errb bytes.Buffer
	nonRoot, _ := testUnix(t, 1000)
	if code := helperKeyCmd(nonRoot, []string{"--token-stdin"}, strings.NewReader("nse_x\n"), &out, &errb); code != install.ExitNotAdmin {
		t.Errorf("root'siz helper-key exit %d, want 5", code)
	}
	if code := setHubCmd(nonRoot, []string{"--origin", "https://h.uz", "--device-id", "d"}, strings.NewReader(""), &out, &errb); code != install.ExitNotAdmin {
		t.Errorf("root'siz set-hub exit %d, want 5", code)
	}
	if code := installCmd(nonRoot, []string{"--companion-dir", t.TempDir()}, &out, &errb); code != install.ExitNotAdmin {
		t.Errorf("root'siz install exit %d, want 5", code)
	}
	if code := uninstallCmd(nonRoot, nil, &out, &errb); code != install.ExitNotAdmin {
		t.Errorf("root'siz uninstall exit %d, want 5", code)
	}
	if !strings.Contains(errb.String(), "root") {
		t.Errorf("xato matni root'ni aytmaydi: %q", errb.String())
	}
	u, _ := testUnix(t, 0)
	for name, c := range map[string]int{
		"bad args":  helperKeyCmd(u, []string{"--token", "x"}, strings.NewReader(""), &out, &errb),
		"bad token": helperKeyCmd(u, []string{"--token-stdin"}, strings.NewReader("a b\n"), &out, &errb),
		"hub args":  setHubCmd(u, []string{"--origin", "https://h.uz"}, strings.NewReader(""), &out, &errb),
	} {
		if c != install.ExitUsage {
			t.Errorf("%s: exit %d, want 2", name, c)
		}
	}
	// --confirm Unix'da argument xatosi emas (self-update shu bilan chaqiradi): root bo'lmasa 5.
	if c := installCmd(nonRoot, []string{"--companion-dir", "d", "--confirm"}, &out, &errb); c != install.ExitNotAdmin {
		t.Errorf("confirm: exit %d, want %d", c, install.ExitNotAdmin)
	}
	// Yaroqli argument, lekin hub xatosi: 1.
	if code := setHubCmd(u, []string{"--origin", "http://h.uz", "--device-id", "d"}, strings.NewReader(""), &out, &errb); code != install.ExitFailed {
		t.Errorf("http origin exit %d, want 1", code)
	}
}
