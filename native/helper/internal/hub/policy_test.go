package hub

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

const policyJSON = `{
  "baseline": {
    "revision": {"org": 2, "site": 1},
    "hash": "` + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" + `",
    "document": {
      "web": {"blocked": ["bad.com"]},
      "browser": {"managed": true, "incognito": "disabled", "devTools": "allowed"},
      "os": {"standardUser": true, "blockAppInstall": false, "lockWallpaper": false},
      "future": 1
    }
  },
  "extensions": {"chrome": "` + "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" + `", "edge": null},
  "appBlockSuspension": {"id": "0b6f3c1e-8f6a-4c2e-9d6b-1a2b3c4d5e6f", "remainingSeconds": 600}
}`

func TestBaselinePolicyClient(t *testing.T) {
	pki := loopbackPKI(t)
	signer, key := helperSigner(t, time.Now)
	var uri string
	var headers http.Header
	srv := startHub(t, pki, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		uri, headers = r.URL.RequestURI(), r.Header.Clone()
		io.WriteString(w, policyJSON)
	}))
	p, err := newTestClient(t, srv, pki.caPEM, signer).BaselinePolicy(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if uri != "/api/v1/device/helper/policy" {
		t.Fatalf("uri = %s", uri)
	}
	verifySignature(t, key, "GET", uri, headers, nil)
	if p.Revision != (Revision{Org: 2, Site: 1}) || p.Hash[:4] != "aaaa" {
		t.Fatalf("revision/hash = %+v %s", p.Revision, p.Hash)
	}
	if !p.Browser.Managed || p.Browser.Incognito != "disabled" || p.Browser.DevTools != "allowed" {
		t.Fatalf("browser = %+v", p.Browser)
	}
	if !p.OS.StandardUser || p.OS.BlockAppInstall {
		t.Fatalf("os = %+v", p.OS)
	}
	if p.Extensions.Chrome != "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" || p.Extensions.Edge != "" {
		t.Fatalf("extensions = %+v", p.Extensions)
	}
	if p.Suspension == nil || *p.Suspension != (Suspension{ID: "0b6f3c1e-8f6a-4c2e-9d6b-1a2b3c4d5e6f", RemainingSeconds: 600}) {
		t.Fatalf("suspension = %+v", p.Suspension)
	}
}

func TestRemainingOutOfRangeRejected(t *testing.T) {
	for _, bad := range []string{
		`{"id":"0b6f3c1e-8f6a-4c2e-9d6b-1a2b3c4d5e6f","remainingSeconds":0}`,
		`{"id":"0b6f3c1e-8f6a-4c2e-9d6b-1a2b3c4d5e6f","remainingSeconds":43201}`,
		`{"id":"x","remainingSeconds":60}`,
	} {
		raw := strings.Replace(policyJSON, `{"id": "0b6f3c1e-8f6a-4c2e-9d6b-1a2b3c4d5e6f", "remainingSeconds": 600}`, bad, 1)
		if _, err := ParseBaselinePolicy([]byte(raw)); err == nil {
			t.Fatalf("yaroqsiz istisno qabul qilindi: %s", bad)
		}
	}
	p, err := ParseBaselinePolicy([]byte(strings.Replace(policyJSON,
		`{"id": "0b6f3c1e-8f6a-4c2e-9d6b-1a2b3c4d5e6f", "remainingSeconds": 600}`, "null", 1)))
	if err != nil || p.Suspension != nil {
		t.Fatalf("istisnosiz siyosat: %+v %v", p.Suspension, err)
	}
}

func TestBaselinePolicyRejectsBadExtensionID(t *testing.T) {
	_, err := ParseBaselinePolicy([]byte(`{"baseline":{"revision":{"org":1,"site":0},"hash":"` +
		"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" +
		`","document":{"web":{"blocked":[]},"browser":{"managed":true,"incognito":"allowed","devTools":"allowed"},"os":{}}},"extensions":{"chrome":"x;evil","edge":null}}`))
	if err == nil {
		t.Fatal("noto'g'ri extension ID qabul qilindi")
	}
}

func TestLockStateCarriesBaselineRevision(t *testing.T) {
	pki := loopbackPKI(t)
	signer, _ := helperSigner(t, time.Now)
	body := `{"locked":false,"sequence":null,"leaseSeconds":120,"baseline":{"org":3,"site":0},` +
		`"appBlockSuspension":"0b6f3c1e-8f6a-4c2e-9d6b-1a2b3c4d5e6f"}`
	srv := startHub(t, pki, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, body) }))
	state, err := newTestClient(t, srv, pki.caPEM, signer).LockState(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if state.Baseline == nil || *state.Baseline != (Revision{Org: 3}) {
		t.Fatalf("baseline = %+v", state.Baseline)
	}
	if state.AppBlockSuspension == nil || *state.AppBlockSuspension != "0b6f3c1e-8f6a-4c2e-9d6b-1a2b3c4d5e6f" {
		t.Fatalf("appBlockSuspension = %v", state.AppBlockSuspension)
	}
}

func TestReportPolicyReceipt(t *testing.T) {
	pki := loopbackPKI(t)
	signer, key := helperSigner(t, time.Now)
	var uri, method string
	var headers http.Header
	var body []byte
	srv := startHub(t, pki, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		uri, method, headers = r.URL.RequestURI(), r.Method, r.Header.Clone()
		body, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusNoContent)
	}))
	err := newTestClient(t, srv, pki.caPEM, signer).ReportPolicyReceipt(context.Background(), Receipt{
		Revision: Revision{Org: 2, Site: 1},
		Hash:     "h",
		Rules:    map[string]RuleResult{"browser.managed": {State: RuleApplied}, "os.standardUser": {State: RuleUnsupported}},
		Repaired: []string{"browser.managed"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if method != "PUT" || uri != "/api/v1/device/helper/policy/receipt" {
		t.Fatalf("%s %s", method, uri)
	}
	verifySignature(t, key, method, uri, headers, body)
	var got map[string]any
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	want := `{"hash":"h","layer":"baseline","repaired":["browser.managed"],"revision":{"org":2,"site":1},"rules":{"browser.managed":{"state":"applied"},"os.standardUser":{"state":"unsupported"}}}`
	canon, _ := json.Marshal(got)
	if string(canon) != want {
		t.Fatalf("body = %s", canon)
	}
}

func TestParseAllowedApps(t *testing.T) {
	withApps := func(apps string) []byte {
		return []byte(strings.Replace(policyJSON, `"lockWallpaper": false`, `"lockWallpaper": false, "allowedApps": `+apps, 1))
	}
	p, err := ParseBaselinePolicy(withApps(`[{"name":"Telegram","publisher":"O=TELEGRAM FZ-LLC","product":"TELEGRAM DESKTOP"}]`))
	if err != nil || len(p.OS.AllowedApps) != 1 || p.OS.AllowedApps[0].Product != "TELEGRAM DESKTOP" {
		t.Fatalf("%+v %v", p.OS, err)
	}
	if p, err = ParseBaselinePolicy([]byte(policyJSON)); err != nil || p.OS.AllowedApps != nil {
		t.Fatalf("eski hub: %+v %v", p.OS, err)
	}
	// Yomon yozuv butun siyosatni olib tashlamaydi: faqat o'zi tashlanadi.
	good := `{"name":"Telegram","publisher":"O=TELEGRAM FZ-LLC","product":"TELEGRAM DESKTOP"}`
	for _, bad := range []string{
		`{"name":"x","publisher":"O=X","product":"*"}`,
		`{"name":"x","publisher":"O=X","product":"ZOOM*"}`,
		`{"name":"x","publisher":"O=*","product":"P"}`,
		`{"name":"x","publisher":"CN=X","product":"P"}`,
		`{"name":"x","publisher":"","product":"P"}`,
		`{"name":"x","publisher":"O=X","product":" P"}`,
		`{"name":"x\ny","publisher":"O=X","product":"P"}`,
		`{"name":"","publisher":"O=X","product":"P"}`,
	} {
		p, err := ParseBaselinePolicy(withApps("[" + bad + "," + good + "]"))
		if err != nil || len(p.OS.AllowedApps) != 1 || p.OS.AllowedApps[0].Name != "Telegram" || p.DroppedApps != 1 {
			t.Fatalf("%s: %+v %v", bad, p.OS, err)
		}
	}
}

const (
	lessonA = "0b6f3c1e-8f6a-4c2e-9d6b-1a2b3c4d5e6f"
	lessonH = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
)

func withLesson(lesson string) []byte {
	return []byte(strings.TrimSuffix(policyJSON, "}") + `,"lesson":` + lesson + `}`)
}

func lessonJSON(mode, patterns string, lease int) string {
	return `{"lessonId":"` + lessonA + `","version":3,"hash":"` + lessonH + `","document":{"schemaVersion":1,` +
		`"web":{"mode":"` + mode + `","patterns":` + patterns + `}},"leaseSeconds":` + strconv.Itoa(lease) + `}`
}

func TestBaselinePolicyCarriesWebAndLesson(t *testing.T) {
	p, err := ParseBaselinePolicy(withLesson(lessonJSON("allowlist", `["*.edu.uz","docs.example.com/a"]`, 120)))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(p.Web.Blocked, []string{"bad.com"}) {
		t.Fatalf("blocked = %v", p.Web.Blocked)
	}
	want := LessonPolicy{LessonID: lessonA, Version: 3, Hash: lessonH, Mode: "allowlist",
		Patterns: []string{"*.edu.uz", "docs.example.com/a"}, LeaseSeconds: 120}
	if p.Lesson == nil || !reflect.DeepEqual(*p.Lesson, want) {
		t.Fatalf("lesson = %+v", p.Lesson)
	}
	// Eski hub (lesson maydoni yo'q) va `null` — dars yo'q.
	for _, raw := range [][]byte{[]byte(policyJSON), withLesson("null")} {
		if p, err := ParseBaselinePolicy(raw); err != nil || p.Lesson != nil {
			t.Fatalf("lesson = %+v err=%v", p.Lesson, err)
		}
	}
}

func TestPolicyRejectsBadBaselineWebPatterns(t *testing.T) {
	long := `["` + strings.Repeat("a", 301) + `.com"]`
	for _, patterns := range []string{`[1]`, `["http://a.com"]`, `["a.com/%2f"]`, `["a b.com"]`, `["*"]`, `[""]`, `["a.com/x*"]`, long} {
		if p, err := ParseBaselinePolicy(withLesson(lessonJSON("blocklist", patterns, 120))); err != nil || p.Lesson != nil || !p.LessonDropped {
			t.Fatalf("yaroqsiz dars patterns: lesson=%+v err=%v: %.60s", p.Lesson, err, patterns)
		}
		raw := strings.Replace(policyJSON, `["bad.com"]`, patterns, 1)
		if _, err := ParseBaselinePolicy([]byte(raw)); err == nil {
			t.Fatalf("bazaviy blocked qabul qilindi: %.60s", patterns)
		}
	}
}

// Samarali bazaviy `blocked` tashkilot va site birlashmasi: 1000 gacha qabul, 1001 rad; dars 500 gacha.
func TestWebPatternCaps(t *testing.T) {
	list := func(n int) string {
		return `[` + strings.TrimSuffix(strings.Repeat(`"a.com",`, n), ",") + `]`
	}
	if p, err := ParseBaselinePolicy([]byte(strings.Replace(policyJSON, `["bad.com"]`, list(1000), 1))); err != nil || len(p.Web.Blocked) != 1000 {
		t.Fatalf("1000 ta bazaviy: %v", err)
	}
	if _, err := ParseBaselinePolicy([]byte(strings.Replace(policyJSON, `["bad.com"]`, list(1001), 1))); err == nil {
		t.Fatal("1001 ta bazaviy qabul qilindi")
	}
	if p, err := ParseBaselinePolicy(withLesson(lessonJSON("blocklist", list(500), 120))); err != nil || p.Lesson == nil {
		t.Fatalf("500 ta dars: %v", err)
	}
	if p, err := ParseBaselinePolicy(withLesson(lessonJSON("blocklist", list(501), 120))); err != nil || p.Lesson != nil || !p.LessonDropped {
		t.Fatalf("501 ta dars tashlanmadi: %+v %v", p.Lesson, err)
	}
}

func TestLockStateCarriesLesson(t *testing.T) {
	pki := loopbackPKI(t)
	signer, _ := helperSigner(t, time.Now)
	body := `{"locked":false,"sequence":null,"leaseSeconds":120,"lesson":{"lessonId":"` + lessonA + `","version":3}}`
	srv := startHub(t, pki, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, body) }))
	state, err := newTestClient(t, srv, pki.caPEM, signer).LockState(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if state.Lesson == nil || *state.Lesson != (LessonRevision{LessonID: lessonA, Version: 3}) {
		t.Fatalf("lesson = %+v", state.Lesson)
	}
}

func TestReportLessonReceipt(t *testing.T) {
	pki := loopbackPKI(t)
	signer, _ := helperSigner(t, time.Now)
	var body []byte
	srv := startHub(t, pki, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusNoContent)
	}))
	err := newTestClient(t, srv, pki.caPEM, signer).ReportPolicyReceipt(context.Background(), Receipt{
		Lesson: &LessonRevision{LessonID: lessonA, Version: 3},
		Hash:   lessonH,
		Rules:  map[string]RuleResult{"web.lesson": {State: RuleApplied}},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := `{"hash":"` + lessonH + `","layer":"lesson","lessonId":"` + lessonA + `","rules":{"web.lesson":{"state":"applied"}},"version":3}`
	var got map[string]any
	_ = json.Unmarshal(body, &got)
	if canon, _ := json.Marshal(got); string(canon) != want {
		t.Fatalf("body = %s", canon)
	}
}

// Yaroqsiz dars butun siyosatni emas, faqat darsni tashlaydi: bazaviy yangilanishlar to'xtamasin.
func TestBadLessonIsDroppedAndBaselineKept(t *testing.T) {
	many := `["` + strings.Repeat(`a.com","`, 500) + `a.com"]`
	for _, bad := range []string{
		lessonJSON("blocklist", `[1]`, 120), lessonJSON("blocklist", `["http://a.com"]`, 120), lessonJSON("blocklist", many, 120),
		lessonJSON("nope", `[]`, 120), lessonJSON("blocklist", `[]`, 0), lessonJSON("blocklist", `[]`, 43201),
		strings.Replace(lessonJSON("blocklist", `[]`, 120), lessonA, "x", 1),
		strings.Replace(lessonJSON("blocklist", `[]`, 120), lessonH, "h", 1),
		`"not an object"`, `{"lessonId":5}`,
	} {
		p, err := ParseBaselinePolicy(withLesson(bad))
		if err != nil || p.Lesson != nil || !p.LessonDropped || !slices.Equal(p.Web.Blocked, []string{"bad.com"}) {
			t.Fatalf("lesson=%+v dropped=%v err=%v: %.80s", p.Lesson, p.LessonDropped, err, bad)
		}
	}
	if p, _ := ParseBaselinePolicy(withLesson(lessonJSON("blocklist", `[]`, 120))); p.LessonDropped || p.Lesson == nil {
		t.Fatal("yaroqli dars tashlandi")
	}
}
