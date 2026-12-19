package data

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func goRuntimeForTest(t *testing.T) {
	t.Helper()
	runtime, e := filepath.Abs("../../src/gamedata-go")
	if e != nil {
		t.Fatal(e)
	}
	t.Setenv("GAME_DATA_GO_RUNTIME", runtime)
}

// runGoProgram builds the generated package with a main program and runs it.
func runGoProgram(t *testing.T, pkgs map[string]map[string][]byte, program string) string {
	t.Helper()
	dir, env, e := goVerifyModule(pkgs, map[string][]byte{"main.go": []byte(program)})
	if e != nil {
		t.Fatal(e)
	}
	defer os.RemoveAll(dir)
	cmd := exec.Command(goExecutable(), "vet", "./...")
	cmd.Dir, cmd.Env = dir, env
	if b, e := cmd.CombinedOutput(); e != nil {
		t.Fatalf("go vet: %v\n%s", e, b)
	}
	cmd = exec.Command(goExecutable(), "run", ".")
	cmd.Dir, cmd.Env = dir, env
	b, e := cmd.CombinedOutput()
	if e != nil {
		t.Fatalf("generated Go: %v\n%s", e, b)
	}
	return string(b)
}
func mappedProject(t *testing.T, config string) *Mapped {
	t.Helper()
	p, e := LoadProject(context.Background(), config, false)
	if e != nil {
		t.Fatal(e)
	}
	d := Map(context.Background(), p.Schema, p.Inputs)
	assertValid(t, d.Report)
	return d
}

func TestGoTargetYAMLAndJSONExamples(t *testing.T) {
	goRuntimeForTest(t)
	const program = `package main

import (
	"fmt"
	"slices"

	"gamedataverify/shop"
)

func check(ok bool, what string) {
	if !ok {
		panic(what)
	}
}

func main() {
	c := shop.NewShopCatalog()
	egg := c.Items().MustGet("egg")
	golden := c.Items().MustGet("golden_egg")
	check(c.Items().Len() == 2, "len")
	check(!egg.Enabled() && golden.Enabled(), "explicit false and default true")
	check(golden.Price() == 9007199254740993, "int64 precision")
	check(golden.Parent() == egg && egg.Parent() == nil, "many-to-one identity")
	check(egg.Children().Len() == 1 && egg.Children().At(0) == golden, "one-to-many")
	check(golden.Rarity() == shop.RarityRare && golden.Rarity().String() == "Rare", "enum")
	r, ok := shop.ParseRarity("Common")
	check(ok && r == shop.RarityCommon, "parse enum")
	check(golden.Names().Value("ko") == "황금 달걀" && slices.Equal(golden.Names().Keys().Slice(), []string{"ko", "en"}), "map order")
	id, set := golden.ParentId().Get()
	check(set && id == "egg" && !egg.ParentId().IsSet(), "optional FK")
	check(c.FindItemsByRarity(shop.RarityRare).At(0) == golden && c.FindItemsByRarity(shop.Rarity(99)).Len() == 0, "index")
	_, found := c.Items().Get("missing")
	check(!found, "missing")
	check(shop.NewShopCatalog().Items().MustGet("egg") != egg, "independent graphs")
	fmt.Println("ok")
}
`
	var baseline map[string][]byte
	for _, example := range []string{"yaml", "json"} {
		t.Run(example, func(t *testing.T) {
			d := mappedProject(t, "../../examples/"+example+"/game-data.yaml")
			files, e := GenerateGo(d, "shop", "ShopCatalog")
			if e != nil {
				t.Fatal(e)
			}
			if out := runGoProgram(t, map[string]map[string][]byte{"shop": files}, program); strings.TrimSpace(out) != "ok" {
				t.Fatal(out)
			}
			// Declarations differ only in enum namespace and source file name.
			if baseline == nil {
				baseline = files
				return
			}
			normalize := func(b []byte) string {
				return strings.NewReplacer("YamlSample.", "", "JsonSample.", "", "items.yaml", "items", "items.json", "items").Replace(string(b))
			}
			for name, b := range baseline {
				if normalize(b) != normalize(files[name]) {
					t.Fatalf("%s differs between YAML and JSON declarations", name)
				}
			}
		})
	}
}

func TestGoTargetFarmGraph(t *testing.T) {
	goRuntimeForTest(t)
	d := mappedProject(t, "../../examples/unity/game-data.declaration-yaml.yaml")
	files, e := GenerateGo(d, "farm", "FarmCatalog")
	if e != nil {
		t.Fatal(e)
	}
	// Same queries as the C# FarmUseCases fixture (19 checks).
	const program = `package main

import (
	"fmt"
	"slices"

	"gamedataverify/farm"
)

var count int

func check(ok bool) {
	if !ok {
		panic(fmt.Sprint("query failed: ", count))
	}
	count++
}

func main() {
	f := farm.NewFarmCatalog()
	basic := f.Chickens().MustGet("chicken.basic")
	golden := f.Chickens().MustGet("chicken.golden")
	coop := f.Buildings().MustGet("building.coop")
	check(basic.Enabled() && basic.HatchSeconds() == 30)
	check(!golden.Enabled() && golden.HatchSeconds() == 0)
	check(golden.FavoriteItem() == nil)
	check(basic.Name().Value("ko") == "기본 닭")
	check(basic.Production().IntervalSeconds() == 10)
	check(f.Abilities().MustGet("ability.golden-bonus").CooldownSeconds() == 0.5)
	rare := coop.Chickens().Where(func(x *farm.Chicken) bool { return x.Rarity() == farm.RarityRare })
	check(rare.Len() == 1 && rare.At(0) == golden)
	check(f.Chickens().List().Count(func(x *farm.Chicken) bool { return x.HomeBuilding().Kind() == farm.BuildingKindCoop }) == 2)
	producers := f.Chickens().Where(func(x *farm.Chicken) bool {
		return x.Production().EggDropTable().Any(func(d *farm.EggDrop) bool { return d.Egg().Rarity() == farm.RarityRare && d.Probability() >= 0.05 })
	})
	check(producers.Len() == 1 && producers.At(0) == golden)
	check(basic.HomeBuilding() == coop)
	same, _ := coop.Chickens().First(func(x *farm.Chicken) bool { return x.Id() == basic.Id() })
	check(same == basic)
	check(f.Buildings().MustGet("building.collector").Chickens().Len() == 0)
	_, found := f.Chickens().Get("missing")
	check(!found)
	next := farm.NewFarmCatalog()
	check(next.Chickens().MustGet(basic.Id()) != basic && basic.HomeBuilding() == coop)
	level := f.BuildingLevels().MustGet(farm.BuildingLevelPrimaryKey{BuildingId: "building.coop", Level: 2})
	check(level.PreviousLevel() == f.BuildingLevels().MustGet(farm.BuildingLevelPrimaryKey{BuildingId: "building.coop", Level: 1}) && level.Building() == coop)
	check(f.Buildings().MustGet("building.collector").Unlock().PrerequisiteLevel() == level)
	levels := []int32{}
	for l := range coop.Levels().All() {
		levels = append(levels, int32(l.Level()))
	}
	check(slices.Equal(levels, []int32{1, 2}))
	ids := []string{}
	for a := range coop.Abilities().All() {
		ids = append(ids, a.Id())
	}
	check(slices.Equal(ids, []string{"ability.feed", "ability.golden-bonus"}) && f.Abilities().MustGet("ability.golden-bonus").Buildings().Len() == 2)
	byRarity := f.FindChickensByRarity(farm.RarityRare)
	check(f.FindChickensByTags("ground").Len() == 2 && byRarity.Len() == 1 && byRarity.At(0) == golden)
	fmt.Println(count)
}
`
	if out := strings.TrimSpace(runGoProgram(t, map[string]map[string][]byte{"farm": files}, program)); out != "19" {
		t.Fatalf("farm queries: %s", out)
	}
	for _, name := range []string{"types.gen.go", "enums.gen.go", "catalog.gen.go", "data_farm.gen.go"} {
		if b := files[name]; len(b) == 0 || !strings.HasPrefix(string(b), "// Code generated by game-data. DO NOT EDIT.") {
			t.Fatalf("missing generated file header: %s", name)
		}
	}
}

func TestGoTargetCompositeAndScalarLiterals(t *testing.T) {
	goRuntimeForTest(t)
	dir := t.TempDir()
	schemaFile := writeTest(t, dir, "schema.json", `{"objects": [
  {"name": "level", "collection": "levels", "key": ["group", "rank"], "fields": [
    {"name": "group", "type": {"scalar": "string"}, "required": true},
    {"name": "rank", "type": {"scalar": "int32"}, "required": true}],
   "relations": [{"property": "Bundles", "kind": "ManyToMany", "target": "bundle", "mappedBy": "Levels"}]},
  {"name": "levelKey", "fields": [
    {"name": "group", "type": {"scalar": "string"}, "required": true},
    {"name": "rank", "type": {"scalar": "int32"}, "required": true}]},
  {"name": "bundle", "collection": "bundles", "key": ["id"], "fields": [
    {"name": "id", "type": {"scalar": "string"}, "required": true},
    {"name": "keys", "type": {"shape": "List", "element": {"value": "levelKey"}}, "required": true},
    {"name": "tags", "type": {"shape": "List", "element": {"scalar": "string"}}, "required": true},
    {"name": "price", "type": {"scalar": "decimal"}},
    {"name": "big", "type": {"scalar": "uint64"}},
    {"name": "ratio", "type": {"scalar": "float64", "nullable": true}},
    {"name": "letter", "type": {"scalar": "char"}},
    {"name": "flags", "type": {"shape": "Map", "element": {"scalar": "bool"}}},
    {"name": "tier", "type": {"enum": {"name": "Tier", "underlying": "uint8", "members": {"Low": "0", "High": "200", "Top": "200"}}}}],
   "relations": [
     {"property": "Levels", "kind": "ManyToMany", "target": "level", "foreignKeys": ["keys"], "targetKeys": ["group", "rank"]},
     {"property": "Parent", "kind": "ManyToOne", "target": "bundle", "foreignKeys": ["parentId"], "targetKeys": ["id"]},
     {"property": "Children", "kind": "OneToMany", "target": "bundle", "mappedBy": "Parent", "orderBy": "id"}],
   "indexes": [{"name": "tags", "fields": ["tags"], "each": true}, {"name": "slot", "fields": ["tier", "big"]}]}
]}`)
	s, e := LoadJSONSchema(schemaFile)
	if e != nil {
		t.Fatal(e)
	}
	assertValid(t, ValidateSchema(s))
	input := writeTest(t, dir, "data.yaml", `schemaVersion: 1
levels: [{group: farm, rank: 1}, {group: farm, rank: 2}]
bundles:
  - {id: root, keys: [{group: farm, rank: 1}], tags: [x, x], price: 12.50, big: 18446744073709551615, letter: "한", flags: {b: true, a: false}, tier: High}
  - {id: child, parentId: root, keys: [{group: farm, rank: 1}, {group: farm, rank: 2}], tags: [x], ratio: -0.25, tier: Low}
`)
	d := Map(context.Background(), s, []Input{{Path: input}})
	assertValid(t, d.Report)
	files, e := GenerateGo(d, "bundles", "Catalog")
	if e != nil {
		t.Fatal(e)
	}
	const program = `package main

import (
	"fmt"

	"gamedataverify/bundles"
)

func check(ok bool, what string) {
	if !ok {
		panic(what)
	}
}

func main() {
	c := bundles.NewCatalog()
	root, child := c.Bundles().MustGet("root"), c.Bundles().MustGet("child")
	level := c.Levels().MustGet(bundles.LevelPrimaryKey{Group: "farm", Rank: 1})
	check(child.Parent() == root && root.Children().At(0) == child, "self relation")
	check(child.Levels().At(0) == level && level.Bundles().Len() == 2, "composite many-to-many")
	check(c.FindBundlesByTags("x").Len() == 2, "each index dedupes rows")
	check(c.FindBundlesBySlot(bundles.BundleSlotKey{Tier: bundles.TierHigh, Big: 18446744073709551615}).At(0) == root, "composite index")
	check(root.Price().String() == "12.5" && child.Price().String() == "0", "decimal")
	check(root.Big() == 18446744073709551615, "uint64")
	ratio, ok := child.Ratio().Get()
	check(ok && ratio == -0.25 && !root.Ratio().IsSet(), "nullable float")
	check(root.Letter() == '한' && child.Letter() == 0, "char")
	check(root.Flags().Keys().At(0) == "b" && !root.Flags().Value("a") && child.Flags().Len() == 0, "map")
	check(bundles.TierTop == bundles.TierHigh && root.Tier().String() == "High" && bundles.Tier(7).String() == "7", "enum aliases")
	fmt.Println("ok")
}
`
	if out := strings.TrimSpace(runGoProgram(t, map[string]map[string][]byte{"bundles": files}, program)); out != "ok" {
		t.Fatal(out)
	}
}

func TestGoTargetNamesAndCompileDiagnostics(t *testing.T) {
	for _, tc := range []struct{ explicit, dir, want string }{{"", "/x/farm-data", "farmdata"}, {"shop", "/x/Anything", "shop"}} {
		if got, e := GoPackageName(tc.explicit, tc.dir); e != nil || got != tc.want {
			t.Fatalf("%v: %s %v", tc, got, e)
		}
	}
	for _, bad := range [][2]string{{"", "/x/9lives"}, {"type", "/x"}, {"Shop", "/x"}, {"gamedata", "/x"}} {
		if _, e := GoPackageName(bad[0], bad[1]); e == nil {
			t.Fatalf("accepted %v", bad)
		}
	}
	goRuntimeForTest(t)
	r, e := CompileGo(context.Background(), map[string]map[string][]byte{"shop": {"bad.go": []byte("package shop\nfunc broken() int { return \"x\" }\n")}})
	if e != nil {
		t.Fatal(e)
	}
	hasCode(t, r, "OUTPUT_COMPILE")
	t.Setenv("GAME_DATA_GO_RUNTIME", t.TempDir())
	if _, e = CompileGo(context.Background(), map[string]map[string][]byte{"shop": {}}); e == nil || !strings.Contains(e.Error(), "gamedata-go") {
		t.Fatalf("missing runtime: %v", e)
	}
}

func TestGoTargetGenerateWritesOwnedOutput(t *testing.T) {
	goRuntimeForTest(t)
	dir := t.TempDir()
	for _, name := range []string{"schema.json", "items.json"} {
		b, e := os.ReadFile(filepath.Join("../../examples/json", name))
		if e != nil {
			t.Fatal(e)
		}
		writeTest(t, dir, name, string(b))
	}
	config := writeTest(t, dir, "game-data.yaml", "schema: {declaration: json, file: ./schema.json}\ninput: {include: [./items.json]}\noutput: {go: ./shopdata, goBackend: catalog, catalog: ShopCatalog}\n")
	p, e := LoadProject(context.Background(), config, false)
	if e != nil {
		t.Fatal(e)
	}
	if p.Config.Output.GoPackage != "shopdata" {
		t.Fatal(p.Config.Output.GoPackage)
	}
	plan, e := Generate(context.Background(), p, "go", true)
	if e != nil || !plan.IsValid || len(plan.WrittenFiles) != 5 {
		t.Fatalf("%v %+v", e, plan)
	}
	if plan, e = Generate(context.Background(), p, "go", false); e != nil || !plan.IsUpToDate {
		t.Fatalf("second run not up to date: %v %+v", e, plan)
	}
	// Other targets still require their own output; C# is untouched by "go".
	if _, e = os.Stat(filepath.Join(dir, "Generated")); !os.IsNotExist(e) {
		t.Fatal("C# output created")
	}
	if _, e = Generate(context.Background(), p, "csharp", false); e == nil {
		t.Fatal("csharp target without output.csharp accepted")
	}
	writeTest(t, dir, "bad.yaml", "schema: {declaration: json, file: ./schema.json}\ninput: {include: [./items.json]}\noutput: {csharp: ./out, go: ./out}\n")
	if _, e = LoadProject(context.Background(), filepath.Join(dir, "bad.yaml"), true); e == nil {
		t.Fatal("shared output accepted")
	}
}
