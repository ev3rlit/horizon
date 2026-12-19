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

func TestUnrealCLIProtocolAndTransaction(t *testing.T) {
	var buf bytes.Buffer
	if code := Run(context.Background(), []string{"unreal", "protocol", "--format", "json"}, &buf); code != 0 {
		t.Fatal(code, buf.String())
	}
	var protocol struct {
		ProtocolVersion  int
		GeneratorVersion string
	}
	if err := json.Unmarshal(buf.Bytes(), &protocol); err != nil || protocol.ProtocolVersion != 1 || protocol.GeneratorVersion != "0.3.0" {
		t.Fatal(err, buf.String())
	}
	dir := t.TempDir()
	write := func(name, body string) string {
		path := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0755); err != nil {
			t.Fatal(err)
		}
		return path
	}
	write("Engine with spaces/Engine/Build/BatchFiles/Mac/Build.sh", "#!/bin/sh\nexit 0\n")
	write("Plugin/GameData.uplugin", "{}")
	write("schema.yaml", "version: 1\nobjects:\n  - name: item\n    collection: items\n    key: [id]\n    fields: [{name: id, type: {scalar: string}, required: true}]\n")
	input := write("items.yaml", "schemaVersion: 1\nitems: [{id: A}]\n")
	config := write("game-data.yaml", "schema: {declaration: yaml, file: ./schema.yaml}\ninput: {include: [./items.yaml]}\noutput: {unreal: {code: ./TestData, data: ./Transfer, module: TestData}}\nhost: {kind: unreal-editor, project: ./Demo.uproject, plugin: ./Plugin, engine: './Engine with spaces'}\n")
	run := func(expected int, flags ...string) {
		t.Helper()
		buf.Reset()
		args := append([]string{"generate", "--config", config, "--target", "unreal", "--format", "json"}, flags...)
		if code := Run(context.Background(), args, &buf); code != expected {
			t.Fatalf("exit %d, expected %d: %s", code, expected, buf.String())
		}
	}
	run(3, "--check")
	run(0, "--dry-run")
	if _, err := os.Stat(filepath.Join(dir, "TestData")); !os.IsNotExist(err) {
		t.Fatal("dry run wrote output")
	}
	run(0)
	run(0, "--check")
	if !strings.Contains(buf.String(), `"IsUpToDate": true`) {
		t.Fatal(buf.String())
	}
	old, err := os.ReadFile(filepath.Join(dir, "Transfer/catalog.gamedata.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(input, []byte("schemaVersion: 1\nitems: [{id: A}, {id: A}]\n"), 0644); err != nil {
		t.Fatal(err)
	}
	run(1)
	now, _ := os.ReadFile(filepath.Join(dir, "Transfer/catalog.gamedata.json"))
	if !bytes.Equal(old, now) {
		t.Fatal("invalid data changed output")
	}
}

func TestUnrealSchemaOnlyBootstrapsWithoutInput(t *testing.T) {
	dir := t.TempDir()
	write := func(name, body string) string {
		t.Helper()
		p := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0755); err != nil {
			t.Fatal(err)
		}
		return p
	}
	write("Engine/Engine/Build/BatchFiles/Mac/Build.sh", "#!/bin/sh\nexit 0\n")
	write("Plugin/GameData.uplugin", "{}")
	write("schema.yaml", "version: 1\nobjects:\n  - name: item\n    collection: items\n    key: [id]\n    fields: [{name: id, type: {scalar: string}, required: true}]\n")
	config := write("game-data.yaml", "schema: {declaration: yaml, file: ./schema.yaml}\noutput: {unreal: {code: ./TestData, data: ./Transfer, module: TestData}}\nhost: {kind: unreal-editor, project: ./Demo.uproject, plugin: ./Plugin, engine: ./Engine}\n")
	var output bytes.Buffer
	if code := Run(context.Background(), []string{"generate", "--config", config, "--target", "unreal", "--schema-only", "--format", "json"}, &output); code != 0 {
		t.Fatal(code, output.String())
	}
	if _, err := os.Stat(filepath.Join(dir, "TestData/TestDataTypes.h")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "Transfer")); !os.IsNotExist(err) {
		t.Fatal("schema-only wrote data", err)
	}
	output.Reset()
	if code := Run(context.Background(), []string{"unreal", "describe", "--config", config, "--format", "json"}, &output); code != 0 {
		t.Fatal(code, output.String())
	}
	if !strings.Contains(output.String(), `"SchemaFingerprint"`) {
		t.Fatal(output.String())
	}
}

func TestUnrealCLIFailureLocationsBeforeEngineLaunch(t *testing.T) {
	const schema = `version: 1
objects:
  - name: category
    collection: categories
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
  - name: item
    collection: items
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
      - {name: amount, type: {scalar: int32}, required: true}
    relations:
      - {property: Category, kind: ManyToOne, target: category, foreignKeys: [categoryId], targetKeys: [id], required: true}
`
	for _, tc := range []struct {
		name, rows, code, field, key string
		line                         int
		schemaError, bindingError    bool
	}{
		{"wrong_scalar", "  - {id: A, amount: wrong, categoryId: c}\n", "TYPE_SCALAR", "amount", `["A"]`, 5, false, false},
		{"missing_reference", "  - {id: A, amount: 1, categoryId: missing}\n", "REFERENCE_MISSING", "categoryId", `["A"]`, 5, false, false},
		{"missing_value", "  - {id: A, categoryId: c}\n", "REQUIRED", "amount", `["A"]`, 5, false, false},
		{"duplicate_key", "  - {id: A, amount: 1, categoryId: c}\n  - {id: A, amount: 2, categoryId: c}\n", "DUPLICATE_KEY", "id", `["A"]`, 6, false, false},
		{"blank_key", "  - {id: ' ', amount: 1, categoryId: c}\n", "REQUIRED", "id", `[" "]`, 5, false, false},
		{"generated_name", "  - {id: A, amount: 1, categoryId: c}\n", "UNREAL_NAME_CONFLICT", "amount", "", 13, true, false},
		{"unknown_binding", "  - {id: A, amount: 1, categoryId: c}\n", "UNREAL_ASSET_BINDING", "missing", "", 9, false, true},
		{"invalid_binding_kind", "  - {id: A, amount: 1, categoryId: c}\n", "UNREAL_ASSET_BINDING", "amount", "", 9, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dir := t.TempDir()
			write := func(name, body string) string {
				t.Helper()
				p := filepath.Join(dir, name)
				if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(p, []byte(body), 0755); err != nil {
					t.Fatal(err)
				}
				return p
			}
			write("Engine/Engine/Build/BatchFiles/Mac/Build.sh", "#!/bin/sh\ntouch \""+filepath.Join(dir, "engine-started")+"\"\nexit 0\n")
			write("Plugin/GameData.uplugin", "{}")
			declaration := schema
			if tc.schemaError {
				declaration = strings.Replace(declaration, "name: amount, type:", "name: amount, property: TEXT, type:", 1)
			}
			schemaPath := write("schema.yaml", declaration)
			input := write("rows.yaml", "schemaVersion: 1\ncategories:\n  - {id: c}\nitems:\n"+tc.rows)
			assets := "    assets: {}\n"
			if tc.bindingError {
				assets = "    assets:\n      item.missing: {kind: object, cppType: UObject, class: /Script/CoreUObject.Object}\n"
			}
			if tc.name == "invalid_binding_kind" {
				assets = "    assets:\n      item.amount: {kind: bad, cppType: UObject, class: /Script/CoreUObject.Object}\n"
			}
			config := write("game-data.yaml", "schema: {declaration: yaml, file: ./schema.yaml}\ninput: {include: [./rows.yaml]}\noutput:\n  unreal:\n    code: ./TestData\n    data: ./Transfer\n    module: TestData\n"+assets+"host: {kind: unreal-editor, project: ./Demo.uproject, plugin: ./Plugin, engine: ./Engine}\n")
			var output bytes.Buffer
			if code := Run(context.Background(), []string{"generate", "--config", config, "--target", "unreal", "--format", "json"}, &output); code != 1 {
				t.Fatalf("exit=%d: %s", code, output.String())
			}
			var result struct {
				Diagnostics []struct {
					Code, Entity, Key, FieldPath string
					Source, Related              *struct {
						File, Path   string
						Line, Column int
					}
				}
			}
			if err := json.Unmarshal(output.Bytes(), &result); err != nil {
				t.Fatal(err, output.String())
			}
			found := false
			for _, d := range result.Diagnostics {
				if d.Code != tc.code {
					continue
				}
				found = true
				file := input
				if tc.schemaError {
					file = schemaPath
				}
				if tc.bindingError {
					file = config
				}
				if d.Source == nil || d.Source.File != file || d.Source.Line != tc.line || d.Source.Column < 1 || d.Entity != "item" || d.Key != tc.key || !strings.Contains(d.FieldPath, tc.field) {
					t.Fatalf("lost diagnostic location: %+v source=%+v", d, d.Source)
				}
				if tc.code == "DUPLICATE_KEY" && (d.Related == nil || d.Related.File != input || d.Related.Line != 5) {
					t.Fatalf("missing original duplicate: %+v", d.Related)
				}
			}
			if !found {
				t.Fatalf("missing %s: %s", tc.code, output.String())
			}
			for _, name := range []string{"engine-started", "TestData", "Transfer"} {
				if _, err := os.Stat(filepath.Join(dir, name)); !os.IsNotExist(err) {
					t.Fatalf("invalid data touched %s: %v", name, err)
				}
			}
		})
	}
}
