package data

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func modelingProject(t *testing.T) *Project {
	t.Helper()
	p, err := LoadProject(context.Background(), "../../examples/modeling/game-data.yaml", false)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestModeling(t *testing.T) {
	goRuntimeForTest(t)
	p := modelingProject(t)
	d := Map(context.Background(), p.Schema, p.Inputs)
	assertValid(t, d.Report)
	if len(d.Rows["entry"]) != 3 || len(d.Rows["named"]) != 3 || len(d.Rows["tool"]) != 2 || d.Rows["entry"][0] != d.Rows["tool"][0] {
		t.Fatal("common scopes lost concrete identity")
	}
	if p.Schema.Assignable(p.Schema.Get("tool"), p.Schema.Get("stats")) {
		t.Fatal("embedding created subtyping")
	}
	assertValid(t, ValidateSchema(p.Schema)) // resolution is idempotent
	t.Run("composite scope policy", func(t *testing.T) {
		p := modelingProject(t)
		p.Schema.Objects = p.Schema.Objects[:len(p.Schema.Objects)-1] // selections reference single-field keys
		p.Schema.Get("entry").Relations = nil
		p.Schema.Get("cost").Relations = nil
		p.Inputs = p.Inputs[:3]
		b, _ := os.ReadFile(p.Inputs[0].Path)
		p.Inputs[0].Path = writeTest(t, t.TempDir(), "tools-a.yaml", strings.Replace(string(b), ", paymentCode: wood", "", 1))
		p.Schema.Get("entry").Key = []string{"label", "code"}
		p.Schema.Get("named").Key = []string{"label", "code"}
		p.Inputs[2].Path = writeTest(t, t.TempDir(), "supplies.yaml", "schemaVersion: 1\nsupplies: [{code: hammer, label: Supply, quantity: 5}]\n")
		d := Map(context.Background(), p.Schema, p.Inputs)
		assertValid(t, d.Report)
		files, err := GenerateGo(d, "catalog", "DataCatalog")
		if err != nil {
			t.Fatal(err)
		}
		runGoProgram(t, map[string]map[string][]byte{"catalog": files}, `package main
import "gamedataverify/catalog"
func main() {
 c := catalog.NewDataCatalog()
 if c.Entries().MustGet(catalog.EntryKey{Label:"Basic", Code:"hammer"}) != c.Tools().MustGet("hammer") || c.Entries().MustGet(catalog.EntryKey{Label:"Supply", Code:"hammer"}) != c.Supplies().MustGet("hammer") { panic("declared scope key") }
}`)
		// GORM retains expanded concrete columns when no common SQL scope or
		// polymorphic relation is requested.
		for _, o := range p.Schema.CommonTypes() {
			o.Collection = ""
			o.Key = nil
		}
		files, err = GenerateGorm(d, "models")
		if err != nil {
			t.Fatal(err)
		}
		runGoProgram(t, map[string]map[string][]byte{"models": files}, `package main
import "gamedataverify/models"
func main() {
 db, err := models.Open(nil); if err != nil { panic(err) }
 var hammer models.Tool
 if err := db.First(&hammer, "code = ?", "hammer").Error; err != nil { panic(err) }
 if hammer.Power != 3 || hammer.Rank != 1 || hammer.Bundle_Costs[0].Amount != 2 { panic("expanded GORM fields") }
}`)
	})
	files, err := GenerateGo(d, "catalog", "DataCatalog")
	if err != nil {
		t.Fatal(err)
	}
	runGoProgram(t, map[string]map[string][]byte{"catalog": files}, `package main
import "gamedataverify/catalog"
func main() {
 c := catalog.NewDataCatalog()
 hammer := c.Tools().MustGet("hammer")
 var ranked catalog.Ranked = hammer
 var entry catalog.Entry = ranked
 var named catalog.Named = ranked
 if entry != hammer || named != hammer { panic("transitive types") }
 if c.FindToolsFromSource("tools-a.yaml").At(0) != hammer || c.FindEntriesFromSource("tools-a.yaml").At(0) != hammer || c.FindNamedEntriesFromSource("supplies.yaml").Len() != 1 || c.FindToolsFromSource("missing.yaml").Len() != 0 || c.SourceFiles().Len() != 4 { panic("source queries") }
 if c.Entries().Len() != 3 || c.NamedEntries().Len() != 3 || c.Entries().MustGet("hammer") != hammer { panic("common identity") }
 if c.NamedEntries().MustGet("hammer").(*catalog.Tool) != hammer || hammer.Power() != 3 || hammer.Rank() != 1 { panic("concrete type") }
 if hammer.Bundle().Costs().At(0).Amount() != 2 || hammer.Bundle().Alternatives().Value("wood").Amount() != 5 { panic("composition") }
 selection := c.Selections().MustGet(1)
 if selection.Entry() != hammer || selection.Named() != c.Supplies().MustGet("wood") || selection.Options().At(0) != hammer { panic("references") }
 if hammer.Selections().At(0) != selection || hammer.Bundle().Costs().At(0).Payment() != c.Supplies().MustGet("wood") { panic("inherited inverse and nested references") }
 if c.FindEntriesByLabel("Basic").Len() != 3 || c.FindNamedEntriesByLabel("Basic").Len() != 3 { panic("common search") }
 if catalog.NewDataCatalog().Entries().MustGet("hammer") == hammer { panic("independent graph") }
}`)
	t.Run("csharp", func(t *testing.T) {
		integrationRoot(t)
		code, err := GenerateCSharp(d, "Modeling", "DataCatalog")
		if err != nil {
			t.Fatal(err)
		}
		runGenerated(t, code, `using Modeling;
public static class EntryPoint { public static void Main() {
 var c = new DataCatalog(); var hammer = c.Tools.Get("hammer");
 if(!object.ReferenceEquals(c.FindToolsFromSource("tools-a.yaml")[0], hammer) || !object.ReferenceEquals(c.FindEntriesFromSource("tools-a.yaml")[0], hammer) || c.FindNamedEntriesFromSource("supplies.yaml").Count != 1 || c.FindToolsFromSource("missing.yaml").Count != 0 || c.SourceFiles.Count != 4) throw new System.Exception("source queries");
 if(c.Entries.Count != 3 || c.NamedEntries.Count != 3 || !object.ReferenceEquals(c.Entries.Get("hammer"), hammer)) throw new System.Exception("common identity");
 if(!(c.NamedEntries.Get("hammer") is Tool) || hammer.Power != 3 || hammer.Rank != 1) throw new System.Exception("type");
 if(hammer.Bundle.Costs[0].Amount != 2 || hammer.Bundle.Alternatives["wood"].Amount != 5) throw new System.Exception("composition");
 var selection = c.Selections.Get(1);
 if(!object.ReferenceEquals(selection.Entry, hammer) || !object.ReferenceEquals(selection.Named, c.Supplies.Get("wood")) || !object.ReferenceEquals(selection.Options[0], hammer)) throw new System.Exception("references");
 if(!object.ReferenceEquals(hammer.Selections[0], selection) || !object.ReferenceEquals(hammer.Bundle.Costs[0].Payment, c.Supplies.Get("wood"))) throw new System.Exception("inherited inverse and nested references");
 if(c.FindEntriesByLabel("Basic").Count != 3 || c.FindNamedEntriesByLabel("Basic").Count != 3) throw new System.Exception("search");
}}`)
	})
	t.Run("json", func(t *testing.T) {
		p := modelingProject(t)
		var raw Schema
		// Convert declarations before effective fields are expanded.
		for _, file := range p.Config.Schema.Files {
			b, err := os.ReadFile(filepath.Join("../../examples/modeling", file))
			if err != nil {
				t.Fatal(err)
			}
			var part Schema
			if err = strictYAML(b, &part); err != nil {
				t.Fatal(err)
			}
			raw.Version = part.Version
			raw.Objects = append(raw.Objects, part.Objects...)
		}
		var public func(any) any
		public = func(v any) any {
			switch x := v.(type) {
			case map[string]any:
				out := map[string]any{}
				for k, val := range x {
					if val == nil || k == "ProtocolVersion" || k == "RuntimeAssembly" || k == "HasDefault" {
						continue
					}
					out[camel(k)] = public(val)
				}
				return out
			case []any:
				for i := range x {
					x[i] = public(x[i])
				}
				return x
			}
			return v
		}
		b, _ := json.Marshal(raw)
		var v any
		_ = json.Unmarshal(b, &v)
		b, _ = json.Marshal(public(v))
		s, err := LoadJSONSchema(writeTest(t, t.TempDir(), "schema.json", string(b)))
		if err != nil {
			t.Fatal(err)
		}
		assertValid(t, Map(context.Background(), s, p.Inputs).Report)
	})
}

func TestModelingFailures(t *testing.T) {
	cases := []struct {
		name, code string
		change     func(*testing.T, *Project)
	}{
		{"contract missing field", "SCHEMA_MODEL", func(t *testing.T, p *Project) {
			p.Schema.Get("named").Fields = append(p.Schema.Get("named").Fields, &Field{Name: "extra", Property: "Extra", Type: &Type{Shape: "Scalar", Scalar: "System.String"}})
		}},
		{"contract collection element", "SCHEMA_MODEL", func(t *testing.T, p *Project) {
			p.Schema.Get("named").Fields[0].Type = &Type{Shape: "List", Element: &Type{Shape: "Scalar", Scalar: "System.Int32"}}
		}},
		{"common unique index", "DUPLICATE_UNIQUE", func(t *testing.T, p *Project) { p.Schema.Get("entry").Indexes[0].Unique = true }},
		{"inheritance cycle", "SCHEMA_MODEL", func(t *testing.T, p *Project) { p.Schema.Get("entry").Extends = "ranked" }},
		{"embedding cycle", "SCHEMA_MODEL", func(t *testing.T, p *Project) { p.Schema.Get("stats").Embeds = []string{"stats"} }},
		{"field collision", "SCHEMA_MODEL", func(t *testing.T, p *Project) {
			p.Schema.Get("tool").Fields = append(p.Schema.Get("tool").Fields, &Field{Name: "code", Type: &Type{Scalar: "string"}})
			p.Schema.Normalize()
		}},
		{"property collision", "SCHEMA_MODEL", func(t *testing.T, p *Project) { p.Schema.Get("tool").Fields[0].Property = "Code" }},
		{"missing base", "SCHEMA_MODEL", func(t *testing.T, p *Project) { p.Schema.Get("tool").Extends = "missing" }},
		{"missing embed", "SCHEMA_MODEL", func(t *testing.T, p *Project) { p.Schema.Get("tool").Embeds = []string{"missing"} }},
		{"missing contract", "SCHEMA_MODEL", func(t *testing.T, p *Project) { p.Schema.Get("supply").Implements = []string{"missing"} }},
		{"contract type", "SCHEMA_MODEL", func(t *testing.T, p *Project) { p.Schema.Get("named").Fields[0].Type.Scalar = "System.Int32" }},
		{"contract required", "SCHEMA_MODEL", func(t *testing.T, p *Project) { p.Schema.Get("named").Fields[0].Required = false }},
		{"contract nullable", "SCHEMA_MODEL", func(t *testing.T, p *Project) { p.Schema.Get("named").Fields[0].Type.Nullable = true }},
		{"composition cycle", "SCHEMA_INVALID", func(t *testing.T, p *Project) {
			p.Schema.Get("cost").Fields[0].Type = &Type{Shape: "Object", Value: "bundle"}
		}},
		{"abstract composition", "SCHEMA_INVALID", func(t *testing.T, p *Project) { p.Schema.Get("tool").Fields[0].Type.Value = "entry" }},
		{"common key duplicate", "DUPLICATE_KEY", func(t *testing.T, p *Project) {
			p.Inputs = append(p.Inputs, Input{Path: writeTest(t, t.TempDir(), "duplicate.yaml", "schemaVersion: 1\nsupplies: [{code: hammer, label: Basic, quantity: 1}]\n")})
		}},
		{"concrete key duplicate", "DUPLICATE_KEY", func(t *testing.T, p *Project) { p.Inputs = append(p.Inputs, p.Inputs[0]) }},
		{"missing reference", "REFERENCE_MISSING", func(t *testing.T, p *Project) {
			p.Inputs[3].Path = writeTest(t, t.TempDir(), "missing.yaml", "schemaVersion: 1\nselections: [{slot: 1, entryCode: absent, namedCode: wood, optionCodes: []}]\n")
		}},
		{"abstract input", "UNKNOWN_COLLECTION", func(t *testing.T, p *Project) {
			p.Inputs = append(p.Inputs, Input{Path: writeTest(t, t.TempDir(), "abstract.yaml", "schemaVersion: 1\nentries: [{code: x, label: x}]\n")})
		}},
		{"embedded validation", "RULE_MIN", func(t *testing.T, p *Project) {
			b, _ := os.ReadFile(p.Inputs[0].Path)
			p.Inputs[0].Path = writeTest(t, t.TempDir(), "bad.yaml", strings.Replace(string(b), "power: 3", "power: -1", 1))
		}},
		{"inherited validation", "RULE_MIN", func(t *testing.T, p *Project) {
			b, _ := os.ReadFile(p.Inputs[0].Path)
			p.Inputs[0].Path = writeTest(t, t.TempDir(), "bad.yaml", strings.Replace(string(b), "rank: 1", "rank: 0", 1))
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p := modelingProject(t)
			tc.change(t, p)
			hasCode(t, Map(context.Background(), p.Schema, p.Inputs).Report, tc.code)
		})
	}
	t.Run("gorm limit", func(t *testing.T) {
		p := modelingProject(t)
		d := Map(context.Background(), p.Schema, p.Inputs)
		_, err := GenerateGorm(d, "models")
		if err == nil || !strings.Contains(err.Error(), "catalog") {
			t.Fatal(err)
		}
	})
}
