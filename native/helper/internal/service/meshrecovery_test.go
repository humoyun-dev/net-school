package service

import (
	"errors"
	"testing"
	"time"
)

func TestMeshRecoveryRestartsOnlyAfterAContinuousOutage(t *testing.T) {
	off, on := false, true
	var r meshRecovery
	seen := func(at time.Duration, v *bool) bool { return r.Observe(at, v) }

	if seen(0, &off) || seen(3*time.Minute, &off) {
		t.Fatal("erta qayta ishga tushirdi")
	}
	// Hub bilmaydi (nil) — uzluksizlik uziladi.
	if seen(210*time.Second, nil) || seen(4*time.Minute, &off) || seen(7*time.Minute, &off) {
		t.Fatal("uzilgan kuzatuvdan keyin hisob qayta boshlanmadi")
	}
	if !seen(8*time.Minute, &off) {
		t.Fatal("4 daqiqa uzluksiz oflayn: qayta ishga tushmadi")
	}
	// Keyingi urinishlar siyraklashadi: 5, 10, 20, 40, 60, 60 daqiqa.
	at := 8 * time.Minute
	for _, wait := range []time.Duration{5, 10, 20, 40, 60, 60} {
		wait *= time.Minute
		if seen(at+wait-time.Second, &off) {
			t.Fatalf("%v dan oldin", wait)
		}
		at += wait
		if !seen(at, &off) {
			t.Fatalf("%v dan keyin urinmadi", wait)
		}
	}
	// Agent qaytdi: keyingi uzilishda yana 4 daqiqadan boshlanadi.
	seen(at+time.Minute, &on)
	seen(at+2*time.Minute, &off)
	if !seen(at+6*time.Minute, &off) {
		t.Fatal("tiklangandan keyin siyraklashuv nolga qaytmadi")
	}
}

// Hub agentni oflayn desa xizmat uni qayta ishga tushiradi; hub bilan aloqa yo'q bo'lsa tegmaydi.
func TestServiceRestartsAStuckMeshAgent(t *testing.T) {
	off := false
	h := newHarness(t)
	h.hub.state.MeshAgentOnline = &off
	h.steps(5 * 60)
	if h.mesh.restarts != 1 {
		t.Fatalf("restarts=%d", h.mesh.restarts)
	}
	h.hub.stateErr = errors.New("hub yo'q")
	h.steps(20 * 60)
	if h.mesh.restarts != 1 {
		t.Fatalf("aloqasiz ham qayta ishga tushirdi: %d", h.mesh.restarts)
	}
}
