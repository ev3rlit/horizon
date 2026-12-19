package data

import (
	"fmt"
	"strconv"
	"strings"
)

func unrealText(s string) string { return "TEXT(" + strconv.Quote(s) + ")" }
func unrealStrings(values []string) string {
	out := make([]string, len(values))
	for i, s := range values {
		out[i] = unrealText(s)
	}
	return "{" + strings.Join(out, ", ") + "}"
}
func unrealBool(v bool) string {
	if v {
		return "true"
	}
	return "false"
}
func unrealRecord(o *Object) bool { return o.Collection != "" || o.Abstract || o.Interface }
func unrealPublicType(s *Schema, cfg Output, t *Type) string {
	if t.Nullable {
		copy := *t
		copy.Nullable = false
		return "TOptional<" + unrealPublicType(s, cfg, &copy) + ">"
	}
	switch t.Shape {
	case "Object":
		return "F" + s.Get(t.Value).OutputType + "View"
	case "List":
		return "TGameDataListView<" + unrealPublicType(s, cfg, t.Element) + ">"
	case "Map":
		return "TGameDataMapView<" + unrealPublicType(s, cfg, t.Element) + ">"
	default:
		if t.Enum != nil {
			return unrealEnumName(t.Enum.Name, cfg)
		}
		return unrealScalars[t.Scalar]
	}
}
func unrealGetter(s *Schema, cfg Output, t *Type, cell, owner string) string {
	typ := unrealPublicType(s, cfg, t)
	if t.Nullable {
		copy := *t
		copy.Nullable = false
		return "(" + cell + ".IsNull() ? " + typ + "() : " + typ + "(" + unrealGetter(s, cfg, &copy, cell, owner) + "))"
	}
	switch t.Shape {
	case "Object":
		return typ + "(" + owner + ", " + cell + ")"
	case "List", "Map":
		return typ + "(" + owner + ", " + cell + ", [](TSharedRef<const FGameDataSnapshot> Snapshot, const GameData::Private::FCell& Child) { return " + unrealGetter(s, cfg, t.Element, "Child", "Snapshot") + "; })"
	default:
		if t.Enum != nil {
			return "static_cast<" + typ + ">(" + cell + ".Get<GameData::Private::FEnum>().Bits)"
		}
		switch t.Scalar {
		case "System.String", "System.Char":
			return cell + ".Get<FString>()"
		case "System.Boolean":
			return cell + ".Get<bool>()"
		case "System.Single":
			return cell + ".Get<float>()"
		case "System.Double":
			return cell + ".Get<double>()"
		case "System.Decimal":
			return cell + ".Get<FGameDataDecimal>()"
		default:
			base := "int64"
			if strings.HasPrefix(unrealScalars[t.Scalar], "u") {
				base = "uint64"
			}
			return "static_cast<" + typ + ">(" + cell + ".Get<" + base + ">())"
		}
	}
}

// Emits eager, typed copies from reflected rows; runtime querying uses no UObject.
func unrealReadExpr(s *Schema, cfg Output, t *Type, raw, path string, depth int) string {
	if t.Nullable {
		copy := *t
		copy.Nullable = false
		return "(" + raw + ".bHasValue ? " + unrealReadExpr(s, cfg, &copy, raw+".Value", path, depth) + " : FCell())"
	}
	if t.Shape == "Object" {
		return "Read" + s.Get(t.Value).OutputType + "(" + raw + ", Errors, " + path + ")"
	}
	if t.Shape == "List" || t.Shape == "Map" {
		item := fmt.Sprintf("Element%d", depth)
		out := fmt.Sprintf("Container%d", depth)
		body := "[&]() { FCell " + out + " = FCell::" + t.Shape + "(); for (const auto& " + item + " : " + raw + ".Values) { "
		if t.Shape == "List" {
			body += out + ".MutableChildren().Add(" + unrealReadExpr(s, cfg, t.Element, item, path, depth+1) + ");"
		} else {
			body += "if (" + out + ".Children().Lookup.Contains(" + item + ".Key)) { ReadError(Errors, " + path + ", TEXT(\"Duplicate map key\")); } else { " + out + ".MutableChildren().Add(" + item + ".Key, " + unrealReadExpr(s, cfg, t.Element, item+".Value", path, depth+1) + "); }"
		}
		return body + " } return " + out + "; }()"
	}
	if t.Enum != nil {
		checks := []string{}
		for _, name := range sortedKeys(t.Enum.Members) {
			checks = append(checks, "(GameData::Private::Equal("+raw+".Member, "+unrealText(name)+") && "+raw+".Value == "+unrealIntegerLiteral(t.Enum.Members[name], t.Enum.Underlying)+")")
		}
		unsigned := strings.HasPrefix(unrealScalars[t.Enum.Underlying], "u")
		return "[&]() { if (!(" + strings.Join(checks, " || ") + ")) ReadError(Errors, " + path + ", TEXT(\"Invalid enum member/value\")); return FCell(FEnum{" + raw + ".Member, static_cast<uint64>(" + raw + ".Value), " + unrealBool(unsigned) + "}); }()"
	}
	if t.Scalar == "System.Char" {
		return "[&]() { if (" + raw + ".Len() != 1 || static_cast<uint32>(" + raw + "[0]) > 0xffff) ReadError(Errors, " + path + ", TEXT(\"Expected one UTF-16 code unit\")); return FCell(" + raw + "); }()"
	}
	switch t.Scalar {
	case "System.String", "System.Boolean", "System.Single", "System.Double", "System.Decimal":
		return "[&]() { FCell Cell(" + raw + "); if (!Cell.IsValid()) ReadError(Errors, " + path + ", TEXT(\"Invalid scalar value\")); return Cell; }()"
	default:
		base := "int64"
		if strings.HasPrefix(unrealScalars[t.Scalar], "u") {
			base = "uint64"
		}
		return "FCell(static_cast<" + base + ">(" + raw + "))"
	}
}
func unrealKeyExpr(cfg Output, t *Type, value string) string {
	if t.Nullable {
		copy := *t
		copy.Nullable = false
		return "(" + value + ".IsSet() ? " + unrealKeyExpr(cfg, &copy, value+".GetValue()") + " : GameData::Private::FCell())"
	}
	if t.Enum != nil {
		return "GameData::Private::FCell(GameData::Private::FEnum{FString(), static_cast<uint64>(" + value + "), " + unrealBool(strings.HasPrefix(unrealScalars[t.Enum.Underlying], "u")) + "})"
	}
	switch t.Scalar {
	case "System.String", "System.Char", "System.Boolean", "System.Single", "System.Double", "System.Decimal":
		return "GameData::Private::FCell(" + value + ")"
	default:
		base := "int64"
		if strings.HasPrefix(unrealScalars[t.Scalar], "u") {
			base = "uint64"
		}
		return "GameData::Private::FCell(static_cast<" + base + ">(" + value + "))"
	}
}
func unrealKeyFields(s *Schema, o *Object, paths []string) []string {
	out := []string{}
	for _, path := range paths {
		obj := o
		names := []string{}
		for _, part := range strings.Split(path, ".") {
			f := obj.Field(part)
			names = append(names, f.Property)
			if f.Type.Shape == "Object" {
				obj = s.Get(f.Type.Value)
			}
		}
		out = append(out, strings.Join(names, "_"))
	}
	return out
}
func unrealKeyTokenBody(s *Schema, cfg Output, o *Object, paths []string, each bool, param string) string {
	var body strings.Builder
	names := unrealKeyFields(s, o, paths)
	ptrs := []string{}
	for i, path := range paths {
		t := s.Resolve(o, path)
		if each {
			t = t.Element
		}
		value := param
		if len(paths) > 1 {
			value += "." + names[i]
		}
		fmt.Fprintf(&body, "    auto Part%d = %s;\n", i, unrealKeyExpr(cfg, t, value))
		ptrs = append(ptrs, fmt.Sprintf("&Part%d", i))
	}
	valid := []string{}
	for i := range paths {
		valid = append(valid, fmt.Sprintf("Part%d.IsValid()", i))
	}
	fmt.Fprintf(&body, "    const FString Token = (%s) ? GameData::Private::Composite({%s}) : FString();\n", strings.Join(valid, " && "), strings.Join(ptrs, ", "))
	return body.String()
}
func UnrealCatalogCode(d *Mapped, cfg Output) (map[string][]byte, error) {
	s := d.Schema
	mod := cfg.Unreal.Module
	api := strings.ToUpper(mod) + "_API"
	catalog := "F" + cfg.Catalog
	var h, c strings.Builder
	fmt.Fprintf(&h, "// Generated read-only catalog API.\n#pragma once\n#include \"%sTypes.h\"\n#include \"%sSchema.h\"\n#include \"GameDataQuery.h\"\n\n", mod, mod)
	fmt.Fprintf(&c, "#include \"%sCatalog.h\"\n#include \"%sSchema.h\"\n#include \"Misc/Paths.h\"\n\n", mod, mod)
	assetFields, err := unrealAssetFields(s, cfg)
	if err != nil {
		return nil, err
	}
	headers := map[string]bool{}
	for _, asset := range assetFields {
		headers[unrealAssetHeaders[asset.CppType]] = true
	}
	for _, header := range sortedKeys(headers) {
		fmt.Fprintf(&h, "#include %q\n", header)
	}
	for _, o := range s.Objects {
		fmt.Fprintf(&h, "class F%sView;\n", o.OutputType)
		if unrealRecord(o) {
			fmt.Fprintf(&h, "class F%sRef;\nusing F%sRange = TGameDataQuery<F%sRef>;\n", o.OutputType, o.OutputType, o.OutputType)
		}
	}
	// Composite keys and named composite index keys.
	keyTypes := map[string]string{}
	for _, o := range s.Collections() {
		specs := []*Index{{Name: "", Fields: o.Key}}
		specs = append(specs, o.Indexes...)
		for _, idx := range specs {
			name := "F" + o.OutputType + "Key"
			if idx.Name != "" {
				name = "F" + o.OutputType + pascal(idx.Name) + "Key"
			}
			if len(idx.Fields) == 1 {
				t := s.Resolve(o, idx.Fields[0])
				if idx.Each {
					t = t.Element
				}
				keyTypes[o.Name+"/"+idx.Name] = unrealPublicType(s, cfg, t)
				continue
			}
			keyTypes[o.Name+"/"+idx.Name] = name
			fmt.Fprintf(&h, "struct %s %s\n{\n", api, name)
			fields := unrealKeyFields(s, o, idx.Fields)
			for i, path := range idx.Fields {
				fmt.Fprintf(&h, "    %s %s{};\n", unrealPublicType(s, cfg, s.Resolve(o, path)), fields[i])
			}
			h.WriteString("};\n")
		}
	}
	for _, o := range s.Objects {
		classes := []string{"F" + o.OutputType + "View"}
		if unrealRecord(o) {
			classes = append(classes, "F"+o.OutputType+"Ref")
		}
		for _, class := range classes {
			ref := strings.HasSuffix(class, "Ref")
			base := "FGameDataValueView"
			if ref {
				base = "FGameDataRecordRef"
			}
			fmt.Fprintf(&h, "class %s %s : public %s\n{\npublic:\n", api, class, base)
			if ref {
				fmt.Fprintf(&h, "    %s(TSharedRef<const FGameDataSnapshot> Snapshot, int32 Index) : %s(Snapshot, Index) { check(Accepts(*Snapshot, Index)); }\n    static bool Accepts(const FGameDataSnapshot& Snapshot, int32 Index) { static const FString Fingerprint(%s::SchemaFingerprint); static const FString Type(%s); return GameData::Private::Equal(Snapshot.GetFingerprint(), Fingerprint) && Snapshot.IsType(Index, Type); }\n", class, base, mod, unrealText(o.Name))
				for _, concrete := range s.Entities() {
					if s.Assignable(concrete, o) {
						fmt.Fprintf(&h, "    TOptional<F%sRef> As%s() const;\n", concrete.OutputType, concrete.OutputType)
						fmt.Fprintf(&c, "TOptional<F%sRef> %s::As%s() const { return As<F%sRef>(); }\n", concrete.OutputType, class, concrete.OutputType, concrete.OutputType)
					}
				}
			} else {
				fmt.Fprintf(&h, "    %s(TSharedRef<const FGameDataSnapshot> Snapshot, const GameData::Private::FCell& Cell) : %s(MoveTemp(Snapshot), Cell) {}\n", class, base)
			}
			for _, f := range o.Fields {
				if f.IgnoreOutput {
					continue
				}
				typ := unrealPublicType(s, cfg, f.Type)
				asset, err := unrealAssetForField(s, cfg, o, f)
				if err != nil {
					return nil, err
				}
				getter := unrealGetter(s, cfg, f.Type, "Cell", "GameDataOwner")
				if asset != nil {
					typ = unrealAssetPublic(asset, f.Type.Nullable)
					getter = unrealAssetGetter(asset, f.Type.Nullable, "Cell")
				}
				fmt.Fprintf(&h, "    // game-data: %s.%s\n", o.Name, f.Name)
				fmt.Fprintf(&c, "// game-data: %s.%s\n", o.Name, f.Name)
				fmt.Fprintf(&h, "    %s %s() const;\n", typ, f.Property)
				fmt.Fprintf(&c, "%s %s::%s() const\n{\n    const auto& Cell = CellStorage->Field(%s);\n    return %s;\n}\n", typ, class, f.Property, unrealText(f.Name), getter)
				if asset != nil {
					keyType, keyExpr := "FString", "Cell.Get<GameData::Private::FAsset>().Key"
					if f.Type.Nullable {
						keyType = "TOptional<FString>"
						keyExpr = "Cell.IsNull() ? TOptional<FString>() : TOptional<FString>(" + keyExpr + ")"
					}
					fmt.Fprintf(&h, "    %s %sKey() const;\n", keyType, f.Property)
					fmt.Fprintf(&c, "%s %s::%sKey() const { const auto& Cell=CellStorage->Field(%s); return %s; }\n", keyType, class, f.Property, unrealText(f.Name), keyExpr)
				}
				if f.Type.Enum != nil && !f.Type.Nullable {
					fmt.Fprintf(&h, "    FString %sMemberName() const;\n", f.Property)
					fmt.Fprintf(&c, "FString %s::%sMemberName() const { return CellStorage->Field(%s).Get<GameData::Private::FEnum>().Member; }\n", class, f.Property, unrealText(f.Name))
				}
			}
			for _, r := range o.Relations {
				target := s.Get(r.Target)
				ret := "F" + target.OutputType + "Range"
				if r.Kind == "ManyToOne" {
					ret = "F" + target.OutputType + "Ref"
					if !r.Required {
						ret = "TOptional<" + ret + ">"
					}
				}
				fmt.Fprintf(&h, "    // game-data: %s.relations.%s\n", o.Name, r.Property)
				fmt.Fprintf(&c, "// game-data: %s.relations.%s\n", o.Name, r.Property)
				fmt.Fprintf(&h, "    %s %s() const;\n", ret, r.Property)
				fmt.Fprintf(&c, "%s %s::%s() const\n{\n    const auto& Linked = GameDataOwner->Relation(*CellStorage, %s);\n", ret, class, r.Property, unrealText(r.Property))
				if r.Kind == "ManyToOne" {
					if !r.Required {
						fmt.Fprintf(&c, "    if (Linked.IsEmpty()) return {};\n")
					}
					fmt.Fprintf(&c, "    return F%sRef(GameDataOwner, Linked[0]);\n", target.OutputType)
				} else {
					fmt.Fprintf(&c, "    return %s::FromIndices(GameDataOwner, Linked);\n", ret)
				}
				c.WriteString("}\n")
			}
			h.WriteString("};\n\n")
		}
	}
	for _, o := range s.Collections() {
		table := "F" + o.OutputType + "Table"
		ref := "F" + o.OutputType + "Ref"
		ran := "F" + o.OutputType + "Range"
		fmt.Fprintf(&h, "class %s %s\n{\n    TSharedRef<const FGameDataSnapshot> GameDataOwner;\npublic:\n    explicit %s(TSharedRef<const FGameDataSnapshot> Snapshot) : GameDataOwner(MoveTemp(Snapshot)) {}\n    %s All() const { return %s::FromIndices(GameDataOwner, GameDataOwner->All(%s)); }\n    int32 Count() const { return All().Count(); }\n    template<typename P> auto Where(P Predicate) const { return All().Where(MoveTemp(Predicate)); }\n    template<typename P> bool Any(P Predicate) const { return All().Any(MoveTemp(Predicate)); }\n    bool Any() const { return All().Any(); }\n    template<typename S> auto OrderBy(S Selector) const { return All().OrderBy(MoveTemp(Selector)); }\n    auto Take(int32 Count) const { return All().Take(Count); }\n    auto ToArray() const { return All().ToArray(); }\n", api, table, table, ran, ran, unrealText(o.Name))
		specs := []*Index{{Name: "", Fields: o.Key, Unique: true}}
		specs = append(specs, o.Indexes...)
		for _, idx := range specs {
			method := "Find"
			if idx.Name != "" {
				method = "FindBy" + pascal(idx.Name)
				if idx.Unique {
					method = "FindUniqueBy" + pascal(idx.Name)
				}
			}
			ret := ran
			if idx.Unique {
				ret = "TOptional<" + ref + ">"
			}
			keytype := keyTypes[o.Name+"/"+idx.Name]
			fmt.Fprintf(&h, "    %s %s(const %s& Key) const;\n", ret, method, keytype)
			fmt.Fprintf(&c, "%s %s::%s(const %s& Key) const\n{\n    check(IsInGameThread());\n%s    const auto& Matches = GameDataOwner->Find(%s, %s, Token);\n", ret, table, method, keytype, unrealKeyTokenBody(s, cfg, o, idx.Fields, idx.Each, "Key"), unrealText(o.Name), unrealText(idx.Name))
			if idx.Unique {
				fmt.Fprintf(&c, "    return Matches.IsEmpty() ? %s() : %s(%s(GameDataOwner, Matches[0]));\n", ret, ret, ref)
			} else {
				fmt.Fprintf(&c, "    return %s::FromIndices(GameDataOwner, Matches);\n", ran)
			}
			c.WriteString("}\n")
		}
		h.WriteString("};\n\n")
	}
	fmt.Fprintf(&h, "class %s %s\n{\n    TSharedRef<const FGameDataSnapshot> GameDataOwner;\npublic:\n    explicit %s(TSharedRef<const FGameDataSnapshot> Snapshot);\n    FGuid SnapshotId() const { return GameDataOwner->GetId(); }\n    TArray<FString> SourceFiles() const { return GameDataOwner->SourceFiles(); }\n", api, catalog, catalog)
	fmt.Fprintf(&c, "%s::%s(TSharedRef<const FGameDataSnapshot> Snapshot) : GameDataOwner(MoveTemp(Snapshot)) { check(IsInGameThread()); check(GameData::Private::Equal(GameDataOwner->GetFingerprint(), %s::SchemaFingerprint)); }\n", catalog, catalog, mod)
	for _, o := range s.Collections() {
		accessor := pascal(o.Collection)
		fmt.Fprintf(&h, "    F%sTable %s() const { return F%sTable(GameDataOwner); }\n    F%sRange Find%sFromSource(const FString& Source) const;\n", o.OutputType, accessor, o.OutputType, o.OutputType, accessor)
		fmt.Fprintf(&c, "F%sRange %s::Find%sFromSource(const FString& Source) const\n{\n    return %s().Where([Source](const F%sRef& Row) { const FString File = Row.SourceFile(); return GameData::Private::Equal(File, Source) || GameData::Private::Equal(FPaths::GetCleanFilename(File), Source); });\n}\n", o.OutputType, catalog, accessor, accessor, o.OutputType)
	}
	h.WriteString("};\n")
	// Row readers and compiled schema descriptors are implementation details.
	var reader strings.Builder
	fmt.Fprintf(&reader, "#include \"%sCatalog.h\"\n#include \"GameDataSchema.h\"\nusing namespace GameData::Private;\nnamespace\n{\nvoid ReadError(TArray<FGameDataDiagnostic>& Errors, const FString& Path, const FString& Message) { FGameDataDiagnostic D; D.Code=TEXT(\"UNREAL_INVALID_VALUE\"); D.Message=Message; D.FieldPath=Path; Errors.Add(MoveTemp(D)); }\n", mod)
	for _, o := range s.Objects {
		fmt.Fprintf(&reader, "// game-data: %s\nFCell Read%s(const F%s& Raw, TArray<FGameDataDiagnostic>& Errors, const FString& Path);\n", o.Name, o.OutputType, o.OutputType)
	}
	for _, o := range s.Objects {
		fieldCapacity := 0
		for _, field := range o.Fields {
			if !field.IgnoreOutput {
				fieldCapacity++
			}
		}
		fmt.Fprintf(&reader, "// game-data: %s\nFCell Read%s(const F%s& Raw, TArray<FGameDataDiagnostic>& Errors, const FString& Path)\n{\n    FCell Out = FCell::Object(%s, %d);\n", o.Name, o.OutputType, o.OutputType, unrealText(o.Name), fieldCapacity)
		for _, f := range o.Fields {
			if f.IgnoreOutput {
				continue
			}
			asset, err := unrealAssetForField(s, cfg, o, f)
			if err != nil {
				return nil, err
			}
			value := unrealReadExpr(s, cfg, f.Type, "Raw."+f.Property, "(Path + "+unrealText("."+f.Name)+")", 0)
			if asset != nil {
				value = unrealAssetRead(asset, f.Type.Nullable, "Raw."+f.Property, "(Path + "+unrealText("."+f.Name)+")")
			}
			fmt.Fprintf(&reader, "    // game-data: %s.%s\n    Out.MutableChildren().Add(%s, %s);\n", o.Name, f.Name, unrealText(f.Name), value)
		}
		reader.WriteString("    return Out;\n}\n")
	}
	fmt.Fprintf(&reader, "}\nvoid Configure%s(FGameDataSchemaDescriptor& Descriptor)\n{\n", mod)
	concreteNames := []string{}
	for _, o := range s.Entities() {
		concreteNames = append(concreteNames, o.Name)
	}
	fmt.Fprintf(&reader, "    Descriptor.ConcreteTypes = %s;\n", unrealStrings(concreteNames))
	for _, o := range s.Objects {
		members := []string{}
		for _, concrete := range s.Entities() {
			if s.Assignable(concrete, o) {
				members = append(members, concrete.Name)
			}
		}
		fmt.Fprintf(&reader, "    { FGameDataObjectSpec Object; Object.Name=%s; Object.Collection=%s; Object.Key=%s; Object.ConcreteTypes=%s;\n", unrealText(o.Name), unrealText(o.Collection), unrealStrings(o.Key), unrealStrings(members))
		for _, idx := range o.Indexes {
			fmt.Fprintf(&reader, "      Object.Indexes.Add(FGameDataIndexSpec{%s, %s, %s, %s});\n", unrealText(idx.Name), unrealStrings(idx.Fields), unrealBool(idx.Unique), unrealBool(idx.Each))
		}
		for _, r := range o.Relations {
			fmt.Fprintf(&reader, "      Object.Relations.Add(FGameDataRelationSpec{%s, %s, %s, %s, %s, %s, %s, %s});\n", unrealText(r.Property), unrealText(r.Target), unrealText(r.Kind), unrealStrings(r.ForeignKeys), unrealStrings(r.TargetKeys), unrealText(r.MappedBy), unrealText(r.OrderBy), unrealBool(r.Required))
		}
		for _, f := range o.Fields {
			fmt.Fprintf(&reader, "      Object.Fields.Add(FGameDataFieldSpec{%s,%s,%s,%s});\n", unrealText(f.Name), unrealText(f.Property), unrealTypeSpec(f.Type), unrealBool(f.IgnoreOutput))
		}
		reader.WriteString("      Descriptor.Objects.Add(MoveTemp(Object)); }\n")
	}
	for _, asset := range assetFields {
		fmt.Fprintf(&reader, "    Descriptor.Assets.Add(%s, FGameDataAssetSpec{%s,%s,%s,%s,%s::StaticClass()});\n", unrealText(asset.Object+"."+asset.Field), unrealText(asset.Object), unrealText(asset.Field), unrealText(asset.Class), unrealText(asset.Kind), asset.CppType)
	}
	reader.WriteString("    Descriptor.ReadRow = [](const FString& Entity, const uint8* Row, TArray<FGameDataDiagnostic>& Errors) -> FCell {\n")
	for _, o := range s.Entities() {
		fmt.Fprintf(&reader, "        if (GameData::Private::Equal(Entity, %s)) return Read%s(*reinterpret_cast<const F%s*>(Row), Errors, Entity);\n", unrealText(o.Name), o.OutputType, o.OutputType)
	}
	reader.WriteString("        ReadError(Errors, Entity, TEXT(\"Unknown concrete type\")); return {};\n    };\n}\n")
	subsystem := fmt.Sprintf(`// Generated GameInstance owner for this catalog.
#pragma once
#include "%sCatalog.h"
#include "GameDataCatalogService.h"
#include "%sSubsystem.generated.h"
struct F%sAcquireResult
{
    EGameDataAcquireStatus Status = EGameDataAcquireStatus::NotReady;
    TOptional<F%s> Snapshot;
    TArray<FGameDataDiagnostic> Diagnostics;
};
UCLASS()
class %s U%sSubsystem : public UGameDataCatalogService
{
    GENERATED_BODY()
public:
    F%sAcquireResult TryAcquireSnapshot() const;
protected:
    FString ExpectedFingerprint() const override;
};
`, mod, mod, cfg.Catalog, cfg.Catalog, api, cfg.Catalog, cfg.Catalog)
	subsystemCPP := fmt.Sprintf(`#include "%sSubsystem.h"
#include "%sSchema.h"
FString U%sSubsystem::ExpectedFingerprint() const { return %s::SchemaFingerprint; }
F%sAcquireResult U%sSubsystem::TryAcquireSnapshot() const
{
    auto Raw = AcquireRaw(); F%sAcquireResult Out;
    Out.Status = Raw.Status; Out.Diagnostics = MoveTemp(Raw.Diagnostics);
    if (Raw.Snapshot) Out.Snapshot.Emplace(Raw.Snapshot.ToSharedRef());
    return Out;
}
`, mod, mod, cfg.Catalog, mod, cfg.Catalog, cfg.Catalog, cfg.Catalog)
	return map[string][]byte{mod + "Catalog.h": []byte(h.String()), mod + "Catalog.cpp": []byte(c.String()), mod + "Reader.cpp": []byte(reader.String()), mod + "Subsystem.h": []byte(subsystem), mod + "Subsystem.cpp": []byte(subsystemCPP)}, nil
}

func unrealTypeSpec(t *Type) string {
	element := "nullptr"
	if t.Element != nil {
		element = "MakeShared<FGameDataTypeSpec>(" + unrealTypeSpec(t.Element) + ")"
	}
	members := []string{}
	underlying := ""
	if t.Enum != nil {
		underlying = t.Enum.Underlying
		for _, name := range sortedKeys(t.Enum.Members) {
			members = append(members, "FGameDataEnumMemberSpec{"+unrealText(name)+","+unrealText(t.Enum.Members[name])+"}")
		}
	}
	return "FGameDataTypeSpec{" + unrealText(t.Shape) + "," + unrealText(t.Scalar) + "," + unrealText(t.Value) + "," + unrealText(underlying) + "," + unrealBool(t.Nullable) + "," + element + ",{" + strings.Join(members, ",") + "}}"
}
