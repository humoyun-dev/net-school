//go:build unix

package browser

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

const helperExe = "/opt/netschool/helper/netschool-helper"

func unixFiles(t *testing.T, goos string, p hub.BaselinePolicy) map[string]UnixFile {
	t.Helper()
	files, err := UnixFiles(goos, p, helperExe)
	if err != nil {
		t.Fatal(err)
	}
	m := map[string]UnixFile{}
	for _, f := range files {
		m[f.Path] = f
	}
	return m
}

func TestLinuxPolicyJSONMatchesWindowsRules(t *testing.T) {
	files := unixFiles(t, "linux", policy(true, "disabled", "disabled", chromeID, edgeID))
	want := `{
  "BrowserAddPersonEnabled": false,
  "BrowserGuestModeEnabled": false,
  "DeveloperToolsAvailability": 2,
  "ExtensionInstallBlocklist": [
    "*"
  ],
  "ExtensionInstallForcelist": [
    "` + chromeID + ";" + ChromeUpdateURL + `"
  ],
  "IncognitoModeAvailability": 1,
  "NativeMessagingUserLevelHosts": false
}
`
	if got := string(files["/etc/opt/chrome/policies/managed/netschool.json"].Data); got != want {
		t.Fatalf("chrome json:\n%s", got)
	}
	edge := string(files["/etc/opt/edge/policies/managed/netschool.json"].Data)
	for _, s := range []string{`"InPrivateModeAvailability": 1`, edgeID + ";" + EdgeUpdateURL, `"DeveloperToolsAvailability": 2`} {
		if !strings.Contains(edge, s) {
			t.Fatalf("edge json %q yo'q:\n%s", s, edge)
		}
	}
	if strings.Contains(edge, "IncognitoModeAvailability") {
		t.Fatalf("edge'da chrome kaliti:\n%s", edge)
	}
}

func TestMacPlistTypesAndEscaping(t *testing.T) {
	p := policy(true, "disabled", "allowed", "a&b<c>", edgeID)
	got := string(unixFiles(t, "darwin", p)["/Library/Managed Preferences/com.google.Chrome.plist"].Data)
	for _, s := range []string{
		`<?xml version="1.0" encoding="UTF-8"?>`,
		"<!-- netschool-managed -->",
		"<key>BrowserGuestModeEnabled</key>\n\t<false/>",
		"<key>IncognitoModeAvailability</key>\n\t<integer>1</integer>",
		"<key>NativeMessagingUserLevelHosts</key>\n\t<false/>",
		"<key>ExtensionInstallBlocklist</key>\n\t<array>\n\t\t<string>*</string>\n\t</array>",
		"<string>a&amp;b&lt;c&gt;;" + ChromeUpdateURL + "</string>",
	} {
		if !strings.Contains(got, s) {
			t.Fatalf("plist'da %q yo'q:\n%s", s, got)
		}
	}
	if strings.Contains(got, "DeveloperToolsAvailability") {
		t.Fatalf("devtools ruxsat etilganda kalit yozilmaydi:\n%s", got)
	}
	if _, ok := unixFiles(t, "darwin", p)["/Library/Managed Preferences/com.microsoft.Edge.plist"]; !ok {
		t.Fatal("edge plist yo'q")
	}
}

func TestHostManifestPaths(t *testing.T) {
	for goos, dirs := range map[string][]string{
		"linux":  {"/etc/opt/chrome/native-messaging-hosts", "/etc/opt/edge/native-messaging-hosts"},
		"darwin": {"/Library/Google/Chrome/NativeMessagingHosts", "/Library/Microsoft/Edge/NativeMessagingHosts"},
	} {
		files := unixFiles(t, goos, policy(true, "allowed", "allowed", chromeID, edgeID))
		for _, d := range dirs {
			f, ok := files[d+"/"+HostName+".json"]
			if !ok || string(f.Data) != string(HostManifest(helperExe, hub.ExtensionIDs{Chrome: chromeID, Edge: edgeID})) {
				t.Fatalf("%s: manifest %s: %+v", goos, d, f)
			}
		}
	}
	if _, err := UnixFiles("windows", hub.BaselinePolicy{}, helperExe); err == nil {
		t.Fatal("windows uchun xato kutilgan")
	}
}

func TestUnmanagedPolicyWantsNoFiles(t *testing.T) {
	for path, f := range unixFiles(t, "linux", policy(false, "allowed", "allowed", chromeID, edgeID)) {
		if f.Data != nil {
			t.Fatalf("%s yozilmasligi kerak", path)
		}
	}
}

func rootPath(root, p string) string { return filepath.Join(root, p) }

func TestApplyWritesReadsBackAndSetsModes(t *testing.T) {
	root := t.TempDir()
	old := syscall.Umask(0o077) // qattiq umask brauzer o'qiy olmaydigan katalog yaratmasin
	t.Cleanup(func() { syscall.Umask(old) })
	files := mustFiles(t, "linux", policy(true, "disabled", "disabled", chromeID, edgeID))
	changed, err := ApplyUnix(root, files)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(changed, ",") != RuleDevTools+","+RuleIncognito+","+RuleManaged {
		t.Fatalf("changed = %v", changed)
	}
	pf := rootPath(root, "/etc/opt/chrome/policies/managed/netschool.json")
	for path, mode := range map[string]os.FileMode{
		pf: 0o644, filepath.Dir(pf): 0o755, rootPath(root, "/etc/opt/chrome/native-messaging-hosts/uz.netschool.web.json"): 0o644,
	} {
		fi, err := os.Stat(path)
		if err != nil || fi.Mode().Perm() != mode {
			t.Fatalf("%s: %v %v", path, fi, err)
		}
	}
	if changed, err := ApplyUnix(root, files); err != nil || len(changed) != 0 {
		t.Fatalf("takroriy qo'llash: %v %v", changed, err)
	}
	// Drift: fayl o'zgartirildi — tuzatiladi.
	if err := os.WriteFile(pf, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if changed, err := ApplyUnix(root, files); err != nil || len(changed) == 0 {
		t.Fatalf("drift tuzatilmadi: %v %v", changed, err)
	}
	if b, _ := os.ReadFile(pf); !strings.Contains(string(b), "ExtensionInstallForcelist") {
		t.Fatalf("fayl qayta yozilmadi: %s", b)
	}
}

func TestApplyRestoreRemovesOnlyOurFiles(t *testing.T) {
	root := t.TempDir()
	if _, err := ApplyUnix(root, mustFiles(t, "linux", policy(true, "disabled", "disabled", chromeID, edgeID))); err != nil {
		t.Fatal(err)
	}
	other := rootPath(root, "/etc/opt/chrome/policies/managed/other.json")
	if err := os.WriteFile(other, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	changed, err := ApplyUnix(root, mustFiles(t, "linux", policy(false, "allowed", "allowed", chromeID, edgeID)))
	if err != nil || len(changed) == 0 {
		t.Fatalf("restore: %v %v", changed, err)
	}
	for _, p := range []string{"/etc/opt/chrome/policies/managed/netschool.json", "/etc/opt/edge/native-messaging-hosts/uz.netschool.web.json"} {
		if _, err := os.Stat(rootPath(root, p)); !os.IsNotExist(err) {
			t.Fatalf("%s qolgan: %v", p, err)
		}
	}
	if _, err := os.Stat(other); err != nil {
		t.Fatalf("begona fayl o'chdi: %v", err)
	}
}

func TestApplyDoesNotTouchForeignMacPlist(t *testing.T) {
	root := t.TempDir()
	mdm := rootPath(root, "/Library/Managed Preferences/com.google.Chrome.plist")
	if err := os.MkdirAll(filepath.Dir(mdm), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(mdm, []byte("<plist>mdm</plist>"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := ApplyUnix(root, mustFiles(t, "darwin", policy(true, "disabled", "disabled", chromeID, edgeID)))
	if err == nil {
		t.Fatal("MDM fayli ustiga yozildi, xato kutilgan (receipt `failed` bo'lishi kerak)")
	}
	if b, _ := os.ReadFile(mdm); string(b) != "<plist>mdm</plist>" {
		t.Fatalf("MDM fayli o'zgardi: %s", b)
	}
	// Restore ham begona faylni o'chirmaydi.
	if _, err := ApplyUnix(root, mustFiles(t, "darwin", policy(false, "allowed", "allowed", chromeID, edgeID))); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(mdm); err != nil {
		t.Fatalf("MDM fayli o'chdi: %v", err)
	}
}

func TestApplyFailureIsAnError(t *testing.T) {
	root := t.TempDir()
	// /etc fayl — katalog yaratib bo'lmaydi.
	if err := os.WriteFile(rootPath(root, "etc"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := ApplyUnix(root, mustFiles(t, "linux", policy(true, "allowed", "allowed", chromeID, edgeID))); err == nil {
		t.Fatal("yozish xatosi qaytarilmadi")
	}
}

func mustFiles(t *testing.T, goos string, p hub.BaselinePolicy) []UnixFile {
	t.Helper()
	f, err := UnixFiles(goos, p, helperExe)
	if err != nil {
		t.Fatal(err)
	}
	return f
}

// Yozish yiqilsa `.new` temp fayl qolmasligi kerak (dconf locks/ ichidagi hamma faylni o'qiydi).
func TestApplyUnixFailedWriteLeavesNoTempFile(t *testing.T) {
	root := t.TempDir()
	tmp := filepath.Join(root, "etc/x/rule.new")
	if err := os.MkdirAll(tmp, 0o755); err != nil { // fayl o'rniga katalog: WriteFile yiqiladi
		t.Fatal(err)
	}
	if _, err := ApplyUnix(root, []UnixFile{{Path: "etc/x/rule", Data: []byte("a"), Rules: []string{"r"}}}); err == nil {
		t.Fatal("xato kutilgan edi")
	}
	if _, err := os.Lstat(tmp); !os.IsNotExist(err) {
		t.Fatalf("temp qoldi: %v", err)
	}
}

func TestUnixCarriesBothURLLists(t *testing.T) {
	p := policy(false, "allowed", "allowed", "", "")
	p.Web.Blocked = []string{"bad.com", "*.tiktok.com/x"}
	p.Lesson = &hub.LessonPolicy{Mode: "allowlist", Patterns: []string{"*.edu.uz"}}
	files := unixFiles(t, "linux", p)
	f := files["/etc/opt/chrome/policies/managed/netschool.json"]
	want := `{
  "URLAllowlist": [
    "edu.uz"
  ],
  "URLBlocklist": [
    "*",
    ".bad.com",
    "tiktok.com/x"
  ]
}
`
	if string(f.Data) != want {
		t.Fatalf("json:\n%s", f.Data)
	}
	if !slices.Equal(f.Rules, []string{RuleWebBlocked, RuleWebLesson}) {
		t.Fatalf("rules = %v", f.Rules)
	}
	mac := string(unixFiles(t, "darwin", p)["/Library/Managed Preferences/com.microsoft.Edge.plist"].Data)
	for _, s := range []string{"<key>URLAllowlist</key>\n\t<array>\n\t\t<string>edu.uz</string>", "<key>URLBlocklist</key>\n\t<array>\n\t\t<string>*</string>\n\t\t<string>.bad.com</string>"} {
		if !strings.Contains(mac, s) {
			t.Fatalf("plist %q yo'q:\n%s", s, mac)
		}
	}
	// Dars tugasa fayl ichidan URL'lar ketadi, hech narsa qolmasa fayl o'chadi.
	p.Lesson = nil
	if got := string(unixFiles(t, "linux", p)["/etc/opt/chrome/policies/managed/netschool.json"].Data); strings.Contains(got, "URLAllowlist") {
		t.Fatalf("allowlist qoldi:\n%s", got)
	}
	p.Web.Blocked = nil
	if f := unixFiles(t, "linux", p)["/etc/opt/chrome/policies/managed/netschool.json"]; f.Data != nil || !slices.Contains(f.Rules, RuleWebLesson) {
		t.Fatalf("fayl o'chmadi yoki qoidalar to'liq emas: %+v", f)
	}
}
