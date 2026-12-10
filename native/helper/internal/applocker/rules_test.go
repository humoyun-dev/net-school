package applocker

import (
	"encoding/xml"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// spikeRules — qoidalarning asl manbai (spike skriptlari shuni qo'llagan).
const spikeRules = "../../../../scripts/poc/applocker/rules.xml"

type xmlCond struct {
	Path      string `xml:"Path,attr"`
	Publisher string `xml:"PublisherName,attr"`
	Product   string `xml:"ProductName,attr"`
}

type xmlRule struct {
	XMLName    xml.Name
	ID         string    `xml:"Id,attr"`
	SID        string    `xml:"UserOrGroupSid,attr"`
	Paths      []xmlCond `xml:"Conditions>FilePathCondition"`
	Publishers []xmlCond `xml:"Conditions>FilePublisherCondition"`
}

type xmlCollection struct {
	Type  string    `xml:"Type,attr"`
	Mode  string    `xml:"EnforcementMode,attr"`
	Rules []xmlRule `xml:",any"`
}

func parseCollection(t *testing.T, s string) xmlCollection {
	t.Helper()
	var c xmlCollection
	if err := xml.Unmarshal([]byte(s), &c); err != nil {
		t.Fatalf("XML yaroqsiz: %v\n%s", err, s)
	}
	return c
}

// Paket ichidagi nusxa spike sinagan rules.xml bilan bir xil bo'lishi shart (GUID'lar "bizniki"ni taniydi).
func TestRulesMatchSpikeSource(t *testing.T) {
	want, err := os.ReadFile(spikeRules)
	if err != nil {
		t.Fatal(err)
	}
	if rulesXML != string(want) {
		t.Fatalf("internal/applocker/rules.xml %s dan farq qiladi: nusxani yangilang", spikeRules)
	}
}

func TestCollections(t *testing.T) {
	src, err := os.ReadFile(spikeRules)
	if err != nil {
		t.Fatal(err)
	}
	const (
		pubA = "CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US"
		pubB = `CN=A & B "Q" <x>`
	)
	appx := []Package{{pubA, "Microsoft.WindowsCalculator"}, {pubB, "Vendor.App"}, {pubA, "Microsoft.WindowsCalculator"},
		{"", "Bo'sh.Publisher"}, {pubA, ""}}
	got := Collections(appx, nil)

	types := map[string]string{"EXE": "Exe", "MSI": "Msi", "Script": "Script", "StoreApps": "Appx"}
	// Hammasiga ruxsat faqat SYSTEM'ga (eski administratorlar qoidasining GUID'i bilan); administratorlar ham bloklanadi.
	system := map[string]string{"EXE": "8803b77d-7f65-4ab8-a10f-b12d2ea3ca47", "Script": "22ba3cca-0115-4ac2-b352-89a11b33e70b",
		"MSI": "1c194f62-3c83-4044-a76c-7e7f95956262", "StoreApps": "26a8607d-ed9e-4a56-bf57-d2f4c8d75aa1"}
	if !slices.Equal(slices.Sorted(maps.Keys(got)), slices.Sorted(maps.Keys(types))) {
		t.Fatalf("kolleksiyalar: %v", slices.Sorted(maps.Keys(got)))
	}
	ids := map[string]bool{}
	for id, typ := range types {
		c := parseCollection(t, got[id])
		if c.Type != typ || c.Mode != "Enabled" {
			t.Fatalf("%s: Type=%q EnforcementMode=%q", id, c.Type, c.Mode)
		}
		// rules.xml'dagi kolleksiya (har istisno va GUID) o'zgarmasdan, baytma-bayt.
		start := strings.Index(string(src), `<RuleCollection Type="`+typ+`"`)
		body := string(src)[start:]
		body = body[:strings.Index(body, "</RuleCollection>")]
		if !strings.HasPrefix(got[id], body) || !strings.HasSuffix(got[id], "</RuleCollection>") {
			t.Fatalf("%s rules.xml'dagidek emas:\n%s", id, got[id])
		}
		var allowAll []string
		for _, r := range c.Rules {
			if ids[r.ID] {
				t.Fatalf("takror qoida Id: %s", r.ID)
			}
			ids[r.ID] = true
			if r.SID == "S-1-5-32-544" {
				t.Fatalf("%s: administratorlar qoidasi qolgan: %s", id, r.ID)
			}
			for _, p := range r.Paths {
				if p.Path == "*" {
					allowAll = append(allowAll, r.ID+"|"+r.SID)
				}
			}
			for _, p := range r.Publishers {
				if p.Publisher == "*" && p.Product == "*" {
					allowAll = append(allowAll, r.ID+"|"+r.SID)
				}
			}
		}
		if want := []string{system[id] + "|S-1-5-18"}; !slices.Equal(allowAll, want) {
			t.Fatalf("%s: hammasiga ruxsat qoidalari %v, want %v", id, allowAll, want)
		}
	}
	for _, exception := range []string{`%WINDIR%\Temp\*`, `%SYSTEM32%\com\dmp\*`, `%SYSTEM32%\FxsTmp\*`,
		`%SYSTEM32%\Tasks_Migrated\*`} {
		for _, id := range []string{"EXE", "Script"} {
			if !strings.Contains(got[id], `Path="`+exception+`"`) {
				t.Fatalf("%s: %s istisnosi yo'q", id, exception)
			}
		}
	}

	// Msi: Everyone uchun faqat Windows Installer keshi.
	var msi []string
	for _, r := range parseCollection(t, got["MSI"]).Rules {
		if r.SID == "S-1-1-0" {
			for _, p := range r.Paths {
				msi = append(msi, p.Path)
			}
		}
	}
	if !slices.Equal(msi, []string{`%WINDIR%\Installer\*`}) {
		t.Fatalf("Msi Everyone yo'llari: %v", msi)
	}

	// StoreApps: bo'sh va takror paketlarsiz, har paketga Everyone publisher+name qoidasi.
	var store []xmlCond
	for _, r := range parseCollection(t, got["StoreApps"]).Rules {
		if r.SID == "S-1-1-0" {
			store = append(store, r.Publishers...)
		}
	}
	// Publisher, keyin Name bo'yicha saralangan: "CN=A" < "CN=M".
	want := []xmlCond{{Publisher: pubB, Product: "Vendor.App"}, {Publisher: pubA, Product: "Microsoft.WindowsCalculator"}}
	if !slices.Equal(store, want) {
		t.Fatalf("StoreApps Everyone qoidalari: %+v", store)
	}
	if !strings.Contains(got["StoreApps"], `PublisherName="CN=A &amp; B &#34;Q&#34; &lt;x&gt;"`) {
		t.Fatalf("publisher XML-escape qilinmadi:\n%s", got["StoreApps"])
	}

	// Bir xil paketlar (boshqa tartibda) — bir xil XML: aks holda drift har safar qayta yozardi.
	reversed := slices.Clone(appx)
	slices.Reverse(reversed)
	if !maps.Equal(Collections(reversed, nil), got) {
		t.Fatal("Collections deterministik emas")
	}
}

func TestAllowedAppRules(t *testing.T) {
	const pub = `O=TELEGRAM FZ-LLC, L=DUBAI, C=AE`
	appx := []Package{{msPublisher, calculator}}
	allowed := []hub.AllowedApp{
		{Name: `Zoom "<&>"`, Publisher: `O=ZOOM, C=US "<&>"`, Product: `ZOOM <&>`},
		{Name: "Telegram", Publisher: pub, Product: "TELEGRAM DESKTOP"},
		{Name: "dup", Publisher: strings.ToLower(pub), Product: "Telegram Desktop"}, // registrsiz takror
		{Name: "bad", Publisher: pub, Product: "*"},                                 // butun nashriyot: rad
	}
	got := Collections(appx, allowed)
	base := Collections(appx, nil)

	ids := map[string]string{}
	for _, id := range []string{"EXE", "MSI"} {
		var pubs []xmlCond
		for _, r := range parseCollection(t, got[id]).Rules {
			if r.SID == "S-1-1-0" {
				pubs = append(pubs, r.Publishers...)
				if len(r.Publishers) > 0 {
					ids[id] = r.ID
				}
			}
		}
		want := []xmlCond{{Publisher: pub, Product: "TELEGRAM DESKTOP"}, {Publisher: `O=ZOOM, C=US "<&>"`, Product: `ZOOM <&>`}}
		if !slices.Equal(pubs, want) {
			t.Fatalf("%s: %+v", id, pubs)
		}
		// Statik qism o'zgarmaydi, qoidalar uning orqasidan qo'shiladi.
		if !strings.HasPrefix(got[id], strings.TrimSuffix(base[id], "</RuleCollection>")) {
			t.Fatalf("%s: rules.xml qismi o'zgargan", id)
		}
		if strings.Contains(got[id], "NetSchool allow: bad") {
			t.Fatalf("%s: product=* qabul qilindi", id)
		}
	}
	if ids["EXE"] == "" || ids["EXE"] == ids["MSI"] {
		t.Fatalf("Exe va Msi Id'lari farq qilishi kerak: %v", ids)
	}
	// Script va StoreApps ro'yxatdan ta'sirlanmaydi.
	for _, id := range []string{"Script", "StoreApps"} {
		if got[id] != base[id] {
			t.Fatalf("%s o'zgargan", id)
		}
	}
	// Deterministik: tartib va registrdan qat'i nazar bir xil XML.
	if !maps.Equal(Collections(appx, []hub.AllowedApp{allowed[1], allowed[0]}), Collections(appx, allowed[:2])) {
		t.Fatal("Collections deterministik emas")
	}
	// Ro'yxat boshqa bo'lsa — XML boshqa.
	if Collections(appx, allowed[:1])["EXE"] == got["EXE"] {
		t.Fatal("ro'yxat XML'ga ta'sir qilmadi")
	}
}
