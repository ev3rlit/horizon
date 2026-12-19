package data

import (
	"bytes"
	"context"
	"errors"
	"os"
	"testing"
)

func TestOverwriteRetainsRollbackAndConcurrentChangeChecks(t *testing.T) {
	dir := t.TempDir()
	a := writeTest(t, dir, "a.gen.go", "same-a")
	b := writeTest(t, dir, "b.gen.go", "same-b")
	p := &Prepared{
		Bytes:    map[string][]byte{a: []byte("same-a"), b: []byte("same-b")},
		Original: map[string][]byte{a: []byte("same-a"), b: []byte("same-b")},
	}
	p.enableOverwrite()
	writes := 0
	err := applyWith(p, func(path string, content []byte) error {
		writes++
		if path == b {
			return errors.New("injected overwrite failure")
		}
		return atomicWrite(path, content)
	})
	if err == nil || writes != 2 {
		t.Fatalf("identical files weren't written: %d %v", writes, err)
	}
	for _, path := range []string{a, b} {
		content, err := os.ReadFile(path)
		if err != nil || !bytes.Equal(content, p.Original[path]) {
			t.Fatalf("rollback failed for %s: %v", path, err)
		}
	}
	writeTest(t, dir, "a.gen.go", "concurrent change")
	if err := Apply(p); err == nil {
		t.Fatal("overwrite bypassed concurrent modification check")
	}
	if got := mustRead(t, a); got != "concurrent change" {
		t.Fatal("concurrent edit lost:", got)
	}
}

func TestOverwriteDoesNotClaimUnownedFiles(t *testing.T) {
	dir := t.TempDir()
	path := writeTest(t, dir, "data.gen.go", "consumer file")
	p := &Prepared{Bytes: map[string][]byte{}, Original: map[string][]byte{}}
	if _, err := p.finish(map[string]map[string][]byte{dir: {"data.gen.go": []byte("generated")}}); err != nil {
		t.Fatal(err)
	}
	hasCode(t, p.Report, "OUTPUT_NOT_OWNED")
	p.enableOverwrite()
	if _, ok := p.Bytes[path]; ok {
		t.Fatal("unowned file entered overwrite output")
	}
	if got := mustRead(t, path); got != "consumer file" {
		t.Fatal(got)
	}
}

func TestOverwriteRejectsNonWritingGeneration(t *testing.T) {
	for _, target := range []string{"go", "csharp", "unity", "all"} {
		if _, err := GenerateWithOptions(context.Background(), nil, target, GenerateOptions{Overwrite: true}); err == nil {
			t.Fatal("accepted nonwriting overwrite:", target)
		}
	}
}

func TestStaleGeneratedSourceDeletesImplicitUnityMetadata(t *testing.T) {
	dir := t.TempDir()
	writeTest(t, dir, manifestName, `{"Old.g.cs":"old","Types.g.cs":"types"}`)
	old := writeTest(t, dir, "Old.g.cs", "old source")
	oldMeta := writeTest(t, dir, "Old.g.cs.meta", "old GUID")
	keptMeta := writeTest(t, dir, "Types.g.cs.meta", "retained GUID")
	writeTest(t, dir, "Types.g.cs", "types")
	unrelated := writeTest(t, dir, "User.cs.meta", "consumer GUID")
	p := &Prepared{Bytes: map[string][]byte{}, Original: map[string][]byte{}}
	if _, err := p.finish(map[string]map[string][]byte{dir: {"Types.g.cs": []byte("types")}}); err != nil {
		t.Fatal(err)
	}
	if err := Apply(p); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{old, oldMeta} {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("stale output remains %s: %v", path, err)
		}
	}
	if got := mustRead(t, keptMeta); got != "retained GUID" {
		t.Fatal(got)
	}
	if got := mustRead(t, unrelated); got != "consumer GUID" {
		t.Fatal(got)
	}
}
