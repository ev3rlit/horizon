package data

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestUnrealNativeCommonValidation(t *testing.T) {
	dir := t.TempDir()
	writeTest(t, dir, "schema.yaml", `version: 1
objects:
  - name: category
    collection: categories
    key: [id]
    fields: [{name: id, type: {scalar: string}, required: true}]
  - name: item
    collection: items
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
      - {name: price, type: {scalar: int32}, required: true, rules: [{kind: Min, value: 0}]}
    relations: [{property: Category, kind: ManyToOne, target: category, foreignKeys: [categoryId], targetKeys: [id], required: true}]
`)
	config := writeTest(t, dir, "game-data.yaml", "schema: {declaration: yaml, file: ./schema.yaml}\n")
	p, err := LoadProject(context.Background(), config, true)
	if err != nil {
		t.Fatal(err)
	}
	p.Config.Output = unrealTestOutput(dir)
	desc, r, err := DescribeUnreal(p)
	if err != nil || !r.IsValid {
		t.Fatal(err, r)
	}
	request := UnrealNativeRequest{ProtocolVersion: 1, SchemaFingerprint: desc.SchemaFingerprint, Sources: []UnrealNativeSource{
		{Asset: "/Game/DT_Items.DT_Items", Entity: "item", RowType: "/Script/Test.NativeItem", Records: []UnrealNativeRecord{{RowName: "Z", Value: json.RawMessage(`{"id":"z","price":3,"categoryId":"c"}`)}, {RowName: "A", Value: json.RawMessage(`{"id":"a","price":1,"categoryId":"c"}`)}}},
		{Asset: "/Game/DT_Categories.DT_Categories", Entity: "category", RowType: "/Script/Test.NativeCategory", Records: []UnrealNativeRecord{{RowName: "Category", Value: json.RawMessage(`{"id":"c"}`)}}},
	}}
	run := func() UnrealNativeResult {
		t.Helper()
		b, _ := json.Marshal(request)
		path := writeTest(t, dir, "native.json", string(b))
		result, err := ValidateUnrealNative(context.Background(), p, path)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	result := run()
	assertValid(t, result.Report)
	if result.Sources[0].Rows[0].RowName != "A" || result.Sources[0].Rows[0].KeyToken != `["a"]` {
		t.Fatal(result.Sources)
	}
	request.Sources[0].Records[1].Value = json.RawMessage(`{"id":"a","price":-1,"categoryId":"c"}`)
	result = run()
	if result.IsValid {
		t.Fatal("common Min rule bypassed")
	}
	found := false
	for _, d := range result.Diagnostics {
		found = found || d.Source != nil && d.Source.File == "/Game/DT_Items.DT_Items" && strings.Contains(d.Source.Path, "A.price")
	}
	if !found {
		t.Fatal(result.Diagnostics)
	}
	request.Sources[0].Records[1].Value = json.RawMessage(`{"id":"a","price":1,"categoryId":"missing"}`)
	result = run()
	hasCode(t, result.Report, "REFERENCE_MISSING")
	request.Sources[0].Records[1].Value = json.RawMessage(`{"id":"z","price":1,"categoryId":"c"}`)
	result = run()
	hasCode(t, result.Report, "DUPLICATE_KEY")
	request.Sources[0].Records[1].Value = json.RawMessage(`{"id":"a","price":1,"categoryId":"c"}`)
	request.SchemaFingerprint = "stale"
	result = run()
	hasCode(t, result.Report, "UNREAL_SCHEMA_MISMATCH")
}

func TestUnrealNativeOverlayCompletesSharedDataset(t *testing.T) {
	dir := t.TempDir()
	writeTest(t, dir, "schema.yaml", `version: 1
objects:
  - name: category
    collection: categories
    key: [id]
    fields: [{name: id, type: {scalar: string}, required: true}]
  - name: item
    collection: items
    key: [id]
    fields: [{name: id, type: {scalar: string}, required: true}]
    relations: [{property: Category, kind: ManyToOne, target: category, foreignKeys: [categoryId], targetKeys: [id], required: true}]
`)
	writeTest(t, dir, "items.json", `{"schemaVersion":1,"items":[{"id":"item","categoryId":"native_only"}]}`)
	config := writeTest(t, dir, "game-data.yaml", "schema: {declaration: yaml, file: ./schema.yaml}\ninput: {include: [./items.json]}\n")
	p, err := LoadProject(context.Background(), config, false)
	if err != nil {
		t.Fatal(err)
	}
	p.Config.Output = unrealTestOutput(dir)
	hasCode(t, Map(context.Background(), p.Schema, p.Inputs).Report, "REFERENCE_MISSING")
	desc, r, err := DescribeUnreal(p)
	if err != nil || !r.IsValid {
		t.Fatal(err, r)
	}
	request := UnrealNativeRequest{ProtocolVersion: 1, SchemaFingerprint: desc.SchemaFingerprint, Sources: []UnrealNativeSource{{Asset: "/Game/Native.Native", Entity: "category", RowType: "/Script/Test.Native", Records: []UnrealNativeRecord{{RowName: "Authored", Value: json.RawMessage(`{"id":"native_only"}`)}}}}}
	b, _ := json.Marshal(request)
	path := writeTest(t, dir, "overlay.json", string(b))
	if err = AttachUnrealNative(p, path); err != nil {
		t.Fatal(err)
	}
	inputs := append(append([]Input{}, p.Inputs...), p.UnrealNative.Inputs...)
	mapped := Map(context.Background(), p.Schema, inputs)
	assertValid(t, mapped.Report)
	packet, err := UnrealTransfer(mapped, p.Config.Output)
	if err != nil {
		t.Fatal(err)
	}
	if err = applyUnrealNativeOverlay(packet, p.UnrealNative); err != nil {
		t.Fatal(err)
	}
	if len(packet.Records) != 1 || packet.Records[0].Type != "item" || len(packet.NativeSources) != 1 || packet.NativeSources[0].Rows[0].RowName != "Authored" {
		t.Fatal(packet)
	}
	b, _ = json.Marshal(packet)
	filename := writeTest(t, dir, "packet.json", string(b))
	valid, err := ValidateUnrealPackage(filename)
	if err != nil || !valid.IsValid {
		t.Fatal(err, valid)
	}
}
