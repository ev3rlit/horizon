package data

import (
	"math"
	"slices"
	"strings"
	"unicode/utf16"
)

func condition(root *Node, c *Condition) bool {
	switch c.Kind {
	case "all":
		for _, v := range c.Children {
			if !condition(root, v) {
				return false
			}
		}
		return true
	case "any":
		for _, v := range c.Children {
			if condition(root, v) {
				return true
			}
		}
		return false
	case "not":
		return !condition(root, c.Children[0])
	case "exists":
		return !missing(root.At(c.Field))
	default:
		return equal(nodeValue(root.At(c.Field)), c.Value)
	}
}
func (d *Mapped) definition(root *Node, v *Validation, entity, k string) {
	if v.Kind == "when" {
		if condition(root, v.Condition) {
			d.definition(root, v.Children[0], entity, k)
		} else if v.Otherwise != nil {
			d.definition(root, v.Otherwise, entity, k)
		}
		return
	}
	if v.Kind == "field" {
		d.rules(root, root.At(v.Field), v.Rules, entity, k, v.Field)
	}
	for _, c := range v.Children {
		d.definition(root, c, entity, k)
	}
}
func (d *Mapped) rules(root, n *Node, rules []*Rule, entity, k, path string) {
	for _, r := range rules {
		if r.Kind != "Required" && r.Kind != "Null" && n.Null() {
			continue
		}
		valid := true
		value := nodeValue(n)
		list := n.List()
		a, aOK := number(value)
		b, bOK := number(r.Value)
		other := root.At(r.Field)
		switch r.Kind {
		case "Required":
			valid = !missing(n)
		case "Null":
			valid = n.Null()
		case "Min":
			valid = aOK && bOK && a >= b
		case "Max":
			valid = aOK && bOK && a <= b
		case "GreaterThan":
			valid = aOK && bOK && a > b
		case "Equal":
			valid = equal(value, r.Value)
		case "LessThanField":
			v, ok := number(nodeValue(other))
			valid = aOK && ok && a < v
		case "GreaterThanOrEqualToField":
			v, ok := number(nodeValue(other))
			valid = aOK && ok && a >= v
		case "EqualToField":
			if r.Offset == 0 {
				valid = equal(value, nodeValue(other))
			} else {
				v, ok := number(nodeValue(other))
				valid = aOK && ok && a == v+r.Offset
			}
		case "MinCount":
			count := len(list)
			if m := n.Object(); m != nil {
				count = len(m)
			}
			if s, ok := value.(string); ok {
				count = len(utf16.Encode([]rune(s)))
			}
			valid = bOK && float64(count) >= b
		case "Distinct", "UniqueBy":
			valid = list != nil
			seen := map[string]bool{}
			for _, v := range list {
				if r.Kind == "UniqueBy" {
					v = v.At(r.Field)
				}
				c := v.Canonical()
				if seen[c] {
					valid = false
				}
				seen[c] = true
			}
		case "SumEquals":
			sum := 0.0
			valid = list != nil && bOK
			for _, v := range list {
				x, ok := number(nodeValue(v.At(r.Field)))
				valid = valid && ok
				sum += x
			}
			valid = valid && math.Abs(sum-b) <= r.Tolerance
		case "Each", "AllExceptLast", "Last":
			valid = list != nil
			selected := list
			if len(list) > 0 {
				if r.Kind == "AllExceptLast" {
					selected = list[:len(list)-1]
				} else if r.Kind == "Last" {
					selected = list[len(list)-1:]
				}
			}
			for _, v := range selected {
				d.definition(v, r.Definition, entity, k)
			}
		case "AllowedKeys", "RequiredKeys":
			keys, ok := stringList(r.Value)
			valid = ok && n.Object() != nil
			if r.Kind == "AllowedKeys" {
				for name := range n.Object() {
					valid = valid && slices.Contains(keys, name)
				}
			} else {
				for _, name := range keys {
					_, exists := n.Object()[name]
					valid = valid && exists
				}
			}
		case "NonEmptyValues":
			valid = n.Object() != nil
			for _, v := range n.Object() {
				valid = valid && !missing(v)
			}
		}
		if !valid {
			loc := childSource(root.Source, path)
			if n != nil {
				loc = n.Source
			}
			expected := r.Field
			if expected == "" {
				expected = describe(r.Value)
			}
			d.error("RULE_"+strings.ToUpper(r.Kind), "규칙 위반: "+r.Kind, loc, entity, k, n.Plain(), expected)
		}
	}
}
