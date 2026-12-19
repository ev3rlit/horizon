package data

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func splitFixture(t *testing.T) (*Schema, []Input) {
	t.Helper()
	dir := t.TempDir()
	schema := writeTest(t, dir, "schema.yaml", `version: 1
objects:
  - name: item
    collection: items
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
  - name: enemy
    collection: enemies
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
      - {name: health, type: {scalar: int32}, required: true}
  - name: stage
    collection: stages
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
      - {name: waves, type: {shape: List, element: {value: wave}}, required: true}
  - name: wave
    fields:
      - {name: groups, type: {shape: List, element: {value: spawnGroup}}, required: true}
      - {name: rewards, type: {shape: List, element: {value: reward}}, required: true}
  - name: spawnGroup
    fields:
      - {name: enemyId, type: {scalar: string}, required: true}
      - {name: count, type: {scalar: int32}, required: true}
    relations:
      - {property: Enemy, kind: ManyToOne, target: enemy, foreignKeys: [enemyId], targetKeys: [id]}
  - name: reward
    fields:
      - {name: itemId, type: {scalar: string}, required: true}
      - {name: amount, type: {scalar: int32}, required: true}
    relations:
      - {property: Item, kind: ManyToOne, target: item, foreignKeys: [itemId], targetKeys: [id]}
`)
	s, err := LoadYAMLSchema(schema)
	if err != nil {
		t.Fatal(err)
	}
	inputs := []Input{
		{Path: writeTest(t, dir, "enemies.yaml", "schemaVersion: 1\nenemies: [{id: raider, health: 20}]\n")},
		{Path: writeTest(t, dir, "items.yaml", "schemaVersion: 1\nitems: [{id: gold}]\n")},
		{Path: writeTest(t, dir, "stages.yaml", `schemaVersion: 1
stages:
  - id: first
    waves:
      - groups: [{enemyId: raider, count: 12}, {enemyId: raider, count: 3}]
        rewards: [{itemId: gold, amount: 50}]
      - groups: [{enemyId: raider, count: 8}]
        rewards: []
`)},
		{Path: writeTest(t, dir, "empty.yaml", "schemaVersion: 1\nitems: []\n")},
	}
	return s, inputs
}

func TestSplitCSharpDeterminism(t *testing.T) {
	s, inputs := splitFixture(t)
	generate := func(inputs []Input) *Code {
		d := Map(context.Background(), s, inputs)
		assertValid(t, d.Report)
		c, e := GenerateCSharp(d, "Example", "GameCatalog")
		if e != nil {
			t.Fatal(e)
		}
		return c
	}
	a := generate(inputs)
	for _, name := range []string{"Enemies.g.cs", "Items.g.cs", "Stages.g.cs", "Empty.g.cs", "Types.g.cs", "Catalog.g.cs"} {
		if _, ok := a.Files[name]; !ok {
			t.Fatalf("missing %s", name)
		}
	}
	if _, ok := a.Files["Data.g.cs"]; ok {
		t.Fatal("monolithic file")
	}
	for _, tc := range []struct{ file, want, absent string }{{"Enemies.g.cs", ".Health =", ".Amount ="}, {"Stages.g.cs", ".Amount =", ".Health ="}, {"Items.g.cs", `"gold"`, ".Waves ="}, {"Catalog.g.cs", "data.Initialize", ".Amount ="}} {
		text := string(a.Files[tc.file])
		if !strings.Contains(text, tc.want) || strings.Contains(text, tc.absent) {
			t.Fatalf("wrong ownership: %s", tc.file)
		}
	}
	for i, j := 0, len(inputs)-1; i < j; i, j = i+1, j-1 {
		inputs[i], inputs[j] = inputs[j], inputs[i]
	}
	for i := 0; i < 3; i++ {
		if !reflect.DeepEqual(a, generate(inputs)) {
			t.Fatal("non-deterministic output")
		}
	}
}

func TestSplitCSharpRuntimeAndManifest(t *testing.T) {
	integrationRoot(t)
	s, inputs := splitFixture(t)
	d := Map(context.Background(), s, inputs)
	assertValid(t, d.Report)
	c, e := GenerateCSharp(d, "Example", "GameCatalog")
	if e != nil {
		t.Fatal(e)
	}
	runGenerated(t, c, `using System; using Example; class Entry { static void Main() {
 var a=new GameCatalog();var b=new GameCatalog();var waves=a.Stages.Get("first").Waves;
 if(waves.Count!=2 || waves[0].Groups.Count!=2 || waves[0].Groups[0].Count!=12 || waves[1].Groups[0].Count!=8 || waves[1].Rewards.Count!=0 || waves[0].Rewards[0].Amount!=50)throw new Exception("nested data");
 if(!ReferenceEquals(waves[0].Groups[0].Enemy,a.Enemies.Get("raider")) || !ReferenceEquals(waves[0].Rewards[0].Item,a.Items.Get("gold")) || ReferenceEquals(a.Items.Get("gold"),b.Items.Get("gold")))throw new Exception("identity");
 }}`)
	p := &Project{Schema: s, Inputs: inputs}
	p.Config.Output.CSharp = t.TempDir()
	p.Config.Output.Namespace = "Example"
	p.Config.Output.Catalog = "GameCatalog"
	out := p.Config.Output.CSharp
	writeTest(t, out, "Data.g.cs", "// old owned output")
	writeTest(t, out, "Data.g.cs.meta", "old guid")
	writeTest(t, out, manifestName, `{"Data.g.cs":"old","Data.g.cs.meta":"old"}`)
	writeTest(t, out, "Manual.cs", "// manual")
	generate := func(write bool) Plan {
		r, e := Generate(context.Background(), p, "csharp", write)
		if e != nil {
			t.Fatal(e)
		}
		assertValid(t, r.Report)
		return r
	}
	if generate(false).IsUpToDate {
		t.Fatal("check missed migration")
	}
	if _, e := os.Stat(filepath.Join(out, "Data.g.cs")); e != nil {
		t.Fatal("check wrote output")
	}
	r := generate(true)
	if len(r.DeletedFiles) != 2 {
		t.Fatalf("stale files: %v", r.DeletedFiles)
	}
	manifest, e := readManifest(out)
	if e != nil {
		t.Fatal(e)
	}
	if len(manifest) != len(c.Files) {
		t.Fatal("manifest size")
	}
	for name := range c.Files {
		if _, ok := manifest[name]; !ok {
			t.Fatal(name)
		}
	}
	if !generate(false).IsUpToDate {
		t.Fatal("check not clean")
	}
	p.Inputs = inputs[:3]
	if generate(false).IsUpToDate {
		t.Fatal("check missed removed empty source")
	}
	generate(true)
	if _, e := os.Stat(filepath.Join(out, "Empty.g.cs")); !os.IsNotExist(e) {
		t.Fatal("stale output survived")
	}
	if b, e := os.ReadFile(filepath.Join(out, "Manual.cs")); e != nil || string(b) != "// manual" {
		t.Fatal("manual changed")
	}
	// A foreign file at a newly generated path remains protected.
	p.Inputs = inputs
	writeTest(t, out, "Empty.g.cs", "// user owned")
	r, e = Generate(context.Background(), p, "csharp", true)
	if e != nil {
		t.Fatal(e)
	}
	hasCode(t, r.Report, "OUTPUT_NOT_OWNED")
	b, _ := os.ReadFile(filepath.Join(out, "Empty.g.cs"))
	if string(b) != "// user owned" {
		t.Fatal("foreign output overwritten")
	}
	// Keep the manifest parse contract explicit.
	b, _ = os.ReadFile(filepath.Join(out, manifestName))
	var m map[string]string
	if json.Unmarshal(b, &m) != nil {
		t.Fatal("manifest JSON")
	}
}

func TestSourceOutputNameCollisions(t *testing.T) {
	sources := []string{"/project/a/items.yaml", "/project/b/items.yaml", "/project/Items.json", "/project/catalog.yaml", "/project/types.yaml", "/project/data.yaml"}
	a, e := sourceOutputNames(sources, map[string][]byte{"Types.g.cs": nil})
	if e != nil {
		t.Fatal(e)
	}
	seen := map[string]bool{}
	for _, name := range a {
		if seen[strings.ToLower(name)] || !safeName(name) || name == "Data.g.cs" {
			t.Fatal(name)
		}
		seen[strings.ToLower(name)] = true
	}
	relocated := []string{}
	for i := len(sources) - 1; i >= 0; i-- {
		relocated = append(relocated, strings.Replace(sources[i], "/project/", "/other/", 1))
	}
	b, e := sourceOutputNames(relocated, map[string][]byte{"Types.g.cs": nil})
	if e != nil {
		t.Fatal(e)
	}
	for source, name := range a {
		if b[strings.Replace(source, "/project/", "/other/", 1)] != name {
			t.Fatal("path-dependent name")
		}
	}
}

func TestSplitSameEntityInputOrder(t *testing.T) {
	dir := t.TempDir()
	inputs := []Input{}
	for _, name := range []string{"b", "a"} {
		inputs = append(inputs, Input{Path: writeTest(t, dir, name+".yaml", "schemaVersion: 1\nitems: [{id: "+name+", count: 2, tags: [], names: {}}]\n")})
	}
	generate := func() *Code {
		d := Map(context.Background(), smallSchema(), inputs)
		assertValid(t, d.Report)
		c, e := GenerateCSharp(d, "Example", "GameCatalog")
		if e != nil {
			t.Fatal(e)
		}
		return c
	}
	a := generate()
	inputs[0], inputs[1] = inputs[1], inputs[0]
	if !reflect.DeepEqual(a, generate()) {
		t.Fatal("same collection depends on input ordering")
	}
}
