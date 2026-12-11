//go:build windows

package browser

import (
	"fmt"
	"reflect"
	"testing"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

func setDACL(t *testing.T, object, key, sddl string, protected bool) {
	t.Helper()
	k, _, err := registry.CreateKey(registry.CURRENT_USER, object[len(`CURRENT_USER\`):]+`\`+key, registry.ALL_ACCESS)
	if err != nil {
		t.Fatal(err)
	}
	k.Close()
	sd, err := windows.SecurityDescriptorFromString(sddl)
	if err != nil {
		t.Fatal(err)
	}
	dacl, _, err := sd.DACL()
	if err != nil {
		t.Fatal(err)
	}
	info := windows.SECURITY_INFORMATION(windows.DACL_SECURITY_INFORMATION)
	if protected {
		info |= windows.PROTECTED_DACL_SECURITY_INFORMATION
	}
	if err := windows.SetNamedSecurityInfo(object+`\`+key, windows.SE_REGISTRY_KEY, info, nil, nil, dacl, nil); err != nil {
		t.Fatal(err)
	}
}

func sddlOf(t *testing.T, object, key string) string {
	t.Helper()
	sd, err := windows.GetNamedSecurityInfo(object+`\`+key, windows.SE_REGISTRY_KEY,
		windows.OWNER_SECURITY_INFORMATION|windows.DACL_SECURITY_INFORMATION)
	if err != nil {
		t.Fatal(err)
	}
	return normSDDL(sd.String())
}

// 2026-12-11 test PC: `Policies\Google` himoyalangan va meros ACE'siz, Chrome ildizi Everyone to'liq — helper yaratgan
// URLBlocklist'ni oddiy foydalanuvchi (Chrome) o'qiy olmasdi. applySecure huquqni tiklaydi, ikkinchi marta tegmaydi.
func TestApplySecureMakesChromePolicyReadable(t *testing.T) {
	prefix := fmt.Sprintf(`Software\NetSchoolTest\acl-%d`, time.Now().UnixNano())
	t.Cleanup(func() { deleteTree(registry.CURRENT_USER, prefix) })
	object := `CURRENT_USER\` + prefix
	setDACL(t, object, `SOFTWARE\Policies\Google`, "D:(A;;KA;;;WD)(A;;KA;;;BA)", true)
	setDACL(t, object, ChromePolicies, "D:(A;;KA;;;WD)(A;;KA;;;BA)", false)
	reg := winRegistry{root: registry.CURRENT_USER, prefix: prefix}
	p := policy(false, "allowed", "allowed", "", "")
	p.Web.Blocked = []string{"*.youtube.com"}
	plan := Plan(p, "")

	changed, err := applySecure(reg, object, plan)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(changed, []string{RuleWebBlocked}) {
		t.Fatalf("changed = %v", changed)
	}
	sd, _ := windows.SecurityDescriptorFromString(policyKeySDDL)
	want := normSDDL(sd.String())
	for _, key := range []string{ChromePolicies, ChromePolicies + `\URLBlocklist`, EdgePolicies + `\URLBlocklist`} {
		if got := sddlOf(t, object, key); got != want {
			t.Fatalf("%s = %s, want %s", key, got, want)
		}
	}
	if v, ok, err := reg.Read(ChromePolicies+`\URLBlocklist`, "1"); err != nil || !ok || v != "youtube.com" {
		t.Fatalf("URLBlocklist = %v %v %v", v, ok, err)
	}
	again, err := applySecure(reg, object, plan)
	if err != nil || len(again) != 0 {
		t.Fatalf("again = %v %v", again, err)
	}
}

// Kalit yo'q bo'lsa (brauzer siyosati yozilmagan) huquq qo'yilmaydi va xato yo'q.
func TestSecureKeysSkipsMissingKeys(t *testing.T) {
	prefix := fmt.Sprintf(`Software\NetSchoolTest\acl-missing-%d`, time.Now().UnixNano())
	if fixed, err := secureKeys(`CURRENT_USER\`+prefix, policyKeys()); err != nil || fixed {
		t.Fatalf("fixed = %v, err = %v", fixed, err)
	}
}
