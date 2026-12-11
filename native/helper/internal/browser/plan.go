// Package browser Chrome va Edge'ning HKLM korporativ siyosatlarini bazaviy siyosat (`browser` bo'limi) bo'yicha
// yozadi: NetSchool extension'ini majburiy o'rnatish, boshqa extension'larni taqiqlash, mehmon/yangi profil,
// incognito va devtools'ni o'chirish, native messaging host'ni ro'yxatdan o'tkazish (P2c, ADR 0015).
//
// Egalik: `ExtensionInstallForcelist`, `ExtensionInstallBlocklist`, `URLBlocklist` va `URLAllowlist` kalitlari
// to'liq Helper'niki (boshqa qiymatlar o'chiriladi); qolgan nomlar faqat ownedValues ro'yxatidagilar. Boshqa
// siyosatlarga tegilmaydi.
package browser

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

const (
	ChromePolicies  = `SOFTWARE\Policies\Google\Chrome`
	EdgePolicies    = `SOFTWARE\Policies\Microsoft\Edge`
	ChromeHosts     = `SOFTWARE\Google\Chrome\NativeMessagingHosts`
	EdgeHosts       = `SOFTWARE\Microsoft\Edge\NativeMessagingHosts`
	HostName        = "uz.netschool.web"
	ChromeUpdateURL = "https://clients2.google.com/service/update2/crx"
	EdgeUpdateURL   = "https://edge.microsoft.com/extensionwebstorebase/v1/crx"
)

// Qoida kalitlari (domain RuleKey bilan bir xil).
const (
	RuleManaged     = "browser.managed"
	RuleIncognito   = "browser.incognito"
	RuleDevTools    = "browser.devTools"
	RuleOnlyManaged = "browser.onlyManaged"
	RuleWebBlocked  = "web.blocked"
	RuleWebLesson   = "web.lesson"
)

type Kind int

const (
	String Kind = iota
	DWord
)

// Value HKLM ostidagi bitta qiymat; Name "" — kalitning default qiymati.
type Value struct {
	Key, Name string
	Kind      Kind
	S         string
	D         uint32
	Rule      string
}

func (v Value) data() any {
	if v.Kind == DWord {
		return v.D
	}
	return v.S
}

type ref struct{ key, name string }

// ownedLists — to'liq egalik qilinadigan ro'yxat kalitlari va begona qiymat o'chirilganda drift deb sanaladigan qoida.
var ownedLists = map[string]string{
	ChromePolicies + `\ExtensionInstallForcelist`: RuleManaged,
	EdgePolicies + `\ExtensionInstallForcelist`:   RuleManaged,
	ChromePolicies + `\ExtensionInstallBlocklist`: RuleManaged,
	EdgePolicies + `\ExtensionInstallBlocklist`:   RuleManaged,
	ChromePolicies + `\URLBlocklist`:              RuleWebBlocked,
	EdgePolicies + `\URLBlocklist`:                RuleWebBlocked,
	ChromePolicies + `\URLAllowlist`:              RuleWebLesson,
	EdgePolicies + `\URLAllowlist`:                RuleWebLesson,
}

// ownedValues — Helper yozadigan va kerak bo'lmaganda o'chiradigan alohida qiymatlar (qoida bilan).
var ownedValues = map[ref]string{
	{ChromePolicies, "BrowserGuestModeEnabled"}:       RuleManaged,
	{EdgePolicies, "BrowserGuestModeEnabled"}:         RuleManaged,
	{ChromePolicies, "BrowserAddPersonEnabled"}:       RuleManaged,
	{EdgePolicies, "BrowserAddPersonEnabled"}:         RuleManaged,
	{ChromePolicies, "NativeMessagingUserLevelHosts"}: RuleManaged,
	{EdgePolicies, "NativeMessagingUserLevelHosts"}:   RuleManaged,
	{ChromeHosts + `\` + HostName, ""}:                RuleManaged,
	{EdgeHosts + `\` + HostName, ""}:                  RuleManaged,
	{ChromePolicies, "IncognitoModeAvailability"}:     RuleIncognito,
	{EdgePolicies, "InPrivateModeAvailability"}:       RuleIncognito,
	{ChromePolicies, "DeveloperToolsAvailability"}:    RuleDevTools,
	{EdgePolicies, "DeveloperToolsAvailability"}:      RuleDevTools,
}

// chromeFilter normallashgan pattern'ni Chrome URL filtriga o'tkazadi: aniq host (`host`) Chrome'da `.host`
// (subdomen'siz), `*.host` (host va subdomenlar) esa Chrome'da oddiy `host`. Yo'l o'zgarishsiz.
func chromeFilter(pattern string) string {
	if rest, ok := strings.CutPrefix(pattern, "*."); ok {
		return rest
	}
	return "." + pattern
}

// allowBeatsBlock — lesson allow `a` baseline blok `b` ustidan Chrome'da yutadimi (u holda `a` tashlanadi: baseline
// blok doim ustun turishi shart). Chromium FilterTakesPrecedence: avval aniq host filtri (`.host`, bizda `host`)
// subdomen filtridan (`host`, bizda `*.host`) ustun; keyin uzunroq host; keyin uzunroq yo'l; to'liq tenglikda allowlist.
// Faqat filtrlar kesishganda (ikkala host to'plami va yo'l to'plami umumiy URL beradi) ustuvorlik ahamiyatli: yo'l
// Chrome'dagidek oddiy satr prefiksi (`ad` — `admin`ning prefiksi), bo'sh yo'l — hamma yo'llar.
func allowBeatsBlock(b, a string) bool {
	split := func(p string) (sub bool, host, path string) {
		p, sub = strings.CutPrefix(p, "*.")
		host, path, _ = strings.Cut(p, "/")
		return sub, host, path
	}
	bSub, bh, bp := split(b)
	aSub, ah, ap := split(a)
	under := func(x, y string) bool { return strings.HasSuffix(x, "."+y) }
	var hostOverlap bool
	switch {
	case !bSub && !aSub:
		hostOverlap = bh == ah
	case !bSub: // B aniq, A subdomen
		hostOverlap = bh == ah || under(bh, ah)
	case !aSub: // B subdomen, A aniq
		hostOverlap = bh == ah || under(ah, bh)
	default:
		hostOverlap = bh == ah || under(bh, ah) || under(ah, bh)
	}
	if !hostOverlap || !(strings.HasPrefix(ap, bp) || strings.HasPrefix(bp, ap)) {
		return false
	}
	blockWins := !bSub && aSub ||
		bSub == aSub && (len(bh) > len(ah) || len(bh) == len(ah) && len(bp) > len(ap))
	return !blockWins
}

// webLists Chrome ro'yxatlarini quradi (dizayn §3): bloklar = bazaviy (+ blocklist dars), allowlist darsida `*` +
// bazaviy bloklar va allowOnly. Chrome'da bazaviy blokdan ustun keladigan allow yozuvi tashlanadi (allowBeatsBlock):
// bazaviy bloklangan sayt bloklangan qolishi shart.
func webLists(p hub.BaselinePolicy) (block, allow []Value) {
	seen := map[string]bool{}
	add := func(list *[]Value, name, filter, rule string) {
		if !seen[name+filter] {
			seen[name+filter] = true
			*list = append(*list, Value{Name: name, S: filter, Rule: rule})
		}
	}
	var mode string
	if p.Lesson != nil {
		mode = p.Lesson.Mode
	}
	if mode == "allowlist" {
		add(&block, "b", "*", RuleWebLesson)
	}
	for _, b := range p.Web.Blocked {
		add(&block, "b", chromeFilter(b), RuleWebBlocked)
	}
	if mode == "blocklist" {
		for _, b := range p.Lesson.Patterns {
			add(&block, "b", chromeFilter(b), RuleWebLesson)
		}
	}
	if mode == "allowlist" {
	next:
		for _, a := range p.Lesson.Patterns {
			for _, b := range p.Web.Blocked {
				if allowBeatsBlock(b, a) {
					continue next
				}
			}
			add(&allow, "a", chromeFilter(a), RuleWebLesson)
		}
	}
	return block, allow
}

// Plan siyosatdan kerakli qiymatlar ro'yxati (sof). managed=false bo'lsa extension siyosatlari yo'q, incognito va
// devtools esa alohida qoidalar sifatida qoladi.
func Plan(p hub.BaselinePolicy, hostManifest string) []Value {
	var out []Value
	if p.Browser.Managed {
		for _, b := range []struct{ policies, hosts, id, url string }{
			{ChromePolicies, ChromeHosts, p.Extensions.Chrome, ChromeUpdateURL},
			{EdgePolicies, EdgeHosts, p.Extensions.Edge, EdgeUpdateURL},
		} {
			if b.id != "" {
				out = append(out, Value{Key: b.policies + `\ExtensionInstallForcelist`, Name: "1", S: b.id + ";" + b.url, Rule: RuleManaged})
			}
			out = append(out,
				Value{Key: b.policies + `\ExtensionInstallBlocklist`, Name: "1", S: "*", Rule: RuleManaged},
				Value{Key: b.policies, Name: "BrowserGuestModeEnabled", Kind: DWord, D: 0, Rule: RuleManaged},
				Value{Key: b.policies, Name: "BrowserAddPersonEnabled", Kind: DWord, D: 0, Rule: RuleManaged},
				Value{Key: b.policies, Name: "NativeMessagingUserLevelHosts", Kind: DWord, D: 0, Rule: RuleManaged},
				Value{Key: b.hosts + `\` + HostName, Name: "", S: hostManifest, Rule: RuleManaged},
			)
		}
	}
	block, allow := webLists(p)
	for _, b := range []string{ChromePolicies, EdgePolicies} {
		for _, l := range []struct {
			list []Value
			key  string
		}{{block, `\URLBlocklist`}, {allow, `\URLAllowlist`}} {
			for i, v := range l.list {
				v.Key, v.Name = b+l.key, strconv.Itoa(i+1)
				out = append(out, v)
			}
		}
	}
	if p.Browser.Incognito == "disabled" {
		out = append(out,
			Value{Key: ChromePolicies, Name: "IncognitoModeAvailability", Kind: DWord, D: 1, Rule: RuleIncognito},
			Value{Key: EdgePolicies, Name: "InPrivateModeAvailability", Kind: DWord, D: 1, Rule: RuleIncognito},
		)
	}
	if p.Browser.DevTools == "disabled" {
		out = append(out,
			Value{Key: ChromePolicies, Name: "DeveloperToolsAvailability", Kind: DWord, D: 2, Rule: RuleDevTools},
			Value{Key: EdgePolicies, Name: "DeveloperToolsAvailability", Kind: DWord, D: 2, Rule: RuleDevTools},
		)
	}
	return out
}

// MissingExtensions managed bo'lsa ham do'kon ID'si yo'q brauzerlar (receipt: `extension_unpublished`).
func MissingExtensions(p hub.BaselinePolicy) []string {
	var out []string
	if !p.Browser.Managed {
		return nil
	}
	if p.Extensions.Chrome == "" {
		out = append(out, "chrome")
	}
	if p.Extensions.Edge == "" {
		out = append(out, "edge")
	}
	return out
}

// HostManifest native messaging host manifest'i (deterministik JSON). Faqat ID'si bor brauzerlar ruxsat oladi.
func HostManifest(helperExe string, ids hub.ExtensionIDs) []byte {
	origins := []string{}
	for _, id := range []string{ids.Chrome, ids.Edge} {
		if id != "" {
			origins = append(origins, "chrome-extension://"+id+"/")
		}
	}
	sort.Strings(origins)
	m := struct {
		Name           string   `json:"name"`
		Description    string   `json:"description"`
		Path           string   `json:"path"`
		Type           string   `json:"type"`
		AllowedOrigins []string `json:"allowed_origins"`
	}{HostName, "NetSchool web policy host", helperExe, "stdio", origins}
	out, _ := json.Marshal(m)
	return out
}

// Registry HKLM (64-bit ko'rinish) ustida minimal amallar; Windows'da registry_windows.go, testda soxta.
type Registry interface {
	Read(key, name string) (any, bool, error)
	Write(key, name string, v any) error
	Delete(key, name string) error
	Names(key string) ([]string, error)
}

// Apply rejani qo'llaydi va o'zgargan qoidalarni qaytaradi (saralangan). Egalik qilinmagan qiymatlarga tegmaydi.
func Apply(reg Registry, plan []Value) ([]string, error) {
	changed := map[string]bool{}
	want := map[ref]Value{}
	for _, v := range plan {
		want[ref{v.Key, v.Name}] = v
	}
	for key, rule := range ownedLists {
		names, err := reg.Names(key)
		if err != nil {
			return nil, err
		}
		for _, n := range names {
			if _, ok := want[ref{key, n}]; !ok {
				if err := reg.Delete(key, n); err != nil {
					return nil, err
				}
				changed[rule] = true
			}
		}
	}
	for r, rule := range ownedValues {
		if _, ok := want[r]; ok {
			continue
		}
		if _, exists, err := reg.Read(r.key, r.name); err != nil {
			return nil, err
		} else if exists {
			if err := reg.Delete(r.key, r.name); err != nil {
				return nil, err
			}
			changed[rule] = true
		}
	}
	for _, v := range plan {
		cur, exists, err := reg.Read(v.Key, v.Name)
		if err != nil {
			return nil, err
		}
		if exists && cur == v.data() {
			continue
		}
		if err := reg.Write(v.Key, v.Name, v.data()); err != nil {
			return nil, err
		}
		changed[v.Rule] = true
	}
	// URL ro'yxatlari qaytib o'qiladi: receipt `applied` faqat yozilgan qiymat haqiqatan turganda.
	for _, v := range plan {
		if v.Rule != RuleWebBlocked && v.Rule != RuleWebLesson {
			continue
		}
		if cur, exists, err := reg.Read(v.Key, v.Name); err != nil {
			return nil, err
		} else if !exists || cur != v.data() {
			return nil, fmt.Errorf("browser: %s\\%s qaytib o'qilganda farq qildi", v.Key, v.Name)
		}
	}
	out := make([]string, 0, len(changed))
	for r := range changed {
		out = append(out, r)
	}
	sort.Strings(out)
	return out, nil
}
