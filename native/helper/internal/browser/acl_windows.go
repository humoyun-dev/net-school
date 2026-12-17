//go:build windows

package browser

import (
	"errors"
	"fmt"
	"sort"
	"strings"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// policyKeySDDL — Chrome/Edge siyosat kalitlari uchun Windows'ning `SOFTWARE\Policies` huquqlari: hamma (brauzer
// oddiy foydalanuvchi va AppContainer sifatida) o'qiydi, faqat SYSTEM va Administrators yozadi; himoyalangan, bola
// kalitlar meros oladi. Ota kalitda meros ACE yo'q bo'lsa (2026-12-11 test PC: `Policies\Google` himoyalangan,
// Everyone to'liq) SYSTEM yaratgan kalitni faqat SYSTEM/Administrators o'qirdi va Chrome "No policies set" ko'rsatardi.
const policyKeySDDL = "O:BAD:PAI(A;CI;KA;;;SY)(A;CI;KA;;;BA)(A;CI;KR;;;AU)(A;CI;KR;;;AC)" +
	"(A;CI;KR;;;S-1-15-3-1024-1065365936-1281604716-3511738428-1654721687-432734479-3232135806-4053264122-3456934681)"

// policyKeys helper yozadigan siyosat kalitlari: ildizlar va to'liq egalikdagi ro'yxatlar (ota bolasidan oldin).
func policyKeys() []string {
	keys := []string{ChromePolicies, EdgePolicies}
	for k := range ownedLists {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// normSDDL "D:PAI(" va "D:P(" farqini olib tashlaydi (AI bayrog'ini Windows o'zi qo'yadi yoki qo'ymaydi).
func normSDDL(s string) string { return strings.Replace(s, "D:PAI(", "D:P(", 1) }

// secureKeys mavjud kalitlarga policyKeySDDL egasi va DACL'ini qo'yadi (object — "MACHINE" yoki test uchun
// `CURRENT_USER\...`). Biror kalit o'zgartirilgan bo'lsa true. Qaytib o'qilgan huquq mos kelmasa — xato (receipt
// `applied` bo'lmaydi: brauzer o'qiy olmaydigan qiymat qo'llangan emas).
func secureKeys(object string, keys []string) (bool, error) {
	want, err := windows.SecurityDescriptorFromString(policyKeySDDL)
	if err != nil {
		return false, err
	}
	owner, _, err := want.Owner()
	if err != nil {
		return false, err
	}
	dacl, _, err := want.DACL()
	if err != nil {
		return false, err
	}
	wantStr := normSDDL(want.String())
	const info = windows.OWNER_SECURITY_INFORMATION | windows.DACL_SECURITY_INFORMATION
	changed := false
	for _, key := range keys {
		name := object + `\` + key
		cur, err := windows.GetNamedSecurityInfo(name, windows.SE_REGISTRY_KEY, info)
		if errors.Is(err, windows.ERROR_FILE_NOT_FOUND) || errors.Is(err, windows.ERROR_PATH_NOT_FOUND) {
			continue
		}
		if err != nil {
			return false, fmt.Errorf("browser: %s huquqi o'qilmadi: %w", key, err)
		}
		if normSDDL(cur.String()) == wantStr {
			continue
		}
		if err := windows.SetNamedSecurityInfo(name, windows.SE_REGISTRY_KEY,
			info|windows.PROTECTED_DACL_SECURITY_INFORMATION, owner, nil, dacl, nil); err != nil {
			return false, fmt.Errorf("browser: %s huquqi qo'yilmadi: %w", key, err)
		}
		changed = true
		back, err := windows.GetNamedSecurityInfo(name, windows.SE_REGISTRY_KEY, info)
		if err != nil {
			return false, fmt.Errorf("browser: %s huquqi qaytib o'qilmadi: %w", key, err)
		}
		if got := normSDDL(back.String()); got != wantStr {
			return false, fmt.Errorf("browser: %s huquqi qaytib o'qilganda farq qildi: %s", key, got)
		}
	}
	return changed, nil
}

// ApplyHKLM rejani HKLM'ga qo'llaydi va siyosat kalitlari huquqini tiklaydi. Huquq tuzatilgan bo'lsa qiymatlar qayta
// yoziladi: Chrome DACL o'zgarishini kuzatmaydi, qiymat yozilishi esa siyosatni darhol qayta o'qitadi.
func ApplyHKLM(plan []Value) ([]string, error) {
	return applySecure(winRegistry{root: registry.LOCAL_MACHINE}, "MACHINE", plan)
}

func applySecure(reg winRegistry, object string, plan []Value) ([]string, error) {
	changed, err := Apply(reg, plan)
	if err != nil {
		return nil, err
	}
	fixed, err := secureKeys(object, policyKeys())
	if err != nil {
		return nil, err
	}
	if !fixed {
		return changed, nil
	}
	rules := map[string]bool{}
	for _, r := range changed {
		rules[r] = true
	}
	for _, v := range plan {
		if err := reg.Write(v.Key, v.Name, v.data()); err != nil {
			return nil, err
		}
		rules[v.Rule] = true
	}
	out := make([]string, 0, len(rules))
	for r := range rules {
		out = append(out, r)
	}
	sort.Strings(out)
	return out, nil
}
