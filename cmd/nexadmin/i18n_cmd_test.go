package main

import "testing"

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
