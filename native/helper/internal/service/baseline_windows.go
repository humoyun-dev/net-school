//go:build windows

package service

import (
	"context"
	"errors"
	"os"
	"time"

	"github.com/humoyun-dev/net-school/native/helper/internal/accounts"
	"github.com/humoyun-dev/net-school/native/helper/internal/applocker"
	"github.com/humoyun-dev/net-school/native/helper/internal/browser"
	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
	"github.com/humoyun-dev/net-school/native/helper/internal/osrules"
	"github.com/humoyun-dev/net-school/native/helper/internal/policy"
)

// newBaselineAgent P2c bazaviy siyosat agentini Windows portlari bilan yig'adi: hub (helper kaliti), helper
// katalogidagi kesh va OS holati (Step faqat katalog tekshirilgach chaqiriladi), HKLM brauzer siyosatlari, host
// manifest'i va OS cheklovlari (konsol foydalanuvchisi worker'da aniqlanadi; AppLocker MDM bridge orqali, o'z
// goroutine'ida).
func newBaselineAgent(p paths, h PolicyHub, system accounts.System, worker *Worker, warn func(string, ...any)) *PolicyAgent {
	reg := browser.NewRegistry()
	apps := applocker.New(applocker.NewSystem(system.Host, p.helperData), p.appLockerJournal, p.appxSnapshot, time.Now)
	apps.Log = warn
	engine := osrules.NewEngine(osrules.Deps{
		Wallpaper: osrules.NewWallpaper(policy.NewRegistry(), p.helperData),
		AppBlock:  applocker.NewAsync(apps),
		LoadState: func() ([]byte, error) { return readOptional(p.osState) },
		SaveState: func(raw []byte) error { return writeReplace(p.osState, raw) },
		Log:       warn,
	})
	return NewPolicyAgent(PolicyDeps{
		Fetch: func(ctx context.Context) ([]byte, error) {
			_, raw, err := h.BaselinePolicyRaw(ctx)
			return raw, err
		},
		Report:    h.ReportPolicyReceipt,
		LoadCache: func() ([]byte, error) { return readOptional(p.baselineCache) },
		SaveCache: func(raw []byte) error { return writeReplace(p.baselineCache, raw) },
		Apply: func(pol hub.BaselinePolicy) ([]string, error) {
			manifest := ""
			if pol.Browser.Managed {
				path, err := browser.WriteHostManifest(p.browserDir, browser.HostManifest(p.helperExe, pol.Extensions))
				if err != nil {
					return nil, err
				}
				manifest = path
			}
			return browser.Apply(reg, browser.Plan(pol, manifest))
		},
		Unmanaged: browser.UnmanagedRunning,
		OS:        osPort(engine, system.Console, worker, warn),
		OSPending: engine.Pending,
		Log:       warn,
	})
}

// readOptional fayl yo'q bo'lsa (nil, nil).
func readOptional(path string) ([]byte, error) {
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	return raw, err
}

// writeReplace yarim yozilgan fayl qolmasligi uchun vaqtincha fayl orqali yozadi.
func writeReplace(path string, raw []byte) error {
	tmp := path + ".new"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
