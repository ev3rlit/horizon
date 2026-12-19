package gamedata

import (
	"iter"
	"slices"
)

// List is a read-only ordered list. The zero value is an empty list.
// It is used for relation lists, list fields and index results.
type List[T any] struct{ items []T }

// ListOf is called by generated code. The list owns the given items.
func ListOf[T any](items ...T) List[T] { return List[T]{items: items} }

// Len returns the number of items.
func (l List[T]) Len() int { return len(l.items) }

// At returns the item at i and panics when i is out of range.
func (l List[T]) At(i int) T { return l.items[i] }

// All iterates items in order.
func (l List[T]) All() iter.Seq[T] { return slices.Values(l.items) }

// Indexed iterates index and item pairs in order.
func (l List[T]) Indexed() iter.Seq2[int, T] { return slices.All(l.items) }

// Slice returns a copy that the caller may modify.
func (l List[T]) Slice() []T { return slices.Clone(l.items) }

// Where returns the items matching the predicate.
func (l List[T]) Where(match func(T) bool) List[T] {
	var r []T
	for _, v := range l.items {
		if match(v) {
			r = append(r, v)
		}
	}
	return List[T]{items: r}
}

// First returns the first item matching the predicate.
func (l List[T]) First(match func(T) bool) (T, bool) {
	for _, v := range l.items {
		if match(v) {
			return v, true
		}
	}
	var zero T
	return zero, false
}

// Any reports whether an item matches the predicate.
func (l List[T]) Any(match func(T) bool) bool { _, ok := l.First(match); return ok }

// Count returns the number of items matching the predicate.
func (l List[T]) Count(match func(T) bool) int {
	n := 0
	for _, v := range l.items {
		if match(v) {
			n++
		}
	}
	return n
}

// Entry is one string-keyed map value.
type Entry[V any] struct {
	Key   string
	Value V
}

// Map is a read-only string-keyed map that keeps source order.
// The zero value is an empty map.
type Map[V any] struct {
	keys   []string
	values map[string]V
}

// NewMap is called by generated code. Keys are unique after validation.
func NewMap[V any](entries ...Entry[V]) Map[V] {
	m := Map[V]{keys: make([]string, 0, len(entries)), values: make(map[string]V, len(entries))}
	for _, e := range entries {
		if _, exists := m.values[e.Key]; !exists {
			m.keys = append(m.keys, e.Key)
		}
		m.values[e.Key] = e.Value
	}
	return m
}

// Len returns the number of entries.
func (m Map[V]) Len() int { return len(m.keys) }

// Get returns the value for the key.
func (m Map[V]) Get(key string) (V, bool) { v, ok := m.values[key]; return v, ok }

// Value returns the value for the key or the zero value.
func (m Map[V]) Value(key string) V { return m.values[key] }

// Keys returns the keys in source order.
func (m Map[V]) Keys() List[string] { return List[string]{items: m.keys} }

// All iterates entries in source order.
func (m Map[V]) All() iter.Seq2[string, V] {
	return func(yield func(string, V) bool) {
		for _, k := range m.keys {
			if !yield(k, m.values[k]) {
				return
			}
		}
	}
}

// Optional is a nullable scalar value. The zero value is absent.
type Optional[T any] struct {
	value T
	ok    bool
}

// Some returns a present optional value.
func Some[T any](v T) Optional[T] { return Optional[T]{value: v, ok: true} }

// Get returns the value and whether it is present.
func (o Optional[T]) Get() (T, bool) { return o.value, o.ok }

// IsSet reports whether the value is present.
func (o Optional[T]) IsSet() bool { return o.ok }

// Or returns the value or the fallback when absent.
func (o Optional[T]) Or(fallback T) T {
	if o.ok {
		return o.value
	}
	return fallback
}
