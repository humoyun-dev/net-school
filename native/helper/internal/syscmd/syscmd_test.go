package syscmd

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveUsesFixedDirsInOrderAndNeverPath(t *testing.T) {
	a, b := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(b, "tool"), []byte("x"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got, err := resolveIn([]string{a, b}, "tool"); err != nil || got != filepath.Join(b, "tool") {
		t.Fatalf("%q %v", got, err)
	}
	if err := os.WriteFile(filepath.Join(a, "tool"), []byte("x"), 0o755); err != nil {
		t.Fatal(err)
	}
	if got, _ := resolveIn([]string{a, b}, "tool"); got != filepath.Join(a, "tool") {
		t.Fatalf("birinchi papka ustun bo'lishi kerak: %q", got)
	}
	t.Setenv("PATH", b)
	if _, err := resolveIn([]string{a}, "missing"); err == nil {
		t.Fatal("topilmasa xato kerak (PATH'ga qaytilmaydi)")
	}
	if _, err := resolveIn([]string{a, b}, "tool/../x"); err != nil {
		t.Fatal("yo'l ko'rinishidagi nom o'zgarishsiz o'tadi")
	}
}
