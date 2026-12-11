//go:build linux || darwin

package service

import "time"

// unixClock lock.Clock'ning Unix realizatsiyasi. Uptime tizim yuklanishidan beri (uyqu vaqtini ham sanaydigan
// manba, clock_*.go), shuning uchun lease devor soatini o'zgartirib cho'zilmaydi; BootID har boot'da o'zgaradi.
// Qiymat jarayon boshida bir marta o'qiladi.
type unixClock struct{ bootID string }

func newUnixClock() *unixClock { return &unixClock{bootID: readBootID()} }

func (*unixClock) Now() time.Time        { return time.Now() }
func (*unixClock) Uptime() time.Duration { return uptime() }
func (c *unixClock) BootID() string      { return c.bootID }
