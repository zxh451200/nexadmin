package website

import (
	"errors"
	"net/http"
	"testing"
	"time"

	"nexadmin/core/database"
	"nexadmin/core/response"
)

func TestNavOrderConflict(t *testing.T) {
	t1 := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)
	t2 := t1.Add(time.Minute)
	rows := []Nav{
		{PlatformModel: database.PlatformModel{ID: 1, UpdatedAt: t1}},
		{PlatformModel: database.PlatformModel{ID: 2, UpdatedAt: t2}},
	}

	cases := []struct {
		name    string
		items   []NavOrderItem
		wantErr bool
	}{
		{
			name: "no version field keeps legacy compatibility",
			items: []NavOrderItem{
				{ID: 1, Sort: 10},
				{ID: 2, Sort: 20},
			},
		},
		{
			name: "matching versions pass",
			items: []NavOrderItem{
				{ID: 1, Sort: 10, UpdatedAt: &t1},
				{ID: 2, Sort: 20, UpdatedAt: &t2},
			},
		},
		{
			name: "stale version returns 409",
			items: []NavOrderItem{
				{ID: 1, Sort: 10, UpdatedAt: &t2},
			},
			wantErr: true,
		},
		{
			name: "unknown row with version returns 409",
			items: []NavOrderItem{
				{ID: 99, Sort: 10, UpdatedAt: &t1},
			},
			wantErr: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := navOrderConflict(rows, tc.items)
			if !tc.wantErr {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			var apiErr *response.Error
			if !errors.As(err, &apiErr) || apiErr.Status != http.StatusConflict || apiErr.Key != "website.nav_conflict" {
				t.Fatalf("expected 409 website.nav_conflict, got %v", err)
			}
		})
	}
}

func TestProductCategoryOrderConflict(t *testing.T) {
	t1 := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)
	t2 := t1.Add(time.Minute)
	rows := []ProductCategory{
		{PlatformModel: database.PlatformModel{ID: 1, UpdatedAt: t1}},
		{PlatformModel: database.PlatformModel{ID: 2, UpdatedAt: t2}},
	}
	if err := productCategoryOrderConflict(rows, []ProductCategoryOrderItem{{ID: 1, Sort: 10}}); err != nil {
		t.Fatalf("legacy request without version should pass, got %v", err)
	}
	if err := productCategoryOrderConflict(rows, []ProductCategoryOrderItem{{ID: 1, Sort: 10, UpdatedAt: &t1}}); err != nil {
		t.Fatalf("matching version should pass, got %v", err)
	}
	err := productCategoryOrderConflict(rows, []ProductCategoryOrderItem{{ID: 2, Sort: 10, UpdatedAt: &t1}})
	var apiErr *response.Error
	if !errors.As(err, &apiErr) || apiErr.Status != http.StatusConflict || apiErr.Key != "website.product_category_conflict" {
		t.Fatalf("expected 409 website.product_category_conflict, got %v", err)
	}
}
