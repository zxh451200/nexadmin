package idgen

import (
	"encoding/json"
	"sync"
	"testing"
)

func TestNewNodeBounds(t *testing.T) {
	for _, node := range []int64{-1, MaxNode + 1} {
		if _, err := New(node); err == nil {
			t.Fatalf("expected node %d to be rejected", node)
		}
	}
	for _, node := range []int64{0, MaxNode} {
		if _, err := New(node); err != nil {
			t.Fatalf("expected node %d to be accepted: %v", node, err)
		}
	}
}

func TestNextConcurrentProducesUniqueIDs(t *testing.T) {
	g, err := New(1)
	if err != nil {
		t.Fatal(err)
	}
	const workers, each = 8, 500
	out := make(chan ID, workers*each)
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < each; j++ {
				id, err := g.Next()
				if err != nil {
					t.Error(err)
					return
				}
				out <- id
			}
		}()
	}
	wg.Wait()
	close(out)

	seen := make(map[ID]bool, workers*each)
	for id := range out {
		if id <= 0 {
			t.Fatalf("id must be positive, got %d", id)
		}
		if seen[id] {
			t.Fatalf("duplicate id %d", id)
		}
		seen[id] = true
	}
	if len(seen) != workers*each {
		t.Fatalf("got %d ids, want %d", len(seen), workers*each)
	}
}

func TestParseRoundTripAndBadInput(t *testing.T) {
	g, err := New(2)
	if err != nil {
		t.Fatal(err)
	}
	id, err := g.Next()
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range []string{id.String(), "  " + id.String() + "  "} {
		got, err := Parse(s)
		if err != nil || got != id {
			t.Fatalf("Parse(%q) = %d, %v, want %d", s, got, err, id)
		}
	}
	for _, s := range []string{"", "abc", "12.5", "0x10", "99999999999999999999999"} {
		if _, err := Parse(s); err == nil {
			t.Fatalf("expected Parse(%q) to fail", s)
		}
	}
}

func TestIDJSONIsStringAndAcceptsBothForms(t *testing.T) {
	id := ID(123456789012345678)
	b, err := json.Marshal(id)
	if err != nil {
		t.Fatal(err)
	}
	if string(b) != `"123456789012345678"` {
		t.Fatalf("Marshal = %s, want quoted string", b)
	}
	for _, raw := range []string{`"123456789012345678"`, `123456789012345678`} {
		var got ID
		if err := json.Unmarshal([]byte(raw), &got); err != nil || got != id {
			t.Fatalf("Unmarshal(%s) = %d, %v", raw, got, err)
		}
	}
	var zero ID
	for _, raw := range []string{`""`, `null`} {
		zero = 99
		if err := json.Unmarshal([]byte(raw), &zero); err != nil || zero != 0 {
			t.Fatalf("Unmarshal(%s) should be zero, got %d (%v)", raw, zero, err)
		}
	}
}
