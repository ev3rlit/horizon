package everlight

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"everfense/game-data/internal/data"
)

func mustRead(t *testing.T, name string) []byte {
	t.Helper()
	b, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
func put(t *testing.T, name string, b []byte) {
	t.Helper()
	if err := os.WriteFile(name, b, 0644); err != nil {
		t.Fatal(err)
	}
}
func run(t *testing.T, want int, conf, out string, flags ...string) result {
	t.Helper()
	var w bytes.Buffer
	args := []string{"bundle", "--config", conf, "--output", out, "--format", "json"}
	if code := Run(context.Background(), append(args, flags...), &w); code != want {
		t.Fatalf("exit %d, expected %d: %s", code, want, w.String())
	}
	var res result
	if err := json.Unmarshal(w.Bytes(), &res); err != nil {
		t.Fatalf("result: %v: %s", err, w.String())
	}
	return res
}

func TestSameBundleAcrossJSONAndYAML(t *testing.T) {
	dir := t.TempDir()
	var baseline []byte
	for _, encoding := range []string{"json", "yaml"} {
		config := filepath.Join("../../examples", encoding, "game-data.yaml")
		target := filepath.Join(dir, encoding, "shop.json")
		if res := run(t, 0, config, target); !res.IsValid || res.Rows != 2 || res.Change != "written" {
			t.Fatal(res)
		}
		raw := mustRead(t, target)
		if baseline != nil && !bytes.Equal(raw, baseline) {
			t.Fatal("schema or input syntax changed the data")
		}
		baseline = raw
		var doc data.EverlightBundle
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatal(err)
		}
		item := doc.Rows[1]
		if item["price"] != "9007199254740993" || item["enabled"] != true || item["rarity"] != "Rare" {
			t.Fatalf("precision, default or enum lost: %+v", item)
		}
		if len(doc.Collections["items"].Indexes) != 1 || len(doc.Links) != 4 {
			t.Fatal("index or relations lost")
		}
	}
}

func TestAtomicGenerationAndSourceDiagnostics(t *testing.T) {
	dir := t.TempDir()
	for _, file := range []string{"game-data.yaml", "items.json", "schema.json"} {
		put(t, filepath.Join(dir, file), mustRead(t, filepath.Join("../../examples/json", file)))
	}
	config := filepath.Join(dir, "game-data.yaml")
	target := filepath.Join(dir, "catalog.json")
	input := filepath.Join(dir, "items.json")
	if r := run(t, 3, config, target, "--check"); r.Change != "drift" {
		t.Fatal(r)
	}
	if r := run(t, 0, config, target, "--dry-run"); r.Change != "would-write" {
		t.Fatal(r)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatal("check wrote a new file")
	}
	run(t, 0, config, target)
	before := mustRead(t, target)
	if r := run(t, 0, config, target, "--check"); r.Change != "unchanged" {
		t.Fatal(r)
	}
	text := string(mustRead(t, input))
	put(t, input, []byte(strings.Replace(text, "9007199254740993", "25", 1)))
	run(t, 3, config, target, "--check")
	run(t, 0, config, target, "--dry-run")
	if !bytes.Equal(before, mustRead(t, target)) {
		t.Fatal("check or dry-run changed an existing bundle")
	}
	put(t, input, []byte(strings.Replace(text, `"parentId": "egg"`, `"parentId": "missing"`, 1)))
	res := run(t, 1, config, target)
	if res.IsValid || len(res.Diagnostics) == 0 || res.Diagnostics[0].Code != "REFERENCE_MISSING" {
		t.Fatal(res)
	}
	loc := res.Diagnostics[0].Source
	if loc == nil || loc.File != input || loc.Line < 1 || !strings.Contains(loc.Path, "parentId") {
		t.Fatalf("lost row diagnostics: %+v", loc)
	}
	if !bytes.Equal(before, mustRead(t, target)) {
		t.Fatal("validation failure replaced a good bundle")
	}
	put(t, input, []byte(strings.Replace(text, `"ko": "달걀"`, `"ko": "달걀", "__proto__": "hidden"`, 1)))
	res = run(t, 1, config, target)
	if len(res.Diagnostics) == 0 || res.Diagnostics[0].Code != "BUNDLE_RESERVED_KEY" ||
		res.Diagnostics[0].Source == nil || res.Diagnostics[0].Source.File != input ||
		!bytes.Equal(before, mustRead(t, target)) {
		t.Fatalf("lossy map key should be identified before publishing: %+v", res)
	}
	put(t, input, []byte(text))
	put(t, target, []byte(`{"author":"handwritten"}`))
	run(t, 2, config, target)
	if string(mustRead(t, target)) != `{"author":"handwritten"}` {
		t.Fatal("replaced foreign output")
	}
	run(t, 2, config, target, "--dry-run", "--check")
}

func TestOrderedRelationsAndPolymorphicIdentity(t *testing.T) {
	path := filepath.Join(t.TempDir(), "models.json")
	config := "../../examples/modeling/game-data.yaml"
	run(t, 0, config, path)
	var doc data.EverlightBundle
	if err := json.Unmarshal(mustRead(t, path), &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Rows) != 4 || doc.Collections["namedEntries"].Rows[0] != doc.Collections["tools"].Rows[0] {
		t.Fatal("shared rows must not be cloned")
	}
	var options, cost bool
	for _, link := range doc.Links {
		if link.Property == "Options" {
			options = len(link.To) == 2 && link.To[0] == 0 && link.To[1] == 2
		}
		if link.From == 0 && link.Property == "Payment" && strings.Join(link.Path, "/") == "bundle/costs/0" {
			cost = len(link.To) == 1 && doc.Rows[link.To[0]]["code"] == "wood"
		}
	}
	if !options || !cost {
		t.Fatalf("nested or ordered relation lost: %+v", doc.Links)
	}
}

func TestBundleValidationAndOriginalCLI(t *testing.T) {
	var w bytes.Buffer
	code := Run(context.Background(), []string{"schema", "json-schema"}, &w)
	if code != 0 || !json.Valid(w.Bytes()) {
		t.Fatalf("upstream schema command lost: %d", code)
	}
	if _, err := data.ExportEverlight(&data.Mapped{}); err == nil {
		t.Fatal("invalid map exported")
	}
}
