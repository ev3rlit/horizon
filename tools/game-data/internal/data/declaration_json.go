package data

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"strconv"
	"strings"
)

// Fields the loader derives itself. They keep their tags for the existing YAML
// behavior but are not part of the public JSON declaration grammar.
var derivedDeclarationFields = map[string]bool{"hasDefault": true, "visible": true}

// DeclarationFields returns the public JSON property names of a declaration
// struct in field order. The JSON Schema for the grammar is checked against it.
func DeclarationFields(t reflect.Type) []string {
	r := []string{}
	for i := 0; i < t.NumField(); i++ {
		if name := declarationName(t.Field(i)); name != "" {
			r = append(r, name)
		}
	}
	return r
}
func declarationName(f reflect.StructField) string {
	name, _, _ := strings.Cut(f.Tag.Get("yaml"), ",")
	if name == "" || name == "-" || derivedDeclarationFields[name] {
		return ""
	}
	return name
}

// LoadJSONSchema reads the same declaration model as LoadYAMLSchema from strict
// JSON: duplicate keys, unknown properties, wrong value types, trailing data and
// non-JSON syntax are errors with file, line, column and declaration path.
func LoadJSONSchema(file string) (*Schema, error) {
	b, e := os.ReadFile(file)
	if e != nil {
		return nil, e
	}
	root, e := ReadJSON(b, file)
	if e != nil {
		var de *DataError
		if errors.As(e, &de) {
			msg := "JSON 구문 오류: " + de.Diagnostic.Message
			if de.Diagnostic.Code == "INPUT_DUPLICATE_FIELD" {
				msg = fmt.Sprintf("%s: 중복 속성 %q", de.Diagnostic.FieldPath, de.Diagnostic.Message)
			}
			return nil, failure("SCHEMA_DECLARATION", msg, "schema", de.Diagnostic.Source)
		}
		return nil, failure("SCHEMA_DECLARATION", e.Error(), "schema", source(file))
	}
	if m := root.Object(); m != nil {
		// "$schema" only associates an editor schema; it carries no declaration data.
		if n, ok := m["$schema"]; ok {
			if _, isString := n.Value.(string); !isString {
				return nil, failure("SCHEMA_DECLARATION", "$schema는 문자열이어야 합니다", "schema", n.Source)
			}
			delete(m, "$schema")
			order := root.Order[:0:0]
			for _, k := range root.Order {
				if k != "$schema" {
					order = append(order, k)
				}
			}
			root.Order = order
		}
	}
	var s Schema
	s.Version = 1
	if e = decodeDeclaration(root, reflect.ValueOf(&s).Elem()); e != nil {
		return nil, e
	}
	finishDeclaration(&s, file)
	return &s, nil
}

func declarationError(n *Node, format string, args ...any) error {
	src := n.Source
	path := ""
	if src != nil {
		path = src.Path
	}
	if path == "" {
		path = "(루트)"
	}
	return failure("SCHEMA_DECLARATION", path+": "+fmt.Sprintf(format, args...), "schema", src)
}

func jsonKind(n *Node) string {
	switch v := n.Value.(type) {
	case nil:
		return "null"
	case map[string]*Node:
		return "객체"
	case []*Node:
		return "배열"
	case string:
		return "문자열"
	case bool:
		return "불리언"
	case json.Number:
		return "숫자"
	default:
		return fmt.Sprintf("%T", v)
	}
}

func decodeDeclaration(n *Node, v reflect.Value) error {
	switch v.Kind() {
	case reflect.Interface:
		// Default, rule and condition values keep plain JSON values; numbers stay
		// json.Number exactly like the C# collector protocol.
		if p := n.Plain(); p != nil {
			v.Set(reflect.ValueOf(p))
		} else {
			v.SetZero()
		}
		return nil
	case reflect.Pointer:
		if n.Null() {
			v.SetZero()
			return nil
		}
		value := reflect.New(v.Type().Elem())
		if e := decodeDeclaration(n, value.Elem()); e != nil {
			return e
		}
		v.Set(value)
		return nil
	}
	if n.Null() {
		return declarationError(n, "null을 사용할 수 없습니다")
	}
	switch v.Kind() {
	case reflect.Struct:
		m := n.Object()
		if m == nil {
			return declarationError(n, "객체가 필요합니다 (실제: %s)", jsonKind(n))
		}
		index := map[string]int{}
		for i := 0; i < v.NumField(); i++ {
			if name := declarationName(v.Type().Field(i)); name != "" {
				index[name] = i
			}
		}
		for _, k := range n.Keys() {
			i, ok := index[k]
			if !ok {
				return declarationError(m[k], "알 수 없는 속성 %q", k)
			}
			if e := decodeDeclaration(m[k], v.Field(i)); e != nil {
				return e
			}
		}
		// A present default is meaningful even when it is null, false or zero.
		if f, ok := v.Addr().Interface().(*Field); ok {
			_, f.HasDefault = m["default"]
		}
	case reflect.Slice:
		list, ok := n.Value.([]*Node)
		if !ok {
			return declarationError(n, "배열이 필요합니다 (실제: %s)", jsonKind(n))
		}
		s := reflect.MakeSlice(v.Type(), len(list), len(list))
		for i, item := range list {
			if e := decodeDeclaration(item, s.Index(i)); e != nil {
				return e
			}
		}
		v.Set(s)
	case reflect.Map:
		m := n.Object()
		if m == nil {
			return declarationError(n, "객체가 필요합니다 (실제: %s)", jsonKind(n))
		}
		r := reflect.MakeMapWithSize(v.Type(), len(m))
		for _, k := range n.Keys() {
			item := reflect.New(v.Type().Elem()).Elem()
			if e := decodeDeclaration(m[k], item); e != nil {
				return e
			}
			r.SetMapIndex(reflect.ValueOf(k), item)
		}
		v.Set(r)
	case reflect.String:
		s, ok := n.Value.(string)
		if !ok {
			return declarationError(n, "문자열이 필요합니다 (실제: %s)", jsonKind(n))
		}
		v.SetString(s)
	case reflect.Bool:
		b, ok := n.Value.(bool)
		if !ok {
			return declarationError(n, "불리언이 필요합니다 (실제: %s)", jsonKind(n))
		}
		v.SetBool(b)
	case reflect.Int:
		num, ok := n.Value.(json.Number)
		i, e := strconv.ParseInt(string(num), 10, 32)
		if !ok || e != nil {
			return declarationError(n, "정수가 필요합니다 (실제: %s)", jsonKind(n))
		}
		v.SetInt(i)
	case reflect.Float64:
		num, ok := n.Value.(json.Number)
		f, e := num.Float64()
		if !ok || e != nil {
			return declarationError(n, "숫자가 필요합니다 (실제: %s)", jsonKind(n))
		}
		v.SetFloat(f)
	default:
		return declarationError(n, "지원하지 않는 선언 값: %s", v.Type())
	}
	return nil
}
