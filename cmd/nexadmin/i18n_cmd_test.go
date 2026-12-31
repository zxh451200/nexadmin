package main

import (
	"encoding/json"
	"testing"
)

func TestCLISamePlaceholders(t *testing.T) {
	if !cliSamePlaceholders("%s logged in with %d points", "%s が %d ポイントでログイン") {
		t.Fatal("expected same positional printf sequence in different language to match")
	}
	if cliSamePlaceholders("%s has %d", "%d has %s") {
		t.Fatal("expected swapped positional printf order to mismatch")
	}
	if cliSamePlaceholders("%s", "%d") {
		t.Fatal("expected different printf verbs to mismatch")
	}
	if cliSamePlaceholders("{user}", "{name}") {
		t.Fatal("expected different named placeholders to mismatch")
	}
}

func TestTranslateJSONTraversalDeterministic(t *testing.T) {
	raw := []byte(`{"b":"Bee","a":{"z":"Zed","a":"Aye"},"_untranslated":{"x":"Skip"},"c":["One","Two"],"empty":"  "}`)
	var v any
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	nodes := collectJSONStrings(v)
	wantNodes := []string{"Aye", "Zed", "Bee", "One", "Two"}
	if len(nodes) != len(wantNodes) {
		t.Fatalf("collectJSONStrings = %v, want %v", nodes, wantNodes)
	}
	for i := range wantNodes {
		if nodes[i] != wantNodes[i] {
			t.Fatalf("collectJSONStrings = %v, want %v", nodes, wantNodes)
		}
	}
	applyJSONStrings(v, []string{"A1", "Z1", "B1", "O1", "T1"})
	out, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	want := `{"_untranslated":{"x":"Skip"},"a":{"a":"A1","z":"Z1"},"b":"B1","c":["O1","T1"],"empty":"  "}`
	if string(out) != want {
		t.Fatalf("applyJSONStrings result = %s, want %s", out, want)
	}
}
