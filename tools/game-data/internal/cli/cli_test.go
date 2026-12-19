package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"everfense/game-data/schemas"
)

func TestYAMLPureValidationDoesNotInvokeDotnet(t *testing.T) {
	t.Setenv("GAME_DATA_DOTNET", "/does/not/exist/dotnet")
	t.Setenv("GAME_DATA_SCHEMA_HOST", "/does/not/exist/host.dll")
	for _, example := range []string{"yaml", "json"} {
		config, e := filepath.Abs("../../examples/" + example + "/game-data.yaml")
		if e != nil {
			t.Fatal(e)
		}
		for _, command := range [][]string{{"schema", "validate"}, {"schema", "inspect", "--entity", "item"}, {"validate", "--scope", "data"}} {
			t.Run(example+" "+strings.Join(command, " "), func(t *testing.T) {
				var b bytes.Buffer
				args := append(command, "--config", config, "--format", "json")
				if exit := Run(context.Background(), args, &b); exit != 0 {
					t.Fatalf("exit %d: %s", exit, b.String())
				}
				var r struct{ IsValid bool }
				if e = json.Unmarshal(b.Bytes(), &r); e != nil || !r.IsValid {
					t.Fatalf("invalid output: %s", b.String())
				}
			})
		}
	}
}

func TestSchemaJSONSchemaCommand(t *testing.T) {
	var b bytes.Buffer
	if exit := Run(context.Background(), []string{"schema", "json-schema"}, &b); exit != 0 {
		t.Fatalf("exit %d: %s", exit, b.String())
	}
	if !bytes.Equal(b.Bytes(), schemas.Declaration) || !json.Valid(b.Bytes()) {
		t.Fatal("stdout is not the embedded grammar")
	}
	out := filepath.Join(t.TempDir(), "nested", "declaration.schema.json")
	b.Reset()
	if exit := Run(context.Background(), []string{"schema", "json-schema", "--output", out}, &b); exit != 0 || b.Len() != 0 {
		t.Fatalf("exit %d: %s", exit, b.String())
	}
	if written, e := os.ReadFile(out); e != nil || !bytes.Equal(written, schemas.Declaration) {
		t.Fatalf("written grammar: %v", e)
	}
	for _, args := range [][]string{{"schema", "json-schema", "--config", "x.yaml"}, {"schema", "json-schema", "--format", "json"}} {
		b.Reset()
		if exit := Run(context.Background(), args, &b); exit != 2 {
			t.Fatalf("%v exit %d: %s", args, exit, b.String())
		}
	}
}
func TestCLIArgumentsAndInit(t *testing.T) {
	config := filepath.Join(t.TempDir(), "game-data.yaml")
	var b bytes.Buffer
	for _, tc := range []struct {
		args []string
		exit int
	}{{[]string{"init", "--config", config, "--format", "json"}, 0}, {[]string{"init", "--config", config, "--format", "json"}, 2}, {[]string{"generate", "--dry-run", "--check", "--format", "json"}, 2}, {[]string{"schema", "validate", "--target", "csharp", "--format", "json"}, 2}, {[]string{"validate", "--scope", "unknown", "--format", "json"}, 2}, {[]string{"generate", "--target", "cpp", "--format", "json"}, 2}, {[]string{"unknown", "--format", "json"}, 2}, {[]string{"generate", "--config", "--format", "json"}, 2}} {
		b.Reset()
		if exit := Run(context.Background(), tc.args, &b); exit != tc.exit {
			t.Fatalf("%v exit %d: %s", tc.args, exit, b.String())
		}
		if !json.Valid(b.Bytes()) {
			t.Fatalf("not JSON: %s", b.String())
		}
	}
	if _, e := os.Stat(config); e != nil {
		t.Fatal(e)
	}
}

func TestInspectionKeepsExistingKindAndDiagnosticJSON(t *testing.T) {
	config, _ := filepath.Abs("../../examples/yaml/game-data.yaml")
	var b bytes.Buffer
	if exit := Run(context.Background(), []string{"schema", "inspect", "--config", config, "--format", "json"}, &b); exit != 0 {
		t.Fatal(b.String())
	}
	var result map[string]any
	if e := json.Unmarshal(b.Bytes(), &result); e != nil {
		t.Fatal(e)
	}
	s := result["Schema"].(map[string]any)
	if _, exists := s["ProtocolVersion"]; exists {
		t.Fatal("private protocol exposed")
	}
	object := s["Objects"].([]any)[0].(map[string]any)
	relation := object["Relations"].([]any)[0].(map[string]any)
	if relation["Kind"] != float64(0) {
		t.Fatal("existing relation kind changed")
	}
}

func TestGenerateGoTargetWithoutDotnet(t *testing.T) {
	t.Setenv("GAME_DATA_DOTNET", "/does/not/exist/dotnet")
	runtime, _ := filepath.Abs("../../src/gamedata-go")
	t.Setenv("GAME_DATA_GO_RUNTIME", runtime)
	dir := t.TempDir()
	for _, name := range []string{"schema.json", "items.json", "game-data.yaml"} {
		b, e := os.ReadFile(filepath.Join("../../examples/json", name))
		if e != nil {
			t.Fatal(e)
		}
		if e = os.WriteFile(filepath.Join(dir, name), b, 0644); e != nil {
			t.Fatal(e)
		}
	}
	config := filepath.Join(dir, "game-data.yaml")
	run := func(args ...string) (int, string) {
		var b bytes.Buffer
		exit := Run(context.Background(), append(args, "--config", config, "--format", "json"), &b)
		return exit, b.String()
	}
	if exit, out := run("generate", "--target", "go", "--check"); exit != 3 {
		t.Fatalf("check before generate: %d %s", exit, out)
	}
	if exit, out := run("generate", "--target", "go"); exit != 0 {
		t.Fatalf("generate: %d %s", exit, out)
	}
	if _, e := os.Stat(filepath.Join(dir, "_go/shopdb/db.gen.go")); e != nil {
		t.Fatal(e)
	}
	if exit, out := run("generate", "--target", "go", "--check"); exit != 0 {
		t.Fatalf("check after generate: %d %s", exit, out)
	}
	if exit, out := run("generate", "--target", "rust"); exit != 2 {
		t.Fatalf("unknown target: %d %s", exit, out)
	}
}

func TestGenerateGoBackendOverride(t *testing.T) {
	runtime, _ := filepath.Abs("../../src/gamedata-go")
	t.Setenv("GAME_DATA_GO_RUNTIME", runtime)
	dir := t.TempDir()
	for _, name := range []string{"schema.json", "items.json"} {
		b, err := os.ReadFile(filepath.Join("../../examples/json", name))
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filepath.Join(dir, name), b, 0644); err != nil {
			t.Fatal(err)
		}
	}
	config := filepath.Join(dir, "game-data.yaml")
	run := func(args ...string) (int, string) {
		var b bytes.Buffer
		exit := Run(context.Background(), append(args, "--config", config, "--format", "json"), &b)
		return exit, b.String()
	}
	for _, tc := range []struct{ configured, flag, file string }{
		{"gorm", "catalog", "catalog.gen.go"},
		{"catalog", "gorm", "db.gen.go"},
	} {
		text := "schema: {declaration: json, file: ./schema.json}\ninput: {include: [./items.json]}\noutput: {go: ./shopdata, goBackend: " + tc.configured + "}\n"
		if err := os.WriteFile(config, []byte(text), 0644); err != nil {
			t.Fatal(err)
		}
		if exit, out := run("generate", "--target", "go", "--go-backend", tc.flag); exit != 0 {
			t.Fatalf("override %s: %d %s", tc.flag, exit, out)
		}
		if _, err := os.Stat(filepath.Join(dir, "shopdata", tc.file)); err != nil {
			t.Fatal(err)
		}
		if exit, out := run("generate", "--target", "go", "--go-backend", tc.flag, "--check"); exit != 0 {
			t.Fatalf("override check: %d %s", exit, out)
		}
		if exit, out := run("generate", "--target", "go", "--check"); exit != 3 {
			t.Fatalf("configured backend should differ: %d %s", exit, out)
		}
	}
	for _, args := range [][]string{
		{"generate", "--target", "go", "--go-backend", "sql"},
		{"generate", "--target", "csharp", "--go-backend", "gorm"},
		{"validate", "--go-backend", "gorm"},
	} {
		if exit, out := run(args...); exit != 2 {
			t.Fatalf("accepted %v: %d %s", args, exit, out)
		}
	}
	if err := os.WriteFile(config, []byte("schema: {declaration: json, file: ./schema.json}\noutput: {gorm: ./shopdb}\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if exit, out := run("generate", "--target", "go", "--go-backend", "gorm"); exit != 2 || !strings.Contains(out, "output.go") {
		t.Fatalf("override without output.go: %d %s", exit, out)
	}
}
