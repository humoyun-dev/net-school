package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// P2h: lokal admin hisobni standartga o'tkazish va qaytarish amali (helperAccountActionSchema va
// helperAccountResultSchema).
const accountActionPath = "/api/v1/device/helper/account-action"

// AccountAction.Type qiymatlari.
const (
	AccountDemote  = "demote"
	AccountRestore = "restore"
)

// AccountResult.Outcome qiymatlari.
const (
	OutcomeDone   = "done"
	OutcomeFailed = "failed"
)

// localAccountNameSchema va so'rov chegaralari.
const (
	maxAccounts    = 10
	maxAccountName = 104
)

type AccountAction struct {
	ID       string   `json:"id"`
	Type     string   `json:"type"`
	Accounts []string `json:"accounts"`
}

// AccountResult bitta so'ralgan hisobning natijasi; Account so'rovdagi nomning aynan o'zi.
type AccountResult struct {
	Account string `json:"account"`
	Outcome string `json:"outcome"`
	Code    string `json:"code,omitempty"`
}

// actionIDPattern amal ID'si so'rov yo'liga qo'shiladi, shuning uchun faqat UUID.
var actionIDPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

// ParseAccountAction hub javobini o'qiydi va qat'iy tekshiradi: nomlar faqat lokal (domen ajratgichisiz). Amal
// yo'q bo'lsa (nil, nil).
func ParseAccountAction(raw []byte) (*AccountAction, error) {
	var w struct {
		Action *AccountAction `json:"action"`
	}
	if err := json.Unmarshal(raw, &w); err != nil {
		return nil, fmt.Errorf("hisob amali javobi o'qilmadi: %w", err)
	}
	a := w.Action
	if a == nil {
		return nil, nil
	}
	if !actionIDPattern.MatchString(a.ID) || (a.Type != AccountDemote && a.Type != AccountRestore) ||
		len(a.Accounts) == 0 || len(a.Accounts) > maxAccounts {
		return nil, errors.New("hisob amali yaroqsiz (id, type yoki hisoblar soni)")
	}
	for _, name := range a.Accounts {
		if strings.TrimSpace(name) == "" || utf8.RuneCountInString(name) > maxAccountName ||
			strings.ContainsAny(name, `\/@`) || strings.ContainsFunc(name, unicode.IsControl) {
			return nil, fmt.Errorf("hisob amalida yaroqsiz nom: %q", name)
		}
	}
	return a, nil
}

// AccountAction qurilmaning eng eski kutilayotgan hisob amali (yo'q bo'lsa nil).
func (c *Client) AccountAction(ctx context.Context) (*AccountAction, error) {
	res, err := c.do(ctx, http.MethodGet, accountActionPath, nil)
	if err != nil {
		return nil, err
	}
	return ParseAccountAction(res.body)
}

// ReportAccountResult amal natijasini yuboradi (204).
func (c *Client) ReportAccountResult(ctx context.Context, id string, r []AccountResult) error {
	if !actionIDPattern.MatchString(id) {
		return fmt.Errorf("hisob amali ID'si yaroqsiz: %q", id)
	}
	body, err := json.Marshal(struct {
		Results []AccountResult `json:"results"`
	}{r})
	if err != nil {
		return err
	}
	_, err = c.do(ctx, http.MethodPut, accountActionPath+"/"+id+"/result", body)
	return err
}
