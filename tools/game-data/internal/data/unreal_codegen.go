package data

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

var unrealScalars = map[string]string{"System.String": "FString", "System.Char": "FString", "System.Boolean": "bool", "System.SByte": "int8", "System.Byte": "uint8", "System.Int16": "int16", "System.UInt16": "uint16", "System.Int32": "int32", "System.UInt32": "uint32", "System.Int64": "int64", "System.UInt64": "uint64", "System.Single": "float", "System.Double": "double", "System.Decimal": "FGameDataDecimal"}

type unrealCodegen struct {
	schema  *Schema
	cfg     Output
	body    strings.Builder
	emitted map[string]bool
	active  map[string]bool
	names   map[string]bool
	origin  string
}

func (g *unrealCodegen) structure(name, base, body string) error {
	lower := strings.ToLower(name)
	if g.names[lower] {
		return failure("UNREAL_NAME_CONFLICT", "생성 wrapper 이름 충돌: "+name, "output", nil)
	}
	g.names[lower] = true
	fmt.Fprintf(&g.body, "// game-data: %s\nUSTRUCT(BlueprintType)\nstruct %s_API %s%s\n{\n    GENERATED_BODY()\n%s};\n\n", g.origin, strings.ToUpper(g.cfg.Unreal.Module), name, base, body)
	return nil
}
func (g *unrealCodegen) typ(t *Type, path string) (string, error) {
	if t.Nullable {
		copy := *t
		copy.Nullable = false
		inner, err := g.typ(&copy, path+"Value")
		if err != nil {
			return "", err
		}
		name := "F" + path + "Optional"
		err = g.structure(name, "", "    UPROPERTY(EditAnywhere, Category=\"Game Data\") bool bHasValue = false;\n    UPROPERTY(EditAnywhere, Category=\"Game Data\") "+inner+" Value{};\n")
		return name, err
	}
	switch t.Shape {
	case "Object":
		if err := g.object(g.schema.Get(t.Value)); err != nil {
			return "", err
		}
		return "F" + g.schema.Get(t.Value).OutputType, nil
	case "List", "Map":
		inner, err := g.typ(t.Element, path+"Element")
		if err != nil {
			return "", err
		}
		if t.Shape == "Map" {
			entry := "F" + path + "Entry"
			if err = g.structure(entry, "", "    UPROPERTY(EditAnywhere, Category=\"Game Data\") FString Key;\n    UPROPERTY(EditAnywhere, Category=\"Game Data\") "+inner+" Value{};\n"); err != nil {
				return "", err
			}
			inner = entry
		}
		name := "F" + path + "Values"
		err = g.structure(name, "", "    UPROPERTY(EditAnywhere, Category=\"Game Data\") TArray<"+inner+"> Values;\n")
		return name, err
	case "Scalar":
		if t.Enum != nil {
			return "F" + strings.TrimPrefix(unrealEnumName(t.Enum.Name, g.cfg), "E") + "Value", nil
		}
		if s := unrealScalars[t.Scalar]; s != "" {
			return s, nil
		}
	}
	return "", failure("UNREAL_UNSUPPORTED_TYPE", path+": "+t.Shape+" "+t.Scalar, "output", nil)
}
func (g *unrealCodegen) object(o *Object) error {
	previous := g.origin
	g.origin = o.Name
	defer func() { g.origin = previous }()
	if g.emitted[o.Name] {
		return nil
	}
	if g.active[o.Name] {
		return failure("UNREAL_UNSUPPORTED_TYPE", "순환 값 객체: "+o.Name, "output", nil)
	}
	g.active[o.Name] = true
	var body strings.Builder
	for _, f := range o.Fields {
		if f.IgnoreOutput {
			continue
		}
		g.origin = o.Name + "." + f.Name
		asset, err := unrealAssetForField(g.schema, g.cfg, o, f)
		if err != nil {
			return err
		}
		var typ string
		if asset != nil {
			typ = "FGameDataAssetReference"
			if f.Type.Nullable {
				typ = "F" + o.OutputType + f.Property + "Optional"
				err = g.structure(typ, "", "    UPROPERTY(EditAnywhere, Category=\"Game Data\") bool bHasValue = false;\n    UPROPERTY(EditAnywhere, Category=\"Game Data\") FGameDataAssetReference Value;\n")
			}
		} else {
			typ, err = g.typ(f.Type, o.OutputType+f.Property)
		}
		if err != nil {
			return err
		}
		fmt.Fprintf(&body, "    // game-data: %s.%s\n    UPROPERTY(EditAnywhere, Category=\"Game Data\") %s %s{};\n", o.Name, f.Name, typ, f.Property)
	}
	base := ""
	if o.Collection != "" && !o.Abstract && !o.Interface {
		base = " : public FTableRowBase"
	}
	g.origin = o.Name
	if err := g.structure("F"+o.OutputType, base, body.String()); err != nil {
		return err
	}
	g.active[o.Name] = false
	g.emitted[o.Name] = true
	return nil
}
func UnrealCode(d *Mapped, cfg Output, p *UnrealPackage) (map[string][]byte, error) {
	g := &unrealCodegen{schema: d.Schema, cfg: cfg, emitted: map[string]bool{}, active: map[string]bool{}, names: map[string]bool{}}
	for _, en := range p.Enums {
		g.origin = "enum." + en.CLRName
		fmt.Fprintf(&g.body, "// game-data: %s\n", g.origin)
		fmt.Fprintf(&g.body, "enum class %s : %s\n{\n", en.UnrealName, unrealScalars[en.Underlying])
		narrow := true
		seen := map[string]bool{}
		for _, m := range sortedKeys(en.Members) {
			n := en.Members[m]
			fmt.Fprintf(&g.body, "    %s = %s,\n", m, unrealIntegerLiteral(n, en.Underlying))
			_, err := strconv.ParseUint(n, 10, 8)
			if err != nil || seen[n] {
				narrow = false
			}
			seen[n] = true
		}
		g.body.WriteString("};\n\n")
		if narrow {
			fmt.Fprintf(&g.body, "UENUM(BlueprintType)\nenum class %sBlueprint : uint8\n{\n", en.UnrealName)
			for _, m := range sortedKeys(en.Members) {
				fmt.Fprintf(&g.body, "    %s = %s,\n", m, en.Members[m])
			}
			g.body.WriteString("};\n\n")
		}
		// Descriptor member name retains alias identity independently of its numeric value.
		if err := g.structure("F"+strings.TrimPrefix(en.UnrealName, "E")+"Value", "", "    UPROPERTY(EditAnywhere, Category=\"Game Data\") "+unrealScalars[en.Underlying]+" Value{};\n    UPROPERTY(EditAnywhere, Category=\"Game Data\") FString Member;\n"); err != nil {
			return nil, err
		}
	}
	for _, o := range d.Schema.Objects {
		if err := g.object(o); err != nil {
			return nil, err
		}
	}
	mod := cfg.Unreal.Module
	header := "// Generated by game-data. Extend in separate consumer files.\n#pragma once\n#include \"CoreMinimal.h\"\n#include \"Engine/DataTable.h\"\n#include \"GameDataValues.h\"\n#include \"GameDataAssetReference.h\"\n#include \"" + mod + "Types.generated.h\"\n\n" + g.body.String()
	files := map[string][]byte{
		mod + "Types.h":    []byte(header),
		mod + ".Build.cs":  []byte("using UnrealBuildTool;\npublic class " + mod + " : ModuleRules\n{\n    public " + mod + "(ReadOnlyTargetRules Target) : base(Target)\n    {\n        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;\n        PublicDependencyModuleNames.AddRange(new[] { \"Core\", \"CoreUObject\", \"Engine\", \"GameDataRuntime\" });\n        PublicIncludePaths.Add(ModuleDirectory);\n    }\n}\n"),
		mod + "Module.cpp": []byte("#include \"Modules/ModuleManager.h\"\n#include \"" + mod + "Types.h\"\nIMPLEMENT_MODULE(FDefaultModuleImpl, " + mod + ")\n"),
		mod + "Schema.h":   []byte("// Generated schema identity; independent of row values.\n#pragma once\n#include \"CoreMinimal.h\"\nnamespace " + mod + " { inline constexpr const TCHAR* SchemaFingerprint = TEXT(\"" + p.SchemaFingerprint + "\"); inline constexpr int32 ProtocolVersion = 1; }\n"),
	}
	var registration strings.Builder
	fmt.Fprintf(&registration, "#include \"Modules/ModuleManager.h\"\n#include \"GameDataSchema.h\"\n#include \"%sTypes.h\"\n#include \"%sSchema.h\"\nclass F%sModule : public IModuleInterface\n{\npublic:\n    void StartupModule() override\n    {\n        FGameDataSchemaDescriptor Descriptor;\n        Descriptor.Fingerprint = %s::SchemaFingerprint;\n", mod, mod, mod, mod)
	for _, o := range d.Schema.Entities() {
		fmt.Fprintf(&registration, "        Descriptor.RowTypes.Add(TEXT(\"%s\"), F%s::StaticStruct());\n", o.Name, o.OutputType)
	}
	fmt.Fprintf(&registration, "        if (!FGameDataSchemas::Register(MoveTemp(Descriptor))) { UE_LOG(LogTemp, Fatal, TEXT(\"Duplicate game-data schema registration\")); }\n    }\n    void ShutdownModule() override { FGameDataSchemas::Unregister(%s::SchemaFingerprint); }\n};\nIMPLEMENT_MODULE(F%sModule, %s)\n", mod, mod, mod)
	moduleText := registration.String()
	moduleText = strings.Replace(moduleText, "class F"+mod+"Module", "void Configure"+mod+"(FGameDataSchemaDescriptor& Descriptor);\nclass F"+mod+"Module", 1)
	moduleText = strings.Replace(moduleText, "        if (!FGameDataSchemas::Register", "        Configure"+mod+"(Descriptor);\n        if (!FGameDataSchemas::Register", 1)
	files[mod+"Module.cpp"] = []byte(moduleText)
	catalogFiles, err := UnrealCatalogCode(d, cfg)
	if err != nil {
		return nil, err
	}
	bpFiles, err := UnrealBlueprintCode(d, cfg, p, g.names)
	if err != nil {
		return nil, err
	}
	for name, bytes := range bpFiles {
		files[name] = bytes
	}
	for name, bytes := range catalogFiles {
		files[name] = bytes
	}
	return files, nil
}
func GenerateUnreal(ctx context.Context, d *Mapped, cfg Config, overlays ...*UnrealNativeOverlay) (map[string]map[string][]byte, Report, error) {
	p, err := UnrealTransfer(d, cfg.Output)
	if err != nil {
		return nil, Report{}, enrichUnrealError(err, cfg)
	}
	if len(overlays) > 0 {
		if err = applyUnrealNativeOverlay(p, overlays[0]); err != nil {
			return nil, Report{}, err
		}
	}
	files, err := UnrealCode(d, cfg.Output, p)
	if err != nil {
		return nil, Report{}, enrichUnrealError(err, cfg)
	}
	compiled, err := CompileUnreal(ctx, cfg, files)
	if err != nil || !compiled.IsValid {
		return nil, compiled, err
	}
	bytes, err := json.MarshalIndent(p, "", "  ")
	if err != nil {
		return nil, Report{}, err
	}
	return map[string]map[string][]byte{cfg.Output.Unreal.Code: files, cfg.Output.Unreal.Data: {"catalog.gamedata.json": append(bytes, '\n')}}, compiled, nil
}

// A disposable consumer compiles before the output planner sees any final bytes.
// No existing game source, generated file, or asset is changed on UHT/UBT failure.
func CompileUnreal(ctx context.Context, cfg Config, files map[string][]byte) (Report, error) {
	return compileUnreal(ctx, cfg, files, nil)
}

// afterBuild lets integration tests exercise the compiled disposable consumer
// before its cleanup; production generation only performs the compile gate.
func compileUnreal(ctx context.Context, cfg Config, files map[string][]byte, afterBuild func(string) error) (Report, error) {
	if cfg.Host.Engine == "" {
		return Report{}, fmt.Errorf("host.engine 또는 GAME_DATA_UNREAL_ENGINE이 필요합니다")
	}
	build := filepath.Join(cfg.Host.Engine, "Engine/Build/BatchFiles/Mac/Build.sh")
	if _, err := os.Stat(build); err != nil {
		return Report{}, err
	}
	if _, err := os.Stat(filepath.Join(cfg.Host.Plugin, "GameData.uplugin")); err != nil {
		return Report{}, err
	}
	dir, err := os.MkdirTemp("", "game-data-unreal-compile-")
	if err != nil {
		return Report{}, err
	}
	defer os.RemoveAll(dir)
	dir, err = filepath.EvalSymlinks(dir)
	if err != nil {
		return Report{}, err
	}
	mod := cfg.Output.Unreal.Module
	src := filepath.Join(dir, "Source", mod)
	if err = os.MkdirAll(src, 0755); err != nil {
		return Report{}, err
	}
	for name, b := range files {
		if !safeName(name) {
			return Report{}, fmt.Errorf("잘못된 생성 파일: %s", name)
		}
		if err = os.WriteFile(filepath.Join(src, name), b, 0644); err != nil {
			return Report{}, err
		}
	}
	project := map[string]any{"FileVersion": 3, "Modules": []any{map[string]any{"Name": mod, "Type": "Runtime", "LoadingPhase": "Default"}}, "Plugins": []any{map[string]any{"Name": "GameData", "Enabled": true}}}
	if err = os.MkdirAll(filepath.Join(dir, "Plugins"), 0755); err != nil {
		return Report{}, err
	}
	if err = copyUnrealPlugin(cfg.Host.Plugin, filepath.Join(dir, "Plugins", "GameData")); err != nil {
		return Report{}, err
	}

	b, _ := json.Marshal(project)
	projectPath := filepath.Join(dir, "GameDataVerify.uproject")
	if err = os.WriteFile(projectPath, b, 0644); err != nil {
		return Report{}, err
	}
	target := "using UnrealBuildTool;\npublic class GameDataVerifyEditorTarget : TargetRules { public GameDataVerifyEditorTarget(TargetInfo Target) : base(Target) { Type = TargetType.Editor; DefaultBuildSettings = BuildSettingsVersion.Latest; IncludeOrderVersion = EngineIncludeOrderVersion.Latest; ExtraModuleNames.Add(\"" + mod + "\"); } }\n"
	if err = os.WriteFile(filepath.Join(dir, "Source/GameDataVerifyEditor.Target.cs"), []byte(target), 0644); err != nil {
		return Report{}, err
	}
	output, exit, err := runUnrealTool(ctx, cfg.Host.TimeoutSeconds, build, []string{"GameDataVerifyEditor", "Mac", "Development", "-Project=" + projectPath, "-architecture=arm64", "-NoHotReloadFromIDE", "-NoUBTMakefiles", "-WaitMutex", "-NoUBA"})
	if err != nil {
		return Report{}, err
	}
	if exit != 0 {
		return report(unrealCompileDiagnostics(output, cfg, files)), nil
	}
	if afterBuild != nil {
		if err := afterBuild(projectPath); err != nil {
			return Report{}, err
		}
	}
	return report(nil), nil
}

// Compile a private source copy. Building through a symlink would replace the
// installed plugin's dylibs with temporary-project rpaths, breaking an open Editor.
func copyUnrealPlugin(source, destination string) error {
	for _, name := range []string{"GameData.uplugin", "Source", "Config", "Resources"} {
		root := filepath.Join(source, name)
		if _, err := os.Stat(root); os.IsNotExist(err) {
			continue
		} else if err != nil {
			return err
		}
		err := filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
			if err != nil {
				return err
			}
			rel, err := filepath.Rel(source, path)
			if err != nil {
				return err
			}
			out := filepath.Join(destination, rel)
			if entry.IsDir() {
				return os.MkdirAll(out, 0755)
			}
			if entry.Type()&os.ModeSymlink != 0 {
				return fmt.Errorf("플러그인 소스의 심볼릭 링크는 지원하지 않습니다: %s", path)
			}
			bytes, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			if err = os.MkdirAll(filepath.Dir(out), 0755); err != nil {
				return err
			}
			return os.WriteFile(out, bytes, 0644)
		})
		if err != nil {
			return err
		}
	}
	return nil
}

func unrealIntegerLiteral(value, underlying string) string {
	if underlying == "System.UInt64" {
		return value + "ULL"
	}
	if underlying == "System.Int64" {
		if value == "-9223372036854775808" {
			return "(-9223372036854775807LL - 1)"
		}
		return value + "LL"
	}
	if underlying == "System.UInt32" {
		return value + "U"
	}
	return value
}
