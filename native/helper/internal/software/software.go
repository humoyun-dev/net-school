// Package software P2g: hub katalogidagi MSI paketni yuklab, tekshirib o'rnatadi yoki o'chiradi.
//
// Hub'dan faqat amal turi, SHA-256 va o'lcham keladi: fayl nomi, yo'l va argumentlar shu yerda belgilanadi.
// Fayl o'lchami, SHA-256, Authenticode imzosi va noshir ro'yxati o'tmaguncha hech narsa ishga tushirilmaydi.
package software

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"time"
)

// RunTimeout bitta msiexec uchun chegara.
const RunTimeout = 30 * time.Minute

// MaxSize hub katalogi chegarasi (SOFTWARE_MAX_BYTES yuqori qiymati).
const MaxSize = 1 << 31

// Result.Outcome qiymatlari.
const (
	Done   = "done"
	Failed = "failed"
)

// msiexec chiqish kodlari.
const (
	exitUnknownProduct = 1605
	exitRebootNeeded   = 3010
)

type Package struct {
	Type string // install | uninstall | update
	// Format msi | nsu | deb | rpm | pkg; Windows'dagi Execute faqat MSI uchun (RefuseOnWindows oldindan tekshiradi).
	Format string
	SHA256 string
	Size   int64
	// Publishers ruxsat berilgan imzo sertifikatlari; bo'sh bo'lsa hech narsa o'rnatilmaydi.
	Publishers []string
}

// Result hub'ga yuboriladigan natija (helperSoftwareResultSchema).
type Result struct {
	Outcome        string `json:"outcome"`
	Code           string `json:"code,omitempty"`
	RebootRequired bool   `json:"rebootRequired,omitempty"`
}

// Fetcher paket baytlarini w'ga yozadi.
type Fetcher func(ctx context.Context, w io.Writer) error

// Installer Windows tomoni (installer_windows.go).
type Installer interface {
	// Verify fayldagi Authenticode imzosi ishonchli ekanini tekshiradi va imzolovchi sertifikat thumbprint'ini
	// (SHA-1, kichik harfda) qaytaradi.
	Verify(path string) (string, error)
	// Run msiexec chiqish kodi; ctx muddati tugasa context.DeadlineExceeded.
	Run(ctx context.Context, uninstall bool, path string) (int, error)
}

var shaPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

// errTooBig yozuvchi e'lon qilingan o'lchamdan ortig'ini qabul qilmaydi.
var errTooBig = errors.New("fayl e'lon qilingan o'lchamdan katta")

type limited struct {
	w    io.Writer
	left int64
}

func (l *limited) Write(p []byte) (int, error) {
	if int64(len(p)) > l.left {
		return 0, errTooBig
	}
	l.left -= int64(len(p))
	return l.w.Write(p)
}

// Download paketni path'ga yuklaydi va o'lchami hamda SHA-256'sini tekshiradi. refused — fayl mos emas (qayta urinish
// foydasiz); xato — qayta urinish mumkin. Faylni chaqiruvchi o'chiradi.
func Download(ctx context.Context, p Package, path string, fetch Fetcher) (refused *Result, err error) {
	// SHA fayl nomiga aylanadi, shuning uchun faqat hex.
	if !shaPattern.MatchString(p.SHA256) || p.Size <= 0 || p.Size > MaxSize {
		return nil, fmt.Errorf("dastur amali yaroqsiz: %+v", p)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, err
	}
	hash := sha256.New()
	out := &limited{w: io.MultiWriter(file, hash), left: p.Size}
	err = fetch(ctx, out)
	if cerr := file.Close(); err == nil {
		err = cerr
	}
	mismatch := &Result{Outcome: Failed, Code: "checksum_mismatch"}
	if errors.Is(err, errTooBig) {
		return mismatch, nil
	}
	if err != nil {
		return nil, fmt.Errorf("paket yuklanmadi: %w", err)
	}
	if out.left != 0 || hex.EncodeToString(hash.Sum(nil)) != p.SHA256 {
		return mismatch, nil
	}
	return nil, nil
}

// Execute paketni dir'ga yuklab, tekshirib bajaradi. Xato (natijasiz) — qayta urinish mumkin (yuklab bo'lmadi,
// disk). Fayl har holda o'chiriladi.
func Execute(ctx context.Context, p Package, dir string, fetch Fetcher, ins Installer) (Result, error) {
	if (p.Type != "install" && p.Type != "uninstall") || !shaPattern.MatchString(p.SHA256) {
		return Result{}, fmt.Errorf("dastur amali yaroqsiz: %+v", p)
	}
	path := filepath.Join(dir, p.SHA256+".msi")
	defer func() { _ = os.Remove(path) }()
	refused, err := Download(ctx, p, path, fetch)
	if err != nil {
		return Result{}, err
	}
	if refused != nil {
		return *refused, nil
	}
	signer, err := ins.Verify(path)
	if err != nil {
		return Result{Outcome: Failed, Code: "unsigned"}, nil
	}
	if !slices.Contains(p.Publishers, signer) {
		return Result{Outcome: Failed, Code: "publisher_not_allowed"}, nil
	}

	runCtx, cancel := context.WithTimeout(ctx, RunTimeout)
	defer cancel()
	exit, err := ins.Run(runCtx, p.Type == "uninstall", path)
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return Result{Outcome: Failed, Code: "timeout"}, nil
	case err != nil:
		return Result{}, fmt.Errorf("msiexec ishga tushmadi: %w", err)
	case exit == 0:
		return Result{Outcome: Done}, nil
	case exit == exitRebootNeeded:
		return Result{Outcome: Done, RebootRequired: true}, nil
	case exit == exitUnknownProduct && p.Type == "uninstall":
		return Result{Outcome: Done, Code: "not_installed"}, nil
	}
	return Result{Outcome: Failed, Code: "msi_" + strconv.Itoa(exit)}, nil
}
