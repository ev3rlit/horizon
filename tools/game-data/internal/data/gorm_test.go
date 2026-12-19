package data

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// gormProgram returns the last output line; GORM logs errors to stdout.
func gormProgram(t *testing.T, d *Mapped, pkg, program string) string {
	t.Helper()
	goRuntimeForTest(t)
	files, e := GenerateGorm(d, pkg)
	if e != nil {
		t.Fatal(e)
	}
	lines := strings.Split(strings.TrimSpace(runGoProgram(t, map[string]map[string][]byte{pkg: files}, program)), "\n")
	return lines[len(lines)-1]
}

// The same 19 farm queries as the catalog and C# fixtures, written with GORM.
func TestGormFarmQueries(t *testing.T) {
	d := mappedProject(t, "../../examples/unity/game-data.declaration-yaml.yaml")
	const program = `package main

import (
	"fmt"
	"slices"

	"gamedataverify/farmdb"
	"gorm.io/gorm"
)

var count int

func check(ok bool) {
	if !ok {
		panic(fmt.Sprint("query failed: ", count))
	}
	count++
}

func must(e error) {
	if e != nil {
		panic(e)
	}
}

func main() {
	db, err := farmdb.Open(nil)
	must(err)
	var basic, golden farmdb.Chicken
	must(db.Preload("HomeBuilding").First(&basic, "id = ?", "chicken.basic").Error)
	must(db.Preload("FavoriteItem").First(&golden, "id = ?", "chicken.golden").Error)

	check(basic.Enabled && basic.HatchSeconds == 30)
	check(!golden.Enabled && golden.HatchSeconds == 0)
	check(golden.FavoriteItem == nil && golden.FavoriteItemId == nil)
	check(basic.Name["ko"] == "기본 닭")
	check(basic.Production_IntervalSeconds == 10)
	var ability farmdb.Ability
	must(db.First(&ability, "id = ?", "ability.golden-bonus").Error)
	check(ability.CooldownSeconds == 0.5)

	var coop farmdb.Building
	must(db.Preload("Chickens", "rarity = ?", farmdb.RarityRare).First(&coop, "id = ?", "building.coop").Error)
	check(len(coop.Chickens) == 1 && coop.Chickens[0].Id == golden.Id)

	var n int64
	must(db.Model(&farmdb.Chicken{}).Joins("HomeBuilding").Where("HomeBuilding.kind = ?", farmdb.BuildingKindCoop).Count(&n).Error)
	check(n == 2)

	var producers []farmdb.Chicken
	must(db.Where("EXISTS (SELECT 1 FROM json_each(production_egg_drop_table) AS d JOIN eggs AS e ON e.id = json_extract(d.value, '$.eggId') WHERE e.rarity = ? AND json_extract(d.value, '$.probability') >= ?)", farmdb.RarityRare, 0.05).Find(&producers).Error)
	check(len(producers) == 1 && producers[0].Id == golden.Id)

	check(basic.HomeBuilding != nil && basic.HomeBuilding.Id == "building.coop")
	must(db.Preload("Chickens").First(&coop, "id = ?", "building.coop").Error)
	check(slices.ContainsFunc(coop.Chickens, func(x *farmdb.Chicken) bool { return x.Id == basic.Id }))

	var collector farmdb.Building
	must(db.Preload("Chickens").Preload("Unlock_PrerequisiteLevel").First(&collector, "id = ?", "building.collector").Error)
	check(len(collector.Chickens) == 0)
	check(db.First(&farmdb.Chicken{}, "id = ?", "missing").Error == gorm.ErrRecordNotFound)

	other, err := farmdb.Open(nil)
	must(err)
	var copied farmdb.Chicken
	must(other.First(&copied, "id = ?", basic.Id).Error)
	check(&copied != &basic && copied.HomeBuildingId == basic.HomeBuildingId)

	var level farmdb.BuildingLevel
	must(db.Preload("PreviousLevel").Preload("Building").First(&level, "building_id = ? AND level = ?", "building.coop", 2).Error)
	check(level.PreviousLevel != nil && level.PreviousLevel.Level == 1 && level.Building.Id == "building.coop")
	check(collector.Unlock_PrerequisiteLevel != nil && collector.Unlock_PrerequisiteLevel.BuildingId == "building.coop" && collector.Unlock_PrerequisiteLevel.Level == 2)

	must(db.Preload("Levels", func(tx *gorm.DB) *gorm.DB { return tx.Order("level") }).Preload("Abilities", func(tx *gorm.DB) *gorm.DB { return tx.Order("id") }).First(&coop, "id = ?", "building.coop").Error)
	levels := []int32{}
	for _, l := range coop.Levels {
		levels = append(levels, l.Level)
	}
	check(slices.Equal(levels, []int32{1, 2}))
	ids := []string{}
	for _, a := range coop.Abilities {
		ids = append(ids, a.Id)
	}
	must(db.Preload("Buildings").First(&ability, "id = ?", "ability.golden-bonus").Error)
	check(slices.Equal(ids, []string{"ability.feed", "ability.golden-bonus"}) && len(ability.Buildings) == 2)

	var ground, rare []farmdb.Chicken
	must(db.Where("EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?)", "ground").Find(&ground).Error)
	must(db.Where(&farmdb.Chicken{Rarity: farmdb.RarityRare}).Find(&rare).Error)
	check(len(ground) == 2 && len(rare) == 1 && rare[0].Id == golden.Id)

	// Static data is read-only; this is not one of the 19 queries.
	if db.Create(&farmdb.Item{Id: "new"}).Error == nil {
		panic("write accepted")
	}
	fmt.Println(count)
}
`
	if out := strings.TrimSpace(gormProgram(t, d, "farmdb", program)); out != "19" {
		t.Fatalf("farm GORM queries: %s", out)
	}
}

func TestGormYAMLAndJSONExamples(t *testing.T) {
	const program = `package main

import (
	"fmt"

	"gamedataverify/shopdb"
)

func main() {
	db, err := shopdb.Open(nil)
	if err != nil {
		panic(err)
	}
	var egg shopdb.Item
	if e := db.Preload("Children").First(&egg, "id = ?", "egg").Error; e != nil {
		panic(e)
	}
	var golden shopdb.Item
	if e := db.Joins("Parent").Where("items.rarity = ?", shopdb.RarityRare).First(&golden).Error; e != nil {
		panic(e)
	}
	ok := !egg.Enabled && egg.ParentId == nil && len(egg.Children) == 1 && egg.Children[0].Id == "golden_egg" &&
		golden.Enabled && golden.Price == 9007199254740993 && golden.Parent != nil && golden.Parent.Id == "egg" &&
		golden.Names["ko"] == "황금 달걀" && golden.Rarity.String() == "Rare"
	fmt.Println(ok)
}
`
	for _, example := range []string{"yaml", "json"} {
		t.Run(example, func(t *testing.T) {
			d := mappedProject(t, "../../examples/"+example+"/game-data.yaml")
			if out := strings.TrimSpace(gormProgram(t, d, "shopdb", program)); out != "true" {
				t.Fatal(out)
			}
		})
	}
}

func TestGormCompositeManyToManyAndScalars(t *testing.T) {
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
    {"name": "price", "type": {"scalar": "decimal"}},
    {"name": "big", "type": {"scalar": "uint64"}},
    {"name": "ratio", "type": {"scalar": "float64", "nullable": true}},
    {"name": "letter", "type": {"scalar": "char"}},
    {"name": "tier", "type": {"enum": {"name": "Tier", "underlying": "uint8", "members": {"Low": "0", "High": "200"}}}}],
   "relations": [
     {"property": "Levels", "kind": "ManyToMany", "target": "level", "foreignKeys": ["keys"], "targetKeys": ["group", "rank"]},
     {"property": "Parent", "kind": "ManyToOne", "target": "bundle", "foreignKeys": ["parentId"], "targetKeys": ["id"]},
     {"property": "Children", "kind": "OneToMany", "target": "bundle", "mappedBy": "Parent"}]}
]}`)
	s, e := LoadJSONSchema(schemaFile)
	if e != nil {
		t.Fatal(e)
	}
	input := writeTest(t, dir, "data.yaml", `schemaVersion: 1
levels: [{group: farm, rank: 1}, {group: farm, rank: 2}]
bundles:
  - {id: root, keys: [{group: farm, rank: 1}], price: 12.50, big: 9223372036854775807, letter: "한", tier: High}
  - {id: child, parentId: root, keys: [{group: farm, rank: 1}, {group: farm, rank: 2}], ratio: -0.25, tier: Low}
`)
	d := Map(context.Background(), s, []Input{{Path: input}})
	assertValid(t, d.Report)
	const program = `package main

import (
	"fmt"

	"gamedataverify/bundledb"
)

func main() {
	db, err := bundledb.Open(nil)
	if err != nil {
		panic(err)
	}
	var root, child bundledb.Bundle
	var level bundledb.Level
	e1 := db.Preload("Children").Preload("Levels").First(&root, "id = ?", "root").Error
	e2 := db.Preload("Parent").Preload("Levels").First(&child, "id = ?", "child").Error
	e3 := db.Preload("Bundles").First(&level, "\"group\" = ? AND rank = ?", "farm", 1).Error
	if e1 != nil || e2 != nil || e3 != nil {
		panic(fmt.Sprint(e1, e2, e3))
	}
	ok := len(root.Children) == 1 && child.Parent.Id == "root" && len(child.Levels) == 2 && len(root.Levels) == 1 && len(level.Bundles) == 2 &&
		root.Price.String() == "12.5" && child.Price.String() == "0" && root.Big == 9223372036854775807 &&
		root.Ratio == nil && *child.Ratio == -0.25 && root.Letter == '한' && root.Tier == bundledb.TierHigh &&
		len(child.Keys) == 2 && child.Keys[1].Rank == 2
	fmt.Println(ok)
}
`
	if out := strings.TrimSpace(gormProgram(t, d, "bundledb", program)); out != "true" {
		t.Fatal(out)
	}
	// uint64 values above int64 cannot be bound by database/sql.
	writeTest(t, dir, "data.yaml", strings.Replace(mustRead(t, input), "9223372036854775807", "18446744073709551615", 1))
	d = Map(context.Background(), s, []Input{{Path: input}})
	assertValid(t, d.Report)
	if _, e = GenerateGorm(d, "bundledb"); e == nil || !strings.Contains(e.Error(), "uint64") {
		t.Fatalf("large uint64: %v", e)
	}
}

func TestGormAndCatalogGenerateTogether(t *testing.T) {
	goRuntimeForTest(t)
	dir := t.TempDir()
	for _, name := range []string{"schema.json", "items.json"} {
		writeTest(t, dir, name, mustRead(t, filepath.Join("../../examples/json", name)))
	}
	config := writeTest(t, dir, "game-data.yaml", "schema: {declaration: json, file: ./schema.json}\ninput: {include: [./items.json]}\noutput: {go: ./gen/shopdata, goBackend: catalog, gorm: ./gen/shopdb, catalog: ShopCatalog}\n")
	p, e := LoadProject(context.Background(), config, false)
	if e != nil {
		t.Fatal(e)
	}
	plan, e := Generate(context.Background(), p, "go", true)
	if e != nil || !plan.IsValid {
		t.Fatalf("%v %+v", e, plan)
	}
	for _, f := range []string{"gen/shopdata/catalog.gen.go", "gen/shopdb/db.gen.go", "gen/shopdb/models.gen.go"} {
		if _, e = os.Stat(filepath.Join(dir, f)); e != nil {
			t.Fatal(e)
		}
	}
	if plan, e = Generate(context.Background(), p, "go", false); e != nil || !plan.IsUpToDate {
		t.Fatalf("not up to date: %v", e)
	}
	for _, bad := range []string{"{go: ./same, gorm: ./same}", "{gormPackage: x}", "{gorm: ./gen/Bad-Name!}"} {
		writeTest(t, dir, "bad.yaml", "schema: {declaration: json, file: ./schema.json}\ninput: {include: [./items.json]}\noutput: "+bad+"\n")
		if _, e = LoadProject(context.Background(), filepath.Join(dir, "bad.yaml"), true); e == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
}

func mustRead(t *testing.T, path string) string {
	t.Helper()
	b, e := os.ReadFile(path)
	if e != nil {
		t.Fatal(e)
	}
	return string(b)
}
