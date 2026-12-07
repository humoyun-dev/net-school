package hub

// P2h: helper status hisobotidagi inventar (`helperInventorySchema`): lokal Administrators a'zolari, konsol
// foydalanuvchisi va kompyuter haqida. Cheklovlarni (100 admin, nom uzunligi) `accounts.Collect` ta'minlaydi.
type AdminMember struct {
	SID     string `json:"sid"`
	Name    string `json:"name"`
	Kind    string `json:"kind"` // local | domain | group
	Enabled bool   `json:"enabled"`
	Builtin bool   `json:"builtin"`
}

// ConsoleUser faol konsol sessiyasiga kirgan hisob; Admin — sessiya tokeni Administrators'ni o'z ichiga oladi.
type ConsoleUser struct {
	SID   string `json:"sid"`
	Name  string `json:"name"`
	Admin bool   `json:"admin"`
}

type Inventory struct {
	Admins       []AdminMember `json:"admins"`
	ConsoleUser  *ConsoleUser  `json:"consoleUser"` // null — hech kim kirmagan
	DomainJoined bool          `json:"domainJoined"`
	Edition      string        `json:"edition"`
	Build        int           `json:"build"`
	// Demoted helper jurnalidagi o'tkazilgan va hali qaytarilmagan lokal hisoblar (bo'sh — maydon yuborilmaydi; eski
	// hub uni e'tiborsiz qoldiradi).
	Demoted []string `json:"demoted,omitempty"`
}
