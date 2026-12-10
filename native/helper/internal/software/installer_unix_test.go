//go:build linux || darwin

package software

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestExecRunnerReportsOutputExitCodeAndCleanEnv(t *testing.T) {
	out, _, exit, err := execRunner(context.Background(), []string{"A=1"}, "/usr/bin/env")
	if err != nil || exit != 0 || strings.TrimSpace(out) != "A=1" {
		t.Fatalf("%q %d %v", out, exit, err)
	}
	if _, _, exit, err := execRunner(context.Background(), nil, "/bin/sh", "-c", "exit 7"); err != nil || exit != 7 {
		t.Fatalf("exit=%d err=%v", exit, err)
	}
	if _, _, _, err := execRunner(context.Background(), nil, "/yo'q/buyruq"); err == nil {
		t.Fatal("mavjud bo'lmagan buyruq xato qaytarmadi")
	}
}

func TestExecRunnerKeepsStdoutAndStderrApart(t *testing.T) {
	out, errOut, _, err := execRunner(context.Background(), nil, "/bin/sh", "-c", "echo name; echo warning >&2")
	if err != nil || out != "name\n" || errOut != "warning\n" {
		t.Fatalf("%q %q %v", out, errOut, err)
	}
}

func TestExecRunnerStopsWhenTheContextEnds(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, _, _, err := execRunner(ctx, nil, "/bin/sleep", "30")
	if !errors.Is(err, context.DeadlineExceeded) || time.Since(start) > 5*time.Second {
		t.Fatalf("err=%v took=%v", err, time.Since(start))
	}
}
