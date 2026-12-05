//go:build windows

package install

import (
	"io"
	"os"
	"path/filepath"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/fsacl"
)

// Uninstall'dagi haqiqiy o'chiruvchi (fsacl.RemoveTree) bilan: jurnal bo'lsa faqat u qoladi, bo'sh bo'lsa katalog
// o'chadi.
func TestUninstallPurgeWithRemoveTree(t *testing.T) {
	for _, c := range []struct {
		journal string
		kept    bool
	}{
		{`{"demoted":[{"sid":"S-1-5-21-1-2-3-1001","name":"student"}]}`, true},
		{`{"demoted":[]}`, false},
	} {
		dir := filepath.Join(t.TempDir(), "helper")
		if err := os.MkdirAll(filepath.Join(dir, "sub"), 0o700); err != nil {
			t.Fatal(err)
		}
		journal := filepath.Join(dir, "accounts-journal.json")
		for path, data := range map[string]string{journal: c.journal, filepath.Join(dir, "helper.key"): "k",
			filepath.Join(dir, "sub", "x"): "y"} {
			if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
				t.Fatal(err)
			}
		}
		if err := purgeHelperData(dir, journal, true, fsacl.RemoveTree, io.Discard); err != nil {
			t.Fatal(err)
		}
		entries, err := os.ReadDir(dir)
		if c.kept {
			if err != nil || len(entries) != 1 || entries[0].Name() != "accounts-journal.json" {
				t.Fatalf("qoldi %v, err=%v", entries, err)
			}
		} else if !os.IsNotExist(err) {
			t.Fatalf("katalog o'chmadi: %v, err=%v", entries, err)
		}
	}
}
