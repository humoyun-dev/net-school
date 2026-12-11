package software

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

var publisher = strings.Repeat("a1", 20)

type fakeInstaller struct {
	signer  string
	signErr error
	exit    int
	runErr  error
	runs    []string
}

func (f *fakeInstaller) Verify(string) (string, error) {
	if f.signer == "" {
		return publisher, f.signErr
	}
	return f.signer, f.signErr
}
func (f *fakeInstaller) Run(_ context.Context, uninstall bool, path string) (int, error) {
	mode := "install"
	if uninstall {
		mode = "uninstall"
	}
	if _, err := os.Stat(path); err != nil {
		return 0, err
	}
	f.runs = append(f.runs, mode+" "+filepath.Base(path))
	return f.exit, f.runErr
}

var content = []byte("msi baytlari")

func sum(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

func fetch(b []byte) Fetcher {
	return func(_ context.Context, w io.Writer) error { _, err := w.Write(b); return err }
}

func run(t *testing.T, kind string, f Fetcher, ins *fakeInstaller) (Result, error) {
	t.Helper()
	dir := t.TempDir()
	r, err := Execute(context.Background(), Package{Type: kind, SHA256: sum(content), Size: int64(len(content)), Publishers: []string{publisher}}, dir, f, ins)
	if left, _ := os.ReadDir(dir); len(left) != 0 {
		t.Fatalf("fayl qoldi: %v", left)
	}
	return r, err
}

func TestInstallRunsTheVerifiedFile(t *testing.T) {
	ins := &fakeInstaller{}
	r, err := run(t, "install", fetch(content), ins)
	if err != nil || r != (Result{Outcome: Done}) {
		t.Fatalf("%+v %v", r, err)
	}
	if len(ins.runs) != 1 || ins.runs[0] != "install "+sum(content)+".msi" {
		t.Fatalf("runs=%v", ins.runs)
	}
}

func TestExitCodes(t *testing.T) {
	for _, c := range []struct {
		kind string
		exit int
		want Result
	}{
		{"install", 3010, Result{Outcome: Done, RebootRequired: true}},
		{"install", 1603, Result{Outcome: Failed, Code: "msi_1603"}},
		{"install", 1605, Result{Outcome: Failed, Code: "msi_1605"}},
		{"uninstall", 1605, Result{Outcome: Done, Code: "not_installed"}},
		{"uninstall", 0, Result{Outcome: Done}},
	} {
		r, err := run(t, c.kind, fetch(content), &fakeInstaller{exit: c.exit})
		if err != nil || r != c.want {
			t.Errorf("%s %d: %+v %v", c.kind, c.exit, r, err)
		}
	}
}

func TestNothingRunsWhenTheFileIsWrong(t *testing.T) {
	for name, c := range map[string]struct {
		body []byte
		sign error
		code string
	}{
		"boshqa baytlar":   {[]byte("msi baytlarX"), nil, "checksum_mismatch"},
		"qisqa fayl":       {content[:3], nil, "checksum_mismatch"},
		"ortiqcha baytlar": {append(append([]byte{}, content...), 'x'), nil, "checksum_mismatch"},
		"imzosiz":          {content, errors.New("imzo yo'q"), "unsigned"},
	} {
		ins := &fakeInstaller{signErr: c.sign}
		r, err := run(t, "install", fetch(c.body), ins)
		if err != nil || r != (Result{Outcome: Failed, Code: c.code}) || len(ins.runs) != 0 {
			t.Errorf("%s: %+v %v runs=%v", name, r, err, ins.runs)
		}
	}
}

func TestDownloadErrorIsRetriedAndTimeoutIsReported(t *testing.T) {
	broken := func(context.Context, io.Writer) error { return errors.New("tarmoq") }
	if _, err := run(t, "install", broken, &fakeInstaller{}); err == nil {
		t.Fatal("yuklash xatosi qaytmadi")
	}
	r, err := run(t, "install", fetch(content), &fakeInstaller{runErr: context.DeadlineExceeded})
	if err != nil || r != (Result{Outcome: Failed, Code: "timeout"}) {
		t.Fatalf("%+v %v", r, err)
	}
}

func TestInvalidPackageIsRejectedBeforeDownload(t *testing.T) {
	for _, p := range []Package{
		{Type: "run", SHA256: sum(content), Size: 1},
		{Type: "install", SHA256: `..\..\evil`, Size: 1},
		{Type: "install", SHA256: sum(content), Size: 0},
	} {
		called := false
		_, err := Execute(context.Background(), p, t.TempDir(), func(context.Context, io.Writer) error { called = true; return nil }, &fakeInstaller{})
		if err == nil || called {
			t.Errorf("%+v: err=%v called=%v", p, err, called)
		}
	}
}

func TestJournalKeepsUnreportedResultsAcrossRestarts(t *testing.T) {
	path := filepath.Join(t.TempDir(), "software.json")
	j, err := OpenJournal(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := j.Add("a", Result{Outcome: Done}); err != nil {
		t.Fatal(err)
	}
	j, err = OpenJournal(path)
	if err != nil || !j.Done("a") || len(j.Unreported()) != 1 {
		t.Fatalf("%v %v", err, j.Unreported())
	}
	if err := j.MarkReported("a"); err != nil || len(j.Unreported()) != 0 || !j.Done("a") {
		t.Fatalf("%v", err)
	}
}

// Imzo ishonchli bo'lsa ham noshir ro'yxatda bo'lmasa hech narsa ishga tushmaydi (o'chirish ham SYSTEM'da kod bajaradi).
func TestOnlyListedPublishersRun(t *testing.T) {
	other := strings.Repeat("b2", 20)
	for _, kind := range []string{"install", "uninstall"} {
		for name, list := range map[string][]string{"boshqa noshir": {other}, "bo'sh ro'yxat": nil} {
			ins := &fakeInstaller{}
			p := Package{Type: kind, SHA256: sum(content), Size: int64(len(content)), Publishers: list}
			r, err := Execute(context.Background(), p, t.TempDir(), fetch(content), ins)
			if err != nil || r != (Result{Outcome: Failed, Code: "publisher_not_allowed"}) || len(ins.runs) != 0 {
				t.Errorf("%s %s: %+v %v runs=%v", kind, name, r, err, ins.runs)
			}
		}
		// Sertifikat yangilanganda ro'yxatda eski va yangisi birga turadi.
		ins := &fakeInstaller{}
		p := Package{Type: kind, SHA256: sum(content), Size: int64(len(content)), Publishers: []string{other, publisher}}
		if r, err := Execute(context.Background(), p, t.TempDir(), fetch(content), ins); err != nil || r.Outcome != Done {
			t.Errorf("%s: %+v %v", kind, r, err)
		}
	}
}
