//go:build windows

package install

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"

	"github.com/humoyun-dev/net-school/native/helper/internal/accounts"
	"github.com/humoyun-dev/net-school/native/helper/internal/applocker"
	"github.com/humoyun-dev/net-school/native/helper/internal/layout"
)

const (
	// AppLockerRestoreCommand uninstall'ning SYSTEM vazifasi ishga tushiradigan subbuyruq (argumentsiz).
	AppLockerRestoreCommand = "applocker-restore"
	// appLockerTask vazifa nomi qat'iy (papkasiz: o'chirilgach Task Scheduler'da bo'sh papka qolmasin).
	appLockerTask = "NetSchoolAppLockerRestore"
	// appLockerTaskTimeout Restore: RemoveOurs va tekshiruv, har biri PowerShell timeout'igacha.
	appLockerTaskTimeout = 5 * time.Minute
	// maxTaskRun schtasks /tr qiymatining chegarasi.
	maxTaskRun = 261
)

func newAppBlock(p layout.Paths, out io.Writer) *applocker.Block {
	b := applocker.New(applocker.NewSystem(accounts.NewSystem().Host, p.HelperData), p.AppLockerJournal,
		p.AppxSnapshot, time.Now)
	b.Log = func(format string, args ...any) { fmt.Fprintf(out, "ogohlantirish: "+format+"\n", args...) }
	return b
}

// RestoreAppLocker `applocker-restore`: faqat Block.RestoreAll (SYSTEM sifatida, uninstall vazifasidan yoki IT
// admin qo'lda, runbook). Jurnalsiz ham bizning ParentID ostidagi yozuvlarni olib tashlaydi. Natija — xato matni
// yoki bo'sh — AppLockerRestoreResult fayliga: vazifaning chiqishini uninstall ko'rmaydi.
func RestoreAppLocker() error {
	p, err := Paths()
	if err != nil {
		return err
	}
	err = newAppBlock(p, io.Discard).RestoreAll()
	msg := ""
	if err != nil {
		msg = err.Error()
	}
	return errors.Join(err, writeAtomic(p.AppLockerRestoreResult, []byte(msg)))
}

// restoreAppLockerAsSystem o'rnatilgan helper'ning `applocker-restore`ini bir martalik SYSTEM vazifasi bilan
// bajaradi, natija faylini appLockerTaskTimeout'gacha kutadi; vazifa har holda o'chiriladi. Qoidalar olib
// tashlanganini chaqiruvchi (Block.RestoreVia) jurnaldan tekshiradi (jurnal bo'lmasa — shu natija faylidan).
func restoreAppLockerAsSystem(p layout.Paths, out io.Writer) error {
	if _, err := os.Stat(p.HelperExe); err != nil {
		return fmt.Errorf("o'rnatilgan helper topilmadi: %w", err)
	}
	run := `"` + p.HelperExe + `" ` + AppLockerRestoreCommand
	if len(run) > maxTaskRun {
		return fmt.Errorf("vazifa buyrug'i juda uzun (%d > %d belgi)", len(run), maxTaskRun)
	}
	system, err := windows.GetSystemDirectory()
	if err != nil {
		return err
	}
	schtasks := func(args ...string) error {
		raw, err := exec.Command(filepath.Join(system, "schtasks.exe"), args...).CombinedOutput()
		if err != nil {
			return fmt.Errorf("schtasks %s: %w: %s", args[0], err, strings.ToValidUTF8(strings.TrimSpace(string(raw)), "?"))
		}
		return nil
	}
	if err := removeIfExists(p.AppLockerRestoreResult); err != nil {
		return err
	}
	fmt.Fprintln(out, "AppLocker qoidalari SYSTEM vazifasi orqali olib tashlanmoqda")
	// /sc once /st 00:00 — o'tgan vaqt: vazifa o'zi hech qachon ishga tushmaydi, faqat /run bilan.
	if err := schtasks("/create", "/tn", appLockerTask, "/tr", run, "/sc", "once", "/st", "00:00", "/ru", "SYSTEM",
		"/f"); err != nil {
		return err
	}
	defer func() {
		if err := schtasks("/delete", "/tn", appLockerTask, "/f"); err != nil {
			fmt.Fprintf(out, "ogohlantirish: %v\n", err)
		}
	}()
	if err := schtasks("/run", "/tn", appLockerTask); err != nil {
		return err
	}
	for deadline := time.Now().Add(appLockerTaskTimeout); ; time.Sleep(time.Second) {
		raw, err := os.ReadFile(p.AppLockerRestoreResult)
		if err == nil {
			_ = os.Remove(p.AppLockerRestoreResult)
			if msg := strings.TrimSpace(string(raw)); msg != "" {
				return fmt.Errorf("SYSTEM vazifasi: %s", msg)
			}
			return nil
		}
		if time.Now().After(deadline) {
			_ = schtasks("/end", "/tn", appLockerTask)
			return fmt.Errorf("SYSTEM vazifasi %s ichida tugamadi", appLockerTaskTimeout)
		}
	}
}
