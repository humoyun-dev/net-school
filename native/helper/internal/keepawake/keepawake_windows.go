//go:build windows

// Package keepawake sinf kompyuterini bo'sh turganda uxlab qolishdan saqlaydi: uyquda masofaviy ko'rish, boshqarish va
// bloklash ishlamaydi. Ekran o'chishi mumkin. Foydalanuvchi o'zi bosgan "Sleep", quvvat tugmasi va qopqoq yopilishi
// to'xtatilmaydi. So'rov jarayon tugashi bilan o'z-o'zidan bekor bo'ladi (`powercfg /requests`da ko'rinadi).
package keepawake

import (
	"fmt"
	"unsafe"

	"golang.org/x/sys/windows"
)

const (
	contextSimpleString = 0x1 // POWER_REQUEST_CONTEXT_SIMPLE_STRING
	systemRequired      = 1   // PowerRequestSystemRequired
)

// reasonContext REASON_CONTEXT: union eng katta a'zosi (Detailed: HMODULE, ULONG, ULONG, LPWSTR*) o'lchamida.
type reasonContext struct {
	version uint32
	flags   uint32
	reason  *uint16
	_       [3]uintptr
}

var (
	kernel32   = windows.NewLazySystemDLL("kernel32.dll")
	procCreate = kernel32.NewProc("PowerCreateRequest")
	procSet    = kernel32.NewProc("PowerSetRequest")
)

// Hold uyquni taqiqlaydi; qaytgan funksiya so'rovni bekor qiladi.
func Hold(reason string) (func(), error) {
	text, err := windows.UTF16PtrFromString(reason)
	if err != nil {
		return nil, err
	}
	ctx := reasonContext{flags: contextSimpleString, reason: text}
	h, _, err := procCreate.Call(uintptr(unsafe.Pointer(&ctx)))
	handle := windows.Handle(h)
	if handle == windows.InvalidHandle {
		return nil, fmt.Errorf("PowerCreateRequest: %w", err)
	}
	if ok, _, err := procSet.Call(h, systemRequired); ok == 0 {
		_ = windows.CloseHandle(handle)
		return nil, fmt.Errorf("PowerSetRequest: %w", err)
	}
	// Handle yopilsa so'rov ham bekor bo'ladi.
	return func() { _ = windows.CloseHandle(handle) }, nil
}
