package hub

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"
)

var sha = strings.Repeat("ab", 32)
var thumb = strings.Repeat("c3", 20)

func TestParseSoftwareAction(t *testing.T) {
	good := `{"action":{"id":"` + actionID + `","type":"install","sha256":"` + sha + `","size":10,"publishers":["` + thumb + `"]}}`
	a, err := ParseSoftwareAction([]byte(good))
	if err != nil || !reflect.DeepEqual(*a, SoftwareAction{ID: actionID, Type: "install", Format: "msi", SHA256: sha, Size: 10, Publishers: []string{thumb}}) {
		t.Fatalf("%+v %v", a, err)
	}
	if a, err := ParseSoftwareAction([]byte(`{"action":null}`)); err != nil || a != nil {
		t.Fatalf("%+v %v", a, err)
	}
	for _, bad := range []string{
		strings.Replace(good, actionID, "../x", 1),
		strings.Replace(good, "install", "run", 1),
		strings.Replace(good, sha, "zz", 1),
		strings.Replace(good, `"size":10`, `"size":0`, 1),
		strings.Replace(good, thumb, "abc", 1),
	} {
		if a, err := ParseSoftwareAction([]byte(bad)); err == nil || a != nil {
			t.Errorf("qabul qilindi: %s", bad)
		}
	}
}

// format maydoni: eski hub yubormaydi (msi), noma'lum qiymat ham msi (Windows xatti-harakati o'zgarmaydi).
func TestSoftwareActionFormat(t *testing.T) {
	head := `{"action":{"id":"` + actionID + `","type":"install","sha256":"` + sha + `","size":10,"publishers":[]`
	for raw, want := range map[string]string{
		head + `}}`:                   "msi",
		head + `,"format":"deb"}}`:    "deb",
		head + `,"format":"rpm"}}`:    "rpm",
		head + `,"format":"pkg"}}`:    "pkg",
		head + `,"format":"nsu"}}`:    "nsu",
		head + `,"format":"future"}}`: "msi",
		head + `,"format":""}}`:       "msi",
	} {
		a, err := ParseSoftwareAction([]byte(raw))
		if err != nil || a.Format != want {
			t.Errorf("%s: format %v, xato %v (kutilgan %q)", raw, a, err, want)
		}
	}
}

// Yuklash davom etayotganda boshqa so'rov (lock-state) o'tishi kerak: navbat faqat javob sarlavhasigacha band.
func TestDownloadDoesNotBlockOtherRequests(t *testing.T) {
	pki := loopbackPKI(t)
	signer, _ := helperSigner(t, time.Now)
	release := make(chan struct{})
	srv := startHub(t, pki, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == lockStatePath {
			io.WriteString(w, `{"locked":false,"sequence":null,"leaseSeconds":120,"softwareAction":"`+actionID+`"}`)
			return
		}
		if r.URL.Path != packagePath+sha || r.Header.Get("x-ns-signature") == "" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		io.WriteString(w, "birinchi")
		w.(http.Flusher).Flush()
		<-release
		io.WriteString(w, "ikkinchi")
	}))
	c := newTestClient(t, srv, pki.caPEM, signer)

	var got bytes.Buffer
	done := make(chan error, 1)
	go func() { done <- c.Download(context.Background(), sha, &got) }()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	time.Sleep(200 * time.Millisecond)
	state, err := c.LockState(ctx)
	if err != nil || state.SoftwareAction == nil || *state.SoftwareAction != actionID {
		t.Fatalf("yuklash paytida lock-state: %+v %v", state, err)
	}
	close(release)
	if err := <-done; err != nil || got.String() != "birinchiikkinchi" {
		t.Fatalf("%q %v", got.String(), err)
	}
	if err := c.Download(context.Background(), strings.Repeat("0", 64), io.Discard); err == nil {
		t.Fatal("403 xato bo'lmadi")
	}
	if err := c.Download(context.Background(), "../lock-state", io.Discard); err == nil {
		t.Fatal("yaroqsiz sha qabul qilindi")
	}
}

func TestReportSoftwareResult(t *testing.T) {
	pki := loopbackPKI(t)
	signer, _ := helperSigner(t, time.Now)
	var method, uri, body string
	srv := startHub(t, pki, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		method, uri, body = r.Method, r.URL.RequestURI(), string(raw)
		w.WriteHeader(http.StatusNoContent)
	}))
	c := newTestClient(t, srv, pki.caPEM, signer)
	if err := c.ReportSoftwareResult(context.Background(), actionID, map[string]any{"outcome": "done"}); err != nil {
		t.Fatal(err)
	}
	if method != http.MethodPut || uri != softwareActionPath+"/"+actionID+"/result" || body != `{"outcome":"done"}` {
		t.Fatalf("%s %s %s", method, uri, body)
	}
}
