package data

// The SQLite backend configures the existing ORM, including DDL and schema
// fingerprints. Only the YAML model and mapped, validated data enter this path.
import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

type sqliteGenerator struct {
	d         *Mapped
	ns, model string
	types     map[string]*Type
	ids       map[string]int
}

func sqliteModelName(catalog string) string {
	return strings.TrimSuffix(catalog, "Catalog") + "DataModel"
}
func (g *sqliteGenerator) full(o *Object) string {
	if strings.Contains(o.OutputType, ".") {
		return "global::" + o.OutputType
	}
	return "global::" + g.ns + "." + o.OutputType
}
func (g *sqliteGenerator) typ(t *Type) string {
	switch t.Shape {
	case "Object":
		return g.full(g.d.Schema.Get(t.Value))
	case "List":
		return "global::System.Collections.Generic.List<" + g.typ(t.Element) + ">"
	case "Map":
		return "global::System.Collections.Generic.Dictionary<string," + g.typ(t.Element) + ">"
	}
	s := strings.ReplaceAll(t.Scalar, "+", ".")
	if t.Enum != nil && t.Enum.Assembly == "" && !strings.Contains(s, ".") {
		s = g.ns + "." + s
	}
	if t.Nullable && s != "System.String" {
		s += "?"
	}
	return "global::" + s
}
func (g *sqliteGenerator) typeID(t *Type) int {
	b, _ := json.Marshal(t)
	k := string(b)
	if id, ok := g.ids[k]; ok {
		return id
	}
	id := len(g.ids)
	g.ids[k] = id
	g.types[k] = t
	if t.Element != nil {
		g.typeID(t.Element)
	}
	if t.Shape == "Object" {
		for _, f := range fields(g.d.Schema.Get(t.Value)) {
			g.typeID(f.Type)
		}
	}
	return id
}
func (g *sqliteGenerator) field(o *Object, name string) (string, error) {
	if strings.Contains(name, ".") || o.Field(name) == nil {
		return "", fmt.Errorf("SQLITE_DECLARATION: %s.%s: SQLite 키/인덱스/관계는 직접 필드를 요구합니다", o.Name, name)
	}
	return o.Field(name).Property, nil
}
func (g *sqliteGenerator) names(o *Object, fs []string) (string, error) {
	out := []string{}
	for _, f := range fs {
		p, e := g.field(o, f)
		if e != nil {
			return "", e
		}
		out = append(out, quote(p))
	}
	return "new string[] {" + strings.Join(out, ",") + "}", nil
}
func (g *sqliteGenerator) linkName(o *Object, r *Relation) string {
	return pascal(o.Name) + r.Property + "Link"
}
func (g *sqliteGenerator) literal(n *Node, t *Type) string {
	if n.Null() {
		return "null"
	}
	switch t.Shape {
	case "Object":
		o := g.d.Schema.Get(t.Value)
		fs := []string{}
		for _, f := range fields(o) {
			fs = append(fs, f.Property+" = "+g.literal(n.At(f.Name), f.Type))
		}
		return "new " + g.full(o) + " {" + strings.Join(fs, ",") + "}"
	case "List":
		a := []string{}
		for _, v := range n.List() {
			a = append(a, g.literal(v, t.Element))
		}
		return "new " + g.typ(t) + " {" + strings.Join(a, ",") + "}"
	case "Map":
		a := []string{}
		for _, k := range n.Keys() {
			a = append(a, "{"+quote(k)+","+g.literal(n.Object()[k], t.Element)+"}")
		}
		return "new " + g.typ(t) + " {" + strings.Join(a, ",") + "}"
	}
	if ev, ok := n.Value.(enumValue); ok {
		return "(" + g.typ(t) + ")" + ev.Number
	}
	switch t.Scalar {
	case "System.String":
		return quote(n.Value.(string))
	case "System.Boolean":
		return strconv.FormatBool(n.Value.(bool))
	case "System.Char":
		return "(char)" + strconv.Itoa(int([]rune(n.Value.(string))[0]))
	case "System.Single":
		return strconv.FormatFloat(float64(n.Value.(float32)), 'g', -1, 32) + "F"
	case "System.Double":
		return strconv.FormatFloat(n.Value.(float64), 'g', -1, 64) + "D"
	case "System.Decimal":
		return fmt.Sprint(n.Value) + "M"
	case "System.Int64":
		return fmt.Sprint(n.Value) + "L"
	case "System.UInt64":
		return fmt.Sprint(n.Value) + "UL"
	case "System.UInt32":
		return fmt.Sprint(n.Value) + "U"
	default:
		return "(" + g.typ(t) + ")" + fmt.Sprint(n.Value)
	}
}

// GenerateSQLite prepares both code and DB in a disposable .NET project. The
// caller publishes both through the existing ownership and rollback machinery.
func GenerateSQLite(ctx context.Context, d *Mapped, cfg Output) (*Code, []byte, Report, error) {
	g := &sqliteGenerator{d: d, ns: cfg.Namespace, model: sqliteModelName(cfg.Catalog), types: map[string]*Type{}, ids: map[string]int{}}
	if !qualified(g.ns) || !identifier(g.model) {
		return nil, nil, Report{}, fmt.Errorf("SQLite 출력 namespace/model 이름 오류")
	}
	fail := func(e error) (*Code, []byte, Report, error) {
		return nil, nil, report([]Diagnostic{diag("SQLITE_DECLARATION", e.Error(), "output", nil)}), nil
	}
	// Reuse enum/type generation only. No Catalog or data literals are deployed.
	legacy, e := GenerateCSharp(d, cfg.Namespace, cfg.Catalog)
	if e != nil {
		return nil, nil, Report{}, e
	}
	code := &Code{Files: map[string][]byte{}, References: legacy.References, Verification: legacy.Verification}
	for n, b := range legacy.Files {
		if n == "Types.g.cs" || strings.HasPrefix(n, "Enum.") {
			code.Files[n] = b
		}
	}
	types := string(code.Files["Types.g.cs"])
	types = strings.ReplaceAll(types, "global::System.Collections.Generic.IReadOnlyList<", "global::System.Collections.Generic.List<")
	types = strings.ReplaceAll(types, "global::System.Collections.Generic.IReadOnlyDictionary<", "global::System.Collections.Generic.Dictionary<")
	types = strings.ReplaceAll(types, "{ get; internal set; }", "{ get; set; }")
	var model, seed, typeCode strings.Builder
	fmt.Fprintf(&model, "// <auto-generated />\n#nullable disable\nusing Everfense.SqliteNetOrm;\nnamespace %s { public static class %s {\npublic static OrmModel Create() { var model = Configure(); %sAccessors.Apply(model); return model; }\ninternal static OrmModel Configure() { var model = new OrmModel();\n", g.ns, g.model, g.model)
	fmt.Fprintf(&seed, "// <auto-generated />\nusing Everfense.SqliteNetOrm;\nnamespace %s { internal static class GameDataSeed { internal static void Apply(OrmContext context) {\n", g.ns)
	entities := d.Schema.Entities()
	sort.Slice(entities, func(i, j int) bool { return entities[i].Name < entities[j].Name })
	for _, o := range d.Schema.Objects {
		if o.Abstract || o.Interface || o.Extends != "" || len(o.Implements) > 0 {
			return fail(fmt.Errorf("%s: SQLite 백엔드는 상속/인터페이스 선언을 지원하지 않습니다", o.Name))
		}
		if o.Collection == "" && len(o.Relations) > 0 {
			return fail(fmt.Errorf("%s: 저장 값 객체에는 ORM 관계를 선언할 수 없습니다", o.Name))
		}
		for _, f := range o.Fields {
			if f.Projection != "" || f.AssetType != "" || f.AddressTarget != "" {
				return fail(fmt.Errorf("%s.%s: SQLite 백엔드는 asset/projection/address 선언을 지원하지 않습니다", o.Name, f.Name))
			}
		}
		for _, f := range fields(o) {
			invalid := ""
			visitType(f.Type, func(t *Type) {
				if t.Shape == "Object" && len(d.Schema.Get(t.Value).Relations) > 0 {
					invalid = t.Value
				}
			})
			if invalid != "" {
				return fail(fmt.Errorf("%s.%s: 관계가 있는 %s는 직렬화 값 대신 ORM 관계로 선언해야 합니다", o.Name, f.Name, invalid))
			}
		}
		simple := strings.TrimPrefix(g.full(o), "global::")
		simple = simple[strings.LastIndex(simple, ".")+1:]
		types = strings.ReplaceAll(types, "internal "+simple+"()", "public "+simple+"()")
		if o.Collection != "" {
			for _, f := range o.Fields {
				if f.Property == "SourceOrder" {
					return fail(fmt.Errorf("%s.%s: 생성 순서 필드 SourceOrder와 충돌합니다", o.Name, f.Name))
				}
			}
			qualified := strings.TrimPrefix(g.full(o), "global::")
			header := "namespace " + qualified[:strings.LastIndex(qualified, ".")] + " {\npublic sealed class " + simple + " {\n"
			types = strings.ReplaceAll(types, header, header+"public int SourceOrder { get; set; }\n")
		}
		for _, r := range o.Relations {
			if r.Kind != "ManyToOne" {
				typ := "global::System.Collections.Generic.List<" + g.full(d.Schema.Get(r.Target)) + ">"
				property := "public " + typ + " " + r.Property + " { get; set; }"
				types = strings.ReplaceAll(types, property+"\n", property+" = new "+typ+"();\n")
			}
		}
	}
	typeCode.WriteString(types)
	for i, o := range entities {
		if len(o.Key) == 0 {
			return fail(fmt.Errorf("%s: SQLite 엔티티 키가 필요합니다", o.Name))
		}
		names, e := g.names(o, o.Key)
		if e != nil {
			return fail(e)
		}
		m := fmt.Sprintf("m%d", i)
		fmt.Fprintf(&model, "var %s = model.Entity<%s>().ToTable(%s).HasKey(%s).UseConcurrency(false);\n", m, g.full(o), quote(o.Collection), names)
		fmt.Fprintf(&model, "%s.Property(x => x.SourceOrder).IsRequired().HasIndex(%s, true);\n", m, quote(o.Collection+"_SourceOrder"))
		for _, f := range fields(o) {
			g.typeID(f.Type)
			if f.Type.Enum != nil {
				fmt.Fprintf(&model, "%s.Property(x => x.%s).UseStoragePolicy(%s);\n", m, f.Property, quote("game-data:enum:v1:"+sqliteTypeContract(d.Schema, f.Type, map[string]bool{})))
			}
			if f.Type.Shape != "Scalar" {
				fmt.Fprintf(&model, "%s.Property(x => x.%s).HasConversion<string>(%sCodec.Write%d, %sCodec.Read%d).UseStoragePolicy(%s);\n", m, f.Property, g.model, g.typeID(f.Type), g.model, g.typeID(f.Type), quote("game-data:binary:v1:"+sqliteTypeContract(d.Schema, f.Type, map[string]bool{})))
			}
			fmt.Fprintf(&model, "%s.Property(x => x.%s).IsRequired(%s);\n", m, f.Property, strconv.FormatBool(f.Required && !f.Type.Nullable))
		}
		for _, idx := range o.Indexes {
			if idx.Each {
				return fail(fmt.Errorf("%s.%s: SQLite each 인덱스는 지원하지 않습니다. 조회용 목록은 관계로 선언하세요", o.Name, idx.Name))
			}
			for j, f := range idx.Fields {
				p, e := g.field(o, f)
				if e != nil {
					return fail(e)
				}
				if o.Field(f).Type.Shape != "Scalar" {
					return fail(fmt.Errorf("%s.%s: 직렬화된 값에는 SQL 인덱스를 만들 수 없습니다", o.Name, f))
				}
				fmt.Fprintf(&model, "%s.Property(x => x.%s).HasIndex(%s, %s, %d);\n", m, p, quote(o.Collection+"_"+idx.Name), strconv.FormatBool(idx.Unique), j)
			}
		}
		for j, n := range d.Rows[o.Name] {
			fmt.Fprintf(&seed, "var e%d_%d = new %s {", i, j, g.full(o))
			a := []string{fmt.Sprintf("SourceOrder = %d", j)}
			for _, f := range fields(o) {
				a = append(a, f.Property+" = "+g.literal(n.At(f.Name), f.Type))
			}
			fmt.Fprintf(&seed, "%s}; context.Add(e%d_%d);\n", strings.Join(a, ","), i, j)
		}
	}
	// Seed rows first, then links; the ORM orders all physical FK writes.
	for _, o := range entities {
		for _, r := range o.Relations {
			target := d.Schema.Get(r.Target)
			if r.MappedBy != "" {
				return fail(fmt.Errorf("%s.%s: SQLite 관계는 mappedBy 대신 명시적인 foreignKeys/targetKeys를 요구합니다", o.Name, r.Property))
			}
			fk, e := g.names(o, r.ForeignKeys)
			if e != nil {
				return fail(e)
			}
			tk, e := g.names(target, r.TargetKeys)
			if e != nil {
				return fail(e)
			}
			switch r.Kind {
			case "ManyToOne":
				fmt.Fprintf(&model, "model.Entity<%s>().HasReference(%s, x => x.%s, %s, (x, v) => x.%s = v).HasPrincipalKey(%s, %s);\n", g.full(o), quote(r.Property), r.Property, fk, r.Property, quote(r.Property), tk)
			case "OneToMany":
				// Source keys match target foreign keys for inverse collection declarations.
				fmt.Fprintf(&model, "model.Entity<%s>().HasMany(%s, x => x.%s, %s, owned: false, deleteOrphans: false, onDelete: ParentDeleteBehavior.Restrict).HasPrincipalKey(%s, %s);\n", g.full(o), quote(r.Property), r.Property, tk, quote(r.Property), fk)
			case "ManyToMany":
				if len(r.ForeignKeys) != 1 || o.Field(r.ForeignKeys[0]).Type.Shape != "List" || o.Field(r.ForeignKeys[0]).Type.Element.Shape != "Scalar" || len(r.TargetKeys) != 1 {
					return fail(fmt.Errorf("%s.%s: ManyToMany는 단일 scalar List FK와 단일 target key를 요구합니다", o.Name, r.Property))
				}
				ln := g.linkName(o, r)
				fullLink := "global::" + g.ns + "." + ln
				for _, candidate := range d.Schema.Objects {
					if g.full(candidate) == fullLink {
						return fail(fmt.Errorf("%s.%s: 생성 연결 타입 %s와 충돌합니다", o.Name, r.Property, ln))
					}
				}
				fmt.Fprintf(&typeCode, "\nnamespace %s { public sealed class %s { public %s() {}\n", g.ns, ln, ln)
				srcNames := []string{}
				assign := []string{}
				for j, k := range o.Key {
					f := o.Field(k)
					n := fmt.Sprintf("Source%d", j)
					srcNames = append(srcNames, quote(n))
					fmt.Fprintf(&typeCode, "public %s %s { get; set; }\n", g.typ(f.Type), n)
					assign = append(assign, n+" = s."+f.Property)
				}
				targetF := target.Field(r.TargetKeys[0])
				fmt.Fprintf(&typeCode, "public %s Target0 { get; set; }\npublic int Ordinal { get; set; }\n} }\n", g.typ(targetF.Type))
				assign = append(assign, "Target0 = t."+targetF.Property)
				fmt.Fprintf(&model, "model.Entity<%s>().ToTable(%s).HasKey(new string[] {%s,\"Ordinal\"}).UseConcurrency(false);\n", fullLink, quote(ln), strings.Join(srcNames, ","))
				fmt.Fprintf(&model, "model.Entity<%s>().Property(x => x.Ordinal).IsRequired();\n", fullLink)
				fmt.Fprintf(&model, "model.Entity<%s>().Property(x => x.Target0).IsRequired();\n", fullLink)
				fmt.Fprintf(&model, "model.Entity<%s>().HasManyToManyThrough<%s,%s>(%s, x => x.%s, new string[] {%s}, new string[] {\"Target0\"}, (s,t) => new %s {%s}, linkOrderBy: \"Ordinal\").HasManyToManyKeys(%s, targetProperties: %s);\n", g.full(o), g.full(target), fullLink, quote(r.Property), r.Property, strings.Join(srcNames, ","), fullLink, strings.Join(assign, ","), quote(r.Property), tk)
				for _, n := range d.Rows[o.Name] {
					seen := map[string]bool{}
					for j, v := range n.At(r.ForeignKeys[0]).List() {
						if seen[v.Canonical()] {
							return fail(fmt.Errorf("%s.%s: 중복 target ID %s는 ordered 관계에서 허용하지 않습니다", o.Name, r.Property, v.Canonical()))
						}
						seen[v.Canonical()] = true
						a := []string{}
						for k, f := range o.Key {
							a = append(a, fmt.Sprintf("Source%d = %s", k, g.literal(n.At(f), o.Field(f).Type)))
						}
						a = append(a, "Target0 = "+g.literal(v, targetF.Type), fmt.Sprintf("Ordinal = %d", j))
						fmt.Fprintf(&seed, "context.Add(new %s {%s});\n", fullLink, strings.Join(a, ","))
					}
				}
			default:
				return fail(fmt.Errorf("%s.%s: 지원하지 않는 SQLite 관계 종류 %s", o.Name, r.Property, r.Kind))
			}
		}
	}
	model.WriteString("return model; }\npublic static void Preload(OrmContext context) {\n")
	for _, o := range entities {
		fmt.Fprintf(&model, "context.Set<%s>().Query().OrderBy(x => x.SourceOrder)", g.full(o))
		for _, r := range o.Relations {
			if r.Kind == "OneToMany" {
				p := "SourceOrder"
				if r.OrderBy != "" {
					var e error
					p, e = g.field(d.Schema.Get(r.Target), r.OrderBy)
					if e != nil {
						return fail(e)
					}
				}
				fmt.Fprintf(&model, ".Include<%s>(%s, q => q.OrderBy(x => x.%s))", g.full(d.Schema.Get(r.Target)), quote(r.Property), p)
			} else {
				if r.OrderBy != "" {
					return fail(fmt.Errorf("%s.%s: 명시적 orderBy는 OneToMany에서만 지원합니다", o.Name, r.Property))
				}
				fmt.Fprintf(&model, ".Include(%s)", quote(r.Property))
			}
		}
		model.WriteString(".ToList();\n")
	}
	model.WriteString("} } }\n")
	seed.WriteString("context.SaveChanges(); } } }\n")
	code.Files["Types.g.cs"] = []byte(typeCode.String())
	code.Files[g.model+".g.cs"] = []byte(model.String())
	code.Files[g.model+"Codec.g.cs"] = []byte(g.codec())
	code.Files[g.model+"Accessors.g.cs"] = []byte("namespace " + g.ns + " { public static class " + g.model + "Accessors { public static void Apply(global::Everfense.SqliteNetOrm.OrmModel model) {} } }")
	db, generated, r, e := buildSQLite(ctx, g, cfg, code, []byte(seed.String()))
	if e != nil || !r.IsValid {
		return nil, nil, r, e
	}
	for n, b := range generated {
		if strings.HasSuffix(n, ".cs") {
			b = []byte(strings.ReplaceAll(string(b), "task sqlitenet-orm:codegen 으로 갱신한다.", "game-data generate로 YAML 모델과 함께 갱신한다."))
		}
		code.Files[n] = b
	}
	return code, db, r, nil
}

func sqliteTypeContract(s *Schema, t *Type, seen map[string]bool) string {
	b, _ := json.Marshal(sqliteStorageType(t))
	contract := string(b)
	if t.Shape == "Object" && !seen[t.Value] {
		seen[t.Value] = true
		for _, f := range fields(s.Get(t.Value)) {
			contract += "|" + f.Name + ":" + sqliteTypeContract(s, f.Type, seen)
		}
	}
	if t.Element != nil {
		contract += "|" + sqliteTypeContract(s, t.Element, seen)
	}
	return stableID(contract)
}

// An enum DLL path locates a compile-time reference; it does not change the
// persisted enum's name, underlying type, members or nullability. Normalize a
// copy throughout collection types so the original binding still gets compiled.
func sqliteStorageType(t *Type) *Type {
	if t == nil {
		return nil
	}
	copy := *t
	if t.Enum != nil {
		enum := *t.Enum
		enum.Assembly = ""
		copy.Enum = &enum
	}
	copy.Element = sqliteStorageType(t.Element)
	return &copy
}

func (g *sqliteGenerator) codec() string {
	var b strings.Builder
	fmt.Fprintf(&b, "// <auto-generated />\n#nullable disable\nusing System; using System.IO; using System.Text;\nnamespace %s { internal static class %sCodec {\n", g.ns, g.model)
	keys := sortedKeys(g.types)
	sort.Slice(keys, func(i, j int) bool { return g.ids[keys[i]] < g.ids[keys[j]] })
	for _, k := range keys {
		t := g.types[k]
		id := g.ids[k]
		typ := g.typ(t)
		fmt.Fprintf(&b, "internal static string Write%d(%s value) { using(var s = new MemoryStream()) { using(var w = new BinaryWriter(s, Encoding.UTF8, true)) Put%d(w,value); return Convert.ToBase64String(s.ToArray()); } }\ninternal static %s Read%d(string text) { using(var s = new MemoryStream(Convert.FromBase64String(text))) using(var r = new BinaryReader(s,Encoding.UTF8)) { var value = Get%d(r); if(s.Position != s.Length) throw new InvalidDataException(\"Unexpected game-data value bytes\"); return value; } }\n", id, typ, id, typ, id, id)
		fmt.Fprintf(&b, "static void Put%d(BinaryWriter w, %s value) {", id, typ)
		ref := t.Shape != "Scalar" || t.Scalar == "System.String"
		if ref {
			b.WriteString("w.Write(value != null); if(value == null) return;")
		} else if t.Nullable {
			b.WriteString("w.Write(value.HasValue); if(!value.HasValue) return;")
		}
		v := "value"
		if t.Nullable && !ref {
			v = "value.Value"
		}
		switch t.Shape {
		case "List":
			fmt.Fprintf(&b, "w.Write(value.Count); foreach(var v in value) Put%d(w,v);", g.typeID(t.Element))
		case "Map":
			fmt.Fprintf(&b, "w.Write(value.Count); foreach(var pair in value) { w.Write(pair.Key); Put%d(w,pair.Value); }", g.typeID(t.Element))
		case "Object":
			for _, f := range fields(g.d.Schema.Get(t.Value)) {
				fmt.Fprintf(&b, "Put%d(w,value.%s);", g.typeID(f.Type), f.Property)
			}
		default:
			if t.Enum != nil {
				fmt.Fprintf(&b, "w.Write((%s)%s);", "global::"+t.Enum.Underlying, v)
			} else {
				fmt.Fprintf(&b, "w.Write(%s);", v)
			}
		}
		fmt.Fprintf(&b, "}\nstatic %s Get%d(BinaryReader r) {", typ, id)
		if ref || t.Nullable {
			b.WriteString("if(!r.ReadBoolean()) return null;")
		}
		switch t.Shape {
		case "List":
			fmt.Fprintf(&b, "int count = r.ReadInt32(); if(count < 0 || count > 10000000) throw new InvalidDataException(); var value = new %s(count); for(int i=0;i<count;i++) value.Add(Get%d(r)); return value;", typ, g.typeID(t.Element))
		case "Map":
			fmt.Fprintf(&b, "int count = r.ReadInt32(); if(count < 0 || count > 10000000) throw new InvalidDataException(); var value = new %s(count,StringComparer.Ordinal); for(int i=0;i<count;i++) value.Add(r.ReadString(),Get%d(r)); return value;", typ, g.typeID(t.Element))
		case "Object":
			fmt.Fprintf(&b, "return new %s {", typ)
			a := []string{}
			for _, f := range fields(g.d.Schema.Get(t.Value)) {
				a = append(a, fmt.Sprintf("%s = Get%d(r)", f.Property, g.typeID(f.Type)))
			}
			b.WriteString(strings.Join(a, ","))
			b.WriteString("};")
		default:
			scalar := t.Scalar
			if t.Enum != nil {
				scalar = t.Enum.Underlying
			}
			method := strings.TrimPrefix(scalar, "System.")
			fmt.Fprintf(&b, "return (%s)r.Read%s();", typ, method)
		}
		b.WriteString("}\n")
	}
	b.WriteString("} }\n")
	return b.String()
}

func buildSQLite(ctx context.Context, g *sqliteGenerator, cfg Output, code *Code, seed []byte) ([]byte, map[string][]byte, Report, error) {
	dir, e := os.MkdirTemp("", "game-data-sqlite-")
	if e != nil {
		return nil, nil, Report{}, e
	}
	defer os.RemoveAll(dir)
	for n, b := range code.Files {
		if strings.HasSuffix(n, ".cs") {
			if e = os.WriteFile(filepath.Join(dir, n), b, 0644); e != nil {
				return nil, nil, Report{}, e
			}
		}
	}
	if len(code.Verification) > 0 {
		if e = os.WriteFile(filepath.Join(dir, "__EnumBindings.cs"), code.Verification, 0644); e != nil {
			return nil, nil, Report{}, e
		}
	}
	if e = os.WriteFile(filepath.Join(dir, "Seed.cs"), seed, 0644); e != nil {
		return nil, nil, Report{}, e
	}
	esc := func(s string) string { var b bytes.Buffer; _ = xml.EscapeText(&b, []byte(s)); return b.String() }
	refs := ""
	for i, r := range code.References {
		refs += fmt.Sprintf("<Reference Include=\"Ref%d\"><HintPath>%s</HintPath></Reference>", i, esc(r))
	}
	project := `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework><LangVersion>9.0</LangVersion><Nullable>disable</Nullable><AssemblyName>GameDataBuild</AssemblyName><RollForward>Major</RollForward></PropertyGroup><ItemGroup><PackageReference Include="SQLitePCLRaw.bundle_e_sqlite3" Version="2.1.11" /><ProjectReference Include="` + esc(cfg.SQLiteOrmProject) + `" />` + refs + `</ItemGroup></Project>`
	if e = os.WriteFile(filepath.Join(dir, "Build.csproj"), []byte(project), 0644); e != nil {
		return nil, nil, Report{}, e
	}
	program := `using System; using System.IO; using SQLite; using Everfense.SqliteNetOrm;
class Program { static void Main(string[] args) { SQLitePCL.Batteries_V2.Init();
if(args[0] == "emit") { var generated = OrmMappingCodeGenerator.Generate(NS.MODEL.Configure(), new OrmMappingCodeGenerationOptions { Namespace = "NS", ClassName = "MODELAccessors", Strict = true, AssemblyName = type => type.Assembly.GetName().Name == "GameDataBuild" ? ASSEMBLY : type.Namespace == "SQLite" ? "Gilzoide.SqliteNet" : type.Assembly == typeof(object).Assembly ? "mscorlib" : type.Assembly.GetName().Name }); generated.WriteFiles(args[1],args[2]); return; }
using(var context = new OrmContext(args[1], NS.MODEL.Create())) { NS.GameDataSeed.Apply(context); }
using(var connection = new SQLiteConnection(args[1], SQLiteOpenFlags.ReadOnly | SQLiteOpenFlags.FullMutex))
using(var context = new OrmContext(connection, NS.MODEL.Create(), ownsConnection:true, schemaMode:OrmSchemaMode.Validate)) { NS.MODEL.Preload(context); VERIFY }
} }
`
	verify := strings.Builder{}
	// Compare every stored field to the original mapped value through the generated
	// typed codec, and verify each declared relationship in its semantic order.
	for _, o := range g.d.Schema.Entities() {
		for _, n := range g.d.Rows[o.Name] {
			keys := []string{}
			for _, f := range o.Key {
				keys = append(keys, g.literal(n.At(f), o.Field(f).Type))
			}
			fmt.Fprintf(&verify, "{ var row = context.Set<%s>().Find(new object[] {%s}); if(row == null) throw new Exception(%s);\n", g.full(o), strings.Join(keys, ","), quote("Missing "+o.Name))
			for _, f := range fields(o) {
				id := g.typeID(f.Type)
				fmt.Fprintf(&verify, "if(%s.%sCodec.Write%d(row.%s) != %s.%sCodec.Write%d(%s)) throw new Exception(%s);\n", g.ns, g.model, id, f.Property, g.ns, g.model, id, g.literal(n.At(f.Name), f.Type), quote("Value mismatch "+o.Name+"."+f.Name))
			}
			for _, r := range o.Relations {
				linked := g.d.Links[Link{n, r.Property}]
				if r.Kind == "ManyToOne" {
					fmt.Fprintf(&verify, "if((row.%s != null) != %s) throw new Exception(%s);\n", r.Property, strconv.FormatBool(len(linked) > 0), quote("Relation "+o.Name+"."+r.Property))
					if len(linked) > 0 {
						target := g.d.Schema.Get(r.Target)
						for _, k := range target.Key {
							f := target.Field(k)
							fmt.Fprintf(&verify, "if(!object.Equals(row.%s.%s, %s)) throw new Exception(%s);\n", r.Property, f.Property, g.literal(linked[0].At(k), f.Type), quote("Relation key "+o.Name+"."+r.Property))
						}
					}
					continue
				}
				fmt.Fprintf(&verify, "if(row.%s == null || row.%s.Count != %d) throw new Exception(%s);\n", r.Property, r.Property, len(linked), quote("Relation count "+o.Name+"."+r.Property))
				target := g.d.Schema.Get(r.Target)
				for j, child := range linked {
					for _, k := range target.Key {
						f := target.Field(k)
						fmt.Fprintf(&verify, "if(!object.Equals(row.%s[%d].%s, %s)) throw new Exception(%s);\n", r.Property, j, f.Property, g.literal(child.At(k), f.Type), quote("Relation order "+o.Name+"."+r.Property))
					}
				}
			}
			verify.WriteString("}\n")
		}
	}
	// Replacements are emitted once, so valid names and data containing template
	// marker text are never interpreted as another placeholder.
	program = strings.NewReplacer("MODEL", g.model, "NS", g.ns, "ASSEMBLY", quote(cfg.Assembly), "VERIFY", verify.String()).Replace(program)
	if e = os.WriteFile(filepath.Join(dir, "Program.cs"), []byte(program), 0644); e != nil {
		return nil, nil, Report{}, e
	}
	accessor := g.model + "Accessors.g.cs"
	buildTimeout := 180
	if value := os.Getenv("GAME_DATA_SQLITE_TIMEOUT_SECONDS"); value != "" {
		parsed, err := strconv.Atoi(value)
		if err != nil || parsed < 1 {
			return nil, nil, Report{}, fmt.Errorf("invalid GAME_DATA_SQLITE_TIMEOUT_SECONDS: %q", value)
		}
		buildTimeout = parsed
	}
	for _, args := range [][]string{{"emit", filepath.Join(dir, accessor), filepath.Join(dir, "link.xml")}, {"build", filepath.Join(dir, "data.db")}} {
		output, exit, e := run(ctx, buildTimeout, dotnet(), append([]string{"run", "--project", filepath.Join(dir, "Build.csproj"), "--verbosity", "quiet", "--"}, args...))
		if e != nil {
			return nil, nil, Report{}, e
		}
		if exit != 0 {
			return nil, nil, report([]Diagnostic{diag("SQLITE_BUILD", string(output), "output", nil)}), nil
		}
	}
	db, e := os.ReadFile(filepath.Join(dir, "data.db"))
	if e != nil {
		return nil, nil, Report{}, e
	}
	generated := map[string][]byte{}
	for _, n := range []string{accessor, "link.xml"} {
		generated[n], e = os.ReadFile(filepath.Join(dir, n))
		if e != nil {
			return nil, nil, Report{}, e
		}
	}
	return db, generated, report(nil), nil
}
