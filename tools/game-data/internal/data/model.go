// Package data implements the data pipeline. C# is a schema frontend and an
// output backend; no CLR objects or language runtimes enter the mapped graph.
package data

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode"
)

type Schema struct {
	ProtocolVersion int       `yaml:"-"`
	Version         int       `yaml:"version"`
	RuntimeAssembly string    `yaml:"-"`
	Objects         []*Object `yaml:"objects"`
	modelResolved   bool
	modelErrors     []Diagnostic
}
type Object struct {
	Extends    string        `yaml:"extends" json:",omitempty"`
	Embeds     []string      `yaml:"embeds" json:",omitempty"`
	Implements []string      `yaml:"implements" json:",omitempty"`
	Abstract   bool          `yaml:"abstract" json:",omitempty"`
	Interface  bool          `yaml:"interface" json:",omitempty"`
	Name       string        `yaml:"name"`
	Collection string        `yaml:"collection"`
	OutputType string        `yaml:"outputType"`
	Key        []string      `yaml:"key"`
	Fields     []*Field      `yaml:"fields"`
	Relations  []*Relation   `yaml:"relations"`
	Indexes    []*Index      `yaml:"indexes"`
	Validation []*Validation `yaml:"validation"`
}
type Type struct {
	Shape    string `yaml:"shape"`
	Scalar   string `yaml:"scalar"`
	Value    string `yaml:"value"`
	Nullable bool   `yaml:"nullable"`
	Element  *Type  `yaml:"element"`
	Enum     *Enum  `yaml:"enum"`
}
type Enum struct {
	Name       string            `yaml:"name"`
	Assembly   string            `yaml:"assembly"`
	Underlying string            `yaml:"underlying"`
	Visible    bool              `yaml:"visible"`
	Members    map[string]string `yaml:"members"`
}
type Field struct {
	Name          string  `yaml:"name"`
	Property      string  `yaml:"property"`
	Type          *Type   `yaml:"type"`
	Required      bool    `yaml:"required"`
	HasDefault    bool    `yaml:"hasDefault"`
	Default       any     `yaml:"default"`
	Converter     string  `yaml:"converter"`
	IgnoreOutput  bool    `yaml:"ignoreOutput"`
	Projection    string  `yaml:"projection"`
	AssetType     string  `yaml:"assetType"`
	AddressTarget string  `yaml:"addressTarget"`
	Deprecated    *string `yaml:"deprecated"`
	Rules         []*Rule `yaml:"rules"`
}
type Relation struct {
	Property    string   `yaml:"property"`
	Target      string   `yaml:"target"`
	Kind        string   `yaml:"kind"`
	ForeignKeys []string `yaml:"foreignKeys"`
	TargetKeys  []string `yaml:"targetKeys"`
	MappedBy    string   `yaml:"mappedBy"`
	OrderBy     string   `yaml:"orderBy"`
	Required    bool     `yaml:"required"`
}
type Index struct {
	Name   string   `yaml:"name"`
	Fields []string `yaml:"fields"`
	Unique bool     `yaml:"unique"`
	Each   bool     `yaml:"each"`
}
type Rule struct {
	Kind       string      `yaml:"kind"`
	Value      any         `yaml:"value"`
	Field      string      `yaml:"field"`
	Offset     float64     `yaml:"offset"`
	Tolerance  float64     `yaml:"tolerance"`
	Definition *Validation `yaml:"definition"`
}
type Validation struct {
	Kind      string        `yaml:"kind"`
	Field     string        `yaml:"field"`
	Condition *Condition    `yaml:"condition"`
	Rules     []*Rule       `yaml:"rules"`
	Children  []*Validation `yaml:"children"`
	Otherwise *Validation   `yaml:"otherwise"`
}
type Condition struct {
	Kind     string       `yaml:"kind"`
	Field    string       `yaml:"field"`
	Value    any          `yaml:"value"`
	Children []*Condition `yaml:"children"`
}
type Source struct {
	File         string
	Line, Column int
	Path         string
}
type Diagnostic struct {
	Code, Severity, Message string
	Source, Related         *Source
	Entity, Key, FieldPath  string
	Input                   any
	Expected, Stage         string
}

func diag(code, message, stage string, src *Source) Diagnostic {
	d := Diagnostic{Code: code, Message: message, Stage: stage, Severity: "error", Source: src}
	if src != nil {
		d.FieldPath = src.Path
	}
	return d
}

type DataError struct{ Diagnostic Diagnostic }

func (e *DataError) Error() string { return e.Diagnostic.Message }
func failure(code, message, stage string, src *Source) error {
	return &DataError{diag(code, message, stage, src)}
}

type Report struct {
	IsValid     bool
	Diagnostics []Diagnostic
}

func report(ds []Diagnostic) Report {
	if ds == nil {
		ds = []Diagnostic{}
	}
	r := Report{true, ds}
	for _, d := range ds {
		if d.Severity == "error" {
			r.IsValid = false
		}
	}
	return r
}

type Node struct {
	Value    any
	Source   *Source
	TextCell bool
	Order    []string
}

func (n *Node) At(path string) *Node {
	for _, part := range strings.Split(path, ".") {
		if n == nil {
			return nil
		}
		n = n.Object()[part]
	}
	return n
}
func (n *Node) Object() map[string]*Node {
	if n == nil {
		return nil
	}
	v, _ := n.Value.(map[string]*Node)
	return v
}
func (n *Node) List() []*Node {
	if n == nil {
		return nil
	}
	v, _ := n.Value.([]*Node)
	return v
}
func (n *Node) Null() bool { return n == nil || n.Value == nil }
func (n *Node) Plain() any {
	if n.Null() {
		return nil
	}
	if m := n.Object(); m != nil {
		r := map[string]any{}
		for k, v := range m {
			r[k] = v.Plain()
		}
		return r
	}
	if a := n.List(); a != nil {
		r := make([]any, len(a))
		for i, v := range a {
			r[i] = v.Plain()
		}
		return r
	}
	return n.Value
}
func (n *Node) Keys() []string {
	if n.Order != nil {
		return n.Order
	}
	return sortedKeys(n.Object())
}
func (n *Node) Canonical() string { b, _ := json.Marshal(n.Plain()); return string(b) }
func composite(ns []*Node) string {
	r := make([]string, len(ns))
	for i, n := range ns {
		r[i] = n.Canonical()
	}
	return "[" + strings.Join(r, ",") + "]"
}
func parts(n *Node, fs []string) []*Node {
	r := make([]*Node, len(fs))
	for i, f := range fs {
		r[i] = n.At(f)
	}
	return r
}
func key(n *Node, fs []string) string { return composite(parts(n, fs)) }
func missing(n *Node) bool {
	if n.Null() {
		return true
	}
	s, ok := n.Value.(string)
	return ok && strings.TrimSpace(s) == ""
}
func sortedKeys[V any](m map[string]V) []string {
	r := make([]string, 0, len(m))
	for k := range m {
		r = append(r, k)
	}
	sort.Strings(r)
	return r
}
func pascal(s string) string {
	r := []rune(s)
	if len(r) > 0 {
		r[0] = unicode.ToUpper(r[0])
	}
	return string(r)
}
func camel(s string) string {
	r := []rune(s)
	if len(r) > 0 {
		r[0] = unicode.ToLower(r[0])
	}
	return string(r)
}
func (s *Schema) Get(name string) *Object {
	for _, o := range s.Objects {
		if o != nil && o.Name == name {
			return o
		}
	}
	return nil
}
func (s *Schema) Entities() []*Object {
	r := []*Object{}
	for _, o := range s.Objects {
		if o != nil && o.Collection != "" && !o.Abstract && !o.Interface {
			r = append(r, o)
		}
	}
	return r
}

func (s *Schema) Collections() []*Object {
	var out []*Object
	for _, o := range s.Objects {
		if o != nil && o.Collection != "" {
			out = append(out, o)
		}
	}
	return out
}
func (o *Object) Field(name string) *Field {
	if o != nil {
		for _, f := range o.Fields {
			if f != nil && f.Name == name {
				return f
			}
		}
	}
	return nil
}
func (s *Schema) Resolve(o *Object, path string) *Type {
	if path == "" {
		return nil
	}
	ps := strings.Split(path, ".")
	for i, p := range ps {
		f := o.Field(p)
		if f == nil || f.Type == nil {
			return nil
		}
		if i == len(ps)-1 {
			return f.Type
		}
		if f.Type.Shape != "Object" {
			return nil
		}
		o = s.Get(f.Type.Value)
	}
	return nil
}
func (t *Type) Numeric() bool {
	return t != nil && t.Shape == "Scalar" && t.Enum == nil && scalarNames[t.Scalar] != "" && t.Scalar != "System.String" && t.Scalar != "System.Char" && t.Scalar != "System.Boolean"
}

var scalarNames = map[string]string{"System.String": "string", "System.Boolean": "bool", "System.Char": "char", "System.SByte": "int8", "System.Byte": "uint8", "System.Int16": "int16", "System.UInt16": "uint16", "System.Int32": "int32", "System.UInt32": "uint32", "System.Int64": "int64", "System.UInt64": "uint64", "System.Single": "float32", "System.Double": "float64", "System.Decimal": "decimal"}

func scalarName(s string) string {
	for full, short := range scalarNames {
		if s == short {
			return full
		}
	}
	return s
}
func normalType(t *Type) {
	if t == nil {
		return
	}
	t.Scalar = scalarName(t.Scalar)
	if t.Shape == "" {
		switch {
		case t.Element != nil:
			t.Shape = "List"
		case t.Value != "":
			t.Shape = "Object"
		default:
			t.Shape = "Scalar"
		}
	}
	if t.Enum != nil {
		if t.Enum.Name == "" {
			t.Enum.Name = t.Scalar
		}
		if t.Scalar == "" {
			t.Scalar = t.Enum.Name
		}
		if t.Enum.Underlying == "" {
			t.Enum.Underlying = "System.Int32"
		}
		t.Enum.Underlying = scalarName(t.Enum.Underlying)
		for name, value := range t.Enum.Members {
			if v, e := convertScalar(&Type{Scalar: t.Enum.Underlying}, &Node{Value: value, TextCell: true}); e == nil {
				t.Enum.Members[name] = describe(v)
			}
		}
	}
	normalType(t.Element)
}
func (s *Schema) Normalize() {
	for _, o := range s.Objects {
		if o == nil {
			continue
		}
		if o.OutputType == "" {
			o.OutputType = pascal(o.Name)
		}
		for _, f := range o.Fields {
			if f != nil {
				if f.Property == "" {
					f.Property = pascal(f.Name)
				}
				normalType(f.Type)
			}
		}
	}
	// FK inference must reach a fixed point: a target key can itself be inferred.
	for changed := true; changed; {
		changed = false
		for _, o := range s.Objects {
			if o == nil {
				continue
			}
			for _, r := range o.Relations {
				if r == nil || r.MappedBy != "" {
					continue
				}
				target := s.Get(r.Target)
				if target == nil {
					continue
				}
				for i, fk := range r.ForeignKeys {
					if strings.Contains(fk, ".") || o.Field(fk) != nil || i >= len(r.TargetKeys) {
						continue
					}
					tf := target.Field(r.TargetKeys[i])
					if tf == nil || tf.Type == nil {
						continue
					}
					typ := *tf.Type
					if r.Kind == "ManyToOne" {
						typ.Nullable = typ.Nullable || !r.Required
					} else if r.Kind == "ManyToMany" && len(r.ForeignKeys) == 1 && len(r.TargetKeys) == 1 {
						typ = Type{Shape: "List", Element: tf.Type}
					} else {
						continue
					}
					o.Fields = append(o.Fields, &Field{Name: fk, Property: pascal(fk), Type: &typ, Required: r.Required})
					changed = true
				}
			}
		}
	}
}
func source(file string) *Source { return &Source{File: file, Line: 1, Column: 1} }
func childSource(s *Source, p string) *Source {
	if s == nil {
		return &Source{Line: 1, Column: 1, Path: p}
	}
	r := *s
	if p != "" {
		if strings.HasPrefix(p, "[") || r.Path == "" {
			r.Path += p
		} else {
			r.Path += "." + p
		}
	}
	return &r
}
func describe(v any) string {
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}

// Optional diagnostic strings were null in the original JSON API.
func (d Diagnostic) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		Code, Severity, Message string
		Source, Related         *Source
		Entity, Key, FieldPath  *string
		Input                   any
		Expected                *string
		Stage                   string
	}{d.Code, d.Severity, d.Message, d.Source, d.Related, ptr(d.Entity), ptr(d.Key), ptr(d.FieldPath), d.Input, ptr(d.Expected), d.Stage})
}
