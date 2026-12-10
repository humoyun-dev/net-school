//go:build linux || darwin

package main

import (
	"bytes"
	"errors"
	"testing"

	"github.com/humoyun-dev/net-school/native/helper/internal/install"
)

func TestRunServiceUsageAndRootCheck(t *testing.T) {
	serves := 0
	serve := func() error { serves++; return nil }
	var stderr bytes.Buffer
	if code := runServiceWith([]string{"extra"}, func() int { return 0 }, serve, &stderr); code != install.ExitUsage || serves != 0 {
		t.Fatalf("code=%d serves=%d", code, serves)
	}
	if code := runServiceWith(nil, func() int { return 1000 }, serve, &stderr); code != install.ExitNotAdmin || serves != 0 {
		t.Fatalf("code=%d serves=%d: root bo'lmagan foydalanuvchi xizmatni ishga tushira olmaydi", code, serves)
	}
	if code := runServiceWith(nil, func() int { return 0 }, serve, &stderr); code != install.ExitOK || serves != 1 {
		t.Fatalf("code=%d serves=%d", code, serves)
	}
	if code := runServiceWith(nil, func() int { return 0 }, func() error { return errors.New("yiqildi") }, &stderr); code != install.ExitFailed {
		t.Fatalf("code=%d", code)
	}
}
