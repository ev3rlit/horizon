package data

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func integrationRoot(t *testing.T) string {
	t.Helper()
	root, e := filepath.Abs("../..")
	if e != nil {
		t.Fatal(e)
	}
	host := filepath.Join(root, "artifacts/go-cli/game-data-schema.dll")
	if custom := os.Getenv("GAME_DATA_SCHEMA_HOST"); custom != "" {
		host = custom
	}
	if _, e = os.Stat(host); e != nil {
		t.Skip("C# integration requires scripts/build-cli.sh --output artifacts/go-cli")
	}
	t.Setenv("GAME_DATA_SCHEMA_HOST", host)
	t.Setenv("GAME_DATA_RUNTIME", filepath.Join(filepath.Dir(host), "GameData.Runtime.dll"))
	return root
}
func farmProject(t *testing.T, root, config string) *Project {
	t.Helper()
	p, e := LoadProject(context.Background(), filepath.Join(root, "examples/unity", config), false)
	if e != nil {
		t.Fatal(e)
	}
	return p
}
func TestFarmDeclarationsAndGeneratedRuntime(t *testing.T) {
	root := integrationRoot(t)
	var baseline *Mapped
	var baselineCode *Code
	for _, config := range []string{"game-data.yaml", "game-data.fluent.yaml", "game-data.split.yaml", "game-data.declaration-yaml.yaml"} {
		t.Run(config, func(t *testing.T) {
			p := farmProject(t, root, config)
			d := Map(context.Background(), p.Schema, p.Inputs)
			assertValid(t, d.Report)
			code, e := GenerateCSharp(d, "FarmSample.Generated", "FarmCatalog")
			if e != nil {
				t.Fatal(e)
			}
			if baseline == nil {
				baseline = d
				baselineCode = code
			} else {
				for name, rows := range baseline.Rows {
					if len(rows) != len(d.Rows[name]) {
						t.Fatal("row count changed")
					}
					for i, row := range rows {
						if row.Canonical() != d.Rows[name][i].Canonical() {
							t.Fatalf("%s row %d differs", name, i)
						}
					}
				}
				for name, b := range baselineCode.Files {
					if config != "game-data.split.yaml" && !bytes.Equal(b, code.Files[name]) {
						t.Fatalf("generated file differs: %s", name)
					}
				}
			}
			// Existing C# suite's 19 runtime queries exercise object identity, indexes,
			// embedded objects, composite keys and independence between catalog instances.
			testSource, e := os.ReadFile(filepath.Join(root, "tests/GameData.Tests/FarmUseCases.cs"))
			if e != nil {
				t.Fatal(e)
			}
			text := string(testSource)
			start := strings.Index(text, `public const string QueryCode = @"`)
			if start < 0 {
				start = strings.Index(text, `const string QueryCode = @"`)
			}
			if start < 0 {
				t.Fatal("query fixture not found")
			}
			text = text[start:]
			text = text[strings.Index(text, `@"`)+2:]
			end := strings.Index(text, `";`)
			if end < 0 {
				t.Fatal("query end not found")
			}
			query := strings.ReplaceAll(text[:end], `""`, `"`)
			runGenerated(t, code, query+"\npublic static class Entry { public static void Main() { if (Verification.Run() != 19) throw new System.Exception(\"query count\"); System.Console.WriteLine(\"19 runtime queries passed\"); }}")
		})
	}
}
func runGenerated(t *testing.T, code *Code, program string) {
	t.Helper()
	dir := t.TempDir()
	for name, b := range code.Files {
		writeTest(t, dir, name, string(b))
	}
	writeTest(t, dir, "Program.cs", program)
	if len(code.Verification) > 0 {
		writeTest(t, dir, "__EnumBindings.cs", string(code.Verification))
	}
	refs := ""
	for i, path := range code.References {
		_ = i
		refs += `<Reference Include="` + filepath.Base(path) + `"><HintPath>` + path + `</HintPath></Reference>`
	}
	if !strings.Contains(refs, "GameData.Runtime.dll") {
		refs += `<Reference Include="GameData.Runtime"><HintPath>` + os.Getenv("GAME_DATA_RUNTIME") + `</HintPath></Reference>`
	}
	project := writeTest(t, dir, "Demo.csproj", `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net8.0</TargetFramework><OutputType>Exe</OutputType><Nullable>disable</Nullable></PropertyGroup><ItemGroup>`+refs+`</ItemGroup></Project>`)
	cmd := exec.Command(dotnet(), "run", "--project", project, "--verbosity", "quiet")
	b, e := cmd.CombinedOutput()
	if e != nil {
		t.Fatalf("generated runtime: %v\n%s", e, b)
	}
}
func TestFarmInvalidInputsAndCrossFileDiagnostics(t *testing.T) {
	root := integrationRoot(t)
	p := farmProject(t, root, "game-data.yaml")
	b, e := os.ReadFile(p.Inputs[0].Path)
	if e != nil {
		t.Fatal(e)
	}
	text := string(b)
	cases := []struct{ before, after, code string }{
		{"probability: 0.99", "probability: 0.9", "RULE_SUMEQUALS"}, {"homeBuildingId: building.coop", "homeBuildingId: building.missing", "REFERENCE_MISSING"}, {"rarity: Common", "rarity: Mythic", "TYPE_SCALAR"}, {"maxHp: 100", "maxHp: 0", "RULE_MIN"}, {"entrance: { x: 1, y: 0 }", "entrance: { x: 3, y: 0 }", "RULE_LESSTHANFIELD"}, {"quantity: { min: 1, max: 2 }", "quantity: { min: 2, max: 1 }", "RULE_GREATERTHANOREQUALTOFIELD"}, {"probability: 0.99", `probability: "0.99"`, "TYPE_SCALAR"}, {"homeBuildingId: building.coop", "mystery: building.coop", "UNKNOWN_FIELD"}, {"schemaVersion: 1", "schemaVersion: 2", "INPUT_VERSION"}, {"duration: 0s", "duration: 1s", "RULE_EQUAL"}, {"eggId: egg.golden             # 조건부 필수 참조", "eggId: null", "RULE_REQUIRED"},
	}
	for _, tc := range cases {
		t.Run(tc.code+tc.before, func(t *testing.T) {
			if !strings.Contains(text, tc.before) {
				t.Fatal("fixture missing")
			}
			file := writeTest(t, t.TempDir(), "bad.yaml", strings.ReplaceAll(text, tc.before, tc.after))
			d := Map(context.Background(), p.Schema, []Input{{Path: file}})
			hasCode(t, d.Report, tc.code)
			for _, d := range d.Diagnostics {
				if d.Code == tc.code && (d.Source == nil || d.Source.File != file || d.Source.Line < 1 || d.Source.Column < 1) {
					t.Fatal("source location missing")
				}
			}
		})
	}
	duplicate := writeTest(t, t.TempDir(), "copy.yaml", text)
	d := Map(context.Background(), p.Schema, append(p.Inputs, Input{Path: duplicate}))
	hasCode(t, d.Report, "DUPLICATE_KEY")
	for _, q := range d.Diagnostics {
		if q.Code == "DUPLICATE_KEY" && (q.Related == nil || q.Related.File == q.Source.File) {
			t.Fatal("both source files not reported")
		}
	}
	split := farmProject(t, root, "game-data.split.yaml")
	for i, j := 0, len(split.Inputs)-1; i < j; i, j = i+1, j-1 {
		split.Inputs[i], split.Inputs[j] = split.Inputs[j], split.Inputs[i]
	}
	assertValid(t, Map(context.Background(), split.Schema, split.Inputs).Report)
}
func TestCSharpDeclarationCollectionDoesNotReadData(t *testing.T) {
	root := integrationRoot(t)
	config := filepath.Join(root, "examples/unity/game-data.yaml")
	p, e := LoadProject(context.Background(), config, true)
	if e != nil {
		t.Fatal(e)
	}
	if len(p.Inputs) != 0 {
		t.Fatal("schema command read data")
	}
	assertValid(t, ValidateSchema(p.Schema))
	b, _ := json.Marshal(p.Schema)
	if !bytes.Contains(b, []byte("FarmSample.Game.Rarity")) || !bytes.Contains(b, []byte("Farm.Enums.dll")) {
		t.Fatal("C# enum metadata lost")
	}
}

func TestYAMLOwnedEnumAndLargeIntegerRuntime(t *testing.T) {
	root := integrationRoot(t)
	p, e := LoadProject(context.Background(), filepath.Join(root, "examples/yaml/game-data.yaml"), false)
	if e != nil {
		t.Fatal(e)
	}
	d := Map(context.Background(), p.Schema, p.Inputs)
	assertValid(t, d.Report)
	code, e := GenerateCSharp(d, p.Config.Output.Namespace, p.Config.Output.Catalog)
	if e != nil {
		t.Fatal(e)
	}
	runGenerated(t, code, `using System; using YamlSample; public static class Entry { public static void Main() { var c=new ShopCatalog();var egg=c.Items.Get("egg");var gold=c.Items.Get("golden_egg");if(egg.Enabled || !gold.Enabled || gold.Price!=9007199254740993L || gold.Rarity!=Rarity.Rare || gold.Parent!=egg || egg.Children[0]!=gold || c.FindItemsByRarity(Rarity.Rare)[0]!=gold)throw new Exception("YAML runtime mismatch"); } }`)
}

func TestCompositeManyToManyAndImplicitForeignKeyRuntime(t *testing.T) {
	integrationRoot(t)
	dir := t.TempDir()
	schemaFile := writeTest(t, dir, "schema.yaml", `version: 1
objects:
  - name: level
    collection: levels
    key: [group, rank]
    fields:
      - {name: group, type: {scalar: string}, required: true}
      - {name: rank, type: {scalar: int32}, required: true}
    relations:
      - {property: Bundles, kind: ManyToMany, target: bundle, mappedBy: Levels}
  - name: levelKey
    fields:
      - {name: group, type: {scalar: string}, required: true}
      - {name: rank, type: {scalar: int32}, required: true}
  - name: bundle
    collection: bundles
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
      - {name: keys, type: {shape: List, element: {value: levelKey}}, required: true}
      - {name: tags, type: {shape: List, element: {scalar: string}}, required: true}
    relations:
      - {property: Levels, kind: ManyToMany, target: level, foreignKeys: [keys], targetKeys: [group, rank]}
      - {property: Parent, kind: ManyToOne, target: bundle, foreignKeys: [parentId], targetKeys: [id]}
      - {property: Children, kind: OneToMany, target: bundle, mappedBy: Parent, orderBy: id}
    indexes:
      - {name: tags, fields: [tags], each: true}
`)
	s, e := LoadYAMLSchema(schemaFile)
	if e != nil {
		t.Fatal(e)
	}
	input := writeTest(t, dir, "data.yaml", `schemaVersion: 1
levels: [{group: farm, rank: 1}, {group: farm, rank: 2}]
bundles:
  - {id: root, keys: [{group: farm, rank: 1}], tags: [x, x]}
  - {id: child, parentId: root, keys: [{group: farm, rank: 1}, {group: farm, rank: 2}], tags: [x]}
`)
	d := Map(context.Background(), s, []Input{{Path: input}})
	assertValid(t, d.Report)
	code, e := GenerateCSharp(d, "CompositeSample", "Catalog")
	if e != nil {
		t.Fatal(e)
	}
	runGenerated(t, code, `using System;using CompositeSample;public static class Entry {public static void Main(){var c=new Catalog();var child=c.Bundles.Get("child");var parent=c.Bundles.Get("root");var level=c.Levels.Get(("farm",1));if(child.Parent!=parent||parent.Children[0]!=child||child.Levels[0]!=level||level.Bundles.Count!=2||c.FindBundlesByTags("x").Count!=2)throw new Exception("graph mismatch");}}`)
	text, _ := os.ReadFile(input)
	writeTest(t, dir, "data.yaml", strings.ReplaceAll(string(text), "rank: 2}], tags", "rank: 99}], tags"))
	hasCode(t, Map(context.Background(), s, []Input{{Path: input}}).Report, "REFERENCE_MISSING")
}

func TestStaleExternalEnumBindingFailsCompile(t *testing.T) {
	root := integrationRoot(t)
	p := farmProject(t, root, "game-data.declaration-yaml.yaml")
	for _, o := range p.Schema.Objects {
		for _, f := range o.Fields {
			visitType(f.Type, func(typ *Type) {
				if typ.Enum != nil && typ.Enum.Name == "FarmSample.Game.Rarity" {
					typ.Enum.Members["Rare"] = "42"
				}
			})
		}
	}
	d := Map(context.Background(), p.Schema, p.Inputs)
	assertValid(t, d.Report)
	code, e := GenerateCSharp(d, "FarmSample.Generated", "FarmCatalog")
	if e != nil {
		t.Fatal(e)
	}
	if p.Schema.RuntimeAssembly == "" {
		code.References = append(code.References, os.Getenv("GAME_DATA_RUNTIME"))
	}
	r, e := Compile(context.Background(), code)
	if e != nil {
		t.Fatal(e)
	}
	hasCode(t, r, "OUTPUT_COMPILE")
}
