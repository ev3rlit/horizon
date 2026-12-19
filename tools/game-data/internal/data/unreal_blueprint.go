package data

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

type unrealBPHandle struct {
	name, object string
	typ          *Type
	id           int
}
type unrealBPGen struct {
	schema       *Schema
	cfg          Output
	packet       *UnrealPackage
	handles      []*unrealBPHandle
	byName       map[string]*unrealBPHandle
	header, body strings.Builder
	class        string
	functions    map[string]bool
	err          error
	origin       string
}

func unrealBPNarrow(en *Enum) bool {
	seen := map[string]bool{}
	for _, value := range en.Members {
		if _, err := strconv.ParseUint(value, 10, 8); err != nil || seen[value] {
			return false
		}
		seen[value] = true
	}
	return true
}
func unrealBPScalar(cfg Output, t *Type) string {
	if t.Enum != nil {
		if unrealBPNarrow(t.Enum) {
			return unrealEnumName(t.Enum.Name, cfg) + "Blueprint"
		}
		return "F" + strings.TrimPrefix(unrealEnumName(t.Enum.Name, cfg), "E") + "BlueprintValue"
	}
	switch t.Scalar {
	case "System.String", "System.Char":
		return "FString"
	case "System.Boolean":
		return "bool"
	case "System.Single":
		return "float"
	case "System.Double":
		return "double"
	case "System.Decimal":
		return "FGameDataDecimal"
	case "System.UInt64":
		return "FGameDataUInt64"
	case "System.UInt32", "System.Int64":
		return "int64"
	default:
		return "int32"
	}
}
func (g *unrealBPGen) handle(t *Type, path string) *unrealBPHandle {
	copy := *t
	copy.Nullable = false
	t = &copy
	name := ""
	obj := ""
	if t.Shape == "Object" {
		obj = t.Value
		name = "F" + g.schema.Get(t.Value).OutputType + "ValueHandle"
	} else {
		name = "F" + path + t.Shape + "Handle"
	}
	if h := g.byName[name]; h != nil {
		a, _ := json.Marshal(h.typ)
		b, _ := json.Marshal(t)
		if string(a) != string(b) {
			g.err = failure("UNREAL_NAME_CONFLICT", "Blueprint handle collision: "+name, "output", nil)
		}
		return h
	}
	h := &unrealBPHandle{name: name, object: obj, typ: t, id: len(g.handles) + 1}
	g.handles = append(g.handles, h)
	g.byName[name] = h
	if t.Element != nil && t.Element.Shape != "Scalar" {
		g.handle(t.Element, path+"Element")
	}
	return h
}
func (g *unrealBPGen) outType(t *Type, path string, asset *UnrealAssetBinding) string {
	if asset != nil {
		return unrealAssetPublic(asset, false)
	}
	if t.Shape == "Scalar" {
		return unrealBPScalar(g.cfg, t)
	}
	return g.handle(t, path).name
}
func (g *unrealBPGen) function(name, args, outType, outName, body string, pure bool) {
	if g.functions == nil {
		g.functions = map[string]bool{}
	}
	key := strings.ToLower(name)
	if g.functions[key] {
		g.err = failure("UNREAL_NAME_CONFLICT", "Blueprint function collision: "+name, "output", nil)
		return
	}
	g.functions[key] = true
	fmt.Fprintf(&g.header, "    // game-data: %s\n", g.origin)
	fmt.Fprintf(&g.body, "// game-data: %s\n", g.origin)
	kind := "BlueprintCallable"
	meta := ", ExpandEnumAsExecs=\"ReturnValue\""
	if pure {
		kind = "BlueprintPure"
		meta = ""
	}
	fmt.Fprintf(&g.header, "    UFUNCTION(%s, Category=\"Game Data\", meta=(WorldContext=\"WorldContextObject\"%s))\n    static EGameDataQueryResult %s(const UObject* WorldContextObject%s, %s& %s);\n", kind, meta, name, args, outType, outName)
	fmt.Fprintf(&g.body, "EGameDataQueryResult %s::%s(const UObject* WorldContextObject%s, %s& %s)\n{\n    %s = {};\n%s}\n", g.class, name, args, outType, outName, outName, body)
}
func (g *unrealBPGen) read(handle, object string, tag int) string {
	text := fmt.Sprintf("    auto Data=FGameDataBlueprintAccess::Read(FGameDataBlueprintAccess::Service<U%sSubsystem>(WorldContextObject),%s,%s::SchemaFingerprint,%d);\n    if(Data.Result!=EGameDataQueryResult::Success)return Data.Result;\n", g.cfg.Catalog, handle, g.cfg.Unreal.Module, tag)
	if tag == 0 {
		text += fmt.Sprintf("    if(!Data.Snapshot->IsType(Data.Index,%s))return EGameDataQueryResult::TypeMismatch;\n", unrealText(object))
	} else if object != "" {
		text += fmt.Sprintf("    if(Data.Value->Kind()!=GameData::Private::ECellKind::Object||!GameData::Private::Equal(Data.Value->Children().ObjectType,%s))return EGameDataQueryResult::TypeMismatch;\n", unrealText(object))
	}
	return text
}
func (g *unrealBPGen) current() string {
	return fmt.Sprintf("    auto Data=FGameDataBlueprintAccess::Current(FGameDataBlueprintAccess::Service<U%sSubsystem>(WorldContextObject),%s::SchemaFingerprint);\n    if(Data.Result!=EGameDataQueryResult::Success)return Data.Result;\n", g.cfg.Catalog, g.cfg.Unreal.Module)
}
func (g *unrealBPGen) assign(t *Type, path, cell, parent, index, out string, asset *UnrealAssetBinding) string {
	text := "    if(" + cell + ".IsNull())return EGameDataQueryResult::NotFound;\n"
	if asset != nil {
		return text + "    if(!" + cell + ".Holds<GameData::Private::FAsset>())return EGameDataQueryResult::TypeMismatch;\n    " + out + "=" + unrealAssetGetter(asset, false, cell) + ";\n    return EGameDataQueryResult::Success;\n"
	}
	if t.Shape != "Scalar" {
		h := g.handle(t, path)
		text += "    if(" + cell + ".Kind()!=GameData::Private::ECellKind::" + t.Shape + ")return EGameDataQueryResult::TypeMismatch;\n"
		return text + fmt.Sprintf("    %s=FGameDataBlueprintAccess::Child<%s>(%s,%s,%d);\n    return EGameDataQueryResult::Success;\n", out, h.name, parent, index, h.id)
	}
	if t.Enum != nil {
		text += "    if(!" + cell + ".Holds<GameData::Private::FEnum>())return EGameDataQueryResult::TypeMismatch;\n"
		if unrealBPNarrow(t.Enum) {
			text += "    " + out + "=static_cast<" + unrealBPScalar(g.cfg, t) + ">(" + cell + ".Get<GameData::Private::FEnum>().Bits);\n"
		} else {
			text += "    " + out + ".Member=" + cell + ".Get<GameData::Private::FEnum>().Member; " + out + ".Bits=" + cell + ".Get<GameData::Private::FEnum>().Bits;\n"
		}
		return text + "    return EGameDataQueryResult::Success;\n"
	}
	storage := "int64"
	expr := ""
	switch t.Scalar {
	case "System.String", "System.Char":
		storage = "FString"
	case "System.Boolean":
		storage = "bool"
	case "System.Single":
		storage = "float"
	case "System.Double":
		storage = "double"
	case "System.Decimal":
		storage = "FGameDataDecimal"
	case "System.UInt64", "System.UInt32", "System.UInt16", "System.Byte":
		storage = "uint64"
	}
	expr = cell + ".Get<" + storage + ">()"
	if t.Scalar == "System.UInt64" {
		expr = "FGameDataUInt64{" + expr + "}"
	} else if unrealBPScalar(g.cfg, t) != storage {
		expr = "static_cast<" + unrealBPScalar(g.cfg, t) + ">(" + expr + ")"
	}
	return text + "    if(!" + cell + ".Holds<" + storage + ">())return EGameDataQueryResult::TypeMismatch;\n    " + out + "=" + expr + ";\n    return EGameDataQueryResult::Success;\n"
}
func (g *unrealBPGen) keyPart(t *Type, name string, i int) (string, string) {
	args := ""
	if t.Nullable {
		args += ", bool bHas" + name
	}
	typ := unrealBPScalar(g.cfg, t)
	args += ", " + typ + " " + name
	if typ == "FString" {
		args = strings.Replace(args, ", FString "+name, ", const FString& "+name, 1)
	}
	validation := ""
	value := name
	if t.Enum != nil {
		checks := []string{}
		if unrealBPNarrow(t.Enum) {
			for _, m := range sortedKeys(t.Enum.Members) {
				checks = append(checks, "static_cast<uint64>("+name+")=="+t.Enum.Members[m]+"ULL")
			}
			value = "static_cast<" + unrealEnumName(t.Enum.Name, g.cfg) + ">(" + name + ")"
		} else {
			for _, m := range sortedKeys(t.Enum.Members) {
				checks = append(checks, "(GameData::Private::Equal("+name+".Member,"+unrealText(m)+") && "+name+".Bits==static_cast<uint64>("+unrealIntegerLiteral(t.Enum.Members[m], t.Enum.Underlying)+"))")
			}
			value = "static_cast<" + unrealEnumName(t.Enum.Name, g.cfg) + ">(" + name + ".Bits)"
		}
		validation = "!(" + strings.Join(checks, " || ") + ")"
	} else {
		switch t.Scalar {
		case "System.SByte":
			validation = name + "<MIN_int8 || " + name + ">MAX_int8"
		case "System.Byte":
			validation = name + "<0 || " + name + ">MAX_uint8"
		case "System.Int16":
			validation = name + "<MIN_int16 || " + name + ">MAX_int16"
		case "System.UInt16":
			validation = name + "<0 || " + name + ">MAX_uint16"
		case "System.UInt32":
			validation = name + "<0 || " + name + ">int64(MAX_uint32)"
		case "System.UInt64":
			value = name + ".Value"
		case "System.Char":
			validation = name + ".Len()!=1 || static_cast<uint32>(" + name + "[0])>0xffff"
		}
	}
	body := ""
	if validation != "" {
		if t.Nullable {
			validation = "bHas" + name + " && (" + validation + ")"
		}
		body += "    if(" + validation + ")return EGameDataQueryResult::InvalidValue;\n"
	}
	base := *t
	base.Nullable = false
	expr := unrealKeyExpr(g.cfg, &base, value)
	if t.Nullable {
		expr = "(bHas" + name + " ? " + expr + " : GameData::Private::FCell())"
	}
	body += fmt.Sprintf("    auto Part%d=%s;\n    if(!Part%d.IsValid())return EGameDataQueryResult::InvalidValue;\n", i, expr, i)
	return args, body
}
func (g *unrealBPGen) objectFunctions(o *Object, handle, suffix string, tag int) {
	g.origin = o.Name
	for _, f := range o.Fields {
		g.origin = o.Name + "." + f.Name
		if f.IgnoreOutput {
			continue
		}
		asset, _ := unrealAssetForField(g.schema, g.cfg, o, f)
		args := ", const " + handle + "& Handle"
		path := o.OutputType + f.Property
		body := g.read("Handle", o.Name, tag) + fmt.Sprintf("    const int32* ChildIndex=Data.Value->Children().Lookup.Find(%s);\n    if(!ChildIndex)return EGameDataQueryResult::TypeMismatch;\n    const auto& Cell=Data.Value->Children().Values[*ChildIndex];\n", unrealText(f.Name))
		name := "Get" + suffix + f.Property
		if f.Type.Nullable {
			name = "TryGet" + suffix + f.Property
			g.function("Has"+suffix+f.Property, args, "bool", "HasValue", body+"    HasValue=!Cell.IsNull(); return EGameDataQueryResult::Success;\n", true)
		}
		g.function(name, args, g.outType(f.Type, path, asset), "Value", body+g.assign(f.Type, path, "Cell", "Handle", "*ChildIndex", "Value", asset), f.Type.Shape == "Scalar")
		if asset != nil {
			key := body + "    if(Cell.IsNull())return EGameDataQueryResult::NotFound;\n    if(!Cell.Holds<GameData::Private::FAsset>())return EGameDataQueryResult::TypeMismatch;\n    Key=Cell.Get<GameData::Private::FAsset>().Key;return EGameDataQueryResult::Success;\n"
			g.function("Get"+suffix+f.Property+"Key", args, "FString", "Key", key, true)
		}
		if f.Type.Enum != nil {
			g.function("Get"+suffix+f.Property+"MemberName", args, "FString", "Member", body+"    if(Cell.IsNull())return EGameDataQueryResult::NotFound;\n    if(!Cell.Holds<GameData::Private::FEnum>())return EGameDataQueryResult::TypeMismatch;\n    Member=Cell.Get<GameData::Private::FEnum>().Member;return EGameDataQueryResult::Success;\n", true)
		}
	}
	for _, r := range o.Relations {
		g.origin = o.Name + ".relations." + r.Property
		target := g.schema.Get(r.Target)
		typ := "F" + target.OutputType + "Handle"
		out := typ
		arg := "Value"
		if r.Kind != "ManyToOne" {
			out = "TArray<" + typ + ">"
			arg = "Values"
		}
		body := g.read("Handle", o.Name, tag) + "    const auto& Linked=Data.Snapshot->Relation(*Data.Value," + unrealText(r.Property) + ");\n"
		if r.Kind == "ManyToOne" {
			body += "    if(Linked.IsEmpty())return EGameDataQueryResult::NotFound;\n    Value=FGameDataBlueprintAccess::Record<" + typ + ">(Data.Holder,*Data.Snapshot,Linked[0]);\n"
		} else {
			body += "    Values.Reserve(Linked.Num());for(int32 Index:Linked)Values.Add(FGameDataBlueprintAccess::Record<" + typ + ">(Data.Holder,*Data.Snapshot,Index));\n"
		}
		g.function("Get"+suffix+r.Property, ", const "+handle+"& Handle", out, arg, body+"    return EGameDataQueryResult::Success;\n", false)
	}
}
func UnrealBlueprintCode(d *Mapped, cfg Output, packet *UnrealPackage, reserved map[string]bool) (map[string][]byte, error) {
	g := &unrealBPGen{schema: d.Schema, cfg: cfg, packet: packet, byName: map[string]*unrealBPHandle{}, class: "U" + cfg.Catalog + "BlueprintLibrary"}
	mod := cfg.Unreal.Module
	api := strings.ToUpper(mod) + "_API"
	for _, o := range d.Schema.Objects {
		for _, f := range o.Fields {
			if !f.IgnoreOutput && f.Type.Shape != "Scalar" {
				g.handle(f.Type, o.OutputType+f.Property)
			}
		}
	}
	for _, h := range g.handles {
		if reserved[strings.ToLower(h.name)] {
			return nil, failure("UNREAL_NAME_CONFLICT", "Blueprint handle collides with storage type: "+h.name, "output", nil)
		}
	}
	for _, o := range d.Schema.Objects {
		if unrealRecord(o) && reserved[strings.ToLower("F"+o.OutputType+"Handle")] {
			return nil, failure("UNREAL_NAME_CONFLICT", "Blueprint record handle collides with storage type: "+o.OutputType, "output", nil)
		}
	}
	fmt.Fprintf(&g.header, "// Generated Blueprint query bindings.\n#pragma once\n#include \"%sCatalog.h\"\n#include \"%sSubsystem.h\"\n#include \"GameDataBlueprint.h\"\n#include \"%sBlueprint.generated.h\"\n\n", mod, mod, mod)
	fmt.Fprintf(&g.body, "#include \"%sBlueprint.h\"\n\n", mod)
	for _, en := range packet.Enums {
		enum := &Enum{Name: en.CLRName, Underlying: en.Underlying, Members: en.Members}
		if unrealBPNarrow(enum) {
			continue
		}
		name := "F" + strings.TrimPrefix(en.UnrealName, "E") + "BlueprintValue"
		fmt.Fprintf(&g.header, "USTRUCT(BlueprintType)\nstruct %s %s\n{\n    GENERATED_BODY()\n    UPROPERTY(BlueprintReadOnly, Category=\"Game Data\") FString Member;\n    UPROPERTY() uint64 Bits=0;\n};\n", api, name)
	}
	for _, o := range d.Schema.Objects {
		if unrealRecord(o) {
			fmt.Fprintf(&g.header, "USTRUCT(BlueprintType)\nstruct %s F%sHandle : public FGameDataHandle\n{ GENERATED_BODY() };\n", api, o.OutputType)
		}
	}
	for _, h := range g.handles {
		fmt.Fprintf(&g.header, "USTRUCT(BlueprintType)\nstruct %s %s : public FGameDataHandle\n{ GENERATED_BODY() };\n", api, h.name)
	}
	fmt.Fprintf(&g.header, "UCLASS()\nclass %s %s : public UBlueprintFunctionLibrary\n{\n    GENERATED_BODY()\npublic:\n", api, g.class)
	for _, en := range packet.Enums {
		enum := &Enum{Name: en.CLRName, Underlying: en.Underlying, Members: en.Members}
		if unrealBPNarrow(enum) {
			continue
		}
		base := strings.TrimPrefix(en.UnrealName, "E")
		typ := "F" + base + "BlueprintValue"
		fmt.Fprintf(&g.header, "    UFUNCTION(BlueprintPure, Category=\"Game Data|Values\") static EGameDataQueryResult Make%s(const FString& Member, %s& Value);\n    UFUNCTION(BlueprintPure, Category=\"Game Data|Values\") static FString %sToString(%s Value);\n    UFUNCTION(BlueprintPure, Category=\"Game Data|Values\") static int32 Compare%s(%s A, %s B);\n", base, typ, base, typ, base, typ, typ)
		fmt.Fprintf(&g.body, "EGameDataQueryResult %s::Make%s(const FString& Member,%s& Value)\n{ Value={};\n", g.class, base, typ)
		for _, member := range sortedKeys(en.Members) {
			fmt.Fprintf(&g.body, "    if(GameData::Private::Equal(Member,%s)){Value.Member=Member;Value.Bits=static_cast<uint64>(%s);return EGameDataQueryResult::Success;}\n", unrealText(member), unrealIntegerLiteral(en.Members[member], en.Underlying))
		}
		g.body.WriteString("    return EGameDataQueryResult::InvalidValue;\n}\n")
		cast := "int64"
		if strings.HasPrefix(unrealScalars[en.Underlying], "u") {
			cast = "uint64"
		}
		fmt.Fprintf(&g.body, "FString %s::%sToString(%s Value){return LexToString(static_cast<%s>(Value.Bits));}\nint32 %s::Compare%s(%s A,%s B){return GameDataCompare(static_cast<%s>(A.Bits),static_cast<%s>(B.Bits));}\n", g.class, base, typ, cast, g.class, base, typ, typ, cast, cast)
	}
	for _, o := range d.Schema.Objects {
		if value := g.byName["F"+o.OutputType+"ValueHandle"]; value != nil {
			g.objectFunctions(o, value.name, o.OutputType+"Value", value.id)
		}
		if !unrealRecord(o) {
			continue
		}
		handle := "F" + o.OutputType + "Handle"
		g.objectFunctions(o, handle, o.OutputType, 0)
		body := g.read("A", o.Name, 0) + "    auto Other=FGameDataBlueprintAccess::Read(FGameDataBlueprintAccess::Service<U" + cfg.Catalog + "Subsystem>(WorldContextObject),B," + mod + "::SchemaFingerprint);\n    if(Other.Result!=EGameDataQueryResult::Success)return Other.Result;\n    if(!Other.Snapshot->IsType(Other.Index," + unrealText(o.Name) + "))return EGameDataQueryResult::TypeMismatch;\n    Same=Data.Snapshot->GetId()==Other.Snapshot->GetId()&&Data.Index==Other.Index;return EGameDataQueryResult::Success;\n"
		g.function("IsSame"+o.OutputType+"Record", ", const "+handle+"& A, const "+handle+"& B", "bool", "Same", body, true)
		for _, target := range d.Schema.Objects {
			if target == o || !unrealRecord(target) {
				continue
			}
			shared := false
			for _, concrete := range d.Schema.Entities() {
				shared = shared || d.Schema.Assignable(concrete, o) && d.Schema.Assignable(concrete, target)
			}
			if !shared {
				continue
			}
			out := "F" + target.OutputType + "Handle"
			body := g.read("Handle", o.Name, 0) + "    if(!Data.Snapshot->IsType(Data.Index," + unrealText(target.Name) + "))return EGameDataQueryResult::TypeMismatch;\n    Value=FGameDataBlueprintAccess::CastRecord<" + out + ">(Handle);return EGameDataQueryResult::Success;\n"
			g.function("As"+o.OutputType+"To"+target.OutputType, ", const "+handle+"& Handle", out, "Value", body, false)
		}
		if o.Collection == "" {
			continue
		}
		body = g.current() + "    const auto& Indices=Data.Snapshot->All(" + unrealText(o.Name) + ");\n    Values.Reserve(Indices.Num());for(int32 Index:Indices)Values.Add(FGameDataBlueprintAccess::Record<" + handle + ">(Data.Holder,*Data.Snapshot,Index));return EGameDataQueryResult::Success;\n"
		g.function("GetAll"+pascal(o.Collection), "", "TArray<"+handle+">", "Values", body, false)
		g.function("Count"+pascal(o.Collection), "", "int32", "Count", g.current()+"    Count=Data.Snapshot->All("+unrealText(o.Name)+").Num();return EGameDataQueryResult::Success;\n", true)
		specs := []*Index{{Fields: o.Key, Unique: true}}
		specs = append(specs, o.Indexes...)
		for _, idx := range specs {
			name := "Find" + o.OutputType
			if idx.Name != "" {
				name = "Find" + o.OutputType + "By" + pascal(idx.Name)
				if idx.Unique {
					name = "FindUnique" + o.OutputType + "By" + pascal(idx.Name)
				}
			}
			args, keys := "", ""
			ptrs := []string{}
			names := unrealKeyFields(d.Schema, o, idx.Fields)
			for i, path := range idx.Fields {
				t := d.Schema.Resolve(o, path)
				if idx.Each {
					t = t.Element
				}
				param := names[i]
				if len(idx.Fields) == 1 {
					param = "Key"
				}
				a, b := g.keyPart(t, param, i)
				args += a
				keys += b
				ptrs = append(ptrs, fmt.Sprintf("&Part%d", i))
			}
			body := g.current() + keys + fmt.Sprintf("    const auto& Indices=Data.Snapshot->Find(%s,%s,GameData::Private::Composite({%s}));\n", unrealText(o.Name), unrealText(idx.Name), strings.Join(ptrs, ","))
			out, outName := handle, "Value"
			if idx.Unique {
				body += "    if(Indices.IsEmpty())return EGameDataQueryResult::NotFound;\n    Value=FGameDataBlueprintAccess::Record<" + handle + ">(Data.Holder,*Data.Snapshot,Indices[0]);\n"
			} else {
				out = "TArray<" + handle + ">"
				outName = "Values"
				body += "    Values.Reserve(Indices.Num());for(int32 Index:Indices)Values.Add(FGameDataBlueprintAccess::Record<" + handle + ">(Data.Holder,*Data.Snapshot,Index));\n"
			}
			g.function(name, args, out, outName, body+"    return EGameDataQueryResult::Success;\n", false)
		}
	}
	for _, h := range g.handles {
		if h.object != "" {
			continue
		}
		t := h.typ
		prefix := strings.TrimSuffix(strings.TrimPrefix(h.name, "F"), "Handle")
		path := strings.TrimSuffix(prefix, t.Shape)
		begin := g.read("Handle", "", h.id) + "    if(Data.Value->Kind()!=GameData::Private::ECellKind::" + t.Shape + ")return EGameDataQueryResult::TypeMismatch;\n"
		g.function("Count"+prefix, ", const "+h.name+"& Handle", "int32", "Count", begin+"    Count=Data.Value->Children().Values.Num();return EGameDataQueryResult::Success;\n", true)
		body := begin + "    if(!Data.Value->Children().Values.IsValidIndex(Index))return EGameDataQueryResult::NotFound;\n    const auto& Cell=Data.Value->Children().Values[Index];\n"
		g.function("Get"+prefix+"At", ", const "+h.name+"& Handle, int32 Index", g.outType(t.Element, path+"Element", nil), "Value", body+g.assign(t.Element, path+"Element", "Cell", "Handle", "Index", "Value", nil), t.Element.Shape == "Scalar")
		if t.Element.Nullable {
			g.function("Has"+prefix+"At", ", const "+h.name+"& Handle, int32 Index", "bool", "HasValue", body+"    HasValue=!Cell.IsNull();return EGameDataQueryResult::Success;\n", true)
		}
		if t.Shape == "Map" {
			g.function("Get"+prefix+"KeyAt", ", const "+h.name+"& Handle, int32 Index", "FString", "Key", begin+"    if(!Data.Value->Children().Names.IsValidIndex(Index))return EGameDataQueryResult::NotFound;\n    Key=Data.Value->Children().Names[Index];return EGameDataQueryResult::Success;\n", true)
			body = begin + "    const int32* Index=Data.Value->Children().Lookup.Find(Key);if(!Index)return EGameDataQueryResult::NotFound;\n    const auto& Cell=Data.Value->Children().Values[*Index];\n"
			g.function("Find"+prefix, ", const "+h.name+"& Handle, const FString& Key", g.outType(t.Element, path+"Element", nil), "Value", body+g.assign(t.Element, path+"Element", "Cell", "Handle", "*Index", "Value", nil), t.Element.Shape == "Scalar")
		}
	}
	g.header.WriteString("};\n")
	if g.err != nil {
		return nil, g.err
	}
	return map[string][]byte{mod + "Blueprint.h": []byte(g.header.String()), mod + "Blueprint.cpp": []byte(g.body.String())}, nil
}
