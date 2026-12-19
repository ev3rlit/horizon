package data

import (
	"context"
	"strings"
	"testing"
)

func TestSplitDeclarationsResolveCrossFileTypesAndRelations(t *testing.T) {
	for _, declaration := range []string{"yaml", "json"} {
		t.Run(declaration, func(t *testing.T) {
			dir := t.TempDir()
			if declaration == "yaml" {
				writeTest(t, dir, "actors.schema.yaml", `version: 1
objects:
  - name: actor
    collection: actors
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
      - {name: detail, type: {value: detail}, required: true}
    relations:
      - {property: Stage, kind: ManyToOne, target: stage, foreignKeys: [stageId], targetKeys: [id], required: true}
`)
				writeTest(t, dir, "shared.schema.yaml", `version: 1
objects:
  - name: detail
    fields:
      - {name: hp, type: {scalar: int32}, default: 0}
  - name: stage
    collection: stages
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
`)
			} else {
				writeTest(t, dir, "actors.schema.json", `{"version":1,"objects":[{"name":"actor","collection":"actors","key":["id"],"fields":[{"name":"id","type":{"scalar":"string"},"required":true},{"name":"detail","type":{"value":"detail"},"required":true}],"relations":[{"property":"Stage","kind":"ManyToOne","target":"stage","foreignKeys":["stageId"],"targetKeys":["id"],"required":true}]}]}`)
				writeTest(t, dir, "shared.schema.json", `{"version":1,"objects":[{"name":"detail","fields":[{"name":"hp","type":{"scalar":"int32"},"default":0}]},{"name":"stage","collection":"stages","key":["id"],"fields":[{"name":"id","type":{"scalar":"string"},"required":true}]}]}`)
			}
			writeTest(t, dir, "data.yaml", "schemaVersion: 1\nstages: [{id: home}]\nactors: [{id: hero, stageId: home, detail: {}}]\n")
			config := writeTest(t, dir, "game-data.config", "schema:\n  declaration: "+declaration+"\n  files: [./actors.schema."+declaration+", ./shared.schema."+declaration+"]\ninput:\n  include: [./*.yaml]\n  exclude: [./*.schema.yaml]\n")
			p, err := LoadProject(context.Background(), config, false)
			if err != nil {
				t.Fatal(err)
			}
			if len(p.Inputs) != 1 || len(p.Schema.Objects) != 3 {
				t.Fatalf("schemas entered data inputs: %+v", p.Inputs)
			}
			assertValid(t, ValidateSchema(p.Schema))
			if fk := p.Schema.Get("actor").Field("stageId"); fk == nil || fk.Type.Scalar != "System.String" {
				t.Fatal("cross-file foreign key wasn't inferred")
			}
			if !p.Schema.Get("detail").Field("hp").HasDefault {
				t.Fatal("explicit zero default lost during merge")
			}
			assertValid(t, Map(context.Background(), p.Schema, p.Inputs).Report)
		})
	}
}

func TestSplitDeclarationsRejectAmbiguousAndInvalidFiles(t *testing.T) {
	dir := t.TempDir()
	writeTest(t, dir, "a.schema.yaml", "version: 1\nobjects: [{name: entry, fields: []}]\n")
	writeTest(t, dir, "duplicate.schema.yaml", "version: 1\nobjects: [{name: entry, fields: []}]\n")
	writeTest(t, dir, "version.schema.yaml", "version: 2\nobjects: [{name: other, fields: []}]\n")
	for _, tc := range []struct{ schema, want string }{
		{"declaration: yaml", "schema.file 또는 schema.files"},
		{"declaration: yaml, file: ./a.schema.yaml, files: [./a.schema.yaml]", "schema.file 또는 schema.files"},
		{"declaration: yaml, files: [./a.schema.yaml, ./duplicate.schema.yaml]", "중복 객체 entry"},
		{"declaration: yaml, files: [./a.schema.yaml, ./version.schema.yaml]", "스키마 버전 불일치"},
		{"declaration: yaml, files: [./a.schema.yaml, ././a.schema.yaml]", "중복 스키마 파일"},
		{"declaration: yaml, files: ['']", "경로가 비어"},
		{"declaration: yaml, files: [./missing.schema.yaml]", "missing.schema.yaml"},
		{"declaration: attributes, assembly: ./Schema.dll, files: [./a.schema.yaml]", "C# 선언"},
	} {
		config := writeTest(t, dir, "game-data.config", "schema: {"+tc.schema+"}\n")
		if _, err := LoadProject(context.Background(), config, true); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("schema %s: %v (want %s)", tc.schema, err, tc.want)
		}
	}
}
