package data

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

type Instance struct {
	Definition  *Object
	Node        *Node
	Entity, Key string
}
type Link struct {
	Node     *Node
	Property string
}
type Mapped struct {
	Report
	Sources   []string
	Schema    *Schema
	Rows      map[string][]*Node
	Instances []*Instance
	Links     map[Link][]*Node
}

var durationPattern = regexp.MustCompile(`^([0-9]+(?:\.[0-9]+)?)(ms|s)$`)

func Map(ctx context.Context, s *Schema, inputs []Input) *Mapped {
	d := &Mapped{Report: ValidateSchema(s), Schema: s, Rows: map[string][]*Node{}, Links: map[Link][]*Node{}}
	if !d.IsValid {
		return d
	}
	for _, e := range s.Entities() {
		d.Rows[e.Name] = []*Node{}
	}
	inputs = append([]Input(nil), inputs...)
	sort.SliceStable(inputs, func(i, j int) bool { return inputs[i].Path < inputs[j].Path })
	for _, in := range inputs {
		inputSource := in.Path
		if in.Document != nil && in.Document.Source != nil {
			inputSource = in.Document.Source.File
		}
		d.Sources = append(d.Sources, inputSource)
		if ctx.Err() != nil {
			d.Diagnostics = append(d.Diagnostics, diag("CANCELLED", ctx.Err().Error(), "host", nil))
			break
		}
		doc, e := ReadInput(ctx, in)
		if e != nil {
			var de *DataError
			if errors.As(e, &de) {
				d.Diagnostics = append(d.Diagnostics, de.Diagnostic)
			} else {
				d.Diagnostics = append(d.Diagnostics, diag("INPUT_IO", e.Error(), "input", source(in.Path)))
			}
			continue
		}
		if doc.Version != s.Version {
			q := diag("INPUT_VERSION", "지원 버전 불일치", "data", doc.Source)
			q.Input = doc.Version
			q.Expected = strconv.Itoa(s.Version)
			d.Diagnostics = append(d.Diagnostics, q)
			continue
		}
		for _, collection := range doc.Order {
			var obj *Object
			for _, o := range s.Entities() {
				if doc.EntityNames && o.Name == collection || !doc.EntityNames && o.Collection == collection {
					obj = o
					break
				}
			}
			if obj == nil {
				d.Diagnostics = append(d.Diagnostics, diag("UNKNOWN_COLLECTION", "스키마 컬렉션 없음: "+collection, "data", doc.Source))
				continue
			}
			for _, row := range doc.Collections[collection] {
				d.Rows[obj.Name] = append(d.Rows[obj.Name], d.mapObject(obj, row, obj.Name, ""))
			}
		}
	}
	if len(inputs) == 0 {
		d.Diagnostics = append(d.Diagnostics, diag("INPUT_EMPTY", "입력 파일이 없습니다.", "input", nil))
	}
	// Add the same concrete nodes to explicitly declared common scopes.
	for _, scope := range s.Collections() {
		if !scope.Abstract && !scope.Interface {
			continue
		}
		for _, concrete := range s.Entities() {
			if s.Assignable(concrete, scope) {
				d.Rows[scope.Name] = append(d.Rows[scope.Name], d.Rows[concrete.Name]...)
			}
		}
	}
	for _, o := range s.Collections() {
		d.checkUnique(o, o.Key, "DUPLICATE_KEY")
		for _, idx := range o.Indexes {
			if idx.Unique {
				d.checkUnique(o, idx.Fields, "DUPLICATE_UNIQUE")
			}
		}
	}
	for _, ins := range d.Instances {
		for _, r := range ins.Definition.Relations {
			if r.MappedBy != "" {
				continue
			}
			index := map[string]*Node{}
			for _, row := range d.Rows[r.Target] {
				k := key(row, r.TargetKeys)
				if index[k] == nil {
					index[k] = row
				}
			}
			linked := []*Node{}
			resolve := func(ns []*Node, loc *Source) {
				allNull, anyNull := true, false
				for _, n := range ns {
					allNull = allNull && n.Null()
					anyNull = anyNull || n.Null()
				}
				if allNull && !r.Required {
					return
				}
				if anyNull {
					d.error("REFERENCE_REQUIRED", "필수 또는 부분 누락 복합 외래키: "+r.Property, loc, ins.Entity, ins.Key, nil, "")
					return
				}
				if target := index[composite(ns)]; target != nil {
					linked = append(linked, target)
				} else {
					d.error("REFERENCE_MISSING", "참조 대상 없음: "+r.Target, ns[0].Source, ins.Entity, ins.Key, plainParts(ns), strings.Join(r.TargetKeys, ","))
				}
			}
			if r.Kind == "ManyToMany" {
				seen := map[string]bool{}
				for _, row := range ins.Node.At(r.ForeignKeys[0]).List() {
					ns := []*Node{row}
					if len(r.TargetKeys) > 1 {
						ns = parts(row, r.TargetKeys)
					}
					resolve(ns, row.Source)
					k := composite(ns)
					if seen[k] {
						d.error("DUPLICATE_RELATION", "중복 다대다 대상", row.Source, ins.Entity, ins.Key, row.Plain(), "")
					}
					seen[k] = true
				}
			} else {
				resolve(parts(ins.Node, r.ForeignKeys), ins.Node.Source)
			}
			d.Links[Link{ins.Node, r.Property}] = linked
		}
	}
	for _, ins := range d.Instances {
		for _, r := range ins.Definition.Relations {
			if r.MappedBy == "" {
				continue
			}
			linked := []*Node{}
			for _, row := range d.Rows[r.Target] {
				for _, n := range d.Links[Link{row, r.MappedBy}] {
					if n == ins.Node {
						linked = append(linked, row)
						break
					}
				}
			}
			if r.OrderBy != "" {
				sort.SliceStable(linked, func(i, j int) bool {
					return compare(nodeValue(linked[i].At(r.OrderBy)), nodeValue(linked[j].At(r.OrderBy))) < 0
				})
			}
			d.Links[Link{ins.Node, r.Property}] = linked
		}
	}
	d.Report = report(d.Diagnostics)
	return d
}
func nodeValue(n *Node) any {
	if n == nil {
		return nil
	}
	return n.Value
}
func plainParts(ns []*Node) []any {
	r := make([]any, len(ns))
	for i, n := range ns {
		r[i] = n.Plain()
	}
	return r
}
func (d *Mapped) error(code, msg string, src *Source, entity, key string, input any, expected string) {
	q := diag(code, msg, "data", src)
	q.Entity = entity
	q.Key = key
	q.Input = input
	q.Expected = expected
	d.Diagnostics = append(d.Diagnostics, q)
}
func (d *Mapped) checkUnique(o *Object, fields []string, code string) {
	seen := map[string]*Node{}
	for _, row := range d.Rows[o.Name] {
		ns := parts(row, fields)
		null := false
		for _, n := range ns {
			null = null || n.Null()
		}
		if null {
			if code == "DUPLICATE_KEY" {
				d.error("KEY_REQUIRED", "키는 null일 수 없습니다.", row.Source, o.Name, "", nil, "")
			}
			continue
		}
		k := composite(ns)
		if old := seen[k]; old != nil {
			d.error(code, "전체 입력에서 중복된 키: "+k, ns[0].Source, o.Name, k, plainParts(ns), "unique")
			d.Diagnostics[len(d.Diagnostics)-1].Related = old.At(fields[0]).Source
		} else {
			seen[k] = row
		}
	}
}
func (d *Mapped) mapObject(o *Object, raw *Node, entity, k string) *Node {
	if raw.Object() == nil {
		d.error("TYPE_OBJECT", "객체가 필요합니다.", raw.Source, entity, k, raw.Plain(), "")
		return &Node{Value: map[string]*Node{}, Source: raw.Source}
	}
	if o.Collection != "" {
		k = key(raw, o.Key)
	}
	for _, name := range raw.Keys() {
		if o.Field(name) == nil {
			n := raw.Object()[name]
			d.error("UNKNOWN_FIELD", "알 수 없는 필드", n.Source, entity, k, n.Plain(), "")
		}
	}
	values := map[string]*Node{}
	for _, f := range o.Fields {
		v, present := raw.Object()[f.Name]
		loc := childSource(raw.Source, f.Name)
		if v != nil {
			loc = v.Source
		}
		if !present {
			if f.HasDefault {
				v = plainNode(f.Default, loc)
			} else {
				if f.Required {
					d.error("REQUIRED", "필수 필드 누락", loc, entity, k, nil, "")
				}
				v = &Node{Value: zero(f.Type), Source: loc}
			}
		}
		if f.Deprecated != nil && present {
			d.error("DEPRECATED", "대체 필드: "+*f.Deprecated, loc, entity, k, v.Plain(), "")
			d.Diagnostics[len(d.Diagnostics)-1].Severity = "warning"
		}
		if f.Converter == "duration-seconds" {
			if text, ok := v.Value.(string); ok {
				m := durationPattern.FindStringSubmatch(text)
				if m == nil {
					d.error("CONVERSION", "시간 값은 500ms 또는 2s 형식이어야 합니다.", loc, entity, k, text, "")
				} else {
					n, _ := strconv.ParseFloat(m[1], 64)
					if m[2] == "ms" {
						n /= 1000
					}
					v = &Node{Value: n, Source: loc}
				}
			}
		}
		n := d.mapValue(f.Type, v, entity, k)
		values[f.Name] = n
		if f.Required && missing(n) {
			d.error("REQUIRED", "필수 값은 null/빈 문자열일 수 없습니다.", loc, entity, k, n.Plain(), "")
		}
	}
	n := &Node{Value: values, Source: raw.Source}
	if o.Collection != "" {
		k = key(n, o.Key)
	}
	d.Instances = append(d.Instances, &Instance{o, n, entity, k})
	for _, f := range o.Fields {
		d.rules(n, n.At(f.Name), f.Rules, entity, k, f.Name)
	}
	for _, v := range o.Validation {
		d.definition(n, v, entity, k)
	}
	return n
}
func (d *Mapped) mapValue(t *Type, raw *Node, entity, k string) *Node {
	if raw.TextCell {
		if cell, ok := raw.Value.(string); ok {
			if cell == "" {
				raw = &Node{Source: raw.Source}
			} else if t.Shape != "Scalar" {
				n, e := ReadJSON([]byte(cell), raw.Source.File)
				if e != nil {
					d.error("TYPE_CELL", e.Error(), raw.Source, entity, k, cell, "")
					return &Node{Source: raw.Source}
				}
				raw = relocate(n, raw.Source)
			}
		}
	}
	if raw.Null() {
		if !t.Nullable && (t.Shape != "Scalar" || t.Scalar != "System.String") {
			d.error("NULL", "null을 허용하지 않는 타입", raw.Source, entity, k, nil, "")
		}
		return raw
	}
	switch t.Shape {
	case "Object":
		return d.mapObject(d.Schema.Get(t.Value), raw, entity, k)
	case "List":
		a := []*Node{}
		if raw.List() == nil {
			d.error("TYPE_LIST", "목록이 필요합니다.", raw.Source, entity, k, raw.Plain(), "")
		} else {
			for _, v := range raw.List() {
				a = append(a, d.mapValue(t.Element, v, entity, k))
			}
		}
		return &Node{Value: a, Source: raw.Source}
	case "Map":
		m := map[string]*Node{}
		if raw.Object() == nil {
			d.error("TYPE_MAP", "사전이 필요합니다.", raw.Source, entity, k, raw.Plain(), "")
		} else {
			for _, name := range raw.Keys() {
				m[name] = d.mapValue(t.Element, raw.Object()[name], entity, k)
			}
		}
		return &Node{Value: m, Source: raw.Source, Order: raw.Order}
	default:
		v, e := convertScalar(t, raw)
		if e != nil {
			d.error("TYPE_SCALAR", e.Error(), raw.Source, entity, k, raw.Plain(), t.Scalar)
		}
		return &Node{Value: v, Source: raw.Source}
	}
}
func (d *Mapped) String() string { return fmt.Sprint(d.Report) }
