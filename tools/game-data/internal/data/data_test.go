package data

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"
)

func smallSchema() *Schema {
	s := &Schema{Version: 1, Objects: []*Object{{Name: "item", Collection: "items", Key: []string{"id"}, Fields: []*Field{
		{Name: "id", Type: &Type{Scalar: "string"}, Required: true},
		{Name: "count", Type: &Type{Scalar: "int32"}, Required: true, Rules: []*Rule{{Kind: "Min", Value: 0}, {Kind: "Max", Value: 9}}},
		{Name: "enabled", Type: &Type{Scalar: "bool"}, HasDefault: true, Default: true},
		{Name: "tags", Type: &Type{Shape: "List", Element: &Type{Scalar: "string"}}, Required: true, Rules: []*Rule{{Kind: "Distinct"}}},
		{Name: "names", Type: &Type{Shape: "Map", Element: &Type{Scalar: "string"}}, Required: true},
	}}}}
	s.Normalize()
	return s
}
func writeTest(t *testing.T, dir, name, text string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if e := os.WriteFile(path, []byte(text), 0644); e != nil {
		t.Fatal(e)
	}
	return path
}
func assertValid(t *testing.T, r Report) {
	t.Helper()
	if !r.IsValid {
		b, _ := json.MarshalIndent(r, "", "  ")
		t.Fatal(string(b))
	}
}
func hasCode(t *testing.T, r Report, code string) {
	t.Helper()
	for _, d := range r.Diagnostics {
		if d.Code == code {
			return
		}
	}
	t.Fatalf("missing %s: %+v", code, r)
}
func TestEveryInputFormat(t *testing.T) {
	for _, format := range []string{"yaml", "json", "csv", "tsv", "xlsx", "xls", "sqlite"} {
		t.Run(format, func(t *testing.T) {
			dir := t.TempDir()
			path := filepath.Join(dir, "source."+format)
			in := Input{Path: path, SchemaVersion: 1}
			headers := []string{"id", "count", "enabled", "tags", "names"}
			cells := []string{"a", "2", "false", `["한글","x"]`, `{"ko":"달걀"}`}
			switch format {
			case "yaml":
				writeTest(t, dir, filepath.Base(path), "schemaVersion: 1\nitems: [{id: a, count: 2, enabled: false, tags: [한글, x], names: {ko: 달걀}}]\n")
			case "json":
				writeTest(t, dir, filepath.Base(path), `{"schemaVersion":1,"items":[{"id":"a","count":2,"enabled":false,"tags":["한글","x"],"names":{"ko":"달걀"}}]}`)
			case "csv", "tsv":
				sep := ","
				if format == "tsv" {
					sep = "\t"
				}
				quoted := []string{}
				for _, c := range cells {
					quoted = append(quoted, `"`+strings.ReplaceAll(c, `"`, `""`)+`"`)
				}
				writeTest(t, dir, filepath.Base(path), strings.Join(headers, sep)+"\n"+strings.Join(quoted, sep)+"\n")
				in.Entity = "item"
			case "xlsx":
				book := excelize.NewFile()
				for i, h := range headers {
					axis, _ := excelize.CoordinatesToCellName(i+1, 1)
					if e := book.SetCellStr("Sheet1", axis, h); e != nil {
						t.Fatal(e)
					}
					axis, _ = excelize.CoordinatesToCellName(i+1, 2)
					if e := book.SetCellStr("Sheet1", axis, cells[i]); e != nil {
						t.Fatal(e)
					}
				}
				if e := book.SaveAs(path); e != nil {
					t.Fatal(e)
				}
				book.Close()
				in.Sheets = map[string]string{"Sheet1": "item"}
			case "xls":
				b, e := os.ReadFile("testdata/input.xls")
				if e != nil {
					t.Fatal(e)
				}
				if e = os.WriteFile(path, b, 0644); e != nil {
					t.Fatal(e)
				}
				in.Sheets = map[string]string{"Items": "item"}
			case "sqlite":
				db, e := sql.Open("sqlite", path)
				if e != nil {
					t.Fatal(e)
				}
				_, e = db.Exec(`CREATE TABLE data(id TEXT,count INTEGER,enabled INTEGER,tags TEXT,names TEXT); INSERT INTO data VALUES ('a',2,0,'["한글","x"]','{"ko":"달걀"}');`)
				db.Close()
				if e != nil {
					t.Fatal(e)
				}
				in.Tables = map[string]string{"data": "item"}
			}
			d := Map(context.Background(), smallSchema(), []Input{in})
			assertValid(t, d.Report)
			if len(d.Rows["item"]) != 1 {
				t.Fatal("row count")
			}
			n := d.Rows["item"][0]
			if n.At("count").Value != json.Number("2") || n.At("enabled").Value != false || n.At("names.ko").Value != "달걀" {
				t.Fatalf("wrong values: %s", n.Canonical())
			}
			if n.At("tags").List()[0].Value != "한글" {
				t.Fatal("UTF-8 lost")
			}
		})
	}
}
func TestMalformedInputAndPhysicalLocation(t *testing.T) {
	for name, tc := range map[string]struct{ ext, text, code string }{
		"duplicate YAML":   {"yaml", "schemaVersion: 1\nitems: [{id: a, id: b}]", "INPUT_DUPLICATE_FIELD"},
		"duplicate JSON":   {"json", `{"schemaVersion":1,"items":[{"id":"a","id":"b"}]}`, "INPUT_DUPLICATE_FIELD"},
		"duplicate header": {"csv", "id,id\na,b\n", "INPUT_HEADER"}, "unclosed quote": {"csv", "id,count\na,\"unterminated", "INPUT_CSV"},
		"broken xlsx": {"xlsx", "bad workbook", "INPUT_PARSE"}, "broken xls": {"xls", "bad workbook", "INPUT_PARSE"},
		"JSON trailing": {"json", `{} {}`, "INPUT_PARSE"}, "YAML alias cycle": {"yaml", "schemaVersion: 1\nitems: &cycle [*cycle]", "INPUT_RECURSION"},
	} {
		t.Run(name, func(t *testing.T) {
			p := writeTest(t, t.TempDir(), "bad."+tc.ext, tc.text)
			d := Map(context.Background(), smallSchema(), []Input{{Path: p, Entity: "item", Sheets: map[string]string{"Items": "item"}}})
			hasCode(t, d.Report, tc.code)
		})
	}
	rows, e := ReadDelimited("id,text\r\na,\"한글\r\n\"\"인용\"\"\"\r\nb,next\r\n", "table.csv", ',')
	if e != nil {
		t.Fatal(e)
	}
	if rows[0].At("text").Value != "한글\r\n\"인용\"" || rows[1].At("id").Source.Line != 4 {
		t.Fatalf("physical source or CRLF lost: %+v", rows)
	}
}
func TestDefaultsNullAndStrictNumbers(t *testing.T) {
	for name, change := range map[string]string{"missing": "", "false": ", enabled: false", "null": ", enabled: null", "zero": ", enabled: 0"} {
		t.Run(name, func(t *testing.T) {
			p := writeTest(t, t.TempDir(), "data.yaml", "schemaVersion: 1\nitems: [{id: a, count: 0, tags: [], names: {}"+change+"}]")
			d := Map(context.Background(), smallSchema(), []Input{{Path: p}})
			switch name {
			case "missing":
				assertValid(t, d.Report)
				if d.Rows["item"][0].At("enabled").Value != true {
					t.Fatal("default missing")
				}
			case "false":
				assertValid(t, d.Report)
				if d.Rows["item"][0].At("enabled").Value != false {
					t.Fatal("false replaced")
				}
			case "null":
				hasCode(t, d.Report, "NULL")
			case "zero":
				hasCode(t, d.Report, "TYPE_SCALAR")
			}
		})
	}
	for _, tc := range []struct {
		scalar, value string
		valid         bool
	}{
		{"int64", "9223372036854775807", true}, {"int64", "9223372036854775808", false}, {"uint64", "18446744073709551615", true}, {"uint64", "18446744073709551616", false}, {"uint64", "-1", false}, {"int32", "1.5", false}, {"float32", "3.5e38", false}, {"decimal", "79228162514264337593543950335", true}, {"decimal", "79228162514264337593543950336", false},
	} {
		t.Run(tc.scalar+tc.value, func(t *testing.T) {
			typ := &Type{Scalar: scalarName(tc.scalar)}
			v, e := convertScalar(typ, &Node{Value: json.Number(tc.value)})
			if (e == nil) != tc.valid {
				t.Fatalf("value=%v error=%v", v, e)
			}
			if tc.valid && fmtValue(v) != tc.value {
				t.Fatalf("precision changed: %v", v)
			}
		})
	}
	_, e := convertScalar(&Type{Scalar: "System.Int32"}, &Node{Value: "2"})
	if e == nil {
		t.Fatal("numeric string accepted")
	}
}
func fmtValue(v any) string { b, _ := json.Marshal(v); return string(b) }
func TestOutputRollbackAndConcurrentChange(t *testing.T) {
	dir := t.TempDir()
	a := writeTest(t, dir, "a.cs", "old-a")
	b := writeTest(t, dir, "b.cs", "old-b")
	p := &Prepared{Bytes: map[string][]byte{a: []byte("new-a"), b: []byte("new-b")}, Original: map[string][]byte{a: []byte("old-a"), b: []byte("old-b")}}
	e := applyWith(p, func(path string, v []byte) error {
		if path == b {
			return errors.New("injected write failure")
		}
		return atomicWrite(path, v)
	})
	if e == nil {
		t.Fatal("write failure lost")
	}
	for _, path := range []string{a, b} {
		v, _ := os.ReadFile(path)
		if !bytes.Equal(v, p.Original[path]) {
			t.Fatalf("not restored: %s", path)
		}
	}
	writeTest(t, dir, "a.cs", "user change")
	e = Apply(p)
	if e == nil {
		t.Fatal("concurrent modification overwritten")
	}
	v, _ := os.ReadFile(a)
	if string(v) != "user change" {
		t.Fatal("user change lost")
	}
}
func TestManifestOwnershipAndMeta(t *testing.T) {
	dir := t.TempDir()
	writeTest(t, dir, "Data.g.cs", "user file")
	p := &Prepared{Bytes: map[string][]byte{}, Original: map[string][]byte{}}
	if e := p.planFiles(dir, map[string][]byte{"Data.g.cs": []byte("new")}); e != nil {
		t.Fatal(e)
	}
	hasCode(t, report(p.Diagnostics), "OUTPUT_NOT_OWNED")
	writeTest(t, dir, manifestName, `{"../escape":"hash"}`)
	if _, e := readManifest(dir); e == nil {
		t.Fatal("manifest traversal accepted")
	}
	writeTest(t, dir, manifestName, `{"Data.g.cs":"hash","Data.g.cs.meta":"guid-hash"}`)
	meta := writeTest(t, dir, "Data.g.cs.meta", "guid: unchanged")
	p = &Prepared{Bytes: map[string][]byte{}, Original: map[string][]byte{}}
	if e := p.planFiles(dir, map[string][]byte{"Data.g.cs": []byte("new")}); e != nil {
		t.Fatal(e)
	}
	if len(p.Deletes) != 0 {
		t.Fatal("meta scheduled for deletion")
	}
	if e := Apply(p); e != nil {
		t.Fatal(e)
	}
	v, _ := os.ReadFile(meta)
	if string(v) != "guid: unchanged" {
		t.Fatal("GUID lost")
	}
}

func TestInvalidSchemaFailsBeforeInput(t *testing.T) {
	for _, name := range []string{"cycle", "target", "mappedBy", "rulePath", "ruleType", "key", "scalar", "unknownRule", "unknownCondition", "emptyType", "duplicateField", "badIndex"} {
		t.Run(name, func(t *testing.T) {
			s := smallSchema()
			o := s.Objects[0]
			switch name {
			case "cycle":
				o.Fields = append(o.Fields, &Field{Name: "self", Type: &Type{Value: "item"}})
			case "target":
				o.Relations = append(o.Relations, &Relation{Property: "Other", Kind: "ManyToOne", Target: "unknown", ForeignKeys: []string{"otherId"}, TargetKeys: []string{"id"}})
			case "mappedBy":
				o.Relations = append(o.Relations, &Relation{Property: "Children", Kind: "OneToMany", Target: "item", MappedBy: "id"})
			case "rulePath":
				o.Validation = append(o.Validation, &Validation{Kind: "field", Field: "missing", Rules: []*Rule{{Kind: "Required"}}})
			case "ruleType":
				o.Fields[0].Rules = []*Rule{{Kind: "SumEquals", Field: "amount", Value: 1}}
			case "key":
				o.Key = []string{"missing"}
			case "scalar":
				o.Fields[0].Type.Scalar = "System.Object"
			case "unknownRule":
				o.Fields[0].Rules = []*Rule{{Kind: "typo"}}
			case "unknownCondition":
				o.Validation = []*Validation{{Kind: "when", Condition: &Condition{Kind: "typo"}, Children: []*Validation{{Kind: "object"}}}}
			case "emptyType":
				o.Fields[0].Type = nil
			case "duplicateField":
				o.Fields = append(o.Fields, o.Fields[0])
			case "badIndex":
				o.Indexes = []*Index{{Name: "broken", Each: true, Fields: []string{"tags", "names"}}}
			}
			s.Normalize()
			d := Map(context.Background(), s, []Input{{Path: "/must/not/read.yaml"}})
			if d.IsValid || len(d.Diagnostics) == 0 {
				t.Fatal("invalid schema accepted")
			}
			for _, q := range d.Diagnostics {
				if q.Stage != "schema" {
					t.Fatalf("input read before schema validation: %+v", q)
				}
			}
		})
	}
}
func TestYAMLUnknownFieldsAndExplicitDefault(t *testing.T) {
	dir := t.TempDir()
	for name, text := range map[string]string{"typo": "version: 1\nobjectz: []", "documents": "version: 1\n---\nversion: 2", "duplicate": "version: 1\nversion: 2"} {
		t.Run(name, func(t *testing.T) {
			p := writeTest(t, dir, name+".yaml", text)
			if _, e := LoadYAMLSchema(p); e == nil {
				t.Fatal("invalid schema accepted")
			}
		})
	}
	p := writeTest(t, dir, "schema.yaml", `version: 1
objects:
  - name: entry
    collection: entries
    key: [id]
    fields:
      - name: id
        type: {scalar: string}
        required: true
      - name: nullable
        type: {scalar: int32, nullable: true}
        default: null
      - name: zero
        type: {scalar: int32}
        default: 0
      - name: disabled
        type: {scalar: bool}
        default: false
`)
	s, e := LoadYAMLSchema(p)
	if e != nil {
		t.Fatal(e)
	}
	assertValid(t, ValidateSchema(s))
	for _, f := range s.Objects[0].Fields[1:] {
		if !f.HasDefault {
			t.Fatalf("lost default presence: %s", f.Name)
		}
	}
	input := writeTest(t, dir, "data.yaml", "schemaVersion: 1\nentries: [{id: a}]")
	d := Map(context.Background(), s, []Input{{Path: input}})
	assertValid(t, d.Report)
	n := d.Rows["entry"][0]
	if !n.At("nullable").Null() || n.At("zero").Value != json.Number("0") || n.At("disabled").Value != false {
		t.Fatalf("defaults: %s", n.Canonical())
	}
}

func TestYAMLDecimalTokensStayDecimalAndSerializable(t *testing.T) {
	for token, want := range map[string]string{"010": "10", "001": "1", "+010": "10", "-010": "-10", ".5": "0.5", "1.": "1", "1e2": "100"} {
		t.Run(token, func(t *testing.T) {
			n, e := ReadYAML([]byte("value: "+token), "number.yaml")
			if e != nil {
				t.Fatal(e)
			}
			value := n.At("value")
			if !json.Valid([]byte(value.Canonical())) {
				t.Fatalf("invalid JSON: %q", value.Canonical())
			}
			typ := &Type{Scalar: "System.Decimal"}
			v, e := convertScalar(typ, value)
			if e != nil || fmtValue(v) != want {
				t.Fatalf("value %v error %v want %s", v, e, want)
			}
		})
	}
}

func TestSchemaVersionMustBeIntegerToken(t *testing.T) {
	for _, ext := range []string{"yaml", "json"} {
		for _, v := range []string{"1.0", "1e0"} {
			t.Run(ext+v, func(t *testing.T) {
				text := "schemaVersion: " + v + "\nitems: []"
				if ext == "json" {
					text = `{"schemaVersion":` + v + `,"items":[]}`
				}
				path := writeTest(t, t.TempDir(), "version."+ext, text)
				d := Map(context.Background(), smallSchema(), []Input{{Path: path}})
				hasCode(t, d.Report, "INPUT_VERSION")
			})
		}
	}
}
