package service

import (
	"errors"
	"os"
)

// readOptional fayl yo'q bo'lsa (nil, nil).
func readOptional(path string) ([]byte, error) {
	raw, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	return raw, err
}

// writeReplace yarim yozilgan fayl qolmasligi uchun vaqtincha fayl orqali yozadi.
func writeReplace(path string, raw []byte) error {
	tmp := path + ".new"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
