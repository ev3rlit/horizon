package data

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"everfense/game-data/schemas"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"go.yaml.in/yaml/v3"
)

// yamlDeclarationAsJSON rewrites a YAML declaration as JSON next to nothing
// else, so relative enum assemblies are compared relative to their own file.
func yamlDeclarationAsJSON(t *testing.T, file string) (string, []byte) {
	t.Helper()
	b, e := os.ReadFile(file)
	if e != nil {
		t.Fatal(e)
	}
	var v any
	if e = yaml.Unmarshal(b, &v); e != nil {
		t.Fatal(e)
	}
	j, e := json.MarshalIndent(v, "", "  ")
	if e != nil {
		t.Fatal(e)
	}
	return writeTest(t, t.TempDir(), "schema.json", string(j)), j
}
func canonicalDeclaration(t *testing.T, s *Schema, file string) string {
	t.Helper()
	for _, o := range s.Objects {
		for _, f := range o.Fields {
			visitType(f.Type, func(typ *Type) {
				if typ.Enum != nil && typ.Enum.Assembly != "" {
					rel, e := filepath.Rel(filepath.Dir(file), typ.Enum.Assembly)
					if e != nil {
						t.Fatal(e)
					}
					typ.Enum.Assembly = filepath.ToSlash(rel)
				}
			})
		}
	}
	b, e := json.Marshal(s)
	if e != nil {
		t.Fatal(e)
	}
	return string(b)
}

func TestJSONDeclarationEqualsYAML(t *testing.T) {
	for _, file := range []string{"../../examples/yaml/schema.yaml", "../../examples/unity/Farm.Schema/farm.schema.yaml"} {
		t.Run(filepath.Base(file), func(t *testing.T) {
			ys, e := LoadYAMLSchema(file)
			if e != nil {
				t.Fatal(e)
			}
			jsonFile, _ := yamlDeclarationAsJSON(t, file)
			js, e := LoadJSONSchema(jsonFile)
			if e != nil {
				t.Fatal(e)
			}
			if y, j := canonicalDeclaration(t, ys, file), canonicalDeclaration(t, js, jsonFile); y != j {
				t.Fatalf("JSON declaration differs from YAML\nyaml: %s\njson: %s", y, j)
			}
		})
	}
}

func TestJSONExampleMapsLikeYAMLExample(t *testing.T) {
	load := func(config string) *Mapped {
		p, e := LoadProject(context.Background(), config, false)
		if e != nil {
			t.Fatal(e)
		}
		assertValid(t, ValidateSchema(p.Schema))
		d := Map(context.Background(), p.Schema, p.Inputs)
		assertValid(t, d.Report)
		return d
	}
	y, j := load("../../examples/yaml/game-data.yaml"), load("../../examples/json/game-data.yaml")
	if len(y.Rows["item"]) != 2 || len(j.Rows["item"]) != 2 {
		t.Fatal("row count")
	}
	for i := range y.Rows["item"] {
		if a, b := y.Rows["item"][i].Canonical(), j.Rows["item"][i].Canonical(); a != b {
			t.Fatalf("row %d: yaml %s json %s", i, a, b)
		}
	}
	if f := j.Schema.Get("item").Field("enabled"); !f.HasDefault || f.Default != true {
		t.Fatal("JSON default lost")
	}
}

func TestJSONDeclarationDefaultsAndDiagnostics(t *testing.T) {
	dir := t.TempDir()
	p := writeTest(t, dir, "defaults.json", `{"version": 1, "objects": [{"name": "entry", "collection": "entries", "key": ["id"], "fields": [
  {"name": "id", "type": {"scalar": "string"}, "required": true},
  {"name": "nullable", "type": {"scalar": "int32", "nullable": true}, "default": null},
  {"name": "zero", "type": {"scalar": "int32"}, "default": 0},
  {"name": "disabled", "type": {"scalar": "bool"}, "default": false},
  {"name": "plain", "type": {"scalar": "int32"}, "deprecated": null}
]}]}`)
	s, e := LoadJSONSchema(p)
	if e != nil {
		t.Fatal(e)
	}
	assertValid(t, ValidateSchema(s))
	for _, f := range s.Objects[0].Fields[1:4] {
		if !f.HasDefault {
			t.Fatalf("lost default presence: %s", f.Name)
		}
	}
	if s.Objects[0].Fields[4].HasDefault || s.Objects[0].Fields[4].Deprecated != nil {
		t.Fatal("absent default or null deprecated changed")
	}

	head := "{\n  \"version\": 1,\n  \"objects\": [\n    {\"name\": \"a\", \"fields\": [\n      "
	for _, tc := range []struct{ name, text, want string }{
		{"unknown property", head + `{"name": "x", "typ": {}}]}]}`, `objects[0].fields[0].typ: 알 수 없는 속성 "typ"`},
		{"wrong bool", head + `{"name": "x", "required": "yes"}]}]}`, `objects[0].fields[0].required: 불리언이 필요합니다 (실제: 문자열)`},
		{"wrong list", head + `{"name": "x", "rules": {}}]}]}`, `objects[0].fields[0].rules: 배열이 필요합니다`},
		{"null object list", head + `{"name": "x", "rules": null}]}]}`, `objects[0].fields[0].rules: null을 사용할 수 없습니다`},
		{"enum member number", head + `{"name": "x", "type": {"enum": {"name": "E", "members": {"A": 0}}}}]}]}`, `objects[0].fields[0].type.enum.members.A: 문자열이 필요합니다`},
		{"duplicate", head + `{"name": "x", "name": "y"}]}]}`, `objects[0].fields[0].name: 중복 속성 "name"`},
		{"nested $schema", head + `{"name": "x", "$schema": "s"}]}]}`, `알 수 없는 속성 "$schema"`},
		{"trailing comma", head + `{"name": "x",}]}]}`, `JSON 구문 오류`},
		{"comment", head + "// c\n{\"name\": \"x\"}]}]}", `JSON 구문 오류`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			file := writeTest(t, dir, strings.ReplaceAll(tc.name, " ", "-")+".json", tc.text)
			_, e := LoadJSONSchema(file)
			var de *DataError
			if !errors.As(e, &de) {
				t.Fatalf("want DataError, got %v", e)
			}
			d := de.Diagnostic
			if d.Code != "SCHEMA_DECLARATION" || d.Stage != "schema" || !strings.Contains(d.Message, tc.want) {
				t.Fatalf("diagnostic: %+v", d)
			}
			if d.Source == nil || d.Source.File != file || d.Source.Line < 4 || d.Source.Column < 1 {
				t.Fatalf("location: %+v", d.Source)
			}
		})
	}
	for name, text := range map[string]string{"float version": `{"version": 1.5, "objects": []}`, "non-string $schema": `{"$schema": 1, "objects": []}`, "two documents": `{"objects": []} {}`, "root array": `[]`} {
		t.Run(name, func(t *testing.T) {
			if _, e := LoadJSONSchema(writeTest(t, dir, "bad.json", text)); e == nil {
				t.Fatal("invalid declaration accepted")
			}
		})
	}
	if s, e := LoadJSONSchema(writeTest(t, dir, "root-schema.json", `{"$schema": "https://example.invalid/s.json", "objects": []}`)); e != nil || s.Version != 1 {
		t.Fatalf("root $schema: %v", e)
	}
}

func declarationMetaSchema(t *testing.T) (*jsonschema.Schema, map[string]any) {
	t.Helper()
	doc, e := jsonschema.UnmarshalJSON(bytes.NewReader(schemas.Declaration))
	if e != nil {
		t.Fatal(e)
	}
	c := jsonschema.NewCompiler()
	const id = "https://everfense.dev/game-data/declaration.schema.json"
	if e = c.AddResource(id, doc); e != nil {
		t.Fatal(e)
	}
	s, e := c.Compile(id)
	if e != nil {
		t.Fatal(e)
	}
	return s, doc.(map[string]any)
}

// The published grammar must list exactly the properties the loaders accept.
func TestDeclarationJSONSchemaMatchesModel(t *testing.T) {
	_, doc := declarationMetaSchema(t)
	defs := doc["$defs"].(map[string]any)
	for def, typ := range map[string]reflect.Type{"": reflect.TypeFor[Schema](), "object": reflect.TypeFor[Object](), "type": reflect.TypeFor[Type](), "enum": reflect.TypeFor[Enum](), "field": reflect.TypeFor[Field](), "relation": reflect.TypeFor[Relation](), "index": reflect.TypeFor[Index](), "rule": reflect.TypeFor[Rule](), "validation": reflect.TypeFor[Validation](), "condition": reflect.TypeFor[Condition]()} {
		node := doc
		if def != "" {
			node = defs[def].(map[string]any)
		}
		if node["additionalProperties"] != false {
			t.Fatalf("%s: additionalProperties must be false", typ.Name())
		}
		got := []string{}
		for name := range node["properties"].(map[string]any) {
			if name != "$schema" {
				got = append(got, name)
			}
		}
		want := DeclarationFields(typ)
		slices.Sort(got)
		slices.Sort(want)
		if !slices.Equal(got, want) {
			t.Fatalf("%s: JSON Schema %v, model %v", typ.Name(), got, want)
		}
	}
}

func TestDeclarationJSONSchemaAcceptsExamples(t *testing.T) {
	meta, _ := declarationMetaSchema(t)
	check := func(t *testing.T, b []byte, valid bool) {
		t.Helper()
		inst, e := jsonschema.UnmarshalJSON(bytes.NewReader(b))
		if e != nil {
			t.Fatal(e)
		}
		if e = meta.Validate(inst); (e == nil) != valid {
			t.Fatalf("valid=%v: %v\n%s", valid, e, b)
		}
	}
	example, e := os.ReadFile("../../examples/json/schema.json")
	if e != nil {
		t.Fatal(e)
	}
	check(t, example, true)
	for _, file := range []string{"../../examples/yaml/schema.yaml", "../../examples/unity/Farm.Schema/farm.schema.yaml"} {
		_, b := yamlDeclarationAsJSON(t, file)
		check(t, b, true)
	}
	for name, text := range map[string]string{
		"unknown field":       `{"objects": [{"name": "a", "fields": [{"name": "x", "type": {"scalar": "int32"}, "requird": true}]}]}`,
		"unknown rule":        `{"objects": [{"name": "a", "fields": [{"name": "x", "type": {"scalar": "int32"}, "rules": [{"kind": "Positive"}]}]}]}`,
		"Min without value":   `{"objects": [{"name": "a", "fields": [{"name": "x", "type": {"scalar": "int32"}, "rules": [{"kind": "Min"}]}]}]}`,
		"entity without key":  `{"objects": [{"name": "a", "collection": "as", "fields": []}]}`,
		"list without type":   `{"objects": [{"name": "a", "fields": [{"name": "x", "type": {"shape": "List"}}]}]}`,
		"owner with mappedBy": `{"objects": [{"name": "a", "fields": [], "relations": [{"property": "P", "target": "a", "kind": "ManyToOne", "foreignKeys": ["p"], "targetKeys": ["id"], "mappedBy": "Q"}]}]}`,
		"enum member number":  `{"objects": [{"name": "a", "fields": [{"name": "x", "type": {"enum": {"name": "E", "members": {"A": 0}}}}]}]}`,
	} {
		t.Run(name, func(t *testing.T) { check(t, []byte(text), false) })
	}
}
