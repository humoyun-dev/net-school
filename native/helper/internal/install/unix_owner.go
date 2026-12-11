//go:build !windows

package install

import (
	"io/fs"
	"syscall"
)

// ownerUID fayl egasining uid'i; ma'lum bo'lmasa ok=false.
func ownerUID(fi fs.FileInfo) (uint32, bool) {
	st, ok := fi.Sys().(*syscall.Stat_t)
	if !ok {
		return 0, false
	}
	return st.Uid, true
}
