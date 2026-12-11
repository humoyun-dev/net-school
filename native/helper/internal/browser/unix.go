package browser

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// Linux va macOS'da brauzer siyosati Windows rejasi (Plan) bilan bir xil qoidalardan olinadi, faqat shakli boshqa:
// Linux — managed JSON, macOS — managed plist, native host manifest esa har brauzerning NativeMessagingHosts katalogiga.
// Chrome yoki Edge o'rnatilmagan bo'lsa ham fayllar yoziladi (siyosat o'rnatilganda o'qiladi); Chrome siyosatni
// haqiqatan qo'llagani runbook'da tekshiriladi (chrome://policy), shuning uchun receipt faqat "fayl joyida" degani.

// plistMarker NetSchool yozgan plist'ni MDM yozganidan ajratadi: markersiz fayl begona, unga tegilmaydi.
const plistMarker = "netschool-managed"

// UnixFile bitta boshqariladigan fayl. Data nil — fayl bo'lmasligi kerak (restore: faqat o'zimiznikini o'chiramiz).
type UnixFile struct {
	Path   string
	Data   []byte
	Rules  []string // fayl o'zgarganda drift deb hisoblanadigan qoidalar
	Marker string   // bo'sh emas — mavjud fayl shu qatorni o'z ichiga olmasa begona hisoblanadi
}

type unixTarget struct{ policies, policyFile, hostDir string }

func unixTargets(goos string) ([]unixTarget, error) {
	switch goos {
	case "linux":
		return []unixTarget{
			{ChromePolicies, "/etc/opt/chrome/policies/managed/netschool.json", "/etc/opt/chrome/native-messaging-hosts"},
			{EdgePolicies, "/etc/opt/edge/policies/managed/netschool.json", "/etc/opt/edge/native-messaging-hosts"},
		}, nil
	case "darwin":
		return []unixTarget{
			{ChromePolicies, "/Library/Managed Preferences/com.google.Chrome.plist", "/Library/Google/Chrome/NativeMessagingHosts"},
			{EdgePolicies, "/Library/Managed Preferences/com.microsoft.Edge.plist", "/Library/Microsoft/Edge/NativeMessagingHosts"},
		}, nil
	}
	return nil, fmt.Errorf("browser: %q uchun Unix siyosati yo'q", goos)
}

// booleanPolicies Windows'da DWORD 0/1, managed JSON/plist'da esa mantiqiy qiymat.
var booleanPolicies = map[string]bool{"BrowserGuestModeEnabled": true, "BrowserAddPersonEnabled": true, "NativeMessagingUserLevelHosts": true}

// UnixFiles goos uchun hamma boshqariladigan fayllar (kerak bo'lmaganlari Data nil bilan): siyosat fayli har brauzerga
// va (managed bo'lsa) native host manifesti.
func UnixFiles(goos string, p hub.BaselinePolicy, helperExe string) ([]UnixFile, error) {
	targets, err := unixTargets(goos)
	if err != nil {
		return nil, err
	}
	plan := Plan(p, "")
	manifest := HostManifest(helperExe, p.Extensions)
	var out []UnixFile
	for _, t := range targets {
		doc := map[string]any{}
		rules := map[string]bool{}
		for _, v := range plan {
			switch {
			case strings.HasPrefix(v.Key, t.policies+`\`): // ro'yxat kalitlari: Extension*, URLBlocklist, URLAllowlist
				name := v.Key[strings.LastIndex(v.Key, `\`)+1:]
				list, _ := doc[name].([]string)
				doc[name] = append(list, v.S)
			case v.Key == t.policies && booleanPolicies[v.Name]:
				doc[v.Name] = v.D != 0
			case v.Key == t.policies:
				doc[v.Name] = int(v.D)
			default:
				continue
			}
			rules[v.Rule] = true
		}
		f := UnixFile{Path: t.policyFile, Rules: []string{RuleDevTools, RuleIncognito, RuleManaged, RuleWebBlocked, RuleWebLesson}}
		if goos == "darwin" {
			f.Marker = plistMarker
		}
		if len(doc) > 0 {
			f.Rules = sortedKeys(rules)
			if goos == "darwin" {
				f.Data = renderPlist(doc)
			} else {
				f.Data = renderJSON(doc)
			}
		}
		host := UnixFile{Path: path.Join(t.hostDir, HostName+".json"), Rules: []string{RuleManaged}}
		if p.Browser.Managed {
			host.Data = manifest
		}
		out = append(out, f, host)
	}
	return out, nil
}

func sortedKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func renderJSON(doc map[string]any) []byte {
	b, _ := json.MarshalIndent(doc, "", "  ") // map kalitlari saralanadi: deterministik
	return append(b, '\n')
}

func renderPlist(doc map[string]any) []byte {
	var b bytes.Buffer
	b.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n<!-- " + plistMarker + " -->\n" +
		`<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">` + "\n" +
		`<plist version="1.0">` + "\n<dict>\n")
	keys := make([]string, 0, len(doc))
	for k := range doc {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	esc := func(s string) string {
		var e bytes.Buffer
		_ = xml.EscapeText(&e, []byte(s))
		return e.String()
	}
	for _, k := range keys {
		fmt.Fprintf(&b, "\t<key>%s</key>\n", esc(k))
		switch v := doc[k].(type) {
		case bool:
			fmt.Fprintf(&b, "\t<%t/>\n", v)
		case int:
			fmt.Fprintf(&b, "\t<integer>%d</integer>\n", v)
		case []string:
			b.WriteString("\t<array>\n")
			for _, s := range v {
				fmt.Fprintf(&b, "\t\t<string>%s</string>\n", esc(s))
			}
			b.WriteString("\t</array>\n")
		}
	}
	b.WriteString("</dict>\n</plist>\n")
	return b.Bytes()
}

// ApplyUnix fayllarni root ostida (haqiqiy tizimda root "") qo'llaydi: o'zgargan yoki drift qilgan fayl atomik
// yoziladi (0644, katalog 0755) va qaytib o'qib tekshiriladi; kerak bo'lmaganlar o'chiriladi. O'zgargan qoidalar
// qaytariladi (saralangan); har bir xato yig'iladi, shuning uchun bitta fayl qolganlarini to'xtatmaydi.
func ApplyUnix(root string, files []UnixFile) ([]string, error) {
	changed := map[string]bool{}
	var errs []error
	for _, f := range files {
		did, err := applyOne(filepath.Join(root, filepath.FromSlash(f.Path)), f)
		if err != nil {
			errs = append(errs, fmt.Errorf("%s: %w", f.Path, err))
		}
		if did {
			for _, r := range f.Rules {
				changed[r] = true
			}
		}
	}
	return sortedKeys(changed), errors.Join(errs...)
}

var errForeign = errors.New("fayl NetSchool'niki emas (MDM?), tegilmadi")

func applyOne(path string, f UnixFile) (bool, error) {
	cur, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) {
		return false, err
	}
	exists := err == nil
	if exists && f.Marker != "" && !bytes.Contains(cur, []byte(f.Marker)) {
		if f.Data == nil {
			return false, nil
		}
		return false, errForeign
	}
	if f.Data == nil {
		if !exists {
			return false, nil
		}
		return true, os.Remove(path)
	}
	if exists && bytes.Equal(cur, f.Data) {
		if fi, err := os.Stat(path); err == nil && fi.Mode().Perm() == 0o644 {
			return false, nil
		}
	}
	if err := mkdirAll(filepath.Dir(path)); err != nil {
		return false, err
	}
	tmp := path + ".new"
	if err := os.WriteFile(tmp, f.Data, 0o644); err != nil {
		os.Remove(tmp) // yarim yozilgan `.new` qolmasin: dconf locks/ ichidagi hamma faylni o'qiydi
		return false, err
	}
	if err := os.Chmod(tmp, 0o644); err != nil { // umask yozishda 0644'ni toraytirgan bo'lishi mumkin
		os.Remove(tmp)
		return false, err
	}
	if err := os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return false, err
	}
	back, err := os.ReadFile(path)
	if err != nil {
		return true, err
	}
	if !bytes.Equal(back, f.Data) {
		return true, errors.New("yozilgan fayl qaytib o'qilganda farq qildi")
	}
	return true, nil
}

// mkdirAll yetishmagan katalogni 0755 qiladi (umask brauzer o'qiy olmaydigan katalog yaratmasin).
func mkdirAll(dir string) error {
	if fi, err := os.Stat(dir); err == nil && fi.IsDir() {
		return nil
	}
	if err := mkdirAll(filepath.Dir(dir)); err != nil {
		return err
	}
	if err := os.Mkdir(dir, 0o755); err != nil && !os.IsExist(err) {
		return err
	}
	return os.Chmod(dir, 0o755)
}
