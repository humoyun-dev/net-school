package layout

import "testing"

func TestLayoutPathsPerOSMatchTheSpec(t *testing.T) {
	cases := map[string]map[string]string{
		"linux": {
			"helperExe": "/opt/netschool/helper/netschool-helper", "companion": "/opt/netschool/companion",
			"data": "/var/lib/netschool/helper", "key": "/var/lib/netschool/helper/helper.key",
		},
		"darwin": {
			"helperExe": "/Library/NetSchool/helper/netschool-helper", "companion": "/Library/NetSchool/companion",
			"data": "/Library/Application Support/NetSchool/helper", "key": "/Library/Application Support/NetSchool/helper/helper.key",
		},
	}
	for goos, want := range cases {
		p, err := ForOS(goos)
		if err != nil {
			t.Fatal(err)
		}
		got := map[string]string{"helperExe": p.HelperExe, "companion": p.CompanionDir, "data": p.HelperData, "key": p.HelperKey}
		for k, v := range want {
			if got[k] != v {
				t.Errorf("%s %s = %q, want %q", goos, k, got[k], v)
			}
		}
	}
	wantExe := map[string]string{
		"linux":  "/opt/netschool/companion/netschool-companion",
		"darwin": "/Library/NetSchool/companion/NetSchool Companion.app/Contents/MacOS/NetSchool Companion",
	}
	for goos, want := range wantExe {
		if p, _ := ForOS(goos); p.CompanionExe != want {
			t.Errorf("%s CompanionExe = %q, want %q", goos, p.CompanionExe, want)
		}
	}
	if _, err := ForOS("windows"); err == nil {
		t.Error("windows uchun ForOS xato qaytarishi kerak")
	}
}

func TestHelperExeNameDependsOnOS(t *testing.T) {
	for goos, want := range map[string]string{"windows": "netschool-helper.exe", "linux": "netschool-helper", "darwin": "netschool-helper"} {
		if got := HelperExeName(goos); got != want {
			t.Errorf("%s: %q, want %q", goos, got, want)
		}
	}
}

func TestWindowsPathsUnchanged(t *testing.T) {
	p := New(`C:\Program Files`, `C:\ProgramData`, `C:\Windows`)
	if p.HelperExe != `C:\Program Files\NetSchool\helper\netschool-helper.exe` || p.HelperKey != `C:\ProgramData\NetSchool\helper\helper.key` {
		t.Fatalf("%q %q", p.HelperExe, p.HelperKey)
	}
}
