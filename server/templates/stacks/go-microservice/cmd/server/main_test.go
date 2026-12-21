package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestAuditValidation(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/audit", strings.NewReader(`{"action":""}`))
	rec := httptest.NewRecorder()
	newRouter().ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", rec.Code)
	}
}
