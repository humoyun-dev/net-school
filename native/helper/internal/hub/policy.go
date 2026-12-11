package hub

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// P2c: bazaviy siyosat (helperPolicySchema) va receipt (policyReceiptSchema, faqat `baseline` qatlami).
const (
	policyPath  = "/api/v1/device/helper/policy"
	receiptPath = "/api/v1/device/helper/policy/receipt"
)

// Revision tashkilot va site bazaviy versiyalari (0 — yo'q); ikkalasi monoton.
type Revision struct {
	Org  int `json:"org"`
	Site int `json:"site"`
}

// BrowserRules — `browser` bo'limi (effective, standartlar bilan to'ldirilgan).
type BrowserRules struct {
	Managed   bool   `json:"managed"`
	Incognito string `json:"incognito"`
	DevTools  string `json:"devTools"`
}

// AllowedApp dastur taqiqidan istisno: imzo (publisher) + mahsulot bo'yicha AppLocker qoidasi. Name faqat panel uchun.
type AllowedApp struct {
	Name      string `json:"name"`
	Publisher string `json:"publisher"`
	Product   string `json:"product"`
}

// maxAllowedApps contracts MAX_ALLOWED_APPS bilan bir xil.
const maxAllowedApps = 50

// ValidAllowedApp contracts allowedAppSchema bilan bir xil qoidalar (hub kesgan matn): nom 1-80, publisher 3-400 va
// "O=" bilan, product 1-200, boshqaruv belgilari yo'q, publisher va product'da "*" yo'q ("ZOOM*" ham butun nashriyotga
// ruxsat bo'lardi). Uzunlik runa bilan sanaladi: contract (UTF-16) rad etmagan narsani rad etmaydi.
func ValidAllowedApp(a AllowedApp) bool {
	n := func(s string) int { return utf8.RuneCountInString(s) }
	plain := func(s string) bool { return !strings.ContainsFunc(s, unicode.IsControl) }
	return a.Name == strings.TrimSpace(a.Name) && n(a.Name) >= 1 && n(a.Name) <= 80 && plain(a.Name) &&
		a.Publisher == strings.TrimSpace(a.Publisher) && n(a.Publisher) >= 3 && n(a.Publisher) <= 400 &&
		strings.HasPrefix(a.Publisher, "O=") && plain(a.Publisher) && !strings.Contains(a.Publisher, "*") &&
		a.Product == strings.TrimSpace(a.Product) && n(a.Product) >= 1 && n(a.Product) <= 200 &&
		plain(a.Product) && !strings.Contains(a.Product, "*")
}

// validAllowedApps yaroqsiz yozuvlarni (va 50 dan ortig'ini) tashlaydi: bitta yomon yozuv butun siyosatni
// olib tashlamasin. dropped — tashlanganlar soni.
func validAllowedApps(in []AllowedApp) (out []AllowedApp, dropped int) {
	for _, a := range in {
		if len(out) < maxAllowedApps && ValidAllowedApp(a) {
			out = append(out, a)
		}
	}
	return out, len(in) - len(out)
}

// OSRules — `os` bo'limi (P2h: `osrules.Engine` qo'llaydi). AllowedApps faqat BlockAppInstall yoqilganda ta'sir qiladi.
type OSRules struct {
	StandardUser    bool         `json:"standardUser"`
	BlockAppInstall bool         `json:"blockAppInstall"`
	LockWallpaper   bool         `json:"lockWallpaper"`
	AllowedApps     []AllowedApp `json:"allowedApps"`
}

// ExtensionIDs do'kon ID'lari; bo'sh satr — hali chiqarilmagan.
type ExtensionIDs struct {
	Chrome string
	Edge   string
}

// Suspension dastur taqiqini vaqtincha olib turish lease'i (dizayn §5.5): helper qolgan vaqtni monoton taymer
// bilan sanaydi.
type Suspension struct {
	ID               string `json:"id"`
	RemainingSeconds int    `json:"remainingSeconds"`
}

// maxSuspensionSeconds istisno ko'pi bilan 12 soat.
const maxSuspensionSeconds = 12 * 60 * 60

// WebRules — bazaviy `web` bo'limi: doim bloklanadigan saytlar (hub normallashtirgan `host[/yo'l]` yoki `*.host[/yo'l]`).
type WebRules struct {
	Blocked []string `json:"blocked"`
}

// LessonRevision lock-state'dagi dars ishorasi va lesson receipt'ining kaliti.
type LessonRevision struct {
	LessonID string `json:"lessonId"`
	Version  int    `json:"version"`
}

// LessonPolicy faol dars qatlami (dizayn §3): Mode `blocklist` bazaviyga qo'shadi, `allowlist` qolganini yopadi.
// LeaseSeconds — hub qayta tasdiqlamasa dars qoidalari shuncha vaqtdan keyin olib tashlanadi.
type LessonPolicy struct {
	LessonID     string
	Version      int
	Hash         string
	Mode         string
	Patterns     []string
	LeaseSeconds int
}

// BaselinePolicy Helper'ga kerakli qism: brauzer, OS va veb ro'yxatlari (Chrome/Edge URL siyosati).
type BaselinePolicy struct {
	Revision   Revision
	Hash       string
	Web        WebRules
	Browser    BrowserRules
	OS         OSRules
	Extensions ExtensionIDs
	// Lesson faol dars qatlami; nil — dars yo'q. Keshdan o'qilganda ham to'ldiriladi: restartdan keyin uni tiklamaslik
	// agentning ishi (lease hub bilan tasdiqlanadi).
	Lesson *LessonPolicy
	// LessonDropped dars yaroqsiz bo'lgani uchun tashlandi (bazaviy siyosat saqlanadi; chaqiruvchi bir marta logga yozadi).
	LessonDropped bool
	// Suspension nil — istisno yo'q.
	Suspension *Suspension
	// DroppedApps yaroqsiz bo'lgani uchun tashlangan ruxsat etilgan dasturlar soni (chaqiruvchi bir marta logga yozadi).
	DroppedApps int
}

// Rule natijalari.
const (
	RuleApplied     = "applied"
	RuleFailed      = "failed"
	RuleUnsupported = "unsupported"
	// RulePending ichki holat (receiptga chiqmaydi): qoida natijasi hali tekshirilmoqda. Hub'ga `failed` yuborilmaydi.
	RulePending = "pending"
)

type RuleResult struct {
	State string `json:"state"`
	Code  string `json:"code,omitempty"`
}

// Receipt bazaviy qatlam natijasi; Lesson nil emas bo'lsa dars qatlami natijasi (Hash — dars hash'i, Revision va
// Repaired ishlatilmaydi). Repaired — shu tekshiruvda drift topilib qayta qo'llangan qoidalar.
type Receipt struct {
	Lesson   *LessonRevision
	Revision Revision
	Hash     string
	Rules    map[string]RuleResult
	Repaired []string
}

var (
	extensionID = regexp.MustCompile(`^[a-p]{32}$`)
	contentHash = regexp.MustCompile(`^[0-9a-f]{64}$`)
)

type wirePolicy struct {
	Baseline struct {
		Revision Revision `json:"revision"`
		Hash     string   `json:"hash"`
		Document struct {
			Web     WebRules     `json:"web"`
			Browser BrowserRules `json:"browser"`
			OS      OSRules      `json:"os"`
		} `json:"document"`
	} `json:"baseline"`
	Extensions struct {
		Chrome *string `json:"chrome"`
		Edge   *string `json:"edge"`
	} `json:"extensions"`
	Suspension *Suspension `json:"appBlockSuspension"`
	// Lesson xom ushlanadi: yaroqsiz dars butun siyosatni emas, faqat o'zini tashlaydi. Eski hubda yo'q.
	Lesson json.RawMessage `json:"lesson"`
}

type wireLesson struct {
	LessonID string `json:"lessonId"`
	Version  int    `json:"version"`
	Hash     string `json:"hash"`
	Document struct {
		Web struct {
			Mode     string   `json:"mode"`
			Patterns []string `json:"patterns"`
		} `json:"web"`
	} `json:"document"`
	LeaseSeconds int `json:"leaseSeconds"`
}

// parseLesson dars qatlamini tekshiradi; ok false — yaroqsiz (chaqiruvchi darsni tashlaydi).
func parseLesson(raw json.RawMessage) (*LessonPolicy, bool) {
	var l wireLesson
	if json.Unmarshal(raw, &l) != nil {
		return nil, false
	}
	web := l.Document.Web
	if !actionIDPattern.MatchString(l.LessonID) || l.Version < 1 || !contentHash.MatchString(l.Hash) ||
		(web.Mode != "off" && web.Mode != "allowlist" && web.Mode != "blocklist") || !validWebPatterns(web.Patterns, maxLessonPatterns) ||
		l.LeaseSeconds < 1 || l.LeaseSeconds > maxSuspensionSeconds {
		return nil, false
	}
	return &LessonPolicy{LessonID: l.LessonID, Version: l.Version, Hash: l.Hash, Mode: web.Mode,
		Patterns: web.Patterns, LeaseSeconds: l.LeaseSeconds}, true
}

// maxLessonPatterns contracts MAX_POLICY_PATTERNS bilan bir xil; samarali bazaviy `blocked` tashkilot va site ro'yxatlari
// birlashmasi (har biri <= 500), shuning uchun 1000: yuqori chegara butun bazaviy siyosatni (AppLocker, oboi) to'xtatmasin.
// maxPatternLength domain MAX_PATTERN_LENGTH.
const (
	maxLessonPatterns   = 500
	maxBaselinePatterns = 2 * maxLessonPatterns
	maxPatternLength    = 300
)

// webPattern domain normalizePattern chiqishi: `host[/yo'l]` yoki `*.host[/yo'l]`. Qiymat registrga/siyosat fayliga
// yoziladi, shuning uchun sxema, port, `*`, `%` va bo'shliqlar bo'lmasligi shart.
var webPattern = regexp.MustCompile(`^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(/[A-Za-z0-9._~/-]*)?$`)

func validWebPatterns(list []string, max int) bool {
	if len(list) > max {
		return false
	}
	for _, p := range list {
		if len(p) > maxPatternLength || !webPattern.MatchString(p) {
			return false
		}
	}
	return true
}

// ParseBaselinePolicy hub javobini (yoki keshdagi nusxasini) o'qiydi va tekshiradi: ID va hash formati, revision
// manfiy emas. Extension ID registr kalitiga yoziladi, shuning uchun qat'iy formatda bo'lishi shart.
func ParseBaselinePolicy(raw []byte) (BaselinePolicy, error) {
	var w wirePolicy
	if err := json.Unmarshal(raw, &w); err != nil {
		return BaselinePolicy{}, fmt.Errorf("siyosat javobi o'qilmadi: %w", err)
	}
	b := w.Baseline
	if b.Revision.Org < 0 || b.Revision.Site < 0 || !contentHash.MatchString(b.Hash) {
		return BaselinePolicy{}, errors.New("siyosat javobida revision yoki hash yaroqsiz")
	}
	if !allowedDisabled(b.Document.Browser.Incognito) || !allowedDisabled(b.Document.Browser.DevTools) {
		return BaselinePolicy{}, errors.New("siyosat javobida browser qiymati yaroqsiz")
	}
	ids := ExtensionIDs{}
	for _, item := range []struct {
		in  *string
		out *string
	}{{w.Extensions.Chrome, &ids.Chrome}, {w.Extensions.Edge, &ids.Edge}} {
		if item.in == nil {
			continue
		}
		if !extensionID.MatchString(*item.in) {
			return BaselinePolicy{}, errors.New("siyosat javobida extension ID yaroqsiz")
		}
		*item.out = *item.in
	}
	apps, dropped := validAllowedApps(b.Document.OS.AllowedApps)
	b.Document.OS.AllowedApps = apps
	if s := w.Suspension; s != nil && (!actionIDPattern.MatchString(s.ID) ||
		s.RemainingSeconds < 1 || s.RemainingSeconds > maxSuspensionSeconds) {
		return BaselinePolicy{}, errors.New("siyosat javobida dastur taqiqi istisnosi yaroqsiz")
	}
	if !validWebPatterns(b.Document.Web.Blocked, maxBaselinePatterns) {
		return BaselinePolicy{}, errors.New("siyosat javobida bloklangan sayt ro'yxati yaroqsiz")
	}
	var lesson *LessonPolicy
	lessonDropped := false
	if raw := bytes.TrimSpace(w.Lesson); len(raw) > 0 && string(raw) != "null" {
		var ok bool
		if lesson, ok = parseLesson(raw); !ok {
			lessonDropped = true
		}
	}
	return BaselinePolicy{
		Revision:      b.Revision,
		Hash:          b.Hash,
		Web:           b.Document.Web,
		Lesson:        lesson,
		LessonDropped: lessonDropped,
		Browser:       b.Document.Browser,
		OS:            b.Document.OS,
		Extensions:    ids,
		Suspension:    w.Suspension,
		DroppedApps:   dropped,
	}, nil
}

func allowedDisabled(v string) bool { return v == "allowed" || v == "disabled" }

// BaselinePolicyRaw javobning xom baytlari (keshga yozish uchun) va o'qilgan ko'rinishi.
func (c *Client) BaselinePolicyRaw(ctx context.Context) (BaselinePolicy, []byte, error) {
	res, err := c.do(ctx, http.MethodGet, policyPath, nil)
	if err != nil {
		return BaselinePolicy{}, nil, err
	}
	p, err := ParseBaselinePolicy(res.body)
	return p, res.body, err
}

// BaselinePolicy hub'dan joriy bazaviy siyosatni oladi.
func (c *Client) BaselinePolicy(ctx context.Context) (BaselinePolicy, error) {
	p, _, err := c.BaselinePolicyRaw(ctx)
	return p, err
}

// ReportPolicyReceipt bazaviy qatlam natijasini yuboradi (204).
func (c *Client) ReportPolicyReceipt(ctx context.Context, r Receipt) error {
	if r.Lesson != nil {
		rules := r.Rules
		if rules == nil {
			rules = map[string]RuleResult{}
		}
		body, err := json.Marshal(struct {
			Layer string `json:"layer"`
			LessonRevision
			Hash  string                `json:"hash"`
			Rules map[string]RuleResult `json:"rules"`
		}{"lesson", *r.Lesson, r.Hash, rules})
		if err != nil {
			return err
		}
		_, err = c.do(ctx, http.MethodPut, receiptPath, body)
		return err
	}
	payload := struct {
		Layer    string                `json:"layer"`
		Revision Revision              `json:"revision"`
		Hash     string                `json:"hash"`
		Rules    map[string]RuleResult `json:"rules"`
		Repaired []string              `json:"repaired,omitempty"`
	}{"baseline", r.Revision, r.Hash, r.Rules, r.Repaired}
	if payload.Rules == nil {
		payload.Rules = map[string]RuleResult{}
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	_, err = c.do(ctx, http.MethodPut, receiptPath, body)
	return err
}
