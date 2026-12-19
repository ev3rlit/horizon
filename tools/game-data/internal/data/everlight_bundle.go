package data

import (
	"fmt"
	"slices"
	"strconv"
)

// The transfer format stores concrete objects once. Interface/abstract views and
// relations refer to row numbers, so loading a cycle never requires a deep copy.
const EverlightFormat = "everlight.game-data/1"

type EverlightBundle struct {
	Format        string                         `json:"format"`
	SchemaVersion int                            `json:"schemaVersion"`
	Rows          []map[string]any               `json:"rows"`
	Collections   map[string]EverlightCollection `json:"collections"`
	Links         []EverlightLink                `json:"links"`
}
type EverlightCollection struct {
	Key     []string         `json:"key"`
	Rows    []int            `json:"rows"`
	Indexes []EverlightIndex `json:"indexes"`
}
type EverlightIndex struct {
	Name   string   `json:"name"`
	Fields []string `json:"fields"`
	Unique bool     `json:"unique,omitempty"`
	Each   bool     `json:"each,omitempty"`
}
type EverlightLink struct {
	From     int      `json:"from"`
	Path     []string `json:"path,omitempty"`
	Property string   `json:"property"`
	Kind     string   `json:"kind"`
	Target   string   `json:"target"`
	To       []int    `json:"to"`
}

type bundleWriter struct {
	data   *Mapped
	bundle *EverlightBundle
	ids    map[*Node]int
}

func ExportEverlight(mapped *Mapped) (*EverlightBundle, error) {
	if !mapped.IsValid {
		return nil, fmt.Errorf("게임 데이터 검증 실패")
	}
	b := &EverlightBundle{EverlightFormat, mapped.Schema.Version, []map[string]any{}, map[string]EverlightCollection{}, []EverlightLink{}}
	writer := bundleWriter{mapped, b, map[*Node]int{}}
	for _, o := range mapped.Schema.Entities() {
		for _, n := range mapped.Rows[o.Name] {
			writer.ids[n] = len(writer.ids)
		}
	}
	for _, o := range mapped.Schema.Collections() {
		if o.Collection == "__proto__" {
			return nil, failure("BUNDLE_RESERVED_KEY", "컬렉션 이름에 __proto__ 키를 사용할 수 없습니다", "bundle", nil)
		}
		c := EverlightCollection{o.Key, []int{}, []EverlightIndex{}}
		for _, idx := range o.Indexes {
			c.Indexes = append(c.Indexes, EverlightIndex{idx.Name, idx.Fields, idx.Unique, idx.Each})
		}
		for _, n := range mapped.Rows[o.Name] {
			id, ok := writer.ids[n]
			if !ok {
				return nil, fmt.Errorf("컬렉션 %s에 매핑되지 않은 행이 있습니다", o.Name)
			}
			c.Rows = append(c.Rows, id)
			if !o.Abstract && !o.Interface {
				record, err := writer.record(o, n, id, nil)
				if err != nil {
					return nil, err
				}
				b.Rows = append(b.Rows, record)
			}
		}
		b.Collections[o.Collection] = c
	}
	return b, nil
}

// Nested value objects can own relations too. Path segments are literal keys
// (or list positions), so a map key containing a dot cannot change its meaning.
func (w *bundleWriter) record(o *Object, n *Node, id int, path []string) (map[string]any, error) {
	row := map[string]any{}
	for _, f := range o.Fields {
		if f.IgnoreOutput {
			continue
		}
		value, err := w.value(f.Type, n.Object()[f.Name], id, append(path, f.Name))
		if err != nil {
			return nil, err
		}
		row[f.Name] = value
	}
	for _, r := range o.Relations {
		link := EverlightLink{id, slices.Clone(path), r.Property, r.Kind, w.data.Schema.Get(r.Target).Collection, []int{}}
		for _, target := range w.data.Links[Link{n, r.Property}] {
			pos, ok := w.ids[target]
			if !ok {
				return nil, fmt.Errorf("관계 %s.%s에 매핑되지 않은 행이 있습니다", o.Name, r.Property)
			}
			link.To = append(link.To, pos)
		}
		w.bundle.Links = append(w.bundle.Links, link)
	}
	return row, nil
}

func (w *bundleWriter) value(t *Type, n *Node, id int, path []string) (any, error) {
	// Object keys discarded by the receiving JSON schema must never silently
	// disappear. Fail before replacing the previous bundle, with the input path.
	if path[len(path)-1] == "__proto__" {
		var src *Source
		if n != nil {
			src = n.Source
		}
		return nil, failure("BUNDLE_RESERVED_KEY", fmt.Sprintf("필드 또는 맵에 __proto__ 키를 사용할 수 없습니다 %v", path), "bundle", src)
	}
	if n.Null() {
		return nil, nil
	}
	switch t.Shape {
	case "Object":
		return w.record(w.data.Schema.Get(t.Value), n, id, path)
	case "List":
		out := make([]any, len(n.List()))
		for i, v := range n.List() {
			item, err := w.value(t.Element, v, id, append(path, strconv.Itoa(i)))
			if err != nil {
				return nil, err
			}
			out[i] = item
		}
		return out, nil
	case "Map":
		out := map[string]any{}
		for _, key := range sortedKeys(n.Object()) {
			value, err := w.value(t.Element, n.Object()[key], id, append(path, key))
			if err != nil {
				return nil, err
			}
			out[key] = value
		}
		return out, nil
	}
	if member, ok := n.Value.(enumValue); ok {
		if member.Name == "" {
			return nil, fmt.Errorf("이름 없는 enum 값: %v", path)
		}
		return member.Name, nil
	}
	// Never round int64 or decimal through a JavaScript number, even for keys.
	switch t.Scalar {
	case "System.Int64", "System.UInt64", "System.Decimal":
		return fmt.Sprint(n.Value), nil
	}
	return n.Value, nil
}
