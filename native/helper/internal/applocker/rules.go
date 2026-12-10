// Package applocker `os.blockAppInstall` qoidasini MDM bridge WMI (`root\cimv2\mdm\dmmap`, AppLocker CSP) orqali
// qo'llaydi: standart foydalanuvchi faqat `%WINDIR%` va `%ProgramFiles%`dagi dastur, skript va MSI'ni hamda oldindan
// o'rnatilgan paketli ilovalarni ishga tushiradi, administratorlar ham (2026-12-10 dan), hammasini faqat SYSTEM.
// Bitta usul Pro va Home'da (spike: Home'da AppLocker cmdlet'lari yo'q). Toza mantiq; Windows ishi System porti
// orqali (system_windows.go).
package applocker

import (
	"cmp"
	"crypto/sha1"
	_ "embed"
	"encoding/xml"
	"fmt"
	"html"
	"io"
	"slices"
	"strconv"
	"strings"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// rulesXML — scripts/poc/applocker/rules.xml nusxasi (go:embed paketdan tashqariga chiqolmaydi); farq qilsa test
// yiqiladi. GUID'lari qat'iy: "bizniki"ni shular bilan taniymiz.
//
//go:embed rules.xml
var rulesXML string

const (
	closeTag  = "</RuleCollection>"
	storeApps = "StoreApps"
)

// collections — qo'llanadigan to'rt kolleksiya: rules.xml'dagi Type, CSP'dagi InstanceID va CIM klassi. DLL ataylab
// yo'q. Paketli ilovalar rules.xml'da `Appx`, CSP'da `StoreApps`; XML ichida `Type="Appx"` qoladi.
var collections = []struct{ typ, instanceID, class string }{
	{"Exe", "EXE", "MDM_AppLocker_ApplicationLaunchRestrictions01_EXE03"},
	{"Msi", "MSI", "MDM_AppLocker_MSI03"},
	{"Script", "Script", "MDM_AppLocker_Script03"},
	{"Appx", storeApps, "MDM_AppLocker_ApplicationLaunchRestrictions01_StoreApps03"},
}

// class InstanceID'ning CIM klassi ("" — bizning kolleksiya emas).
func class(instanceID string) string {
	for _, c := range collections {
		if c.instanceID == instanceID {
			return c.class
		}
	}
	return ""
}

// Package o'rnatilgan paketli ilova (`Get-AppxPackage -AllUsers`).
type Package struct{ Publisher, Name string }

// Collections InstanceID → RuleCollection XML (HTML-encode'dan oldin). `StoreApps`ga har paket uchun Everyone
// publisher+name qoidasi qo'shiladi (versiya `*`, apply.ps1 mantig'i). Qoida Id'si paketdan yasaladi: bir xil paketlar
// — bir xil XML, aks holda drift tekshiruvi har safar qayta yozardi. `Exe` va `Msi`ga har ruxsat etilgan dastur
// (allowed) uchun Everyone publisher+product qoidasi qo'shiladi; Script'ga yo'q.
func Collections(appx []Package, allowed []hub.AllowedApp) map[string]string {
	out := map[string]string{}
	for _, c := range collections {
		start := strings.Index(rulesXML, `<RuleCollection Type="`+c.typ+`"`)
		body := rulesXML[start:]
		body = body[:strings.Index(body, closeTag)]
		if c.instanceID == storeApps {
			body += packageRules(appx)
		}
		if c.typ == "Exe" || c.typ == "Msi" {
			body += allowedRules(c.typ, allowed)
		}
		out[c.instanceID] = body + closeTag
	}
	return out
}

// usable Publisher yoki Name bo'sh paketlarni tashlaydi, saralaydi va takrorlarni olib tashlaydi.
func usable(appx []Package) []Package {
	out := slices.DeleteFunc(slices.Clone(appx), func(p Package) bool { return p.Publisher == "" || p.Name == "" })
	slices.SortFunc(out, func(a, b Package) int {
		return cmp.Or(strings.Compare(a.Publisher, b.Publisher), strings.Compare(a.Name, b.Name))
	})
	return slices.Compact(out)
}

func packageRules(appx []Package) string {
	var b strings.Builder
	for _, p := range usable(appx) {
		id := sha1.Sum([]byte(p.Publisher + "\x00" + p.Name))
		id[6], id[8] = id[6]&0x0f|0x50, id[8]&0x3f|0x80 // UUID v5 ko'rinishi
		fmt.Fprintf(&b, `<FilePublisherRule Id="%x-%x-%x-%x-%x" Name="NetSchool: %s" Description="" `+
			`UserOrGroupSid="S-1-1-0" Action="Allow"><Conditions><FilePublisherCondition PublisherName="%s" `+
			`ProductName="%s" BinaryName="*"><BinaryVersionRange LowSection="*" HighSection="*" />`+
			`</FilePublisherCondition></Conditions></FilePublisherRule>`,
			id[0:4], id[4:6], id[6:8], id[8:10], id[10:16], attr(p.Name), attr(p.Publisher), attr(p.Name))
	}
	return b.String()
}

// allowedRules ruxsat etilgan dasturlar: imzo (publisher) + mahsulot, BinaryName="*" (yo'l qoidasi emas: foydalanuvchi
// yoza oladigan papkaga yo'l ruxsati o'quvchiga istalgan exe'ni ishga tushirish yo'lini ochardi). AppLocker
// nomlarni registrsiz solishtiradi: Id va tartib ham shunday. Id'ning prefiksi paketlarnikidan boshqa, kolleksiya
// ham kiradi: Exe va Msi Id'lari farq qiladi.
func allowedRules(collection string, allowed []hub.AllowedApp) string {
	type key struct{ publisher, product string }
	seen := map[key]bool{}
	list := slices.DeleteFunc(slices.Clone(allowed), func(a hub.AllowedApp) bool {
		k := key{strings.ToUpper(a.Publisher), strings.ToUpper(a.Product)}
		dup := a.Publisher == "" || a.Product == "" || a.Product == "*" || seen[k]
		seen[k] = true
		return dup
	})
	slices.SortStableFunc(list, func(a, b hub.AllowedApp) int {
		return cmp.Or(strings.Compare(strings.ToUpper(a.Publisher), strings.ToUpper(b.Publisher)),
			strings.Compare(strings.ToUpper(a.Product), strings.ToUpper(b.Product)))
	})
	var b strings.Builder
	for _, a := range list {
		id := sha1.Sum([]byte("allow\x00" + collection + "\x00" + strings.ToUpper(a.Publisher) + "\x00" + strings.ToUpper(a.Product)))
		id[6], id[8] = id[6]&0x0f|0x50, id[8]&0x3f|0x80
		name := a.Name
		if name == "" {
			name = a.Product
		}
		fmt.Fprintf(&b, `<FilePublisherRule Id="%x-%x-%x-%x-%x" Name="NetSchool allow: %s" Description="" `+
			`UserOrGroupSid="S-1-1-0" Action="Allow"><Conditions><FilePublisherCondition PublisherName="%s" `+
			`ProductName="%s" BinaryName="*"><BinaryVersionRange LowSection="*" HighSection="*" />`+
			`</FilePublisherCondition></Conditions></FilePublisherRule>`,
			id[0:4], id[4:6], id[6:8], id[8:10], id[10:16], attr(name), attr(a.Publisher), attr(a.Product))
	}
	return b.String()
}

func attr(s string) string {
	var b strings.Builder
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

// encode `Policy` xususiyati qiymati: spike'dagi `[System.Net.WebUtility]::HtmlEncode` kabi.
func encode(policy string) string { return html.EscapeString(policy) }

// canonical bridge qaytargan va biz yozgan Policy'ni solishtirish uchun: encode qilingan yoki qilinmagan,
// bo'shliqlari, atributlar tartibi va entity yozilishidan qat'i nazar bir xil XML — bir xil satr. Bridge'ning qaytarish
// shakli sinalmagan.
func canonical(policy string) (string, error) {
	if strings.HasPrefix(strings.TrimSpace(policy), "&lt;") {
		policy = html.UnescapeString(policy)
	}
	d := xml.NewDecoder(strings.NewReader(policy))
	var b strings.Builder
	for {
		tok, err := d.Token()
		if err == io.EOF {
			return b.String(), nil
		}
		if err != nil {
			return "", err
		}
		switch t := tok.(type) {
		case xml.StartElement:
			attrs := make([]string, len(t.Attr))
			for i, a := range t.Attr {
				attrs[i] = a.Name.Local + "=" + strconv.Quote(a.Value)
			}
			slices.Sort(attrs)
			fmt.Fprintf(&b, "<%s %s>", t.Name.Local, strings.Join(attrs, " "))
		case xml.EndElement:
			fmt.Fprintf(&b, "</%s>", t.Name.Local)
		case xml.CharData:
			if s := strings.TrimSpace(string(t)); s != "" {
				b.WriteString(strconv.Quote(s))
			}
		}
	}
}
