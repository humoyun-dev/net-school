//go:build linux || darwin

package service

import (
	"errors"
	"strings"
	"testing"
)

// fakeRun buyruqlarga (to'liq satr) tayyor javob beradi va chaqiruvlarni yozadi.
type fakeRun struct {
	out   map[string]string
	err   map[string]error
	calls []string
}

func (f *fakeRun) run(name string, args ...string) (string, error) {
	cmd := strings.TrimSpace(name + " " + strings.Join(args, " "))
	f.calls = append(f.calls, cmd)
	if err, ok := f.err[cmd]; ok {
		return "", err
	}
	return f.out[cmd], nil
}

func (f *fakeRun) ran(sub string) int {
	n := 0
	for _, c := range f.calls {
		if strings.Contains(c, sub) {
			n++
		}
	}
	return n
}

const loginctlList = `
      c1  42 gdm   seat0 tty1
       3 1000 alice seat0 tty2
       4 1001 bob   -     -
       5 1002 carol seat0 -
`

func showSession(user, active, class, remote string) string {
	return "Remote=" + remote + "\nUser=" + user + "\nActive=" + active + "\nClass=" + class + "\n"
}

func TestParseSessionListKeepsSeat0Rows(t *testing.T) {
	got := parseSessionList(loginctlList)
	if strings.Join(got, ",") != "c1,3,5" {
		t.Fatalf("got %v", got)
	}
	if got := parseSessionList("\n  \n"); len(got) != 0 {
		t.Fatalf("got %v", got)
	}
}

func TestLinuxConsoleIsTheActiveLocalUserSession(t *testing.T) {
	f := &fakeRun{out: map[string]string{
		"loginctl list-sessions --no-legend":                            loginctlList,
		"loginctl show-session c1 -p User -p Active -p Class -p Remote": showSession("42", "no", "greeter", "no"),
		"loginctl show-session 3 -p User -p Active -p Class -p Remote":  showSession("1000", "yes", "user", "no"),
		"loginctl show-session 5 -p User -p Active -p Class -p Remote":  showSession("1002", "no", "user", "no"),
	}}
	s, ok, err := activeLinuxConsole(f.run)
	if err != nil || !ok || s.ID != 1000 || s.UserSID != "uid:1000" {
		t.Fatalf("s=%+v ok=%v err=%v", s, ok, err)
	}
}

func TestLinuxConsoleSkipsGreeterRemoteRootAndInactive(t *testing.T) {
	f := &fakeRun{out: map[string]string{
		"loginctl list-sessions --no-legend":                            loginctlList,
		"loginctl show-session c1 -p User -p Active -p Class -p Remote": showSession("42", "yes", "greeter", "no"),
		"loginctl show-session 3 -p User -p Active -p Class -p Remote":  showSession("1000", "yes", "user", "yes"),
		"loginctl show-session 5 -p User -p Active -p Class -p Remote":  showSession("0", "yes", "user", "no"),
	}}
	if s, ok, err := activeLinuxConsole(f.run); err != nil || ok {
		t.Fatalf("s=%+v ok=%v err=%v: hech kim bo'lmasligi kerak", s, ok, err)
	}
	// Sessiya umuman yo'q.
	empty := &fakeRun{out: map[string]string{"loginctl list-sessions --no-legend": ""}}
	if _, ok, err := activeLinuxConsole(empty.run); err != nil || ok {
		t.Fatalf("ok=%v err=%v", ok, err)
	}
}

func TestLinuxConsoleReportsLoginctlFailure(t *testing.T) {
	f := &fakeRun{err: map[string]error{"loginctl list-sessions --no-legend": errors.New("loginctl yo'q")}}
	if _, _, err := activeLinuxConsole(f.run); err == nil {
		t.Fatal("xato kutilgan")
	}
	// Bitta sessiyani so'rab bo'lmasa ham xato (sessiya yo'q deb da'vo qilinmaydi).
	g := &fakeRun{
		out: map[string]string{"loginctl list-sessions --no-legend": "3 1000 alice seat0 tty2"},
		err: map[string]error{"loginctl show-session 3 -p User -p Active -p Class -p Remote": errors.New("busy")},
	}
	if _, _, err := activeLinuxConsole(g.run); err == nil {
		t.Fatal("xato kutilgan")
	}
}

func TestDarwinConsoleIsOwnerOfDevConsole(t *testing.T) {
	c := consoleSessions{goos: "darwin", owner: func() (uint32, error) { return 501, nil }}
	s, ok, err := c.ActiveConsole()
	if err != nil || !ok || s.ID != 501 || s.UserSID != "uid:501" {
		t.Fatalf("s=%+v ok=%v err=%v", s, ok, err)
	}
	// Kirish oynasida /dev/console egasi root.
	c.owner = func() (uint32, error) { return 0, nil }
	if _, ok, err := c.ActiveConsole(); err != nil || ok {
		t.Fatalf("ok=%v err=%v", ok, err)
	}
	c.owner = func() (uint32, error) { return 0, errors.New("stat") }
	if _, _, err := c.ActiveConsole(); err == nil {
		t.Fatal("xato kutilgan")
	}
}
