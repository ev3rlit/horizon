package data

import (
	"bytes"
	"encoding/json"
)

// Inspect keeps the original CLI inspection representation (including numeric
// RuleKind/RelationKind values). The schema-host wire protocol stays private.
func Inspect(s *Schema) any {
	b, _ := json.Marshal(s.Objects)
	var objects []any
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	_ = d.Decode(&objects)
	ruleKinds := []string{"Required", "Null", "Min", "Max", "GreaterThan", "Equal", "LessThanField", "GreaterThanOrEqualToField", "EqualToField", "MinCount", "Distinct", "UniqueBy", "SumEquals", "Each", "AllExceptLast", "Last", "AllowedKeys", "RequiredKeys", "NonEmptyValues"}
	relations := []string{"ManyToOne", "OneToMany", "ManyToMany"}
	var visit func(any)
	visit = func(v any) {
		switch x := v.(type) {
		case []any:
			for _, v := range x {
				visit(v)
			}
		case map[string]any:
			if kind, ok := x["Kind"].(string); ok {
				for i, k := range ruleKinds {
					if kind == k {
						x["Kind"] = i
					}
				}
				for i, k := range relations {
					if kind == k {
						x["Kind"] = i
					}
				}
			}
			for _, key := range []string{"Collection", "Converter", "Projection", "AssetType", "AddressTarget", "MappedBy", "OrderBy", "Field"} {
				if x[key] == "" {
					x[key] = nil
				}
			}
			if _, ok := x["Shape"]; ok {
				for _, key := range []string{"Scalar", "Value"} {
					if x[key] == "" {
						x[key] = nil
					}
				}
			}
			for _, key := range []string{"Key", "Fields", "Relations", "Indexes", "Validation", "Rules", "Children", "ForeignKeys", "TargetKeys"} {
				if v, exists := x[key]; exists && v == nil {
					x[key] = []any{}
				}
			}
			for key, v := range x {
				if key != "Default" && key != "Value" && key != "Members" {
					visit(v)
				}
			}
		}
	}
	visit(objects)
	return struct {
		Version int
		Objects []any
	}{s.Version, objects}
}
