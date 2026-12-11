package browser

import (
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

const (
	chromeID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	edgeID   = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	manifest = `C:\ProgramData\NetSchool\browser\uz.netschool.web.json`
)

func policy(managed bool, incognito, devtools string, chrome, edge string) hub.BaselinePolicy {
	return hub.BaselinePolicy{
		Browser:    hub.BrowserRules{Managed: managed, Incognito: incognito, DevTools: devtools},
		Extensions: hub.ExtensionIDs{Chrome: chrome, Edge: edge},
	}
}

func find(plan []Value, key, name string) (Value, bool) {
	for _, v := range plan {
		if v.Key == key && v.Name == name {
			return v, true
		}
	}
	return Value{}, false
}

func TestPlanManagedChromeAndEdge(t *testing.T) {
	plan := Plan(policy(true, "disabled", "disabled", chromeID, edgeID), manifest)
	want := []struct {
		key, name, s string
		d            uint32
		kind         Kind
		rule         string
	}{
		{ChromePolicies + `\ExtensionInstallForcelist`, "1", chromeID + ";" + ChromeUpdateURL, 0, String, RuleManaged},
		{EdgePolicies + `\ExtensionInstallForcelist`, "1", edgeID + ";" + EdgeUpdateURL, 0, String, RuleManaged},
		{ChromePolicies + `\ExtensionInstallBlocklist`, "1", "*", 0, String, RuleManaged},
		{EdgePolicies + `\ExtensionInstallBlocklist`, "1", "*", 0, String, RuleManaged},
		{ChromePolicies, "BrowserGuestModeEnabled", "", 0, DWord, RuleManaged},
		{EdgePolicies, "BrowserAddPersonEnabled", "", 0, DWord, RuleManaged},
		{ChromePolicies, "NativeMessagingUserLevelHosts", "", 0, DWord, RuleManaged},
		{ChromeHosts + `\` + HostName, "", manifest, 0, String, RuleManaged},
		{EdgeHosts + `\` + HostName, "", manifest, 0, String, RuleManaged},
		{ChromePolicies, "IncognitoModeAvailability", "", 1, DWord, RuleIncognito},
		{EdgePolicies, "InPrivateModeAvailability", "", 1, DWord, RuleIncognito},
		{ChromePolicies, "DeveloperToolsAvailability", "", 2, DWord, RuleDevTools},
		{EdgePolicies, "DeveloperToolsAvailability", "", 2, DWord, RuleDevTools},
	}
	for _, w := range want {
		got, ok := find(plan, w.key, w.name)
		if !ok {
			t.Fatalf("rejada yo'q: %s\\%s", w.key, w.name)
		}
		if got.Kind != w.kind || got.S != w.s || got.D != w.d || got.Rule != w.rule {
			t.Fatalf("%s\\%s = %+v", w.key, w.name, got)
		}
	}
}

func TestPlanUnmanagedIsEmpty(t *testing.T) {
	if plan := Plan(policy(false, "disabled", "disabled", chromeID, edgeID), manifest); len(plan) != 2+2 {
		// managed=false: faqat incognito va devtools (ikki brauzer), extension siyosatlari yo'q.
		t.Fatalf("plan = %+v", plan)
	}
	if plan := Plan(policy(false, "allowed", "allowed", "", ""), manifest); len(plan) != 0 {
		t.Fatalf("plan = %+v", plan)
	}
}

func TestPlanWithoutIDsSkipsForcelist(t *testing.T) {
	plan := Plan(policy(true, "allowed", "allowed", "", edgeID), manifest)
	if _, ok := find(plan, ChromePolicies+`\ExtensionInstallForcelist`, "1"); ok {
		t.Fatal("ID'siz Chrome forcelist'ga yozildi")
	}
	if _, ok := find(plan, EdgePolicies+`\ExtensionInstallForcelist`, "1"); !ok {
		t.Fatal("Edge forcelist yo'q")
	}
	if missing := MissingExtensions(policy(true, "allowed", "allowed", "", edgeID)); len(missing) != 1 || missing[0] != "chrome" {
		t.Fatalf("missing = %v", missing)
	}
}

func TestHostManifestDeterministic(t *testing.T) {
	exe := `C:\Program Files\NetSchool\helper\netschool-helper.exe`
	a := string(HostManifest(exe, hub.ExtensionIDs{Chrome: chromeID}))
	b := string(HostManifest(exe, hub.ExtensionIDs{Chrome: chromeID}))
	if a != b {
		t.Fatal("manifest deterministik emas")
	}
	for _, part := range []string{`"name":"uz.netschool.web"`, `"type":"stdio"`, `"chrome-extension://` + chromeID + `/"`, `netschool-helper.exe`} {
		if !strings.Contains(a, part) {
			t.Fatalf("manifest'da %s yo'q: %s", part, a)
		}
	}
	if strings.Contains(a, "chrome-extension:///") {
		t.Fatalf("ID'siz brauzer allowed_origins'da: %s", a)
	}
}

func TestURLPatternToChromeFilter(t *testing.T) {
	for in, want := range map[string]string{
		"youtube.com":       ".youtube.com",
		"*.youtube.com":     "youtube.com",
		"example.com/a/b":   ".example.com/a/b",
		"*.example.com/a/b": "example.com/a/b",
	} {
		if got := chromeFilter(in); got != want {
			t.Fatalf("chromeFilter(%q) = %q, want %q", in, got, want)
		}
	}
}

func listOf(plan []Value, key string) []string {
	var out []string
	for i := 1; ; i++ {
		v, ok := find(plan, key, strconv.Itoa(i))
		if !ok {
			return out
		}
		out = append(out, v.S)
	}
}

func TestPlanBlocklistFromBaseline(t *testing.T) {
	p := policy(false, "allowed", "allowed", "", "")
	p.Web.Blocked = []string{"bad.com", "*.tiktok.com/x"}
	plan := Plan(p, "")
	for _, pol := range []string{ChromePolicies, EdgePolicies} {
		if got := listOf(plan, pol+`\URLBlocklist`); !slices.Equal(got, []string{".bad.com", "tiktok.com/x"}) {
			t.Fatalf("%s blocklist = %v", pol, got)
		}
		if got := listOf(plan, pol+`\URLAllowlist`); got != nil {
			t.Fatalf("%s allowlist = %v", pol, got)
		}
	}
	v, _ := find(plan, ChromePolicies+`\URLBlocklist`, "1")
	if v.Rule != RuleWebBlocked {
		t.Fatalf("rule = %s", v.Rule)
	}
	// Dars blocklist'i bazaviyga qo'shiladi, takror (Chrome shaklida ham) tushmaydi.
	p.Lesson = &hub.LessonPolicy{Mode: "blocklist", Patterns: []string{"bad.com", "games.io", "*.tiktok.com/x"}}
	plan = Plan(p, "")
	if got := listOf(plan, ChromePolicies+`\URLBlocklist`); !slices.Equal(got, []string{".bad.com", "tiktok.com/x", ".games.io"}) {
		t.Fatalf("blocklist = %v", got)
	}
	if v, _ := find(plan, ChromePolicies+`\URLBlocklist`, "3"); v.Rule != RuleWebLesson {
		t.Fatalf("lesson rule = %s", v.Rule)
	}
	// Dars `off` yoki bazaviy bo'sh — hech narsa yozilmaydi.
	p.Lesson = &hub.LessonPolicy{Mode: "off", Patterns: []string{"x.com"}}
	p.Web.Blocked = nil
	if plan = Plan(p, ""); len(plan) != 0 {
		t.Fatalf("plan = %+v", plan)
	}
}

func TestPlanAllowOnlyBlocksEverythingElse(t *testing.T) {
	p := policy(false, "allowed", "allowed", "", "")
	p.Web.Blocked = []string{"*.bad.com", "private.edu.uz/admin"}
	p.Lesson = &hub.LessonPolicy{Mode: "allowlist", Patterns: []string{
		"*.edu.uz", "*.good.com", "other.com",
		"www.bad.com", "*.x.bad.com/y", "private.edu.uz/admin/sub", "private.edu.uz/admin", "bad.com",
	}}
	plan := Plan(p, "")
	for _, pol := range []string{ChromePolicies, EdgePolicies} {
		if got := listOf(plan, pol+`\URLBlocklist`); !slices.Equal(got, []string{"*", "bad.com", ".private.edu.uz/admin"}) {
			t.Fatalf("%s blocklist = %v", pol, got)
		}
		if got := listOf(plan, pol+`\URLAllowlist`); !slices.Equal(got, []string{"edu.uz", "good.com", ".other.com"}) {
			t.Fatalf("%s allowlist = %v", pol, got)
		}
	}
	rule := func(key, name string) string { v, _ := find(plan, key, name); return v.Rule }
	if rule(ChromePolicies+`\URLBlocklist`, "1") != RuleWebLesson || rule(ChromePolicies+`\URLBlocklist`, "2") != RuleWebBlocked ||
		rule(ChromePolicies+`\URLAllowlist`, "1") != RuleWebLesson {
		t.Fatal("qoida kalitlari noto'g'ri")
	}
	// Bo'sh allowlist — hamma narsa bloklanadi.
	p.Lesson.Patterns = nil
	plan = Plan(p, "")
	if got := listOf(plan, ChromePolicies+`\URLBlocklist`); got[0] != "*" || len(listOf(plan, ChromePolicies+`\URLAllowlist`)) != 0 {
		t.Fatalf("bo'sh allowlist: %v", got)
	}
}
