// Package osrules P2h majburiy OS cheklovlarini (`os.*`) konsol foydalanuvchisiga qarab qo'llaydi va har yoqilgan
// qoida uchun rost natija beradi: amalda bo'lmagan qoida hech qachon `applied` emas. Toza mantiq: hamma Windows
// ishi portlar orqali.
package osrules

import (
	"bytes"
	"encoding/json"
	"errors"

	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

// Qoida kalitlari (RULE_KEYS).
const (
	keyStandardUser    = "os.standardUser"
	keyBlockAppInstall = "os.blockAppInstall"
	keyLockWallpaper   = "os.lockWallpaper"
)

// Receipt kodlari.
const (
	codeUserIsAdmin  = "user_is_admin"
	codeNoUserYet    = "no_user_yet"
	codeDetectFailed = "detect_failed"
	codeApplyFailed  = "apply_failed"
	codeSuspended    = "suspended"
)

// Wallpaper oboi qulfi: foydalanuvchi hive'i bo'yicha.
type Wallpaper interface {
	Lock(sid string) (changed bool, err error)
	Unlock(sid string) error
	UnlockAll() error
}

// AppBlock dastur o'rnatish taqiqi: mashina darajasida.
type AppBlock interface {
	// Apply allowed — taqiqdan istisno dasturlar (imzo bo'yicha ruxsat); ro'yxat o'zgarishi drift emas.
	Apply(allowed []hub.AllowedApp) (hub.RuleResult, bool)
	Suspend() error
	Restore() error
}

// Deps portlar. Wallpaper yoki AppBlock nil — qoida `unsupported`. LoadState/SaveState nil — holat saqlanmaydi.
type Deps struct {
	Wallpaper Wallpaper
	AppBlock  AppBlock
	LoadState func() ([]byte, error)
	SaveState func([]byte) error
	Log       func(format string, args ...any)
}

// state hech kim kirmagan paytda beriladigan oxirgi tekshirilgan natija uchun.
type state struct {
	Console *hub.ConsoleUser `json:"console,omitempty"`
	// Wallpaper admin bo'lmagan oxirgi konsol foydalanuvchisidagi qulf natijasi; qoida o'chsa tozalanadi.
	Wallpaper *hub.RuleResult `json:"wallpaper,omitempty"`
	// Unverified oxirgi konsol foydalanuvchisining admin holati aniqlanmagan: oldingisining natijasi kuchda emas.
	Unverified bool `json:"unverified,omitempty"`
}

// Engine bitta goroutine'dan (PolicyAgent) chaqiriladi.
type Engine struct {
	d      Deps
	loaded bool
	st     state
	saved  []byte
	// pending oxirgi apply'da AppBlock natijasi hali tekshirilmoqda (hub.RulePending): receipt yuborilmaydi.
	pending bool
	// lifted istisno tugagandan beri AppBlock hali `applied` bermagan: bu orada qoidalarni qayta yozish drift emas.
	lifted bool
}

func NewEngine(d Deps) *Engine {
	if d.Log == nil {
		d.Log = func(string, ...any) {}
	}
	return &Engine{d: d}
}

// Apply qoidalarni qo'llaydi. console nil — hozir hech kim kirmagan. Natijada faqat yoqilgan qoidalar; ikkinchi
// qiymat — portlar qayta yozgan (drift tuzatilgan) kalitlar.
func (e *Engine) Apply(r hub.OSRules, console *hub.ConsoleUser, suspended bool) (map[string]hub.RuleResult, []string) {
	e.load()
	if console != nil {
		c := *console
		e.st.Console, e.st.Unverified = &c, false
	}
	verdict := userVerdict(e.st.Console)
	if e.st.Unverified {
		verdict = failed(codeDetectFailed)
	}
	return e.apply(r, console, verdict, suspended)
}

// DetectFailed sid foydalanuvchisining admin holati aniqlanmaganda: foydalanuvchi hive'iga tegilmaydi, mashina
// darajasidagi taqiq baribir qo'llanadi. sid oxirgi tekshirilgan foydalanuvchi bo'lmasa uning natijasi bekor
// qilinadi; o'sha foydalanuvchining vaqtinchalik xatosi natijani saqlaydi.
func (e *Engine) DetectFailed(sid string, r hub.OSRules, suspended bool) (map[string]hub.RuleResult, []string) {
	e.load()
	if e.st.Console == nil || e.st.Console.SID != sid {
		e.st = state{Unverified: true}
	}
	return e.apply(r, nil, failed(codeDetectFailed), suspended)
}

// userVerdict konsol foydalanuvchisi bo'yicha natija (nil — hali hech kim kirmagan).
func userVerdict(u *hub.ConsoleUser) hub.RuleResult {
	switch {
	case u == nil:
		return failed(codeNoUserYet)
	case u.Admin:
		return failed(codeUserIsAdmin)
	}
	return hub.RuleResult{State: hub.RuleApplied}
}

func failed(code string) hub.RuleResult { return hub.RuleResult{State: hub.RuleFailed, Code: code} }

// Pending oxirgi Apply/DetectFailed'da dastur taqiqi natijasi hali tekshirilmoqda: chaqiruvchi receipt yubormay,
// tez orada qayta chaqiradi.
func (e *Engine) Pending() bool { return e.pending }

// ClearPending oxirgi natija eskirgan (chaqiruvchi konsol tekshiruvini kutmoqda): Pending false.
func (e *Engine) ClearPending() { e.pending = false }

func (e *Engine) apply(r hub.OSRules, console *hub.ConsoleUser, user hub.RuleResult, suspended bool) (map[string]hub.RuleResult, []string) {
	e.pending = false
	rules := map[string]hub.RuleResult{}
	var repaired []string
	if r.StandardUser {
		rules[keyStandardUser] = user
	}

	switch {
	case e.d.AppBlock == nil:
		if r.BlockAppInstall {
			rules[keyBlockAppInstall] = hub.RuleResult{State: hub.RuleUnsupported}
		}
	case !r.BlockAppInstall:
		e.logError("dastur taqiqini qaytarish", e.d.AppBlock.Restore())
	case suspended:
		e.lifted = true
		rules[keyBlockAppInstall] = failed(codeSuspended)
		if err := e.d.AppBlock.Suspend(); err != nil {
			e.logError("dastur taqiqini olib turish", err)
			rules[keyBlockAppInstall] = failed(codeApplyFailed)
		}
	default:
		result, changed := e.d.AppBlock.Apply(r.AllowedApps)
		if result.State == hub.RulePending {
			e.pending = true
			break
		}
		if result.State == hub.RuleApplied {
			if changed && !e.lifted {
				repaired = append(repaired, keyBlockAppInstall)
			}
			e.lifted = false
			// Taqiq mashina darajasida va administratorlarga ham amal qiladi (faqat SYSTEM ozod, egasi 2026-12-10):
			// konsol foydalanuvchisi kimligi natijani o'zgartirmaydi.
		}
		rules[keyBlockAppInstall] = result
	}

	// Oboi qulfi administratorga ham yoziladi (egasi 2026-12-11: admin hisobda ham to'siqsiz ishlasin); admin uni
	// olib tashlasa drift tsikli qaytaradi. Admin bo'lish oboi uchun xato emas.
	wall := user
	if user.Code == codeUserIsAdmin {
		wall = hub.RuleResult{State: hub.RuleApplied}
	}
	switch {
	case e.d.Wallpaper == nil:
		if r.LockWallpaper {
			rules[keyLockWallpaper] = hub.RuleResult{State: hub.RuleUnsupported}
		}
	case !r.LockWallpaper:
		e.logError("oboi qulfini qaytarish", e.d.Wallpaper.UnlockAll())
		e.st.Wallpaper = nil
	case console == nil:
		result := wall
		if wall.State == hub.RuleApplied {
			result = failed(codeNoUserYet)
			if e.st.Wallpaper != nil {
				result = *e.st.Wallpaper
			}
		}
		rules[keyLockWallpaper] = result
	default:
		changed, err := e.d.Wallpaper.Lock(console.SID)
		result := wall
		if err != nil {
			e.logError("oboi qulfi", err)
			result = failed(codeApplyFailed)
			var ce *CodedError
			if errors.As(err, &ce) {
				result = failed(ce.Code)
			}
		} else if changed {
			repaired = append(repaired, keyLockWallpaper)
		}
		e.st.Wallpaper = &result
		rules[keyLockWallpaper] = result
	}

	e.save()
	return rules, repaired
}

// load holatni bir marta o'qiydi. O'qish yiqilsa keyingi safar qayta uriniladi (save shungacha yozmaydi); buzuq
// fayl bo'sh holat deb olinadi.
func (e *Engine) load() {
	if e.loaded || e.d.LoadState == nil {
		return
	}
	raw, err := e.d.LoadState()
	if err != nil {
		e.logError("os holati o'qilmadi", err)
		return
	}
	e.loaded = true
	if len(raw) == 0 {
		return
	}
	var st state
	if err := json.Unmarshal(raw, &st); err != nil {
		e.logError("os holati buzuq", err)
		return
	}
	// Shu chaqiruvgacha yig'ilgan (o'qish yiqilgan paytdagi) yangiroq qiymatlar ustun.
	if e.st.Console == nil && !e.st.Unverified {
		e.st = st
	}
	e.saved = raw
}

func (e *Engine) save() {
	if !e.loaded || e.d.SaveState == nil {
		return
	}
	raw, err := json.Marshal(e.st)
	if err != nil || bytes.Equal(raw, e.saved) {
		return
	}
	if err := e.d.SaveState(raw); err != nil {
		e.logError("os holati saqlanmadi", err)
		return
	}
	e.saved = raw
}

func (e *Engine) logError(what string, err error) {
	if err != nil {
		e.d.Log("%s: %v", what, err)
	}
}
