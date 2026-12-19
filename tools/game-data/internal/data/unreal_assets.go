package data

import (
	"fmt"
	"strings"
)

// Target bindings keep engine types out of the common schema and other outputs.
type UnrealAssetBinding struct {
	Class   string `yaml:"class"`
	Kind    string `yaml:"kind"`
	CppType string `yaml:"cppType"`
}
type UnrealAssetField struct {
	Object, Field, Class, Kind, CppType string
}

var unrealAssetHeaders = map[string]string{
	"UObject":            "UObject/Object.h",
	"AActor":             "GameFramework/Actor.h",
	"UStaticMesh":        "Engine/StaticMesh.h",
	"USkeletalMesh":      "Engine/SkeletalMesh.h",
	"UTexture2D":         "Engine/Texture2D.h",
	"USoundBase":         "Sound/SoundBase.h",
	"UMaterialInterface": "Materials/MaterialInterface.h",
	"UAnimSequence":      "Animation/AnimSequence.h",
}

func normalizeUnrealAssets(u *UnrealOutput) error {
	for name, b := range u.Assets {
		if b.Kind == "" {
			b.Kind = "object"
		}
		if b.CppType == "" {
			b.CppType = "UObject"
		}
		if b.Kind != "object" && b.Kind != "class" {
			return unrealBindingError("UNREAL_ASSET_BINDING", fmt.Sprintf("output.unreal.assets.%s.kind는 object 또는 class입니다", name), name)
		}
		if !strings.HasPrefix(b.Class, "/") || !strings.Contains(b.Class, ".") || strings.ContainsAny(b.Class, "\n\r\"\x00") {
			return unrealBindingError("UNREAL_ASSET_BINDING", fmt.Sprintf("output.unreal.assets.%s.class는 클래스 object path가 필요합니다", name), name)
		}
		if unrealAssetHeaders[b.CppType] == "" {
			return unrealBindingError("UNREAL_ASSET_BINDING", fmt.Sprintf("output.unreal.assets.%s.cppType: 지원하는 엔진 기반 클래스를 사용합니다 (커스텀 클래스는 UObject/AActor 기반 + class 경로): %s", name, b.CppType), name)
		}
		u.Assets[name] = b
	}
	return nil
}
func unrealBindingError(code, message, name string) error {
	d := diag(code, message, "output", nil)
	if i := strings.LastIndex(name, "."); i >= 0 {
		d.Entity = name[:i]
		d.FieldPath = name[i+1:]
	} else {
		d.FieldPath = name
	}
	return &DataError{d}
}

func unrealAssetForField(s *Schema, cfg Output, o *Object, f *Field) (*UnrealAssetBinding, error) {
	var selected *UnrealAssetBinding
	for _, candidate := range s.Objects {
		if candidate.Name != o.Name && !s.Assignable(o, candidate) {
			continue
		}
		b, ok := cfg.Unreal.Assets[candidate.Name+"."+f.Name]
		if !ok {
			continue
		}
		if selected != nil && *selected != b {
			return nil, unrealBindingError("UNREAL_ASSET_BINDING_CONFLICT", o.Name+"."+f.Name+": 상속/인터페이스 에셋 바인딩이 서로 다릅니다", o.Name+"."+f.Name)
		}
		copy := b
		selected = &copy
	}
	return selected, nil
}
func unrealAssetFields(s *Schema, cfg Output) ([]UnrealAssetField, error) {
	for name := range cfg.Unreal.Assets {
		i := strings.LastIndex(name, ".")
		if i < 1 {
			return nil, unrealBindingError("UNREAL_ASSET_BINDING", "에셋 바인딩은 object.field 이름을 사용합니다: "+name, name)
		}
		o := s.Get(name[:i])
		if o == nil || o.Field(name[i+1:]) == nil {
			return nil, unrealBindingError("UNREAL_ASSET_BINDING", "스키마 필드가 없습니다: "+name, name)
		}
	}
	out := []UnrealAssetField{}
	for _, o := range s.Objects {
		for _, f := range o.Fields {
			b, err := unrealAssetForField(s, cfg, o, f)
			if err != nil {
				return nil, err
			}
			if b == nil {
				if f.AssetType != "" || f.AddressTarget != "" {
					return nil, unrealBindingError("UNREAL_ASSET_BINDING", o.Name+"."+f.Name+": Unreal 에셋 바인딩을 명시합니다", o.Name+"."+f.Name)
				}
				continue
			}
			if f.IgnoreOutput || f.Type.Shape != "Scalar" || f.Type.Scalar != "System.String" {
				return nil, unrealBindingError("UNREAL_UNSUPPORTED_TYPE", o.Name+"."+f.Name+": 에셋 바인딩은 출력 문자열 필드에 지정합니다", o.Name+"."+f.Name)
			}
			out = append(out, UnrealAssetField{o.Name, f.Name, b.Class, b.Kind, b.CppType})
		}
	}
	return out, nil
}
func unrealAssetPublic(b *UnrealAssetBinding, nullable bool) string {
	typ := "TSoftObjectPtr<" + b.CppType + ">"
	if b.Kind == "class" {
		typ = "TSoftClassPtr<" + b.CppType + ">"
	}
	if nullable {
		typ = "TOptional<" + typ + ">"
	}
	return typ
}
func unrealAssetGetter(b *UnrealAssetBinding, nullable bool, cell string) string {
	if nullable {
		return "(" + cell + ".IsNull() ? " + unrealAssetPublic(b, true) + "() : " + unrealAssetPublic(b, true) + "(" + unrealAssetGetter(b, false, cell) + "))"
	}
	return unrealAssetPublic(b, false) + "(" + cell + ".Get<GameData::Private::FAsset>().Path)"
}
func unrealAssetRead(b *UnrealAssetBinding, nullable bool, raw, path string) string {
	if nullable {
		return "(" + raw + ".bHasValue ? " + unrealAssetRead(b, false, raw+".Value", path) + " : FCell())"
	}
	chosen, other := "Object", "Class"
	if b.Kind == "class" {
		chosen, other = other, chosen
	}
	return "[&]() { FCell Cell(FAsset{" + raw + ".Key, " + raw + "." + chosen + ".ToSoftObjectPath(), " + unrealBool(b.Kind == "class") + "}); if (!Cell.IsValid() || !" + raw + "." + other + ".IsNull()) ReadError(Errors, " + path + ", TEXT(\"Invalid asset reference\")); return Cell; }()"
}
