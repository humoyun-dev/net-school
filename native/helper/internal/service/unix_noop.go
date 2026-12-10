//go:build linux || darwin

package service

import (
	"context"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
	"github.com/humoyun-dev/net-school/native/helper/internal/supervise"
)

// macOS va Linux'da klaviatura hook'i, process guard, Ctrl+Alt+Del bloki va reyestr siyosati yo'q (P2d 1-bo'lak):
// bu portlar hech narsa majburlamaydi va doim `off` deydi. Bloklashda Companion yumshoq overlay'ni o'zi ko'rsatadi
// (hub `hard_lock_unsupported`).

type noopGuard struct{}

func (noopGuard) Set(bool)         {}
func (noopGuard) Hook() string     { return hub.ComponentOff }
func (noopGuard) LastError() error { return nil }

type noopProcGuard struct{}

func (noopProcGuard) Start(uint32) error             { return nil }
func (noopProcGuard) Stop()                          {}
func (noopProcGuard) State() string                  { return hub.ComponentOff }
func (noopProcGuard) Stats() (uint64, uint64, error) { return 0, 0, nil }

type noopCAD struct{}

func (noopCAD) Start(context.Context)            {}
func (noopCAD) Probe()                           {}
func (noopCAD) Set(context.Context, bool) string { return hub.CADOff }
func (noopCAD) Pending() bool                    { return false }
func (noopCAD) Retry(context.Context)            {}
func (noopCAD) State() string                    { return hub.CADOff }
func (noopCAD) Reason() string                   { return "" }

// noopPolicy bloklash siyosati (reyestr kaliti) yo'q: ErrUnsupported orkestrga holat `off` ekanini aytadi.
type noopPolicy struct{}

func (noopPolicy) Apply(string) error { return ErrUnsupported }
func (noopPolicy) Restore() error     { return nil }
func (noopPolicy) Pending() bool      { return false }

// noopShell explorer.exe tushunchasi yo'q: process guard baseline'i kechiktirilmaydi.
type noopShell struct{}

func (noopShell) Ensure(Session) error          { return nil }
func (noopShell) Running(Session) (bool, error) { return true, nil }

// Receipt qoida kalitlari (osrules'dagi RULE_KEYS bilan bir xil).
const (
	ruleStandardUser    = "os.standardUser"
	ruleBlockAppInstall = "os.blockAppInstall"
	ruleLockWallpaper   = "os.lockWallpaper"
)

// unsupportedOS macOS'da yoqilgan `os.*` qoidalari uchun `unsupported/mdm_required` (hech narsa qo'llanmaydi:
// cheklovlar MDM profili bilan beriladi, egasi/IT qarori): receipt rost qoladi. Natija PolicyDeps.OS shartnomasi
// bo'yicha: tayyor va tekshirilgan, istisno ta'sir qilmaydi.
func unsupportedOS(r hub.OSRules, _ Session, _, _, _ bool) (map[string]hub.RuleResult, []string, bool, bool) {
	rules := map[string]hub.RuleResult{}
	for key, on := range map[string]bool{
		ruleStandardUser: r.StandardUser, ruleBlockAppInstall: r.BlockAppInstall, ruleLockWallpaper: r.LockWallpaper,
	} {
		if on {
			rules[key] = hub.RuleResult{State: hub.RuleUnsupported, Code: "mdm_required"}
		}
	}
	return rules, nil, true, true
}

// noopChild guard jarayoni yo'q (Unix'da guard pipe va hook yo'q).
type noopChild struct{}

func (noopChild) Move(Session, bool) {}
func (noopChild) State() string      { return supervise.StateStopped }
func (noopChild) LastError() error   { return nil }
