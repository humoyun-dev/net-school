package service

import "time"

// WorkerStopTimeout Stop worker'dagi ishni (masalan hisob amalini) shuncha kutadi. Javob bermayotgan DC'ni kutayotgan
// Windows chaqiruvini to'xtatib bo'lmaydi; hisob amali undan keyin uzilsa ham jurnal tartibi (Users, jurnal,
// keyin Administrators'dan chiqarish) qayta yetkazishda tiklanadi.
const WorkerStopTimeout = 20 * time.Second

// Worker domen kontrollerini kutishi mumkin bo'lgan chaqiruvlarni (inventar, hisob amali, konsol foydalanuvchisi
// tekshiruvi) Step goroutine'idan tashqarida bajaradi: DC javob bermasa ham lock-state so'rovi, Lock.Tick va dars
// bloki to'xtamaydi. Bir vaqtda faqat bitta ish (single-flight); band bo'lsa so'rovchi keyingi Step'da qayta uradi.
//
// Egalik: ish (Go'ga berilgan funksiya) worker goroutine'ida bajariladi va xizmat holatiga tegmaydi — faqat o'zi
// olgan nusxalar bilan ishlaydi (hisob amalida jurnal shu ish tugaguncha worker'niki: AccountAgent unga
// tegmaydi). Ish qaytargan finish funksiyasi Step goroutine'ida (Poll) bajariladi va natijani holatga yozadi.
// Go, Busy va Poll faqat Step goroutine'idan, Stop esa Step tsikli tugagach chaqiriladi.
type Worker struct {
	jobs    chan func() func()
	results chan func()
	exited  chan struct{}
	busy    bool // ish berilgan, finish hali Poll'da bajarilmagan
}

func NewWorker() *Worker {
	// Ikkala kanal 1 o'rinli: bir vaqtda bitta ish, shuning uchun yuborish hech qachon kutmaydi.
	w := &Worker{jobs: make(chan func() func(), 1), results: make(chan func(), 1), exited: make(chan struct{})}
	go func() {
		defer close(w.exited)
		for job := range w.jobs {
			w.results <- job()
		}
	}()
	return w
}

// Go job'ni worker'ga beradi; false — boshqa ish hali tugamagan.
func (w *Worker) Go(job func() (finish func())) bool {
	if w.busy {
		return false
	}
	w.busy = true
	w.jobs <- job
	return true
}

// Busy ish berilgan va natijasi hali qo'llanmagan.
func (w *Worker) Busy() bool { return w.busy }

// Poll tugagan ishning finish'ini bajaradi (har Step boshida).
func (w *Worker) Poll() {
	select {
	case finish := <-w.results:
		w.busy = false
		finish()
	default:
	}
}

// Stop yangi ish qabul qilmaydi va bajarilayotganini timeout'gacha kutadi; false — ish hali tugamagan. Tugagan
// ishning finish'i bajarilmaydi (Step tsikli tugagan).
func (w *Worker) Stop(timeout time.Duration) bool {
	close(w.jobs)
	select {
	case <-w.exited:
		return true
	case <-time.After(timeout):
		return false
	}
}
