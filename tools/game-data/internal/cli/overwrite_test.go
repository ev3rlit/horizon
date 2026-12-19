package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"everfense/game-data/internal/data"
)

func TestGenerateOverwriteRewritesOwnedOutput(t *testing.T) {
	runtime, _ := filepath.Abs("../../src/gamedata-go")
	t.Setenv("GAME_DATA_GO_RUNTIME", runtime)
	dir := t.TempDir()
	write := func(name, text string) string {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte(text), 0644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	for _, name := range []string{"schema.json", "items.json"} {
		content, err := os.ReadFile(filepath.Join("../../examples/json", name))
		if err != nil {
			t.Fatal(err)
		}
		write(name, string(content))
	}
	config := write("game-data.yaml", "schema: {declaration: json, file: ./schema.json}\ninput: {include: [./items.json]}\noutput: {go: ./shopdb}\n")
	run := func(args ...string) (int, string) {
		t.Helper()
		var out bytes.Buffer
		exit := Run(context.Background(), append(args, "--config", config, "--format", "json"), &out)
		return exit, out.String()
	}
	exit, output := run("generate", "--target", "go")
	if exit != 0 {
		t.Fatalf("initial generate: %d %s", exit, output)
	}
	var plan data.Plan
	if err := json.Unmarshal([]byte(output), &plan); err != nil || len(plan.WrittenFiles) == 0 {
		t.Fatalf("missing output paths: %v %s", err, output)
	}
	owned := append([]string(nil), plan.WrittenFiles...)
	custom := write("shopdb/custom.go", "package shopdb\n// consumer file\n")
	old := time.Unix(946684800, 0)
	for _, path := range append(append([]string(nil), owned...), custom) {
		if err := os.Chtimes(path, old, old); err != nil {
			t.Fatal(err)
		}
	}
	mtime := func(path string) time.Time {
		t.Helper()
		info, err := os.Stat(path)
		if err != nil {
			t.Fatal(err)
		}
		return info.ModTime()
	}
	if exit, output = run("generate", "--target", "go"); exit != 0 {
		t.Fatalf("normal generate: %d %s", exit, output)
	}
	for _, path := range owned {
		if !mtime(path).Equal(old) {
			t.Fatalf("normal generate rewrote unchanged file: %s", path)
		}
	}
	if exit, output = run("generate", "--target", "go", "--overwrite"); exit != 0 {
		t.Fatalf("overwrite: %d %s", exit, output)
	}
	if err := json.Unmarshal([]byte(output), &plan); err != nil || len(plan.WrittenFiles) != len(owned) || len(plan.Changes) != len(owned) {
		t.Fatalf("missing overwrites: %v %s", err, output)
	}
	for _, change := range plan.Changes {
		if change.Kind != "Overwrite" || mtime(change.Path).Equal(old) {
			t.Fatal("unchanged file wasn't overwritten:", change)
		}
	}
	if !mtime(custom).Equal(old) {
		t.Fatal("consumer file was rewritten")
	}
	if exit, output = run("generate", "--target", "go", "--check"); exit != 0 {
		t.Fatalf("drift after overwrite: %d %s", exit, output)
	}
	// Validation still happens before any overwrite.
	before := mtime(owned[0])
	write("items.json", `{"schemaVersion": 2, "items": []}`)
	if exit, output = run("generate", "--target", "go", "--overwrite"); exit != 1 || !strings.Contains(output, "INPUT_VERSION") {
		t.Fatalf("invalid input accepted: %d %s", exit, output)
	}
	if !mtime(owned[0]).Equal(before) {
		t.Fatal("invalid generation modified output")
	}
}

func TestOverwriteCLIRejectsConflictingAndWrongCommandOptions(t *testing.T) {
	for _, args := range [][]string{
		{"generate", "--overwrite", "--check"},
		{"generate", "--overwrite", "--dry-run"},
		{"generate", "--overwrite", "--overwrite"},
		{"validate", "--overwrite"},
		{"schema", "inspect", "--overwrite"},
	} {
		var out bytes.Buffer
		if exit := Run(context.Background(), append(args, "--format", "json"), &out); exit != 2 {
			t.Fatalf("accepted %v: %d %s", args, exit, out.String())
		}
	}
}
