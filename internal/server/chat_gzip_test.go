package server

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"io"
	"net/http/httptest"
	"reflect"
	"testing"
)

// TestAChatAnswerIsGzippedOnlyForAClientThatTakesIt is AC-004's helper: the same answer, plain for a client that does
// not ask, gzipped for one that does.
func TestAChatAnswerIsGzippedOnlyForAClientThatTakesIt(t *testing.T) {
	answer := map[string]any{"session_id": "abc", "turns": []any{map[string]any{"role": "user", "text": "hello"}}}
	call := func(accept string) *httptest.ResponseRecorder {
		req := httptest.NewRequest("GET", "/api/chat", nil)
		if accept != "" {
			req.Header.Set("Accept-Encoding", accept)
		}
		rec := httptest.NewRecorder()
		writeChatJSON(rec, req, answer)
		return rec
	}
	plain := call("")
	if plain.Header().Get("Content-Encoding") != "" || plain.Header().Get("Content-Type") != "application/json" {
		t.Fatalf("a client that takes no gzip: %v", plain.Header())
	}
	var want map[string]any
	if err := json.Unmarshal(plain.Body.Bytes(), &want); err != nil {
		t.Fatal(err)
	}
	zipped := call("gzip, deflate")
	if zipped.Header().Get("Content-Encoding") != "gzip" || zipped.Header().Get("Content-Type") != "application/json" || zipped.Header().Get("Vary") != "Accept-Encoding" {
		t.Fatalf("a client that takes gzip: %v", zipped.Header())
	}
	zr, err := gzip.NewReader(bytes.NewReader(zipped.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("the gzipped answer inflates to %v, want %v", got, want)
	}
}

func TestGzipRefusedWithQualityZeroIsNo(t *testing.T) {
	for header, want := range map[string]bool{
		"":                  false,
		"gzip":              true,
		"gzip;q=0":          false,
		"gzip; q=0.000":     false,
		"br, gzip; q=0.5":   true,
		"deflate, gzip;q=0": false,
		"GZIP;Q=0.0":        false,
		"x-gzip":            false,
		"gzip;q=0, br;q=1":  false,
		"deflate, br":       false,
	} {
		if got := acceptsGzip(header); got != want {
			t.Errorf("acceptsGzip(%q) = %v, want %v", header, got, want)
		}
	}
}
