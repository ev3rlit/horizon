package data

import (
	"fmt"
	"path/filepath"
	"reflect"
	"slices"
)

// resolveModels expands explicit reuse once, after all declaration files have
// been merged. The existing mapper and validators consume these effective fields.
func (s *Schema) resolveModels() []Diagnostic {
	if s.modelResolved {
		return s.modelErrors
	}
	s.modelResolved = true
	bad := func(msg string) { s.modelErrors = append(s.modelErrors, diag("SCHEMA_MODEL", msg, "schema", nil)) }
	state := map[string]int{}
	var resolve func(*Object)
	resolve = func(o *Object) {
		if o == nil {
			return
		}
		if state[o.Name] == 2 {
			return
		}
		if state[o.Name] == 1 {
			bad("상속/임베딩 순환: " + o.Name)
			return
		}
		state[o.Name] = 1
		own := o.Fields
		var expanded []*Field
		names, props := map[string]bool{}, map[string]bool{}
		add := func(fs []*Field) {
			for _, f := range fs {
				if f == nil {
					expanded = append(expanded, f)
					continue
				}
				if names[f.Name] || props[f.Property] {
					bad(fmt.Sprintf("%s: 상속/임베딩 필드 충돌: %s", o.Name, f.Name))
				}
				names[f.Name], props[f.Property] = true, true
				expanded = append(expanded, f)
			}
		}
		if o.Interface {
			if o.Abstract || o.Extends != "" || len(o.Embeds)+len(o.Implements)+len(o.Relations)+len(o.Validation) != 0 {
				bad("인터페이스는 필드 계약만 선언합니다: " + o.Name)
			}
			for _, f := range own {
				if f != nil && (f.HasDefault || f.Converter != "" || len(f.Rules) != 0 || f.Projection != "" || f.AssetType != "" || f.AddressTarget != "") {
					bad("인터페이스의 필드는 동작/기본값을 제공하지 않습니다: " + o.Name)
				}
			}
		}
		if o.Extends != "" {
			base := s.Get(o.Extends)
			if base == nil || !base.Abstract || base.Interface {
				bad("상속 베이스는 abstract 객체여야 합니다: " + o.Extends)
			} else {
				resolve(base)
				add(base.Fields)
				o.Validation = append(append([]*Validation{}, base.Validation...), o.Validation...)
				o.Relations = append(append([]*Relation{}, base.Relations...), o.Relations...)
				for _, name := range base.Implements {
					if !slices.Contains(o.Implements, name) {
						o.Implements = append(o.Implements, name)
					}
				}
			}
		}
		seen := map[string]bool{}
		for _, name := range o.Embeds {
			part := s.Get(name)
			if seen[name] || part == nil || part.Interface || part.Abstract || part.Collection != "" || len(part.Relations) != 0 {
				bad("임베딩은 관계 없는 값 객체가 필요합니다: " + name)
				continue
			}
			seen[name] = true
			resolve(part)
			if len(part.Relations) != 0 {
				bad("임베딩 관계는 지원하지 않습니다: " + name)
			}
			add(part.Fields)
			o.Validation = append(o.Validation, part.Validation...)
		}
		// Local duplicate fields keep the existing SCHEMA_INVALID diagnostic;
		// this phase reports only collisions with explicitly reused fields.
		for _, f := range own {
			if f != nil && (names[f.Name] || props[f.Property]) {
				bad(fmt.Sprintf("%s: 상속/임베딩 필드 충돌: %s", o.Name, f.Name))
			}
		}
		expanded = append(expanded, own...)
		o.Fields = expanded
		state[o.Name] = 2
	}
	for _, o := range s.Objects {
		resolve(o)
	}
	// FK inference needs the expanded common fields before contract checking.
	s.Normalize()
	for _, o := range s.Objects {
		if o == nil {
			continue
		}
		seen := map[string]bool{}
		for _, name := range o.Implements {
			contract := s.Get(name)
			if seen[name] || contract == nil || !contract.Interface {
				bad("인터페이스 없음 또는 중복: " + name)
				continue
			}
			seen[name] = true
			for _, want := range contract.Fields {
				if want == nil {
					continue
				}
				have := o.Field(want.Name)
				if have == nil || have.Property != want.Property || !reflect.DeepEqual(have.Type, want.Type) || have.Required != want.Required || have.IgnoreOutput != want.IgnoreOutput || have.Projection != "" || have.AssetType != "" || have.AddressTarget != "" {
					bad(fmt.Sprintf("%s: 인터페이스 계약 불일치: %s.%s", o.Name, name, want.Name))
				}
			}
		}
	}
	return s.modelErrors
}

// Assignable is nominal: embedding and coincidentally equal fields do not
// create a common query scope.
func (s *Schema) Assignable(concrete, target *Object) bool {
	if concrete == nil || target == nil {
		return false
	}
	seen := map[string]bool{}
	for o := concrete; o != nil && !seen[o.Name]; o = s.Get(o.Extends) {
		if o == target || target.Interface && slices.Contains(o.Implements, target.Name) {
			return true
		}
		seen[o.Name] = true
	}
	return false
}

func (s *Schema) CommonTypes() []*Object {
	var out []*Object
	for _, o := range s.Objects {
		if o != nil && (o.Abstract || o.Interface) {
			out = append(out, o)
		}
	}
	return out
}

// Source groups support exact source paths and short file names. Equal short
// names deliberately return all matching files; exact paths disambiguate them.
func sourceGroups(rows []*Node) map[string][]*Node {
	out := map[string][]*Node{}
	for _, row := range rows {
		path := filepath.ToSlash(row.Source.File)
		out[path] = append(out[path], row)
		if name := filepath.Base(path); name != path {
			out[name] = append(out[name], row)
		}
	}
	return out
}
