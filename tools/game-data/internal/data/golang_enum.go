package data

import (
	"fmt"
	"strings"
)

// goEnums collects enums reachable from the output fields of objects and
// assigns exported Go names, claiming type, parser and member identifiers.
func goEnums(objects []*Object, claim func(name, owner string)) (map[string]*Enum, map[string]string, error) {
	enums := map[string]*Enum{}
	for _, o := range objects {
		for _, f := range goFields(o) {
			visitType(f.Type, func(t *Type) {
				if t.Enum != nil {
					enums[t.Enum.Name] = t.Enum
				}
			})
		}
	}
	names := map[string]string{}
	for _, full := range sortedKeys(enums) {
		name, e := goExported(lastSegment(full))
		if e != nil {
			return nil, nil, e
		}
		names[full] = name
		claim(name, "enum "+full)
		claim("Parse"+name, "enum parser "+full)
		for member := range enums[full].Members {
			claim(name+member, "enum member "+full+"."+member)
		}
	}
	return enums, names, nil
}

// goEnumSource emits typed constants, String and Parse functions.
func goEnumSource(enums map[string]*Enum, names map[string]string) string {
	var b strings.Builder
	for _, full := range sortedKeys(enums) {
		en, name := enums[full], names[full]
		under := goScalars[en.Underlying]
		fmt.Fprintf(&b, "// %s is the game-data enum %s.\ntype %s %s\n\nconst (\n", name, full, name, under)
		members := sortedKeys(en.Members)
		for _, m := range members {
			fmt.Fprintf(&b, "%s%s %s = %s\n", name, m, name, en.Members[m])
		}
		b.WriteString(")\n\n")
		fmt.Fprintf(&b, "// String returns the member name, or the number for undeclared values.\nfunc (v %s) String() string {\nswitch v {\n", name)
		values := map[string]bool{}
		for _, m := range members {
			if !values[en.Members[m]] {
				values[en.Members[m]] = true
				fmt.Fprintf(&b, "case %s%s:\nreturn %q\n", name, m, m)
			}
		}
		if strings.HasPrefix(under, "u") {
			b.WriteString("}\nreturn strconv.FormatUint(uint64(v), 10)\n}\n\n")
		} else {
			b.WriteString("}\nreturn strconv.FormatInt(int64(v), 10)\n}\n\n")
		}
		fmt.Fprintf(&b, "// Parse%s returns the member with the name.\nfunc Parse%s(name string) (%s, bool) {\nswitch name {\n", name, name, name)
		for _, m := range members {
			fmt.Fprintf(&b, "case %q:\nreturn %s%s, true\n", m, name, m)
		}
		b.WriteString("}\nreturn 0, false\n}\n\n")
	}
	return b.String()
}
