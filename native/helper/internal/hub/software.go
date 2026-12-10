package hub

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"time"
)

// P2g: markaziy dastur o'rnatish amali (helperSoftwareActionSchema va helperSoftwareResultSchema).
const (
	softwareActionPath = "/api/v1/device/helper/software-action"
	packagePath        = "/api/v1/device/helper/packages/"
)

// downloadTimeout bitta paketni yuklash chegarasi (2 GiB sekin tarmoqda ham sig'adi).
const downloadTimeout = 2 * time.Hour

type SoftwareAction struct {
	ID   string `json:"id"`
	Type string `json:"type"`
	// Format paket turi (msi|nsu|deb|rpm|pkg); eski hub yubormaydi.
	Format string `json:"format"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
	// Publishers o'rnatishga ruxsat berilgan noshir sertifikatlari (hub server sozlamasidan).
	Publishers []string `json:"publishers"`
}

var shaPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)
var thumbPattern = regexp.MustCompile(`^[0-9a-f]{40}$`)

// ParseSoftwareAction hub javobini qat'iy tekshiradi; amal yo'q bo'lsa (nil, nil).
func ParseSoftwareAction(raw []byte) (*SoftwareAction, error) {
	var w struct {
		Action *SoftwareAction `json:"action"`
	}
	if err := json.Unmarshal(raw, &w); err != nil {
		return nil, fmt.Errorf("dastur amali javobi o'qilmadi: %w", err)
	}
	a := w.Action
	if a == nil {
		return nil, nil
	}
	if !actionIDPattern.MatchString(a.ID) || (a.Type != "install" && a.Type != "uninstall" && a.Type != "update") ||
		!shaPattern.MatchString(a.SHA256) || a.Size <= 0 {
		return nil, errors.New("dastur amali yaroqsiz (id, type, sha256 yoki size)")
	}
	switch a.Format {
	case "nsu", "deb", "rpm", "pkg":
	default:
		// Yo'q yoki noma'lum: MSI hisoblanadi (eski hub bilan moslik); o'rnatuvchi baribir rad etadi.
		a.Format = "msi"
	}
	for _, p := range a.Publishers {
		if !thumbPattern.MatchString(p) {
			return nil, errors.New("dastur amali yaroqsiz (publishers)")
		}
	}
	return a, nil
}

// SoftwareAction qurilmaning eng eski kutilayotgan dastur amali (yo'q bo'lsa nil).
func (c *Client) SoftwareAction(ctx context.Context) (*SoftwareAction, error) {
	res, err := c.do(ctx, http.MethodGet, softwareActionPath, nil)
	if err != nil {
		return nil, err
	}
	return ParseSoftwareAction(res.body)
}

// ReportSoftwareResult natijani yuboradi (204).
func (c *Client) ReportSoftwareResult(ctx context.Context, id string, result any) error {
	if !actionIDPattern.MatchString(id) {
		return fmt.Errorf("dastur amali ID'si yaroqsiz: %q", id)
	}
	body, err := json.Marshal(result)
	if err != nil {
		return err
	}
	_, err = c.do(ctx, http.MethodPut, softwareActionPath+"/"+id+"/result", body)
	return err
}

// Download paketni w'ga oqim bilan yozadi. Navbat (gate) faqat javob sarlavhasigacha band: hub imzoni shu paytda
// tekshirib bo'lgan, uzoq yuklash esa dars bloklash so'rovlarini kutdirmasligi kerak.
func (c *Client) Download(ctx context.Context, sha256 string, w io.Writer) error {
	if !shaPattern.MatchString(sha256) {
		return fmt.Errorf("paket SHA-256'si yaroqsiz: %q", sha256)
	}
	ctx, cancel := context.WithTimeout(ctx, downloadTimeout)
	defer cancel()
	resp, err := c.open(ctx, packagePath+sha256)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
		return statusError(&response{status: resp.StatusCode, body: raw})
	}
	_, err = io.Copy(w, resp.Body)
	return err
}

func (c *Client) open(ctx context.Context, path string) (*http.Response, error) {
	select {
	case c.gate <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-c.gate }()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.origin+path, nil)
	if err != nil {
		return nil, err
	}
	for name, values := range c.signer.Sign(http.MethodGet, path, nil) {
		req.Header[name] = values
	}
	// Umumiy mijozning Timeout'i tanani o'qishni ham cheklaydi; sarlavha kutish chegarasi transportda qoladi.
	streaming := &http.Client{Transport: c.http.Transport, CheckRedirect: c.http.CheckRedirect}
	return streaming.Do(req)
}
