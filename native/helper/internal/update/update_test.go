package update

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const target = int64(2000)

var pub, priv, _ = ed25519.GenerateKey(rand.Reader)

func zipOf(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	for name, body := range files {
		f, err := w.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		f.Write([]byte(body))
	}
	w.Close()
	return b.Bytes()
}

func good(t *testing.T) []byte {
	return zipOf(t, map[string]string{"netschool-helper.exe": "MZ", "resources/app/main.cjs": "app"})
}

// bundle imzoli paket; edit imzolashdan oldin manifestni o'zgartiradi.
func bundle(t *testing.T, key ed25519.PrivateKey, body []byte, edit func(*Manifest)) string {
	t.Helper()
	sum := sha256.Sum256(body)
	m := Manifest{Purpose: Purpose, Version: "v2", Sequence: target, Arch: "amd64", Size: int64(len(body)), SHA256: hex.EncodeToString(sum[:])}
	if edit != nil {
		edit(&m)
	}
	raw, _ := json.Marshal(m)
	data := append([]byte(magic+"\n"), raw...)
	data = append(data, "\n"+base64.StdEncoding.EncodeToString(ed25519.Sign(key, raw))+"\n"...)
	data = append(data, body...)
	path := filepath.Join(t.TempDir(), "u.nsu")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestVerifyAcceptsOnlyOurNewerPackage(t *testing.T) {
	_, other, _ := ed25519.GenerateKey(rand.Reader)
	if _, _, err := Verify(bundle(t, priv, good(t), nil), pub, target-1, "amd64", "windows"); err != nil {
		t.Fatal(err)
	}
	for name, c := range map[string]struct {
		path string
		own  int64
		code string
	}{
		"boshqa kalit":     {bundle(t, other, good(t), nil), 1, "bad_signature"},
		"boshqa maqsad":    {bundle(t, priv, good(t), func(m *Manifest) { m.Purpose = "x" }), 1, "bad_signature"},
		"teng versiya":     {bundle(t, priv, good(t), nil), target, "not_newer"},
		"eski versiya":     {bundle(t, priv, good(t), nil), target + 1, "not_newer"},
		"boshqa arch":      {bundle(t, priv, good(t), func(m *Manifest) { m.Arch = "arm64" }), 1, "wrong_arch"},
		"buzilgan zip":     {bundle(t, priv, good(t), func(m *Manifest) { m.SHA256 = strings.Repeat("0", 64) }), 1, "checksum_mismatch"},
		"o'lcham mos emas": {bundle(t, priv, good(t), func(m *Manifest) { m.Size++ }), 1, "checksum_mismatch"},
	} {
		_, _, err := Verify(c.path, pub, c.own, "amd64", "windows")
		var refused *Refused
		if !errors.As(err, &refused) || refused.Code != c.code {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// Boshqa OS uchun paket (os maydonsiz — windows) qabul qilinmaydi.
func TestVerifyRejectsOtherOS(t *testing.T) {
	for name, c := range map[string]struct {
		os, goos string
		ok       bool
	}{
		"windows paket windows'da": {"windows", "windows", true},
		"os yo'q windows'da":       {"", "windows", true},
		"os yo'q linux'da":         {"", "linux", false},
		"linux paket darwin'da":    {"linux", "darwin", false},
		"darwin paket darwin'da":   {"darwin", "darwin", true},
		"windows paket linux'da":   {"windows", "linux", false},
		"noma'lum os":              {"plan9", "plan9", false},
	} {
		path := bundle(t, priv, good(t), func(m *Manifest) { m.OS = c.os })
		_, _, err := Verify(path, pub, 1, "amd64", c.goos)
		var refused *Refused
		if c.ok != (err == nil) || (!c.ok && (!errors.As(err, &refused) || refused.Code != "wrong_os")) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

// Paketni JS (reliz skripti) yasaydi: ikki tomon formati mos.
func TestVerifyReadsTheReleaseScriptFormat(t *testing.T) {
	raw, err := os.ReadFile("testdata/js.pub")
	if err != nil {
		t.Fatal(err)
	}
	key, err := ParseKey(strings.TrimSpace(string(raw)))
	if err != nil {
		t.Fatal(err)
	}
	m, offset, err := Verify("testdata/js.nsu", key, 1, "amd64", "windows")
	if err != nil || m.Version != "fixture" {
		t.Fatalf("%+v %v", m, err)
	}
	dir := t.TempDir()
	if err := Extract("testdata/js.nsu", offset, m.Size, dir); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "netschool-helper.exe")); string(got) != "MZ new helper" {
		t.Fatalf("%q", got)
	}
}

func TestExtractRefusesPathsOutsideTheFolder(t *testing.T) {
	for _, name := range []string{"../evil.exe", "/abs.exe", `C:\evil.exe`, `a\..\..\evil`, "ok/stream:evil"} {
		path := bundle(t, priv, zipOf(t, map[string]string{name: "x"}), nil)
		m, offset, err := Verify(path, pub, 1, "amd64", "windows")
		if err != nil {
			t.Fatal(err)
		}
		root := t.TempDir()
		if err := Extract(path, offset, m.Size, filepath.Join(root, "in")); err == nil {
			t.Errorf("qabul qilindi: %s", name)
		}
		if _, err := os.Stat(filepath.Join(root, "evil.exe")); err == nil {
			t.Errorf("tashqariga yozildi: %s", name)
		}
	}
}

func apply(t *testing.T, path string, edit func(*Deps)) (Result, error, *[]string, string) {
	t.Helper()
	root := t.TempDir()
	var started []string
	d := Deps{
		Key: pub, Own: 1000, Arch: "amd64", OS: "windows",
		Dir: filepath.Join(root, "staged"), Pending: filepath.Join(root, "pending.json"),
		StillWanted: func(context.Context) (bool, error) { return true, nil },
		Install:     func(dir string) error { started = append(started, dir); return errors.New("o'rnatuvchi yiqildi") },
	}
	if edit != nil {
		edit(&d)
	}
	r, err := Apply(context.Background(), "a1", path, d)
	return r, err, &started, d.Pending
}

func TestApplyStartsTheInstallerOnlyForAVerifiedWantedPackage(t *testing.T) {
	// O'rnatuvchi tugab, biz hali tirikmiz: yangilanmagan.
	r, err, started, pending := apply(t, bundle(t, priv, good(t), nil), nil)
	if err != nil || r.Outcome != "failed" || r.Code != "install_failed" || len(*started) != 1 {
		t.Fatalf("%+v %v %v", r, err, *started)
	}
	if _, ok := ReadPending(pending); ok {
		t.Fatal("kutilayotgan yozuv qoldi")
	}
	r, err, started, _ = apply(t, bundle(t, priv, zipOf(t, map[string]string{"x.txt": "x"}), nil), nil)
	if err != nil || r.Code != "bad_package" || len(*started) != 0 {
		t.Fatalf("%+v %v", r, err)
	}
	// Shu orada dars boshlangan: o'rnatilmaydi va natija yozilmaydi (keyin qayta uriniladi).
	_, err, started, pending = apply(t, bundle(t, priv, good(t), nil), func(d *Deps) {
		d.StillWanted = func(context.Context) (bool, error) { return false, nil }
	})
	if !errors.Is(err, ErrDeferred) || len(*started) != 0 {
		t.Fatalf("%v", err)
	}
}

// Xizmat to'xtayotganda (o'rnatuvchi uni to'xtatdi) yozuv qoladi: natijani keyingi helper aytadi.
func TestApplyKeepsThePendingMarkerWhenTheServiceStops(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	root := t.TempDir()
	d := Deps{
		Key: pub, Own: 1000, Arch: "amd64", OS: "windows", Dir: filepath.Join(root, "s"), Pending: filepath.Join(root, "p.json"),
		StillWanted: func(context.Context) (bool, error) { return true, nil },
		Install:     func(string) error { cancel(); return nil },
	}
	if _, err := Apply(ctx, "a1", bundle(t, priv, good(t), nil), d); !errors.Is(err, context.Canceled) {
		t.Fatalf("%v", err)
	}
	p, ok := ReadPending(d.Pending)
	if !ok || p != (Pending{ID: "a1", Sequence: target}) {
		t.Fatalf("%+v %v", p, ok)
	}
	if r := p.Result(target); r.Outcome != "done" {
		t.Fatalf("yangi helper: %+v", r)
	}
	if r := p.Result(1000); r.Outcome != "failed" || r.Code != "rolled_back" {
		t.Fatalf("eski helper: %+v", r)
	}
}

func TestAliveMarker(t *testing.T) {
	path := filepath.Join(t.TempDir(), "alive")
	if Confirmed(path, 5) {
		t.Fatal("yo'q fayl")
	}
	if err := Confirm(path, 5); err != nil {
		t.Fatal(err)
	}
	if !Confirmed(path, 5) || Confirmed(path, 6) {
		t.Fatal("belgi mos emas")
	}
}
