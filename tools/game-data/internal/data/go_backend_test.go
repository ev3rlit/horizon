package data

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGoBackendDefaultsToGormAndSwitchesOwnedOutput(t *testing.T) {
	goRuntimeForTest(t)
	dir := t.TempDir()
	for _, name := range []string{"schema.json", "items.json"} {
		writeTest(t, dir, name, mustRead(t, filepath.Join("../../examples/json", name)))
	}
	config := writeTest(t, dir, "game-data.yaml", "schema: {declaration: json, file: ./schema.json}\ninput: {include: [./items.json]}\noutput: {go: ./shopdata, catalog: ShopCatalog}\n")
	p, err := LoadProject(context.Background(), config, false)
	if err != nil {
		t.Fatal(err)
	}
	if p.Config.Output.GoBackend != "gorm" {
		t.Fatal(p.Config.Output.GoBackend)
	}
	// Start with the old catalog, then migrate the same owned directory.
	p.Config.Output.GoBackend = "catalog"
	plan, err := Generate(context.Background(), p, "go", true)
	if err != nil || !plan.IsValid {
		t.Fatalf("catalog: %v %+v", err, plan)
	}
	writeTest(t, dir, "shopdata/custom.go", "package shopdata\n// consumer owned\n")
	p.Config.Output.GoBackend = "" // Programmatic callers also get the default.
	plan, err = Generate(context.Background(), p, "go", false)
	if err != nil || !plan.IsValid || plan.IsUpToDate {
		t.Fatalf("migration check: %v %+v", err, plan)
	}
	if _, err = os.Stat(filepath.Join(dir, "shopdata/catalog.gen.go")); err != nil {
		t.Fatal("check mutated catalog:", err)
	}
	plan, err = Generate(context.Background(), p, "go", true)
	if err != nil || !plan.IsValid {
		t.Fatalf("gorm: %v %+v", err, plan)
	}
	for _, file := range []string{"db.gen.go", "models.gen.go", "custom.go"} {
		if _, err = os.Stat(filepath.Join(dir, "shopdata", file)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = os.Stat(filepath.Join(dir, "shopdata/catalog.gen.go")); !os.IsNotExist(err) {
		t.Fatal("stale catalog wasn't removed:", err)
	}
	if plan, err = Generate(context.Background(), p, "go", false); err != nil || !plan.IsUpToDate {
		t.Fatalf("gorm drift: %v %+v", err, plan)
	}
	p.Config.Output.GoBackend = "catalog"
	if plan, err = Generate(context.Background(), p, "go", true); err != nil || !plan.IsValid {
		t.Fatalf("switch back: %v %+v", err, plan)
	}
	if _, err = os.Stat(filepath.Join(dir, "shopdata/db.gen.go")); !os.IsNotExist(err) {
		t.Fatal("stale gorm wasn't removed:", err)
	}
}

func TestGoBackendConfigValidation(t *testing.T) {
	dir := t.TempDir()
	writeTest(t, dir, "schema.json", mustRead(t, "../../examples/json/schema.json"))
	for _, output := range []string{
		"{go: ./shopdata, goBackend: sql}",
		"{goBackend: gorm}",
		"{gorm: ./shopdb, goBackend: catalog}",
	} {
		config := writeTest(t, dir, "game-data.yaml", "schema: {declaration: json, file: ./schema.json}\noutput: "+output+"\n")
		if _, err := LoadProject(context.Background(), config, true); err == nil {
			t.Fatalf("accepted %s", output)
		}
	}
}

func TestGormSchemaIndexesUseSQLiteQueryPlanner(t *testing.T) {
	dir := t.TempDir()
	writeTest(t, dir, "schema.yaml", `version: 1
objects:
  - name: stats
    fields:
      - {name: level, type: {scalar: int32}, required: true}
  - name: item
    collection: items
    key: [id]
    fields:
      - {name: id, type: {scalar: string}, required: true}
      - {name: code, type: {scalar: string}, required: true}
      - {name: category, type: {scalar: int32}, required: true}
      - {name: price, type: {scalar: int32}, required: true}
      - {name: stats, type: {value: stats}, required: true}
      - {name: tags, type: {shape: List, element: {scalar: string}}, required: true}
    indexes:
      - {name: code, fields: [code], unique: true}
      - {name: categoryPrice, fields: [category, price]}
      - {name: level, fields: [stats.level]}
      - {name: tags, fields: [tags], each: true}
`)
	writeTest(t, dir, "items.yaml", `schemaVersion: 1
items:
  - {id: a, code: A, category: 1, price: 20, stats: {level: 2}, tags: [common]}
  - {id: b, code: B, category: 1, price: 30, stats: {level: 3}, tags: [rare]}
  - {id: c, code: C, category: 2, price: 10, stats: {level: 1}, tags: [common]}
`)
	config := writeTest(t, dir, "game-data.yaml", "schema: {declaration: yaml, file: ./schema.yaml}\ninput: {include: [./items.yaml]}\noutput: {go: ./shopdb}\n")
	d := mappedProject(t, config)
	const program = `package main
import (
  "fmt"
  "strings"
  "gamedataverify/shopdb"
)
func main() {
  db, err := shopdb.Open(nil)
  if err != nil { panic(err) }
  pool, err := db.DB()
  if err != nil { panic(err) }
  defer pool.Close()
  for _, query := range []struct{ sql, index string }{
    {"SELECT * FROM items WHERE code = 'B'", "idx_items_code"},
    {"SELECT * FROM items WHERE category = 1 AND price >= 25", "idx_items_category_price"},
    {"SELECT * FROM items WHERE stats_level = 2", "idx_items_level"},
  } {
    var plan []struct{ Detail string }
    if err := db.Raw("EXPLAIN QUERY PLAN " + query.sql).Scan(&plan).Error; err != nil { panic(err) }
    used := false
    for _, step := range plan { used = used || strings.Contains(step.Detail, query.index) }
    if !used { panic(fmt.Sprintf("index not used: %+v", plan)) }
  }
  var info []struct{ Name string; Unique int }
  if err := db.Raw("PRAGMA index_list('items')").Scan(&info).Error; err != nil { panic(err) }
  unique := false
  for _, index := range info { unique = unique || index.Name == "idx_items_code" && index.Unique == 1 }
  if !unique { panic("unique index is missing") }
  var columns []struct{ Name string }
  if err := db.Raw("PRAGMA index_info('idx_items_category_price')").Scan(&columns).Error; err != nil { panic(err) }
  if len(columns) != 2 || columns[0].Name != "category" || columns[1].Name != "price" { panic("composite order changed") }
  var item shopdb.Item
  if err := db.Where("category = ? AND price >= ?", 1, 25).First(&item).Error; err != nil { panic(err) }
  if item.Id != "b" { panic("incorrect query result") }
  fmt.Println("indexed")
}`
	if got := strings.TrimSpace(gormProgram(t, d, "shopdb", program)); got != "indexed" {
		t.Fatal(got)
	}
	p, err := LoadProject(context.Background(), config, false)
	if err != nil {
		t.Fatal(err)
	}
	plan, err := Generate(context.Background(), p, "go", false)
	if err != nil || !plan.IsValid {
		t.Fatalf("each warning invalidated generation: %v %+v", err, plan)
	}
	hasCode(t, plan.Report, "GORM_INDEX_EACH")
	for _, diagnostic := range plan.Diagnostics {
		if diagnostic.Code == "GORM_INDEX_EACH" && diagnostic.Severity != "warning" {
			t.Fatal(diagnostic)
		}
	}
	// Normalized SQLite index names must not silently collide.
	d.Schema.Get("item").Indexes = append(d.Schema.Get("item").Indexes, &Index{Name: "category_price", Fields: []string{"price"}})
	if _, err := GenerateGorm(d, "shopdb"); err == nil || !strings.Contains(err.Error(), "인덱스 이름 충돌") {
		t.Fatalf("accepted colliding index: %v", err)
	}
}
