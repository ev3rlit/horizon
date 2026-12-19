package data

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
)

var identifierPattern = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
var keywords = strings.Fields("class namespace public private internal protected void string int bool float double decimal object new return base this event operator params ref out in is as null true false enum struct static readonly get set default var using for foreach while if else switch case break continue throw try catch finally do lock checked unchecked fixed unsafe volatile sealed abstract virtual override interface delegate const long byte short uint ulong ushort sbyte char sizeof typeof")

func identifier(s string) bool {
	return identifierPattern.MatchString(s) && !slices.Contains(keywords, s)
}
func qualified(s string) bool {
	for _, p := range strings.Split(s, ".") {
		if !identifier(p) {
			return false
		}
	}
	return true
}
func unique(o *Object, fields []string) bool {
	if slices.Equal(o.Key, fields) {
		return true
	}
	for _, idx := range o.Indexes {
		if idx != nil && idx.Unique && slices.Equal(idx.Fields, fields) {
			return true
		}
	}
	return false
}
func sameType(a, b *Type) bool {
	return a != nil && b != nil && a.Shape == b.Shape && a.Scalar == b.Scalar && a.Value == b.Value
}

func ValidateSchema(s *Schema) Report {
	ds := append([]Diagnostic{}, s.resolveModels()...)
	if len(ds) != 0 {
		return report(ds)
	}
	bad := func(msg string) { ds = append(ds, diag("SCHEMA_INVALID", msg, "schema", nil)) }
	if len(s.Entities()) == 0 {
		bad("엔티티가 없습니다.")
	}
	if s.Version < 1 {
		bad("버전은 양수여야 합니다.")
	}
	names, collections, outputs := map[string]bool{}, map[string]bool{}, map[string]bool{}
	enumDefinitions := map[string]string{}
	var checkType func(*Type, map[string]bool)
	checkType = func(t *Type, anc map[string]bool) {
		if t == nil {
			bad("타입 정의 없음")
			return
		}
		switch t.Shape {
		case "Scalar":
			if t.Enum != nil {
				en := t.Enum
				if en.Name != t.Scalar {
					bad("enum 이름과 scalar 타입 불일치: " + en.Name)
				}
				signature, _ := json.Marshal(struct {
					Underlying, Assembly string
					Members              map[string]string
				}{en.Underlying, en.Assembly, en.Members})
				if old, exists := enumDefinitions[en.Name]; exists && old != string(signature) {
					bad("서로 다른 enum 정의: " + en.Name)
				} else {
					enumDefinitions[en.Name] = string(signature)
				}
				if !en.Visible || !qualified(strings.ReplaceAll(en.Name, "+", ".")) || len(en.Members) == 0 {
					bad("enum은 공개 타입과 멤버가 필요합니다: " + en.Name)
				}
				under := &Type{Shape: "Scalar", Scalar: en.Underlying}
				if !under.Numeric() || slices.Contains([]string{"System.Single", "System.Double", "System.Decimal"}, under.Scalar) {
					bad("잘못된 enum 기반 타입")
				}
				for name, value := range en.Members {
					if !identifier(name) {
						bad("잘못된 enum 멤버: " + name)
					}
					if _, e := convertScalar(under, &Node{Value: value, TextCell: true}); e != nil {
						bad("enum 값: " + e.Error())
					}
				}
			} else if scalarNames[t.Scalar] == "" {
				bad("지원하지 않는 스칼라: " + t.Scalar)
			}
		case "List", "Map":
			checkType(t.Element, anc)
		case "Object":
			o := s.Get(t.Value)
			if o == nil {
				bad("Embedded 타입 없음: " + t.Value)
				return
			}
			if o.Abstract || o.Interface {
				bad("컴포지션에는 구체 타입이 필요합니다: " + o.Name)
				return
			}
			if anc[o.Name] {
				bad("Embedded 순환: " + o.Name)
				return
			}
			anc[o.Name] = true
			for _, f := range o.Fields {
				if f != nil {
					checkType(f.Type, anc)
				}
			}
			delete(anc, o.Name)
		default:
			bad("지원하지 않는 타입 형태: " + t.Shape)
		}
	}
	var checkCondition func(*Object, *Condition)
	checkCondition = func(o *Object, c *Condition) {
		if c == nil {
			bad("조건 정의 없음")
			return
		}
		switch c.Kind {
		case "equal", "exists":
			if s.Resolve(o, c.Field) == nil {
				bad("조건 필드 없음: " + c.Field)
			}
		case "all", "any":
			if len(c.Children) == 0 {
				bad("조건 자식이 필요합니다")
			}
		case "not":
			if len(c.Children) != 1 {
				bad("not 조건은 자식 하나가 필요합니다")
			}
		default:
			bad("알 수 없는 조건: " + c.Kind)
		}
		for _, child := range c.Children {
			checkCondition(o, child)
		}
	}
	var checkRules func(*Object, *Type, []*Rule, string)
	var checkDefinition func(*Object, *Validation)
	checkDefinition = func(o *Object, d *Validation) {
		if d == nil {
			bad("빈 검증 정의")
			return
		}
		switch d.Kind {
		case "object":
		case "field":
			t := s.Resolve(o, d.Field)
			if t == nil {
				bad("규칙 필드 없음: " + d.Field)
			} else {
				checkRules(o, t, d.Rules, d.Field)
			}
		case "when":
			checkCondition(o, d.Condition)
			if len(d.Children) != 1 {
				bad("when은 then 자식 하나가 필요합니다")
			}
		default:
			bad("알 수 없는 검증 정의: " + d.Kind)
		}
		for _, c := range d.Children {
			checkDefinition(o, c)
		}
		if d.Otherwise != nil {
			checkDefinition(o, d.Otherwise)
		}
	}
	checkRules = func(o *Object, t *Type, rules []*Rule, field string) {
		if t == nil {
			return
		}
		for _, r := range rules {
			if r == nil {
				bad("빈 규칙")
				continue
			}
			switch r.Kind {
			case "Required", "Null", "Equal":
			case "Min", "Max", "GreaterThan":
				if !t.Numeric() {
					bad(field + ": 숫자 규칙 타입 불일치")
				}
				if _, ok := number(r.Value); !ok {
					bad("숫자 규칙 인수 오류: " + field)
				}
			case "LessThanField", "GreaterThanOrEqualToField", "EqualToField":
				other := s.Resolve(o, r.Field)
				if !sameType(t, other) {
					bad("필드 비교 타입 불일치: " + r.Field)
				}
				if r.Kind != "EqualToField" && !t.Numeric() {
					bad("숫자 비교 타입 불일치")
				}
			case "MinCount", "Distinct":
				if t.Shape != "List" && t.Shape != "Map" && t.Scalar != "System.String" {
					bad("컬렉션 규칙 타입 불일치: " + field)
				}
				if r.Kind == "MinCount" {
					v, ok := number(r.Value)
					if !ok || v < 0 || math.Trunc(v) != v {
						bad("MinCount는 0 이상의 정수여야 합니다")
					}
				}
			case "SumEquals", "UniqueBy", "Each", "AllExceptLast", "Last":
				if t.Shape != "List" || t.Element == nil || t.Element.Shape != "Object" {
					bad("객체 목록 규칙 타입 불일치: " + field)
					continue
				}
				obj := s.Get(t.Element.Value)
				if obj == nil {
					continue
				}
				if r.Kind == "UniqueBy" || r.Kind == "SumEquals" {
					f := s.Resolve(obj, r.Field)
					if f == nil || (r.Kind == "SumEquals" && !f.Numeric()) {
						bad("목록 규칙 필드 오류: " + r.Field)
					}
				} else {
					checkDefinition(obj, r.Definition)
				}
				if r.Kind == "SumEquals" {
					if _, ok := number(r.Value); !ok {
						bad("합계 기준은 숫자여야 합니다")
					}
				}
				if r.Tolerance < 0 || math.IsNaN(r.Tolerance) || math.IsInf(r.Tolerance, 0) {
					bad("잘못된 합계 오차")
				}
			case "AllowedKeys", "RequiredKeys", "NonEmptyValues":
				if t.Shape != "Map" {
					bad("사전 규칙 타입 불일치")
				}
				if r.Kind != "NonEmptyValues" {
					if _, ok := stringList(r.Value); !ok {
						bad("사전 키 규칙은 문자열 목록이 필요합니다")
					}
				}
			default:
				bad("알 수 없는 규칙: " + r.Kind)
			}
			if math.IsNaN(r.Offset) || math.IsInf(r.Offset, 0) {
				bad("잘못된 비교 오프셋")
			}
		}
	}
	for _, o := range s.Objects {
		if o == nil {
			bad("빈 객체 정의")
			continue
		}
		if names[o.Name] {
			bad("중복 객체: " + o.Name)
		}
		names[o.Name] = true
		if !identifier(o.Name) || !qualified(o.OutputType) {
			bad("잘못된 타입 이름: " + o.Name)
		}
		if outputs[o.OutputType] {
			bad("중복 출력 타입: " + o.OutputType)
		}
		outputs[o.OutputType] = true
		if o.Collection != "" {
			if !identifier(pascal(o.Collection)) {
				bad("잘못된 컬렉션: " + o.Collection)
			}
			if collections[o.Collection] {
				bad("중복 컬렉션: " + o.Collection)
			}
			collections[o.Collection] = true
			if len(o.Key) == 0 {
				bad(o.Name + ": 키가 필요합니다")
			}
		}
		keys := map[string]bool{}
		for _, k := range o.Key {
			t := s.Resolve(o, k)
			if keys[k] || t == nil || t.Shape != "Scalar" || t.Nullable {
				bad("잘못된 키 필드: " + k)
			}
			keys[k] = true
		}
		properties, fields, projected := map[string]bool{}, map[string]bool{}, map[string]bool{}
		simple := o.OutputType[strings.LastIndex(o.OutputType, ".")+1:]
		prop := func(p string) {
			if !identifier(p) || properties[p] || p == simple {
				bad(o.Name + ": 잘못되거나 중복된 프로퍼티: " + p)
			}
			properties[p] = true
		}
		assetProp := func(p string) {
			if p == "EntityId" || projected[p] {
				bad(o.Name + ": ScriptableObject 프로퍼티 충돌: " + p)
			}
			projected[p] = true
		}
		for _, f := range o.Fields {
			if f == nil {
				bad("빈 필드")
				continue
			}
			prop(f.Property)
			if f.Name == "" || strings.Contains(f.Name, ".") || fields[f.Name] {
				bad("잘못되거나 중복된 필드: " + f.Name)
			}
			fields[f.Name] = true
			checkType(f.Type, map[string]bool{o.Name: true})
			t := f.Type
			if t == nil {
				continue
			}
			if f.Required && t.Nullable {
				bad(o.Name + "." + f.Name + ": Required와 Optional 충돌")
			}
			if f.Converter != "" && (f.Converter != "duration-seconds" || !t.Numeric()) {
				bad("변환기/타입 불일치: " + f.Name)
			}
			if f.Projection != "" {
				value := s.Get(t.Value)
				if f.Projection != "unity-assets" || o.Collection == "" || t.Shape != "Object" || value == nil {
					bad("잘못된 Unity Projection: " + f.Name)
				} else {
					if len(value.Relations) > 0 {
						bad("Projection 관계는 지원하지 않습니다")
					}
					for _, v := range value.Fields {
						if v == nil || v.Type == nil || v.Type.Scalar != "System.String" || v.Type.Shape != "Scalar" || (v.AssetType == "" && v.AddressTarget == "") {
							bad("Projection은 에셋 키 문자열 객체여야 합니다")
						} else {
							assetProp(v.Property)
						}
					}
				}
			}
			if f.AssetType != "" && !slices.Contains([]string{"UnityEngine.Sprite", "UnityEngine.GameObject", "UnityEngine.AnimationClip", "UnityEngine.AudioClip", "UnityEngine.Material"}, f.AssetType) {
				bad("지원하지 않는 Unity 에셋 타입: " + f.AssetType)
			}
			if f.AssetType != "" || f.AddressTarget != "" {
				if t.Shape != "Scalar" || t.Scalar != "System.String" {
					bad("에셋 키는 문자열이어야 합니다")
				}
				assetProp(f.Property)
			}
			if f.AddressTarget != "" {
				target := o.Field(f.AddressTarget)
				if target == nil || target.AssetType != "UnityEngine.GameObject" {
					bad("Address 대상은 Prefab 필드여야 합니다")
				}
			}
			checkRules(o, t, f.Rules, f.Name)
		}
		indexes := map[string]bool{}
		for _, idx := range o.Indexes {
			if idx == nil {
				bad("빈 인덱스")
				continue
			}
			if !identifier(pascal(idx.Name)) || len(idx.Fields) == 0 || indexes[idx.Name] || (idx.Each && (len(idx.Fields) != 1 || idx.Unique)) {
				bad("잘못된 인덱스: " + idx.Name)
			}
			indexes[idx.Name] = true
			for _, f := range idx.Fields {
				t := s.Resolve(o, f)
				if t == nil || (!idx.Each && t.Shape != "Scalar") || (idx.Each && (t.Shape != "List" || t.Element == nil || t.Element.Shape != "Scalar")) {
					bad("인덱스 필드 타입 오류: " + f)
				}
			}
		}
		for _, r := range o.Relations {
			if r == nil {
				bad("빈 관계")
				continue
			}
			prop(r.Property)
			target := s.Get(r.Target)
			if target == nil || target.Collection == "" {
				bad("대상 엔티티 없음: " + r.Target)
				continue
			}
			if !slices.Contains([]string{"ManyToOne", "OneToMany", "ManyToMany"}, r.Kind) {
				bad("알 수 없는 관계: " + r.Kind)
				continue
			}
			if r.MappedBy != "" {
				var owner *Relation
				for _, v := range target.Relations {
					if v != nil && v.Property == r.MappedBy {
						owner = v
					}
				}
				if owner == nil || !s.Assignable(o, s.Get(owner.Target)) || owner.MappedBy != "" || !(r.Kind == "OneToMany" && owner.Kind == "ManyToOne" || r.Kind == "ManyToMany" && owner.Kind == "ManyToMany") {
					bad("MappedBy 관계 불일치: " + r.Property)
				}
				if r.OrderBy != "" {
					t := s.Resolve(target, r.OrderBy)
					if t == nil || t.Shape != "Scalar" {
						bad("정렬 필드 없음: " + r.OrderBy)
					}
				}
				continue
			}
			if r.Kind == "OneToMany" {
				bad("OneToMany는 MappedBy가 필요합니다")
				continue
			}
			if len(r.TargetKeys) == 0 || !unique(target, r.TargetKeys) {
				bad("TargetKey는 기본 키 또는 유일한 키여야 합니다: " + r.Property)
			}
			if r.Kind == "ManyToOne" && len(r.ForeignKeys) != len(r.TargetKeys) || r.Kind == "ManyToMany" && len(r.ForeignKeys) != 1 {
				bad("외래키 구성 요소 수 불일치: " + r.Property)
				continue
			}
			for i, k := range r.TargetKeys {
				kt := s.Resolve(target, k)
				if kt == nil || kt.Shape != "Scalar" {
					bad("TargetKey 필드 없음: " + k)
					continue
				}
				var ft *Type
				if r.Kind == "ManyToMany" {
					ft = s.Resolve(o, r.ForeignKeys[0])
					if ft == nil || ft.Shape != "List" || ft.Element == nil {
						bad("ManyToMany 입력은 목록이어야 합니다")
						continue
					}
					ft = ft.Element
					if len(r.TargetKeys) > 1 {
						if ft.Shape == "Object" {
							ft = s.Resolve(s.Get(ft.Value), k)
						} else {
							ft = nil
						}
					}
				} else {
					ft = s.Resolve(o, r.ForeignKeys[i])
				}
				if !sameType(ft, kt) {
					bad(fmt.Sprintf("%s.%s: 외래키 타입 불일치", o.Name, r.Property))
				}
			}
		}
		for _, d := range o.Validation {
			checkDefinition(o, d)
		}
	}
	return report(ds)
}
