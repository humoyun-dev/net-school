package service

import "time"

// MeshAgent xizmati "Running" bo'lib, hub'ga ulanmay qotib qolishi mumkin (uyqudan keyin kuzatilgan): buni faqat hub
// biladi. Odatdagi yuklanish va qayta ulanish ~1 daqiqa, shuning uchun meshOutage kutiladi.
const (
	meshOutage      = 4 * time.Minute
	meshBackoff     = 5 * time.Minute
	meshBackoffMost = time.Hour
)

type meshRecovery struct {
	down          bool
	since         time.Duration
	next, backoff time.Duration
}

// Observe hub'ning "agent ulanganmi" javobi (nil — bilmaydi). true — xizmatni qayta ishga tushirish kerak.
func (r *meshRecovery) Observe(now time.Duration, online *bool) bool {
	if online == nil || *online {
		r.down = false
		if online != nil {
			r.next, r.backoff = 0, 0
		}
		return false
	}
	if !r.down {
		r.down, r.since = true, now
	}
	if now-r.since < meshOutage || now < r.next {
		return false
	}
	r.backoff = min(max(2*r.backoff, meshBackoff), meshBackoffMost)
	r.next = now + r.backoff
	return true
}
