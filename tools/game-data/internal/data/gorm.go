package data

import (
	"fmt"
	"math"
	"math/big"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"unicode"
)

// GormRuntimeModule opens the in-memory SQLite database for GORM output.
const GormRuntimeModule = GoRuntimeModule + "/gormdb"

type gormColumn struct {
	Path, GoName, Column string
	Type                 *Type
	Pointer, JSON, PK    bool
	Indexes              []string
}
type gormModel struct {
	Object  *Object
	Name    string
	Table   string
	Columns []*gormColumn
	byPath  map[string]*gormColumn
	// ManyToOne relations declared on flattened single value objects.
	lifted []gormLifted
}
type gormLifted struct {
	Prefix, GoPrefix string
	Relation         *Relation
}
type gormJoin struct {
	Table                     string
	OwnerFields, TargetFields []string
	Owner                     *Object
	Relation                  *Relation
}

func snakeName(s string) string {
	var b strings.Builder
	r := []rune(s)
	for i, c := range r {
		switch {
		case unicode.IsUpper(c):
			if i > 0 && r[i-1] != '_' && (unicode.IsLower(r[i-1]) || unicode.IsDigit(r[i-1]) || i+1 < len(r) && unicode.IsLower(r[i+1])) {
				b.WriteByte('_')
			}
			b.WriteRune(unicode.ToLower(c))
		case c == '-' || c == '.' || c == ' ':
			b.WriteByte('_')
		default:
			b.WriteRune(c)
		}
	}
	return b.String()
}
func gormColumnName(path string) string {
	ps := strings.Split(path, ".")
	for i, p := range ps {
		ps[i] = snakeName(p)
	}
	return strings.Join(ps, "_")
}

// GenerateGorm emits GORM table models for all entities and an Open function
// that loads the validated data into a read-only in-memory SQLite database.
//
// Mapping: scalar fields are columns; single value objects are flattened into
// Parent_Child columns; lists, maps and lists of value objects are JSON columns.
// ManyToOne, OneToMany and ManyToMany become GORM associations with explicit
// keys (composite keys included); ManyToMany owners get a seeded join table.
func GenerateGorm(d *Mapped, pkg string) (map[string][]byte, error) {
	if !d.IsValid {
		return nil, fmt.Errorf("검증 실패한 데이터는 생성할 수 없습니다")
	}
	s := d.Schema
	for _, o := range s.CommonTypes() {
		if o.Collection != "" || len(o.Relations) != 0 {
			return nil, fmt.Errorf("GORM 공통 타입 컬렉션/관계는 지원하지 않습니다: %s (output.goBackend: catalog 사용)", o.Name)
		}
	}
	for _, o := range s.Objects {
		for _, r := range o.Relations {
			if target := s.Get(r.Target); target != nil && (target.Abstract || target.Interface) {
				return nil, fmt.Errorf("GORM 다형적 관계는 지원하지 않습니다: %s.%s (output.goBackend: catalog 사용)", o.Name, r.Property)
			}
		}
	}
	top := map[string]string{"Open": "open", "Models": "models"}
	var nameErr error
	claim := func(name, owner string) {
		if old, exists := top[name]; exists && nameErr == nil {
			nameErr = fmt.Errorf("GORM 식별자 충돌: %s (%s, %s)", name, old, owner)
		}
		top[name] = owner
	}
	entities := s.Entities()
	sort.Slice(entities, func(i, j int) bool { return entities[i].Name < entities[j].Name })
	typeName := func(o *Object) (string, error) { return goExported(lastSegment(o.OutputType)) }
	models := map[string]*gormModel{}
	tables := map[string]string{}
	indexNames := map[string]bool{}

	var walk func(m *gormModel, o *Object, path, goPrefix string, nullable bool)
	walk = func(m *gormModel, o *Object, path, goPrefix string, nullable bool) {
		for _, f := range goFields(o) {
			p, goName, t := path+f.Name, goPrefix+f.Property, f.Type
			if t.Shape == "Object" {
				v := s.Get(t.Value)
				walk(m, v, p+".", goName+"_", nullable || t.Nullable || !f.Required)
				for _, r := range v.Relations {
					if r.Kind == "ManyToOne" && r.MappedBy == "" {
						m.lifted = append(m.lifted, gormLifted{p + ".", goName + "_", r})
					}
				}
				continue
			}
			c := &gormColumn{Path: p, GoName: goName, Column: gormColumnName(p), Type: t, JSON: t.Shape != "Scalar", Pointer: t.Shape == "Scalar" && (t.Nullable || nullable)}
			m.Columns = append(m.Columns, c)
			m.byPath[p] = c
		}
	}
	for _, o := range entities {
		name, e := typeName(o)
		if e != nil {
			return nil, e
		}
		claim(name, "model "+o.Name)
		m := &gormModel{Object: o, Name: name, Table: snakeName(o.Collection), byPath: map[string]*gormColumn{}}
		if old, exists := tables[m.Table]; exists {
			return nil, fmt.Errorf("GORM 테이블 이름 충돌: %s (%s, %s)", m.Table, old, o.Name)
		}
		tables[m.Table] = o.Name
		walk(m, o, "", "", false)
		for _, k := range o.Key {
			c := m.byPath[k]
			if c == nil {
				return nil, fmt.Errorf("GORM 키 열이 없습니다: %s.%s", o.Name, k)
			}
			c.PK, c.Pointer = true, false
		}
		for _, idx := range o.Indexes {
			// A JSON array's elements cannot use a normal SQLite column index.
			// Each indexes remain available through the catalog backend.
			if idx.Each {
				continue
			}
			name := "idx_" + m.Table + "_" + snakeName(idx.Name)
			if indexNames[name] {
				return nil, fmt.Errorf("GORM 인덱스 이름 충돌: %s", name)
			}
			indexNames[name] = true
			kind := "index"
			if idx.Unique {
				kind = "uniqueIndex"
			}
			for i, path := range idx.Fields {
				c := m.byPath[path]
				if c == nil || c.JSON {
					return nil, fmt.Errorf("GORM 인덱스 열이 없습니다: %s.%s", o.Name, path)
				}
				c.Indexes = append(c.Indexes, fmt.Sprintf("%s:%s,priority:%d", kind, name, i+1))
			}
		}
		models[o.Name] = m
	}

	// Value objects stored inside JSON columns become plain JSON structs.
	values := map[string]*Object{}
	var collect func(*Type) error
	collect = func(t *Type) error {
		var err error
		visitType(t, func(x *Type) {
			if x.Shape != "Object" || err != nil {
				return
			}
			v := s.Get(x.Value)
			if v.Collection != "" {
				err = fmt.Errorf("GORM 출력: JSON 열 안에서 엔티티 %s를 값으로 사용할 수 없습니다", v.Name)
				return
			}
			if values[v.Name] != nil {
				return
			}
			values[v.Name] = v
			for _, f := range goFields(v) {
				if err == nil {
					err = collect(f.Type)
				}
			}
		})
		return err
	}
	for _, o := range entities {
		for _, c := range models[o.Name].Columns {
			if c.JSON {
				if e := collect(c.Type); e != nil {
					return nil, e
				}
			}
		}
	}
	valueNames := map[string]string{}
	for _, name := range sortedKeys(values) {
		n, e := typeName(values[name])
		if e != nil {
			return nil, e
		}
		valueNames[name] = n
		claim(n, "value "+name)
	}
	usedObjects := []*Object{}
	for _, o := range entities {
		usedObjects = append(usedObjects, o)
	}
	for _, name := range sortedKeys(values) {
		usedObjects = append(usedObjects, values[name])
	}
	enums, enumNames, e := goEnums(usedObjects, claim)
	if e != nil {
		return nil, e
	}

	base := func(t *Type) string {
		if t.Enum != nil {
			return enumNames[t.Enum.Name]
		}
		return goScalars[t.Scalar]
	}
	var jsonType func(t *Type, elem bool) string
	jsonType = func(t *Type, elem bool) string {
		switch t.Shape {
		case "Object":
			if elem {
				return valueNames[t.Value]
			}
			return "*" + valueNames[t.Value]
		case "List":
			return "[]" + jsonType(t.Element, true)
		case "Map":
			return "map[string]" + jsonType(t.Element, true)
		}
		if t.Nullable {
			return "*" + base(t)
		}
		return base(t)
	}
	columnType := func(c *gormColumn) string {
		if c.JSON {
			return jsonType(c.Type, false)
		}
		if c.Pointer {
			return "*" + base(c.Type)
		}
		return base(c.Type)
	}

	// Literals.
	usesDecimal := false
	var litErr error
	scalar := func(n *Node, t *Type) string {
		if ev, ok := n.Value.(enumValue); ok {
			if ev.Name != "" {
				return enumNames[t.Enum.Name] + ev.Name
			}
			return enumNames[t.Enum.Name] + "(" + ev.Number + ")"
		}
		switch t.Scalar {
		case "System.String":
			return strconv.Quote(n.Value.(string))
		case "System.Char":
			return strconv.QuoteRune([]rune(n.Value.(string))[0])
		case "System.Boolean":
			return strconv.FormatBool(n.Value.(bool))
		case "System.Single":
			return strconv.FormatFloat(float64(n.Value.(float32)), 'g', -1, 32)
		case "System.Double":
			return strconv.FormatFloat(n.Value.(float64), 'g', -1, 64)
		case "System.Decimal":
			usesDecimal = true
			return "gamedata.MustDecimal(" + strconv.Quote(fmt.Sprint(n.Value)) + ")"
		}
		return fmt.Sprint(n.Value)
	}
	zeroScalar := func(t *Type) string {
		switch {
		case t.Enum != nil:
			return enumNames[t.Enum.Name] + "(0)"
		case t.Scalar == "System.String":
			return `""`
		case t.Scalar == "System.Boolean":
			return "false"
		case t.Scalar == "System.Decimal":
			usesDecimal = true
			return "gamedata.Decimal{}"
		}
		return "0"
	}
	var jsonLit func(n *Node, t *Type, elem bool) string
	jsonLit = func(n *Node, t *Type, elem bool) string {
		if n.Null() {
			switch {
			case t.Shape == "Object" && elem:
				return valueNames[t.Value] + "{}"
			case t.Shape != "Scalar" || t.Nullable:
				return "nil"
			}
			return zeroScalar(t)
		}
		switch t.Shape {
		case "Object":
			v := s.Get(t.Value)
			parts := []string{}
			for _, f := range goFields(v) {
				if c := n.At(f.Name); !c.Null() {
					parts = append(parts, f.Property+": "+jsonLit(c, f.Type, false))
				}
			}
			lit := valueNames[t.Value] + "{" + strings.Join(parts, ", ") + "}"
			if elem {
				return lit
			}
			return "&" + lit
		case "List":
			items := []string{}
			for _, c := range n.List() {
				items = append(items, jsonLit(c, t.Element, true))
			}
			return jsonType(t, false) + "{" + strings.Join(items, ", ") + "}"
		case "Map":
			items := []string{}
			for _, k := range n.Keys() {
				items = append(items, strconv.Quote(k)+": "+jsonLit(n.Object()[k], t.Element, true))
			}
			return jsonType(t, false) + "{" + strings.Join(items, ", ") + "}"
		}
		if t.Nullable {
			return "gdPtr[" + base(t) + "](" + scalar(n, t) + ")"
		}
		return scalar(n, t)
	}
	keyLit := func(n *Node, t *Type) string {
		if t.Scalar == "System.UInt64" && t.Enum == nil {
			if v, ok := new(big.Int).SetString(fmt.Sprint(n.Value), 10); ok && v.Cmp(big.NewInt(math.MaxInt64)) > 0 && litErr == nil {
				litErr = fmt.Errorf("GORM 출력은 int64 범위를 넘는 uint64 열 값을 지원하지 않습니다: %s (%s:%d)", fmt.Sprint(n.Value), n.Source.File, n.Source.Line)
			}
		}
		return scalar(n, t)
	}
	columnLit := func(c *gormColumn, n *Node) string {
		if c.JSON {
			return jsonLit(n, c.Type, false)
		}
		v := keyLit(n, c.Type)
		if c.Pointer {
			return "gdPtr[" + base(c.Type) + "](" + v + ")"
		}
		return v
	}

	// Associations.
	goNames := func(m *gormModel, prefix string, paths []string) ([]string, bool) {
		r := []string{}
		for _, p := range paths {
			c := m.byPath[prefix+p]
			if c == nil || c.JSON {
				return nil, false
			}
			r = append(r, c.GoName)
		}
		return r, true
	}
	pkNames := func(m *gormModel) []string { r, _ := goNames(m, "", m.Object.Key); return r }
	joinSpec := func(owner *Object, r *Relation) *gormJoin {
		om, tm := models[owner.Name], models[r.Target]
		j := &gormJoin{Table: snakeName(owner.Collection) + "_" + snakeName(r.Property), Owner: owner, Relation: r}
		seen := map[string]bool{}
		for _, k := range owner.Key {
			n := om.Name + goPathName(k)
			j.OwnerFields = append(j.OwnerFields, n)
			seen[n] = true
		}
		prefix := tm.Name
		for _, k := range r.TargetKeys {
			if seen[prefix+goPathName(k)] {
				prefix = pascal(r.Property)
			}
		}
		for _, k := range r.TargetKeys {
			j.TargetFields = append(j.TargetFields, prefix+goPathName(k))
		}
		return j
	}
	joins := []*gormJoin{}
	joinTables := map[string]bool{}
	owning := func(target *Object, property string) *Relation {
		for _, r := range target.Relations {
			if r != nil && r.Property == property {
				return r
			}
		}
		return nil
	}

	var models_, valuesCode strings.Builder
	for _, o := range entities {
		m := models[o.Name]
		fieldNames := map[string]bool{}
		var fields strings.Builder
		add := func(name, typ, tag string) {
			if fieldNames[name] || !isExportedIdent(name) {
				nameErr = fmt.Errorf("GORM 필드 이름 충돌: %s.%s", m.Name, name)
			}
			fieldNames[name] = true
			fmt.Fprintf(&fields, "%s %s `gorm:%s`\n", name, typ, strconv.Quote(tag))
		}
		columns := map[string]bool{}
		for _, c := range m.Columns {
			if columns[c.Column] {
				return nil, fmt.Errorf("GORM 열 이름 충돌: %s.%s", m.Table, c.Column)
			}
			columns[c.Column] = true
			tag := "column:" + c.Column
			if c.PK {
				tag += ";primaryKey;autoIncrement:false"
			}
			if c.JSON {
				tag += ";serializer:json;type:text"
			} else if c.Type.Scalar == "System.Decimal" {
				tag += ";type:text"
			}
			for _, idx := range c.Indexes {
				tag += ";" + idx
			}
			add(c.GoName, columnType(c), tag)
		}
		belongsTo := func(prefix, goPrefix string, r *Relation) {
			tm := models[r.Target]
			fks, ok1 := goNames(m, prefix, r.ForeignKeys)
			refs, ok2 := goNames(tm, "", r.TargetKeys)
			if ok1 && ok2 {
				add(goPrefix+r.Property, "*"+tm.Name, "foreignKey:"+strings.Join(fks, ",")+";references:"+strings.Join(refs, ","))
			}
		}
		for _, r := range o.Relations {
			tm := models[r.Target]
			switch {
			case r.Kind == "ManyToOne":
				belongsTo("", "", r)
			case r.Kind == "OneToMany":
				owner := owning(s.Get(r.Target), r.MappedBy)
				fks, ok1 := goNames(tm, "", owner.ForeignKeys)
				refs, ok2 := goNames(m, "", owner.TargetKeys)
				if ok1 && ok2 {
					add(r.Property, "[]*"+tm.Name, "foreignKey:"+strings.Join(fks, ",")+";references:"+strings.Join(refs, ","))
				}
			case r.MappedBy == "":
				j := joinSpec(o, r)
				refs, ok := goNames(tm, "", r.TargetKeys)
				if !ok {
					continue
				}
				if joinTables[j.Table] {
					return nil, fmt.Errorf("GORM 조인 테이블 이름 충돌: %s", j.Table)
				}
				joinTables[j.Table] = true
				joins = append(joins, j)
				add(r.Property, "[]*"+tm.Name, fmt.Sprintf("many2many:%s;foreignKey:%s;joinForeignKey:%s;references:%s;joinReferences:%s", j.Table, strings.Join(pkNames(m), ","), strings.Join(j.OwnerFields, ","), strings.Join(refs, ","), strings.Join(j.TargetFields, ",")))
			default:
				owner := owning(s.Get(r.Target), r.MappedBy)
				j := joinSpec(s.Get(r.Target), owner)
				refs, ok := goNames(m, "", owner.TargetKeys)
				if !ok {
					continue
				}
				add(r.Property, "[]*"+tm.Name, fmt.Sprintf("many2many:%s;foreignKey:%s;joinForeignKey:%s;references:%s;joinReferences:%s", j.Table, strings.Join(refs, ","), strings.Join(j.TargetFields, ","), strings.Join(pkNames(tm), ","), strings.Join(j.OwnerFields, ",")))
			}
		}
		for _, l := range m.lifted {
			belongsTo(l.Prefix, l.GoPrefix, l.Relation)
		}
		fmt.Fprintf(&models_, "// %s is the GORM model of entity %s (table %s).\ntype %s struct {\n%s}\n\n// TableName returns the table name.\nfunc (%s) TableName() string { return %q }\n\n", m.Name, o.Name, m.Table, m.Name, fields.String(), m.Name, m.Table)
	}
	for _, name := range sortedKeys(values) {
		v := values[name]
		var fields strings.Builder
		for _, f := range goFields(v) {
			fmt.Fprintf(&fields, "%s %s `json:%s`\n", f.Property, jsonType(f.Type, false), strconv.Quote(f.Name))
		}
		fmt.Fprintf(&valuesCode, "// %s is value object %s stored in JSON columns.\ntype %s struct {\n%s}\n\n", valueNames[name], name, valueNames[name], fields.String())
	}
	if nameErr != nil {
		return nil, nameErr
	}

	// Seed functions, one per source file like the other backends.
	fileNames, err := goSourceNames(d.Sources)
	if err != nil {
		return nil, err
	}
	sources := sortedKeys(fileNames)
	seeds := make([]strings.Builder, len(sources))
	usesJoin := make([]bool, len(sources))
	usesClause := make([]bool, len(sources))
	for i, src := range sources {
		b := &seeds[i]
		for _, o := range entities {
			m := models[o.Name]
			rows := []string{}
			for _, row := range d.Rows[o.Name] {
				if row.Source.File != src {
					continue
				}
				parts := []string{}
				for _, c := range m.Columns {
					if n := row.At(c.Path); !n.Null() {
						parts = append(parts, c.GoName+": "+columnLit(c, n))
					}
				}
				rows = append(rows, "{"+strings.Join(parts, ", ")+"},\n")
			}
			if len(rows) > 0 {
				usesClause[i] = true
				fmt.Fprintf(b, "if e := tx.Omit(clause.Associations).Create(&[]%s{\n%s}).Error; e != nil {\nreturn e\n}\n", m.Name, strings.Join(rows, ""))
			}
		}
		for _, j := range joins {
			tm := models[j.Relation.Target]
			rows := []string{}
			for _, row := range d.Rows[j.Owner.Name] {
				if row.Source.File != src {
					continue
				}
				for _, target := range d.Links[Link{row, j.Relation.Property}] {
					vs := []string{}
					for _, k := range j.Owner.Key {
						vs = append(vs, keyLit(row.At(k), models[j.Owner.Name].byPath[k].Type))
					}
					for _, k := range j.Relation.TargetKeys {
						vs = append(vs, keyLit(target.At(k), tm.byPath[k].Type))
					}
					rows = append(rows, "{"+strings.Join(vs, ", ")+"},\n")
				}
			}
			if len(rows) > 0 {
				usesJoin[i] = true
				fields := []string{}
				for _, f := range append(append([]string{}, j.OwnerFields...), j.TargetFields...) {
					fields = append(fields, strconv.Quote(f))
				}
				fmt.Fprintf(b, "if e := gormdb.InsertJoin(tx, %q, []string{%s}, [][]any{\n%s}); e != nil {\nreturn e\n}\n", j.Table, strings.Join(fields, ", "), strings.Join(rows, ""))
			}
		}
	}
	if litErr != nil {
		return nil, litErr
	}

	files := map[string][]byte{}
	emit := func(name, body string, imports ...string) error {
		out, e := goFile(pkg, body, imports...)
		if e != nil {
			return fmt.Errorf("GORM 생성 코드 형식 오류 %s: %w", name, e)
		}
		files[name] = out
		return nil
	}
	modelImports := []string{}
	if strings.Contains(models_.String()+valuesCode.String(), "gamedata.") {
		modelImports = append(modelImports, GoRuntimeModule)
	}
	if e = emit("models.gen.go", models_.String()+valuesCode.String(), modelImports...); e != nil {
		return nil, e
	}
	if len(enums) > 0 {
		if e = emit("enums.gen.go", goEnumSource(enums, enumNames), "strconv"); e != nil {
			return nil, e
		}
	}
	var db strings.Builder
	db.WriteString("// Open returns a read-only in-memory GORM database loaded with the generated game data.\n// Every call returns an independent database; close it with db.DB() and Close. config may be nil.\nfunc Open(config *gorm.Config) (*gorm.DB, error) {\nreturn gormdb.Open(Models(), seed, config)\n}\n\n")
	db.WriteString("// Models returns pointers to the table models.\nfunc Models() []any {\nreturn []any{")
	for _, o := range entities {
		fmt.Fprintf(&db, "&%s{}, ", models[o.Name].Name)
	}
	db.WriteString("}\n}\n\nfunc seed(tx *gorm.DB) error {\n")
	for i := range sources {
		fmt.Fprintf(&db, "if e := seed%d(tx); e != nil {\nreturn e\n}\n", i)
	}
	db.WriteString("return nil\n}\n\nfunc gdPtr[T any](v T) *T { return &v }\n")
	if e = emit("db.gen.go", db.String(), "gorm.io/gorm", GormRuntimeModule); e != nil {
		return nil, e
	}
	for i, src := range sources {
		imports := []string{"gorm.io/gorm"}
		if usesClause[i] {
			imports = append(imports, "gorm.io/gorm/clause")
		}
		if usesJoin[i] {
			imports = append(imports, GormRuntimeModule)
		}
		body := seeds[i].String()
		if usesDecimal && strings.Contains(body, "gamedata.") {
			imports = append(imports, GoRuntimeModule)
		}
		code := fmt.Sprintf("// Source: %s\n\nfunc seed%d(tx *gorm.DB) error {\n%sreturn nil\n}\n", filepath.Base(src), i, body)
		if e = emit(fileNames[src], code, imports...); e != nil {
			return nil, e
		}
	}
	return files, nil
}

func isExportedIdent(s string) bool {
	r := []rune(s)
	return len(r) > 0 && unicode.IsUpper(r[0]) && !strings.ContainsAny(s, ".-")
}
