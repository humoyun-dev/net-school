package hub

import (
	"context"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"
)

const actionID = "0b6c1f3e-5a2d-4c8b-9e1f-2a3b4c5d6e7f"

func TestParseAccountAction(t *testing.T) {
	body := func(id, typ, accounts string) []byte {
		return []byte(`{"action":{"id":"` + id + `","type":"` + typ + `","accounts":` + accounts + `}}`)
	}
	a, err := ParseAccountAction(body(actionID, "demote", `["student","O'quvchi 2"]`))
	if err != nil || !reflect.DeepEqual(a, &AccountAction{ID: actionID, Type: "demote", Accounts: []string{"student", "O'quvchi 2"}}) {
		t.Fatalf("a=%+v err=%v", a, err)
	}
	if a, err := ParseAccountAction([]byte(`{"action":null}`)); err != nil || a != nil {
		t.Fatalf("a=%+v err=%v", a, err)
	}
	for _, bad := range [][]byte{
		[]byte(`{`),
		body(actionID, "delete", `["student"]`),
		body(actionID, "demote", `[]`),
		body(actionID, "demote", `[""]`),
		body(actionID, "demote", `["  "]`),
		body(actionID, "demote", `["PC\\student"]`),
		body(actionID, "restore", `["a/b"]`),
		body(actionID, "restore", `["a@b"]`),
		body(actionID, "demote", `["a\u0000b"]`),
		body(actionID, "demote", `["`+strings.Repeat("a", 105)+`"]`),
		body(actionID, "demote", `["1","2","3","4","5","6","7","8","9","10","11"]`),
		body("../status", "demote", `["student"]`),
	} {
		if a, err := ParseAccountAction(bad); err == nil || a != nil {
			t.Fatalf("%s qabul qilindi: %+v", bad, a)
		}
	}
}

func TestAccountActionClient(t *testing.T) {
	pki := loopbackPKI(t)
	signer, key := helperSigner(t, time.Now)
	var uri, method string
	var headers http.Header
	var body []byte
	srv := startHub(t, pki, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		uri, method, headers = r.URL.RequestURI(), r.Method, r.Header.Clone()
		body, _ = io.ReadAll(r.Body)
		if r.Method == http.MethodPut {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		io.WriteString(w, `{"action":{"id":"`+actionID+`","type":"restore","accounts":["student"]}}`)
	}))
	c := newTestClient(t, srv, pki.caPEM, signer)
	a, err := c.AccountAction(context.Background())
	if err != nil || a == nil || a.Type != AccountRestore || uri != "/api/v1/device/helper/account-action" {
		t.Fatalf("a=%+v err=%v uri=%s", a, err, uri)
	}
	verifySignature(t, key, "GET", uri, headers, nil)

	err = c.ReportAccountResult(context.Background(), actionID, []AccountResult{
		{Account: "student", Outcome: OutcomeDone}, {Account: "x", Outcome: OutcomeFailed, Code: "not_journaled"},
	})
	if err != nil || method != "PUT" || uri != "/api/v1/device/helper/account-action/"+actionID+"/result" {
		t.Fatalf("err=%v %s %s", err, method, uri)
	}
	verifySignature(t, key, method, uri, headers, body)
	want := `{"results":[{"account":"student","outcome":"done"},{"account":"x","outcome":"failed","code":"not_journaled"}]}`
	if string(body) != want {
		t.Fatalf("body = %s", body)
	}
}

func TestLockStateCarriesAccountAction(t *testing.T) {
	pki := loopbackPKI(t)
	signer, _ := helperSigner(t, time.Now)
	body := `{"locked":false,"sequence":null,"leaseSeconds":120,"accountAction":"` + actionID + `"}`
	srv := startHub(t, pki, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, body) }))
	state, err := newTestClient(t, srv, pki.caPEM, signer).LockState(context.Background())
	if err != nil || state.AccountAction == nil || *state.AccountAction != actionID {
		t.Fatalf("state=%+v err=%v", state, err)
	}
}
