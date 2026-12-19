package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSplitGenerateCheckJSONAndTable(t *testing.T) {
	if _, e := os.Stat(os.Getenv("GAME_DATA_RUNTIME")); e != nil {
		t.Skip("requires built runtime")
	}
	dir := t.TempDir()
	write := func(name, text string) {
		t.Helper()
		if e := os.WriteFile(filepath.Join(dir, name), []byte(text), 0644); e != nil {
			t.Fatal(e)
		}
	}
	write("schema.yaml", `version: 1
objects:
  - name: item
    collection: items
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
    relations:
      - {property: Parent, kind: ManyToOne, target: item, foreignKeys: [parentId], targetKeys: [id]}
`)
	write("first.yaml", "schemaVersion: 1\nitems: [{id: first}]\n")
	write("second.yaml", "schemaVersion: 1\nitems: [{id: second, parentId: first}]\n")
	write("config.yaml", `schema:
  declaration: yaml
  file: ./schema.yaml
input:
  include: [./second.yaml, ./first.yaml]
output:
  csharp: ./out
  namespace: Example
  catalog: GameCatalog
`)
	run := func(format string, expected int, extra ...string) string {
		t.Helper()
		var b bytes.Buffer
		args := []string{"generate", "--config", filepath.Join(dir, "config.yaml"), "--target", "csharp", "--format", format}
		args = append(args, extra...)
		if exit := Run(context.Background(), args, &b); exit != expected {
			t.Fatalf("exit %d expected %d: %s", exit, expected, b.String())
		}
		if format == "json" && !json.Valid(b.Bytes()) {
			t.Fatal("invalid JSON")
		}
		return b.String()
	}
	run("json", 3, "--check")
	if _, e := os.Stat(filepath.Join(dir, "out")); !os.IsNotExist(e) {
		t.Fatal("check wrote files")
	}
	run("json", 0)
	for _, name := range []string{"First.g.cs", "Second.g.cs", "Catalog.g.cs", "Types.g.cs"} {
		if _, e := os.Stat(filepath.Join(dir, "out", name)); e != nil {
			t.Fatal(e)
		}
	}
	text := run("json", 0, "--check")
	var result struct {
		IsUpToDate   bool
		WrittenFiles []string
	}
	if e := json.Unmarshal([]byte(text), &result); e != nil || !result.IsUpToDate || len(result.WrittenFiles) != 0 {
		t.Fatal(text)
	}
	if text := run("text", 0, "--check"); strings.TrimSpace(text) == "" || json.Valid([]byte(text)) {
		t.Fatal("table output contract")
	}
	write("second.yaml", "schemaVersion: 1\nitems: [{id: changed, parentId: first}]\n")
	before, e := os.ReadFile(filepath.Join(dir, "out", "Second.g.cs"))
	if e != nil {
		t.Fatal(e)
	}
	run("json", 3, "--check")
	after, e := os.ReadFile(filepath.Join(dir, "out", "Second.g.cs"))
	if e != nil || !bytes.Equal(before, after) {
		t.Fatal("check changed output")
	}
	run("json", 0)
	run("json", 0, "--check")
}
