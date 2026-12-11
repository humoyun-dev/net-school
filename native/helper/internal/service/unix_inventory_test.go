//go:build linux || darwin

package service

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/accounts"
	"github.com/humoyun-dev/net-school/native/helper/internal/hub"
)

func writeFS(t *testing.T, root, rel, content string) {
	t.Helper()
	p := filepath.Join(root, rel)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestLinuxAdminsAreGroupMembersAndPrimaryGroupUsers(t *testing.T) {
	root := t.TempDir()
	writeFS(t, root, "etc/passwd", ""+
		"root:x:0:0:root:/root:/bin/bash\n"+
		"alice:x:1000:1000:Alice:/home/alice:/bin/bash\n"+
		"bob:x:1001:1001::/home/bob:/bin/bash\n"+
		"carol:x:1002:27::/home/carol:/usr/sbin/nologin\n"+ // asosiy guruhi sudo (27)
		"dave:x:1003:1003::/home/dave:/bin/bash\n"+
		"ghost:x:1004:1004::/home/ghost:/bin/bash\n")
	writeFS(t, root, "etc/group", ""+
		"root:x:0:\n"+
		"sudo:x:27:alice,nobody-in-passwd\n"+
		"wheel:x:10:alice,bob\n"+ // alice ikki guruhda: bir marta
		"admin:x:115:\n"+
		"users:x:100:dave\n")
	sys := unixSystem{goos: "linux", root: root}
	admins, err := sys.Admins()
	if err != nil {
		t.Fatal(err)
	}
	want := []hub.AdminMember{
		{SID: "uid:1000", Name: "alice", Kind: accounts.KindLocal, Enabled: true},
		{SID: "uid:1001", Name: "bob", Kind: accounts.KindLocal, Enabled: true},
		{SID: "uid:1002", Name: "carol", Kind: accounts.KindLocal, Enabled: false},
	}
	if len(admins) != len(want) {
		t.Fatalf("admins = %+v", admins)
	}
	for i := range want {
		if admins[i] != want[i] {
			t.Fatalf("admins[%d] = %+v, want %+v", i, admins[i], want[i])
		}
	}
}

func TestLinuxHostReadsOSRelease(t *testing.T) {
	root := t.TempDir()
	writeFS(t, root, "etc/os-release", "NAME=\"Ubuntu\"\nVERSION_ID=\"22.04\"\nPRETTY_NAME=\"Ubuntu 22.04.4 LTS\"\n")
	domain, edition, build, err := unixSystem{goos: "linux", root: root}.Host()
	if err != nil || domain || edition != "Ubuntu 22.04.4 LTS" || build != 22 {
		t.Fatalf("domain=%v edition=%q build=%d err=%v", domain, edition, build, err)
	}
	// os-release yo'q: inventar yuborilmaydi emas, taxminiy qiymat (best effort).
	_, edition, build, err = unixSystem{goos: "linux", root: t.TempDir()}.Host()
	if err != nil || edition != "Linux" || build != 0 {
		t.Fatalf("edition=%q build=%d err=%v", edition, build, err)
	}
}

func darwinRun() *fakeRun {
	return &fakeRun{out: map[string]string{
		"dscl . -read /Groups/admin GroupMembership": "GroupMembership: root alice\n eve-missing\n",
		"dscl . -list /Users UniqueID":               "root                    0\nalice                   501\nbob                     502\n_www                    70\n",
		"sw_vers":                                    "ProductName:\t\tmacOS\nProductVersion:\t\t14.5\nBuildVersion:\t\t23F79\n",
	}}
}

func TestDarwinAdminsFromDsclAsUIDs(t *testing.T) {
	admins, err := unixSystem{goos: "darwin", run: darwinRun().run}.Admins()
	if err != nil {
		t.Fatal(err)
	}
	want := []hub.AdminMember{
		{SID: "uid:0", Name: "root", Kind: accounts.KindLocal, Enabled: false, Builtin: true},
		{SID: "uid:501", Name: "alice", Kind: accounts.KindLocal, Enabled: true},
	}
	if len(admins) != len(want) || admins[0] != want[0] || admins[1] != want[1] {
		t.Fatalf("admins = %+v", admins)
	}
}

func TestDarwinHostFromSwVers(t *testing.T) {
	domain, edition, build, err := unixSystem{goos: "darwin", run: darwinRun().run}.Host()
	if err != nil || domain || edition != "macOS 14.5" || build != 14 {
		t.Fatalf("domain=%v edition=%q build=%d err=%v", domain, edition, build, err)
	}
}

func TestInventoryCollectMarksConsoleUserAdmin(t *testing.T) {
	sys := unixSystem{goos: "darwin", run: darwinRun().run}
	inv, err := accounts.Collect(sys, 501, true)
	if err != nil || inv.ConsoleUser == nil || *inv.ConsoleUser != (hub.ConsoleUser{SID: "uid:501", Name: "alice", Admin: true}) {
		t.Fatalf("inv=%+v err=%v", inv, err)
	}
	inv, err = accounts.Collect(sys, 502, true)
	if err != nil || *inv.ConsoleUser != (hub.ConsoleUser{SID: "uid:502", Name: "bob", Admin: false}) {
		t.Fatalf("inv=%+v err=%v", inv, err)
	}
	inv, err = accounts.Collect(sys, 0, false)
	if err != nil || inv.ConsoleUser != nil || inv.DomainJoined || len(inv.Admins) != 2 {
		t.Fatalf("inv=%+v err=%v", inv, err)
	}
}
