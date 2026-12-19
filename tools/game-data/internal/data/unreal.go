package data

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const UnrealProtocolVersion = 1
const UnrealGeneratorVersion = "0.3.0"

// UnrealOutput describes owned outputs, independently of C#/Unity and engine objects.
type UnrealOutput struct {
	Code   string                        `yaml:"code"`
	Data   string                        `yaml:"data"`
	Module string                        `yaml:"module"`
	Enums  map[string]string             `yaml:"enums"`
	Assets map[string]UnrealAssetBinding `yaml:"assets"`
}

var unrealIdentifier = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*$`)

func configureUnreal(c *Config, root string) error {
	u := c.Output.Unreal
	if u == nil {
		if c.Host.Kind == "unreal-editor" || c.Host.Engine != "" || c.Host.Plugin != "" {
			return fmt.Errorf("Unreal 호스트 설정은 output.unreal과 함께 지정합니다")
		}
		return nil
	}
	if u.Code == "" || u.Data == "" || !validUnrealIdentifier(u.Module) {
		return fmt.Errorf("output.unreal은 code, data 및 유효한 module 이름이 필요합니다")
	}
	if c.Host.Kind != "unreal-editor" || c.Host.Project == "" || c.Host.Plugin == "" {
		return fmt.Errorf("Unreal 대상은 host.kind=unreal-editor, project(.uproject), plugin 경로가 필요합니다")
	}
	if filepath.Ext(c.Host.Project) != ".uproject" {
		return fmt.Errorf("host.project는 .uproject 파일이어야 합니다")
	}
	u.Code, u.Data = resolve(root, u.Code), resolve(root, u.Data)
	if filepath.Base(u.Code) != u.Module {
		return fmt.Errorf("output.unreal.code 디렉터리 이름은 module과 같아야 합니다")
	}
	c.Host.Engine = resolve(root, c.Host.Engine)
	if c.Host.Engine == "" {
		c.Host.Engine = os.Getenv("GAME_DATA_UNREAL_ENGINE")
	}
	c.Host.Plugin = resolve(root, c.Host.Plugin)
	for full, name := range u.Enums {
		if full == "" || !validUnrealIdentifier(name) || !strings.HasPrefix(name, "E") {
			return fmt.Errorf("output.unreal.enums: %q에는 E로 시작하는 Unreal enum 이름이 필요합니다", full)
		}
	}
	return normalizeUnrealAssets(u)
}

// Numbers are strings on the wire: Unreal's JSON number representation is double.
// Canonical retains the common mapper's exact key spelling, including enum values.
type UnrealValue struct {
	Kind      string
	Text      string `json:",omitempty"`
	Canonical string
	Source    *Source            `json:",omitempty"`
	Fields    []UnrealFieldValue `json:",omitempty"`
	Values    []UnrealValue      `json:",omitempty"`
}
type UnrealFieldValue struct {
	Name      string
	NameToken string `json:",omitempty"`
	Value     UnrealValue
}
type UnrealRecord struct {
	Type     string
	RowName  string
	KeyToken string
	Source   *Source
	Value    UnrealValue
}
type UnrealEnumBinding struct {
	CLRName, UnrealName, Underlying string
	Members                         map[string]string
}
type UnrealPackage struct {
	ProtocolVersion    int
	GeneratorVersion   string
	SchemaFingerprint  string
	ContentFingerprint string
	Module             string
	Catalog            string
	Schema             *Schema
	Assets             []UnrealAssetField `json:",omitempty"`
	Enums              []UnrealEnumBinding
	Sources            []string
	NativeSources      []UnrealNativeSourceStamp `json:",omitempty"`
	Records            []UnrealRecord
}

func unrealHash(b []byte) string        { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }
func unrealRowName(token string) string { return "gd_" + unrealHash([]byte(token)) }
func unrealValue(n *Node) UnrealValue {
	v := UnrealValue{Kind: "null", Canonical: n.Canonical()}
	if n != nil {
		v.Source = n.Source
	}
	if n.Null() {
		return v
	}
	if n.Object() != nil {
		v.Kind = "object"
		for _, k := range n.Keys() {
			nameToken, _ := json.Marshal(k)
			v.Fields = append(v.Fields, UnrealFieldValue{Name: k, NameToken: string(nameToken), Value: unrealValue(n.Object()[k])})
		}
	} else if n.List() != nil {
		v.Kind = "list"
		for _, child := range n.List() {
			v.Values = append(v.Values, unrealValue(child))
		}
	} else {
		switch x := n.Value.(type) {
		case string:
			v.Kind = "string"
			v.Text = x
		case bool:
			v.Kind = "bool"
			v.Text = fmt.Sprint(x)
		case enumValue:
			v.Kind = "enum"
			v.Text = x.Name
		default:
			v.Kind = "number"
			v.Text = n.Canonical()
		}
	}
	return v
}
func UnrealTransfer(d *Mapped, cfg Output) (*UnrealPackage, error) {
	if !d.IsValid {
		return nil, fmt.Errorf("Unreal 출력에는 검증된 공통 모델이 필요합니다")
	}
	if cfg.Unreal == nil {
		return nil, fmt.Errorf("output.unreal이 필요합니다")
	}
	if err := validateUnrealNames(d.Schema, cfg); err != nil {
		return nil, err
	}
	assets, err := unrealAssetFields(d.Schema, cfg)
	if err != nil {
		return nil, err
	}
	for _, scope := range d.Schema.Collections() {
		for _, row := range d.Rows[scope.Name] {
			for _, field := range scope.Key {
				node := row.At(field)
				if missing(node) {
					diagnostic := diag("UNREAL_INVALID_VALUE", "키는 null/빈 문자열/공백일 수 없습니다", "data", row.Source)
					if node != nil {
						diagnostic.Source = node.Source
					}
					diagnostic.Entity, diagnostic.Key, diagnostic.FieldPath = scope.Name, key(row, scope.Key), field
					return nil, &DataError{diagnostic}
				}
			}
		}
	}
	// Do not fingerprint machine-specific schema-host assembly locations.
	schema := *d.Schema
	schema.RuntimeAssembly = ""
	schema.ProtocolVersion = 0
	p := &UnrealPackage{ProtocolVersion: UnrealProtocolVersion, GeneratorVersion: UnrealGeneratorVersion, Module: cfg.Unreal.Module, Catalog: cfg.Catalog, Schema: &schema, Sources: append([]string{}, d.Sources...), Records: []UnrealRecord{}, Enums: []UnrealEnumBinding{}, Assets: assets}
	enums := map[string]*Enum{}
	for _, o := range d.Schema.Objects {
		for _, f := range o.Fields {
			visitType(f.Type, func(t *Type) {
				if t.Enum != nil {
					enums[t.Enum.Name] = t.Enum
				}
			})
		}
	}
	for _, full := range sortedKeys(enums) {
		en := enums[full]
		p.Enums = append(p.Enums, UnrealEnumBinding{full, unrealEnumName(full, cfg), en.Underlying, en.Members})
	}
	fingerprint, err := json.Marshal(struct {
		Protocol        int
		Module, Catalog string
		Schema          *Schema
		Enums           []UnrealEnumBinding
		Assets          []UnrealAssetField `json:",omitempty"`
	}{p.ProtocolVersion, p.Module, p.Catalog, p.Schema, p.Enums, p.Assets})
	if err != nil {
		return nil, err
	}
	p.SchemaFingerprint = unrealHash(fingerprint)
	for _, o := range d.Schema.Entities() {
		seen := map[string]string{}
		for _, row := range d.Rows[o.Name] {
			token := key(row, o.Key)
			name := unrealRowName(token)
			if old, ok := seen[name]; ok && old != token {
				return nil, failure("UNREAL_KEY_CONFLICT", "RowName 해시 충돌", "output", row.Source)
			}
			seen[name] = token
			p.Records = append(p.Records, UnrealRecord{o.Name, name, token, row.Source, unrealValue(row)})
		}
	}
	content, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	p.ContentFingerprint = unrealHash(content)
	return p, nil
}
func unrealEnumName(full string, cfg Output) string {
	if name := cfg.Unreal.Enums[full]; name != "" {
		return name
	}
	return "E" + pascal(lastSegment(full))
}
func validateUnrealNames(s *Schema, cfg Output) (result error) {
	entity, field := "", ""
	defer func() {
		if e, ok := result.(*DataError); ok {
			if e.Diagnostic.Entity == "" {
				e.Diagnostic.Entity = entity
			}
			if e.Diagnostic.FieldPath == "" {
				e.Diagnostic.FieldPath = field
			}
		}
	}()
	names := map[string]string{"fvector": "Unreal Core", "fvector2d": "Unreal Core", "frotator": "Unreal Core", "fquat": "Unreal Core", "ftransform": "Unreal Core", "fcolor": "Unreal Core", "flinearcolor": "Unreal Core", "fname": "Unreal Core", "fstring": "Unreal Core", "ftext": "Unreal Core", "fguid": "Unreal Core", "fdatetime": "Unreal Core", "ftimespan": "Unreal Core", "fbox": "Unreal Core", "fplane": "Unreal Core", "fmatrix": "Unreal Core", "ftablerowbase": "Unreal Engine", "fmaterial": "Unreal Engine", "fgamedatadecimal": "GameDataRuntime", "fgamedatauint64": "GameDataRuntime", "fgamedataassetreference": "GameDataRuntime"}
	claim := func(name, owner string) error {
		lower := strings.ToLower(name)
		if !validUnrealIdentifier(name) {
			return failure("UNREAL_NAME_CONFLICT", "유효하지 않거나 예약된 C++ 이름: "+name, "output", nil)
		}
		if old, ok := names[lower]; ok {
			return failure("UNREAL_NAME_CONFLICT", fmt.Sprintf("%s: %s / %s", name, old, owner), "output", nil)
		}
		names[lower] = owner
		return nil
	}
	if err := claim("F"+cfg.Catalog, "catalog"); err != nil {
		return err
	}
	catalogMethods := map[string]bool{"sourcefiles": true, "snapshotid": true}
	for _, o := range s.Collections() {
		entity, field = o.Name, ""
		for _, method := range []string{pascal(o.Collection), "Find" + pascal(o.Collection) + "FromSource"} {
			lower := strings.ToLower(method)
			if catalogMethods[lower] {
				return failure("UNREAL_NAME_CONFLICT", "Catalog method collision: "+method, "output", nil)
			}
			catalogMethods[lower] = true
		}
	}
	valueObjects := map[string]bool{}
	for _, o := range s.Objects {
		for _, f := range o.Fields {
			if !f.IgnoreOutput {
				visitType(f.Type, func(t *Type) {
					if t.Shape == "Object" {
						valueObjects[t.Value] = true
					}
				})
			}
		}
	}
	enums := map[string]bool{}
	for _, o := range s.Objects {
		entity, field = o.Name, ""
		generatedNames := []string{"F" + o.OutputType, "F" + o.OutputType + "View"}
		if unrealRecord(o) {
			generatedNames = append(generatedNames, "F"+o.OutputType+"Ref", "F"+o.OutputType+"Range", "F"+o.OutputType+"Handle")
		}
		if valueObjects[o.Name] {
			generatedNames = append(generatedNames, "F"+o.OutputType+"ValueHandle")
		}
		if o.Collection != "" {
			generatedNames = append(generatedNames, "F"+o.OutputType+"Table")
			if len(o.Key) > 1 {
				generatedNames = append(generatedNames, "F"+o.OutputType+"Key")
			}
		}
		for _, name := range generatedNames {
			if err := claim(name, "type "+o.Name); err != nil {
				return err
			}
		}
		fields := map[string]bool{"staticstruct": true, "generated_body": true, "gamedatakeytoken": true, "gamedatasource": true, "gamedataorder": true, "gamedataowner": true, "cellstorage": true, "gamedatarecordindex": true, "issamerecord": true, "as": true, "sourcefile": true}
		if unrealRecord(o) {
			for _, concrete := range s.Entities() {
				if s.Assignable(concrete, o) {
					fields[strings.ToLower("As"+concrete.OutputType)] = true
				}
			}
		}
		for _, f := range o.Fields {
			field = f.Name
			n := strings.ToLower(f.Property)
			if !validUnrealIdentifier(f.Property) || fields[n] {
				return &DataError{Diagnostic{Code: "UNREAL_NAME_CONFLICT", Severity: "error", Stage: "output", Entity: o.Name, FieldPath: f.Name, Message: "필드 이름 충돌: " + f.Property}}
			}
			fields[n] = true
			var typeErr error
			visitType(f.Type, func(t *Type) {
				if t.Enum == nil || enums[t.Enum.Name] || typeErr != nil {
					return
				}
				enums[t.Enum.Name] = true
				typeErr = claim(unrealEnumName(t.Enum.Name, cfg), "enum "+t.Enum.Name)
				if typeErr == nil {
					typeErr = claim("F"+strings.TrimPrefix(unrealEnumName(t.Enum.Name, cfg), "E")+"Value", "enum storage "+t.Enum.Name)
				}
				if typeErr == nil {
					if unrealBPNarrow(t.Enum) {
						typeErr = claim(unrealEnumName(t.Enum.Name, cfg)+"Blueprint", "Blueprint enum "+t.Enum.Name)
					} else {
						typeErr = claim("F"+strings.TrimPrefix(unrealEnumName(t.Enum.Name, cfg), "E")+"BlueprintValue", "Blueprint enum value "+t.Enum.Name)
					}
				}
				members := map[string]bool{}
				for m := range t.Enum.Members {
					low := strings.ToLower(m)
					if !validUnrealIdentifier(m) || members[low] {
						typeErr = failure("UNREAL_NAME_CONFLICT", "enum 멤버 이름 충돌: "+m, "output", nil)
					}
					members[low] = true
				}
			})
			if typeErr != nil {
				return typeErr
			}
		}
		for _, f := range o.Fields {
			field = f.Name
			binding, err := unrealAssetForField(s, cfg, o, f)
			if err != nil {
				return err
			}
			if binding != nil {
				name := strings.ToLower(f.Property + "Key")
				if fields[name] {
					return failure("UNREAL_NAME_CONFLICT", o.Name+" asset key getter collision: "+f.Property+"Key", "output", nil)
				}
				fields[name] = true
			}
		}
		for _, f := range o.Fields {
			field = f.Name
			if f.Type.Enum != nil && !f.Type.Nullable {
				name := strings.ToLower(f.Property + "MemberName")
				if fields[name] {
					return failure("UNREAL_NAME_CONFLICT", o.Name+" enum member getter collision: "+f.Property+"MemberName", "output", nil)
				}
				fields[name] = true
			}
		}
		keyGroups := [][]string{o.Key}
		for _, index := range o.Indexes {
			keyGroups = append(keyGroups, index.Fields)
		}
		for _, paths := range keyGroups {
			if len(paths) > 1 {
				seen := map[string]bool{}
				for _, name := range unrealKeyFields(s, o, paths) {
					lower := strings.ToLower(name)
					if seen[lower] {
						return failure("UNREAL_NAME_CONFLICT", o.Name+" composite key member collision: "+name, "output", nil)
					}
					seen[lower] = true
				}
			}
		}
		indexes := map[string]bool{}
		for _, index := range o.Indexes {
			field = "indexes." + index.Name
			name := strings.ToLower(pascal(index.Name))
			if indexes[name] {
				return failure("UNREAL_NAME_CONFLICT", o.Name+" index method collision: "+index.Name, "output", nil)
			}
			indexes[name] = true
			if len(index.Fields) > 1 {
				if err := claim("F"+o.OutputType+pascal(index.Name)+"Key", "index key "+o.Name+"."+index.Name); err != nil {
					return err
				}
			}
		}
		for _, r := range o.Relations {
			field = "relations." + r.Property
			n := strings.ToLower(r.Property)
			if fields[n] || !validUnrealIdentifier(r.Property) {
				return failure("UNREAL_NAME_CONFLICT", o.Name+" 관계 이름 충돌: "+r.Property, "output", nil)
			}
			fields[n] = true
		}
	}
	return nil
}

func validUnrealIdentifier(name string) bool {
	if !unrealIdentifier.MatchString(name) || unrealReserved[name] || strings.Contains(name, "__") {
		return false
	}
	if len(name) > 1 && name[0] == '_' && name[1] >= 'A' && name[1] <= 'Z' {
		return false
	}
	// Function-like engine macros also collide with generated getter declarations.
	switch name {
	case "TEXT", "GENERATED_BODY", "UPROPERTY", "UFUNCTION", "USTRUCT", "UCLASS", "UENUM", "check", "checkf", "ensure", "ensureAlways", "verify", "UE_LOG":
		return false
	}
	return true
}

var unrealReserved = func() map[string]bool {
	m := map[string]bool{}
	for _, s := range strings.Fields("alignas alignof and and_eq asm auto bitand bitor bool break case catch char char8_t char16_t char32_t class compl concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept not not_eq nullptr operator or or_eq private protected public register reinterpret_cast requires return short signed sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while xor xor_eq generated_body staticstruct") {
		m[s] = true
	}
	return m
}()

// ValidateUnrealPackage verifies the immutable output of the common validator.
// It is not an alternative authoring format: edits must go through source inputs.
func ValidateUnrealPackage(path string) (Report, error) {
	bytes, err := os.ReadFile(path)
	if err != nil {
		return Report{}, err
	}
	var packet UnrealPackage
	if err = decodeJSON(bytes, &packet); err != nil {
		return report([]Diagnostic{diag("UNREAL_INVALID_PACKET", err.Error(), "input", source(path))}), nil
	}
	if packet.ProtocolVersion != UnrealProtocolVersion || packet.GeneratorVersion != UnrealGeneratorVersion || packet.Schema == nil {
		return report([]Diagnostic{diag("UNREAL_PROTOCOL_MISMATCH", "전달 패키지 버전이 일치하지 않습니다", "input", source(path))}), nil
	}
	expected := packet.ContentFingerprint
	packet.ContentFingerprint = ""
	canonical, err := json.Marshal(&packet)
	if err != nil {
		return Report{}, err
	}
	if expected == "" || unrealHash(canonical) != expected {
		return report([]Diagnostic{diag("UNREAL_CONTENT_MISMATCH", "전달 패키지가 변경되었습니다. 원본에서 다시 생성하세요", "input", source(path))}), nil
	}
	fingerprint, err := json.Marshal(struct {
		Protocol        int
		Module, Catalog string
		Schema          *Schema
		Enums           []UnrealEnumBinding
		Assets          []UnrealAssetField `json:",omitempty"`
	}{packet.ProtocolVersion, packet.Module, packet.Catalog, packet.Schema, packet.Enums, packet.Assets})
	if err != nil {
		return Report{}, err
	}
	if unrealHash(fingerprint) != packet.SchemaFingerprint {
		return report([]Diagnostic{diag("UNREAL_SCHEMA_MISMATCH", "전달 패키지 스키마 지문이 일치하지 않습니다", "input", source(path))}), nil
	}
	return report(nil), nil
}
