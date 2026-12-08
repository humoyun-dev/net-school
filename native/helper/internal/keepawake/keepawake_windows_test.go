//go:build windows

package keepawake

import "testing"

func TestHoldSucceeds(t *testing.T) {
	release, err := Hold("NetSchool test")
	if err != nil {
		t.Fatal(err)
	}
	release()
}
