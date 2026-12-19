package data

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSQLiteEnumStorageContractIgnoresAssemblyLocation(t *testing.T) {
	enumType := func(path string) *Type {
		return &Type{Shape: "Scalar", Scalar: "External.Kind", Enum: &Enum{
			Name: "External.Kind", Assembly: path, Underlying: "System.Int32", Visible: true,
			Members: map[string]string{"active": "1", "passive": "2"},
		}}
	}
	contract := func(schema *Schema, typ *Type) string { return sqliteTypeContract(schema, typ, map[string]bool{}) }
	left, right := enumType("/checkout-a/bin/Enums.dll"), enumType("/checkout-b/bin/Enums.dll")
	for _, test := range []struct {
		name        string
		left, right *Type
	}{
		{"scalar", left, right},
		{"nestedCollection", &Type{Shape: "Map", Element: &Type{Shape: "List", Element: left}}, &Type{Shape: "Map", Element: &Type{Shape: "List", Element: right}}},
	} {
		t.Run(test.name, func(t *testing.T) {
			if contract(nil, test.left) != contract(nil, test.right) {
				t.Fatal("assembly location changed the SQLite storage contract")
			}
		})
	}
	valueType := &Type{Shape: "Object", Value: "detail"}
	leftSchema := &Schema{Objects: []*Object{{Name: "detail", Fields: []*Field{{Name: "kind", Type: left}}}}}
	rightSchema := &Schema{Objects: []*Object{{Name: "detail", Fields: []*Field{{Name: "kind", Type: right}}}}}
	if contract(leftSchema, valueType) != contract(rightSchema, valueType) {
		t.Fatal("nested value enum assembly location changed the storage contract")
	}
	if left.Enum.Assembly != "/checkout-a/bin/Enums.dll" || right.Enum.Assembly != "/checkout-b/bin/Enums.dll" {
		t.Fatal("storage contract modified compile reference paths")
	}

	baseline := contract(nil, left)
	for _, mutate := range []func(*Type){
		func(typ *Type) { typ.Enum.Members["active"] = "3" },
		func(typ *Type) { typ.Enum.Name = "External.OtherKind" },
		func(typ *Type) { typ.Enum.Underlying = "System.Int64" },
		func(typ *Type) { typ.Nullable = true },
	} {
		changed := enumType(left.Enum.Assembly)
		mutate(changed)
		if contract(nil, changed) == baseline {
			t.Fatal("enum meaning change did not change the storage contract")
		}
	}
}

func TestSQLiteTemplateNames(t *testing.T) {
	p, _ := sqlitePipelineProject(t)
	p.Config.Output.Namespace = "Templates.MODEL"
	p.Config.Output.Catalog = "NSCatalog"
	result, err := Generate(context.Background(), p, "csharp", false)
	if err != nil {
		t.Fatal(err)
	}
	if !result.IsValid {
		t.Fatalf("valid namespace/model names failed: %+v", result.Diagnostics)
	}
}

// Generation itself opens the DB with the production ORM in Validate mode and
// compares every field, relation and list order against this rich mapped graph.
func TestSQLiteRichGraph(t *testing.T) {
	p, dir := sqlitePipelineProject(t)
	writeTest(t, dir, "schema.yaml", `version: 1
objects:
  - name: detail
    fields:
      - {name: label, type: {scalar: string}, required: true}
      - {name: weights, type: {shape: List, element: {scalar: float64}}, required: true}
  - name: ability
    collection: abilities
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
      - name: kind
        type: {enum: {name: Graph.Kind, underlying: int32, members: {active: "1", passive: "2"}}}
        required: true
  - name: character
    collection: characters
    key: [region, id]
    fields:
      - {name: region, type: {scalar: string}, required: true}
      - {name: id, type: {scalar: string}, required: true}
      - {name: abilityIds, type: {shape: List, element: {scalar: string}}, required: true}
      - {name: note, type: {scalar: string, nullable: true}}
      - {name: ratio, type: {scalar: float64, nullable: true}}
      - {name: labels, type: {shape: Map, element: {scalar: string}}, required: true}
      - {name: details, type: {shape: List, element: {value: detail}}, required: true}
    indexes:
      - {name: byId, fields: [id]}
    relations:
      - {property: Abilities, kind: ManyToMany, target: ability, foreignKeys: [abilityIds], targetKeys: [id]}
  - name: challenger
    outputType: Alternative.Character
    collection: challengers
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
      - {name: abilityIds, type: {shape: List, element: {scalar: string}}, required: true}
    relations:
      - {property: Abilities, kind: ManyToMany, target: ability, foreignKeys: [abilityIds], targetKeys: [id]}
`)
	writeTest(t, dir, "source.yaml", `schemaVersion: 1
abilities: [{id: z, kind: passive}, {id: a, kind: active}]
challengers: [{id: opponent, abilityIds: [a, z]}]
characters:
 - {region: kr, id: knight, abilityIds: [z, a], note: null, ratio: null, labels: {두번째: 둘, 첫번째: 하나}, details: [{label: 첫째, weights: [3, 1, 2]}, {label: 둘째, weights: []}]}
 - {region: en, id: knight, abilityIds: [a], note: hello, ratio: 0.25, labels: {}, details: []}
`)
	var err error
	p, err = LoadProject(context.Background(), filepath.Join(dir, "game-data.yaml"), false)
	if err != nil {
		t.Fatal(err)
	}
	result, err := Generate(context.Background(), p, "csharp", true)
	if err != nil {
		t.Fatal(err)
	}
	if !result.IsValid {
		t.Fatalf("%+v", result.Diagnostics)
	}
	types, err := os.ReadFile(filepath.Join(p.Config.Output.CSharp, "Types.g.cs"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(types), "Catalog") || !strings.Contains(string(types), "CharacterAbilitiesLink") || !strings.Contains(string(types), "SourceOrder") {
		t.Fatal(string(types))
	}
	repeat, err := Generate(context.Background(), p, "csharp", false)
	if err != nil {
		t.Fatal(err)
	}
	if !repeat.IsUpToDate {
		t.Fatalf("repeat %+v %+v", repeat.Changes, repeat.Diagnostics)
	}
}

func TestSQLiteRejectsUnsupportedDeclarations(t *testing.T) {
	for _, test := range []struct{ name, old, new, message string }{
		{"indexEach", "    relations:", "    indexes: [{name: members, fields: [groupId], each: true}]\n    relations:", ""},
		{"projection", "{name: groupId, type: {scalar: string}, required: true}", "{name: groupId, type: {scalar: string}, required: true, assetType: UnityEngine.GameObject}", "asset/projection/address"},
		{"nestedEntityRelations", "  - name: group", "  - name: holder\n    collection: holders\n    key: [id]\n    fields:\n      - {name: id, type: {scalar: string}, required: true}\n      - {name: detail, type: {value: item}}\n  - name: group", "직렬화 값 대신"},
	} {
		t.Run(test.name, func(t *testing.T) {
			p, dir := sqlitePipelineProject(t)
			path := filepath.Join(dir, "schema.yaml")
			b, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(path, []byte(strings.Replace(string(b), test.old, test.new, 1)), 0644); err != nil {
				t.Fatal(err)
			}
			p, err = LoadProject(context.Background(), filepath.Join(dir, "game-data.yaml"), false)
			// Schema-invalid declarations may fail before reaching the backend.
			if err != nil {
				return
			}
			prepared, err := Prepare(context.Background(), p, "csharp")
			if err != nil {
				t.Fatal(err)
			}
			if prepared.IsValid {
				t.Fatal("unsupported declaration silently accepted")
			}
			if test.message != "" && !strings.Contains(fmtDiagnostics(prepared.Diagnostics), test.message) {
				t.Fatal(prepared.Diagnostics)
			}
		})
	}
}
func fmtDiagnostics(ds []Diagnostic) string {
	var b strings.Builder
	for _, d := range ds {
		b.WriteString(d.Message)
	}
	return b.String()
}
