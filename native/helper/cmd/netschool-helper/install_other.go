//go:build !windows

package main

import (
	"fmt"
	"io"
)

func runAppLockerRestore(args []string, _, stderr io.Writer) int {
	if len(args) != 0 {
		fmt.Fprintln(stderr, "usage: netschool-helper applocker-restore")
		return 2
	}
	fmt.Fprintln(stderr, "applocker-restore faqat Windows'da ishlaydi")
	return 2
}
