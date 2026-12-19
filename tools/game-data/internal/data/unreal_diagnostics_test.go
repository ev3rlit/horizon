package data

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
)

func TestUnrealDiagnosticsPointToDeclaration(t *testing.T) {
	dir := t.TempDir()
	schema := writeTest(t, dir, "schema.yaml", `version: 1
objects:
  - name: item
    collection: items
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
      - {name: amount, property: GameDataOwner, type: {scalar: int32}}
`)
	config := writeTest(t, dir, "game-data.yaml", "schema: {declaration: yaml, file: ./schema.yaml}\n")
	p, err := LoadProject(context.Background(), config, true)
	if err != nil {
		t.Fatal(err)
	}
	p.Config.Output = unrealTestOutput(dir)
	err = validateUnrealNames(p.Schema, p.Config.Output)
	err = enrichUnrealError(err, p.Config)
	var diagnostic *DataError
	if !errors.As(err, &diagnostic) {
		t.Fatal(err)
	}
	if diagnostic.Diagnostic.Source.File != schema || diagnostic.Diagnostic.Source.Line != 8 || diagnostic.Diagnostic.Entity != "item" || diagnostic.Diagnostic.FieldPath != "amount" {
		t.Fatalf("%+v", diagnostic.Diagnostic)
	}
	files := map[string][]byte{"TestDataTypes.h": []byte("#pragma once\n// game-data: item.amount\nint invalid;\n")}
	reports := unrealCompileDiagnostics([]byte("/tmp/verify/Source/TestData/TestDataTypes.h:3:4: error: example compile failure\n"), p.Config, files)
	if len(reports) != 1 || reports[0].Source.File != schema || reports[0].Source.Line != 8 || reports[0].FieldPath != "amount" || reports[0].Related == nil {
		t.Fatalf("%+v", reports)
	}
	p.Config.Host.Plugin = filepath.Join(dir, "Plugin")
	reports = unrealCompileDiagnostics([]byte("/tmp/verify/Plugins/GameData/Source/GameDataRuntime/Private/Example.cpp:12:5: error: plugin failure\n"), p.Config, files)
	if !strings.HasPrefix(reports[0].Source.File, p.Config.Host.Plugin) {
		t.Fatal(reports)
	}
}

func TestUnrealIdentifierCollisionMatrix(t *testing.T) {
	for _, tc := range []struct {
		name   string
		mutate func(*Schema)
	}{
		{"keyword", func(s *Schema) { s.Get("tool").Fields[0].Property = "class" }},
		{"engine_macro", func(s *Schema) { s.Get("tool").Fields[0].Property = "TEXT" }},
		{"generated_method", func(s *Schema) { s.Get("tool").Fields[0].Property = "StaticStruct" }},
		{"implementation_reserved", func(s *Schema) { s.Get("tool").Fields[0].Property = "__value" }},
		{"invalid_character", func(s *Schema) { s.Get("tool").Fields[0].Property = "bad-name" }},
		{"same_type", func(s *Schema) { s.Get("tool").OutputType = s.Get("supply").OutputType }},
		{"type_case", func(s *Schema) { s.Get("tool").OutputType = strings.ToLower(s.Get("supply").OutputType) }},
		{"field_case", func(s *Schema) {
			o := s.Get("tool")
			f := *o.Fields[0]
			f.Name = "other"
			f.Property = strings.ToLower(f.Property)
			o.Fields = append(o.Fields, &f)
		}},
		{"enum_case", func(s *Schema) {
			s.Get("tool").Fields[0].Type = &Type{Shape: "Scalar", Scalar: "System.Int32", Enum: &Enum{Name: "Fixture.Rarity", Underlying: "System.Int32", Members: map[string]string{"Rare": "1", "rare": "2"}}}
		}},
		{"enum_keyword", func(s *Schema) {
			s.Get("tool").Fields[0].Type = &Type{Shape: "Scalar", Scalar: "System.Int32", Enum: &Enum{Name: "Fixture.Rarity", Underlying: "System.Int32", Members: map[string]string{"class": "1"}}}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := modelingProject(t)
			tc.mutate(p.Schema)
			err := validateUnrealNames(p.Schema, unrealTestOutput(t.TempDir()))
			var de *DataError
			if !errors.As(err, &de) || de.Diagnostic.Code != "UNREAL_NAME_CONFLICT" || de.Diagnostic.Entity == "" {
				t.Fatalf("missing targeted diagnostic: %v", err)
			}
		})
	}
}
