package data

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func unrealTestOutput(dir string) Output {
	return Output{Catalog: "GameCatalog", Unreal: &UnrealOutput{Module: "TestData", Code: filepath.Join(dir, "TestData"), Data: filepath.Join(dir, "Transfer")}}
}
func TestUnrealTransferPreservesModeling(t *testing.T) {
	p := modelingProject(t)
	d := Map(context.Background(), p.Schema, p.Inputs)
	assertValid(t, d.Report)
	cfg := unrealTestOutput(t.TempDir())
	packet, err := UnrealTransfer(d, cfg)
	if err != nil {
		t.Fatal(err)
	}
	if packet.ProtocolVersion != 1 || len(packet.Records) != 4 {
		t.Fatalf("record count %d", len(packet.Records))
	}
	for _, record := range packet.Records {
		obj := d.Schema.Get(record.Type)
		var row *Node
		for _, n := range d.Rows[obj.Name] {
			if key(n, obj.Key) == record.KeyToken {
				row = n
			}
		}
		if row == nil || record.Value.Canonical != row.Canonical() || !reflect.DeepEqual(record.Source, row.Source) {
			t.Fatalf("lost row: %+v", record)
		}
	}
	code, err := UnrealCode(d, cfg, packet)
	if err != nil {
		t.Fatal(err)
	}
	d.Rows["tool"][0].At("label").Value = "Changed"
	changed, err := UnrealTransfer(d, cfg)
	if err != nil {
		t.Fatal(err)
	}
	code2, err := UnrealCode(d, cfg, changed)
	if err != nil {
		t.Fatal(err)
	}
	if changed.ContentFingerprint == packet.ContentFingerprint || changed.SchemaFingerprint != packet.SchemaFingerprint || !reflect.DeepEqual(code, code2) {
		t.Fatal("data edit changed code/schema or did not change content fingerprint")
	}
}
func TestUnrealExactWireAndKeys(t *testing.T) {
	fixtures := []struct {
		nodes []*Node
		token string
	}{
		{[]*Node{{Value: "A"}, {Value: "a|한글"}}, `["A","a|한글"]`},
		{[]*Node{{Value: "<>&\n\"\\\u2028"}}, `["\u003c\u003e\u0026\n\"\\\u2028"]`},
		{[]*Node{{Value: uint64(18446744073709551615)}, {Value: json.Number("79228162514264337593543950335")}}, `[18446744073709551615,79228162514264337593543950335]`},
		{[]*Node{{Value: enumValue{"Alias", "-9223372036854775808"}}}, `[-9223372036854775808]`},
	}
	for _, f := range fixtures {
		if got := composite(f.nodes); got != f.token {
			t.Fatalf("%q != %q", got, f.token)
		}
		if len(unrealRowName(f.token)) != 67 {
			t.Fatal("RowName")
		}
		for _, n := range f.nodes {
			v := unrealValue(n)
			b, err := json.Marshal(v)
			if err != nil {
				t.Fatal(err)
			}
			var round UnrealValue
			if err = json.Unmarshal(b, &round); err != nil {
				t.Fatal(err)
			}
			if round.Canonical != n.Canonical() {
				t.Fatal("precision lost")
			}
		}
	}
	ordered := &Node{Value: map[string]*Node{"z": {Value: 1}, "a": {Value: 2}}, Order: []string{"z", "a"}}
	if unrealValue(ordered).Fields[0].Name != "z" {
		t.Fatal("map order lost")
	}
	if unrealValue(&Node{Value: nil}).Kind != "null" || unrealValue(&Node{Value: false}).Kind != "bool" {
		t.Fatal("null/default conflated")
	}
}
func TestUnrealConfig(t *testing.T) {
	dir := t.TempDir()
	writeTest(t, dir, "schema.yaml", mustRead(t, "../../examples/yaml/schema.yaml"))
	base := "schema: {declaration: yaml, file: ./schema.yaml}\noutput: {unreal: {code: ./TestData, data: ./Transfer, module: TestData}}\nhost: {kind: unreal-editor, project: ./Demo.uproject, plugin: ./Plugin}\n"
	config := writeTest(t, dir, "game-data.yaml", base)
	p, err := LoadProject(context.Background(), config, true)
	if err != nil {
		t.Fatal(err)
	}
	if p.Config.Output.CSharp != "" || p.Config.Output.Unreal.Code != filepath.Join(dir, "TestData") {
		t.Fatal(p.Config)
	}
	for _, bad := range []string{strings.Replace(base, "module: TestData", "module: TestData, typo: true", 1), strings.Replace(base, "module: TestData", "module: bad-name", 1), strings.Replace(base, "kind: unreal-editor", "kind: dotnet", 1), strings.Replace(base, "Demo.uproject", "Demo", 1), strings.Replace(base, "code: ./TestData", "code: ./Wrong", 1)} {
		writeTest(t, dir, "game-data.yaml", bad)
		if _, err := LoadProject(context.Background(), config, true); err == nil {
			t.Fatal("accepted", bad)
		}
	}
}
func TestUnrealLocksAllOutputRoots(t *testing.T) {
	dir := t.TempDir()
	p := &Project{Config: Config{Output: unrealTestOutput(dir)}}
	roots, err := outputRoots(p, "all")
	if err != nil || len(roots) != 2 {
		t.Fatal(roots, err)
	}
	release, err := lockOutputRoots(roots)
	if err != nil {
		t.Fatal(err)
	}
	if close, err := lockOutputRoots(roots); err == nil {
		close()
		t.Fatal("concurrent generation accepted")
	}
	if close, err := lockOutputRoots([]string{filepath.Join(roots[0], "child")}); err == nil {
		close()
		t.Fatal("nested concurrent output accepted")
	}
	if close, err := lockOutputRoots([]string{filepath.Dir(roots[0])}); err == nil {
		close()
		t.Fatal("ancestor concurrent output accepted")
	}
	release()
	close, err := lockOutputRoots(roots)
	if err != nil {
		t.Fatal("lock leaked", err)
	}
	close()
	alias := filepath.Join(dir, "alias")
	if err = os.Symlink(dir, alias); err != nil {
		t.Fatal(err)
	}
	a, _ := canonicalOutputRoot(filepath.Join(alias, "TestData"))
	b, _ := canonicalOutputRoot(filepath.Join(dir, "TestData"))
	if a != b {
		t.Fatal("symlink escaped lock")
	}
	p.Config.Output.Unreal.Data = filepath.Join(p.Config.Output.Unreal.Code, "Nested")
	if _, err = outputRoots(p, "unreal"); err != nil {
		t.Fatal("distinct nested roots must remain compatible", err)
	}
	p.Config.Output.Unreal.Data = p.Config.Output.Unreal.Code
	if _, err = outputRoots(p, "unreal"); err == nil {
		t.Fatal("duplicate manifest root accepted")
	}
}
func TestUnrealCompileFailurePreservesOutputs(t *testing.T) {
	dir := t.TempDir()
	p := modelingProject(t)
	p.Config.Output = unrealTestOutput(dir)
	p.Config.Host = Host{Kind: "unreal-editor", Engine: filepath.Join(dir, "Engine with spaces"), Plugin: filepath.Join(dir, "Plugin"), TimeoutSeconds: 10, Project: filepath.Join(dir, "Demo.uproject")}
	for _, path := range []string{filepath.Join(p.Config.Host.Engine, "Engine/Build/BatchFiles/Mac"), p.Config.Host.Plugin, p.Config.Output.Unreal.Code} {
		if err := os.MkdirAll(path, 0755); err != nil {
			t.Fatal(err)
		}
	}
	script := writeTest(t, p.Config.Host.Engine, "Engine/Build/BatchFiles/Mac/Build.sh", "#!/bin/sh\necho 'deliberate UHT failure'\nexit 9\n")
	if err := os.Chmod(script, 0755); err != nil {
		t.Fatal(err)
	}
	writeTest(t, p.Config.Host.Plugin, "GameData.uplugin", "{}")
	existing := writeTest(t, p.Config.Output.Unreal.Code, "Custom.cpp", "// user code\n")
	plan, err := Generate(context.Background(), p, "unreal", true)
	if err != nil {
		t.Fatal(err)
	}
	if plan.IsValid {
		t.Fatal("accepted compiler failure")
	}
	hasCode(t, plan.Report, "UNREAL_COMPILE")
	if got := mustRead(t, existing); got != "// user code\n" {
		t.Fatal("user file changed")
	}
	if _, err := os.Stat(p.Config.Output.Unreal.Data); !os.IsNotExist(err) {
		t.Fatal("published despite compile failure", err)
	}
}
func TestUnrealNameCollision(t *testing.T) {
	p := modelingProject(t)
	d := Map(context.Background(), p.Schema, p.Inputs)
	cfg := unrealTestOutput(t.TempDir())
	d.Schema.Get("tool").Fields[0].Property = "GameDataKeyToken"
	if _, err := UnrealTransfer(d, cfg); err == nil || !strings.Contains(err.Error(), "충돌") {
		t.Fatal(err)
	}
}

func TestUnrealMaterialNameConflictBeforeCompile(t *testing.T) {
	p := modelingProject(t)
	d := Map(context.Background(), p.Schema, p.Inputs)
	d.Schema.Get("tool").OutputType = "Material"
	_, err := UnrealTransfer(d, unrealTestOutput(t.TempDir()))
	if err == nil || !strings.Contains(err.Error(), "FMaterial") {
		t.Fatal(err)
	}
}

func TestUnrealEngineTypes(t *testing.T) {
	engine := os.Getenv("GAME_DATA_UNREAL_ENGINE")
	if engine == "" {
		t.Skip("requires UE 5.9 macOS arm64: GAME_DATA_UNREAL_ENGINE")
	}
	dir := t.TempDir()
	schema, err := filepath.Abs("testdata/unreal/schema.yaml")
	if err != nil {
		t.Fatal(err)
	}
	rows, _ := filepath.Abs("testdata/unreal/rows.yaml")
	config := writeTest(t, dir, "game-data.yaml", "schema: {declaration: yaml, file: "+schema+"}\ninput: {include: ["+rows+"]}\n")
	p, err := LoadProject(context.Background(), config, false)
	if err != nil {
		t.Fatal(err)
	}
	runUnrealConsumer(t, p, mustRead(t, "testdata/unreal/types-consumer.cpp"))
}

func TestUnrealEngineModeling(t *testing.T) {
	if os.Getenv("GAME_DATA_UNREAL_ENGINE") == "" {
		t.Skip("requires UE 5.9 macOS arm64: GAME_DATA_UNREAL_ENGINE")
	}
	p := modelingProject(t)
	contractField := *p.Schema.Get("named").Fields[0]
	p.Schema.Objects = append(p.Schema.Objects, &Object{Name: "identifiable", Interface: true, Collection: "identifiableEntries", Key: []string{"code"}, Fields: []*Field{&contractField}})
	for _, name := range []string{"tool", "supply"} {
		o := p.Schema.Get(name)
		o.Implements = append(o.Implements, "identifiable")
	}
	p.Schema.Normalize()
	d := Map(context.Background(), p.Schema, p.Inputs)
	assertValid(t, d.Report)
	t.Run("go parity", func(t *testing.T) {
		goRuntimeForTest(t)
		files, err := GenerateGo(d, "catalog", "DataCatalog")
		if err != nil {
			t.Fatal(err)
		}
		runGoProgram(t, map[string]map[string][]byte{"catalog": files}, `package main
import "gamedataverify/catalog"
func main(){c:=catalog.NewDataCatalog();if c.IdentifiableEntries().Len()!=3 || c.IdentifiableEntries().MustGet("hammer")!=c.Tools().MustGet("hammer") {panic("multiple interface identity")}}`)
	})
	t.Run("csharp parity", func(t *testing.T) {
		integrationRoot(t)
		code, err := GenerateCSharp(d, "Modeling", "DataCatalog")
		if err != nil {
			t.Fatal(err)
		}
		runGenerated(t, code, `using Modeling;
public static class EntryPoint { public static void Main() {var c=new DataCatalog(); if(c.IdentifiableEntries.Count!=3 || !object.ReferenceEquals(c.IdentifiableEntries.Get("hammer"),c.Tools.Get("hammer"))) throw new System.Exception("multiple interface identity");}}`)
	})
	runUnrealConsumer(t, p, mustRead(t, "testdata/unreal/modeling-consumer.cpp"))
}

func runUnrealConsumer(t *testing.T, p *Project, consumer string, assetMap ...string) {
	t.Helper()
	dir := t.TempDir()
	engine := os.Getenv("GAME_DATA_UNREAL_ENGINE")
	if engine == "" {
		t.Skip("requires UE 5.9 macOS arm64: GAME_DATA_UNREAL_ENGINE")
	}
	var assetBindings map[string]UnrealAssetBinding
	if p.Config.Output.Unreal != nil {
		assetBindings = p.Config.Output.Unreal.Assets
	}
	p.Config.Output = unrealTestOutput(dir)
	p.Config.Output.Unreal.Assets = assetBindings
	if err := normalizeUnrealAssets(p.Config.Output.Unreal); err != nil {
		t.Fatal(err)
	}
	plugin, err := filepath.Abs("../../../../packages/game-data-unreal")
	if err != nil {
		t.Fatal(err)
	}
	p.Config.Host = Host{Kind: "unreal-editor", Engine: engine, Plugin: plugin, Project: filepath.Join(plugin, "Examples/CatalogDemo/CatalogDemo.uproject"), TimeoutSeconds: 600}
	d := Map(context.Background(), p.Schema, p.Inputs)
	packet, err := UnrealTransfer(d, p.Config.Output)
	if err != nil {
		t.Fatal(err)
	}
	files, err := UnrealCode(d, p.Config.Output, packet)
	if err != nil {
		t.Fatal(err)
	}
	files["GeneratedConsumerTests.cpp"] = []byte(consumer)
	bytes, err := json.MarshalIndent(packet, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	packetPath := filepath.Join(dir, "transfer package.json")
	if err = os.WriteFile(packetPath, bytes, 0644); err != nil {
		t.Fatal(err)
	}
	cli := filepath.Join(dir, "game data cli")
	output, code, err := run(context.Background(), 120, "go", []string{"build", "-o", cli, "../../cmd/game-data"})
	if err != nil || code != 0 {
		t.Fatalf("CLI: %v %s", err, output)
	}
	compiled, err := compileUnreal(context.Background(), p.Config, files, func(project string) error {
		editor := filepath.Join(engine, "Engine/Binaries/Mac/UnrealEditor.app/Contents/MacOS/UnrealEditor")
		for _, check := range []bool{false, true} {
			args := []string{project, "-run=GameDataImport", "-CLI=" + cli, "-Package=" + packetPath, "-Output=/Game/Fixture", "-unattended", "-nop4", "-NullRHI", "-nosplash", "-stdout", "-FullStdOutLogOutput"}
			if len(assetMap) > 0 {
				args = append(args, "-AssetMap="+assetMap[0])
			}
			if check {
				args = append(args, "-Check")
			}
			out, exit, err := run(context.Background(), 120, editor, args)
			if err != nil || exit != 0 {
				return fmt.Errorf("import/check=%v exit=%d error=%v: %s", check, exit, err, out)
			}
			if check && !strings.Contains(string(out), "DataTable check: current") {
				return fmt.Errorf("missing roundtrip verification: %s", out)
			}
		}
		args := []string{project, "-unattended", "-nop4", "-NullRHI", "-nosplash", "-stdout", "-FullStdOutLogOutput", "-ExecCmds=Automation RunTests GameData.Generated", "-TestExit=Automation Test Queue Empty"}
		out, exit, err := run(context.Background(), 180, editor, args)
		if err != nil || exit != 0 || !strings.Contains(string(out), "Result={Success} Name={Consumer} Path={GameData.Generated.Consumer}") {
			return fmt.Errorf("generated consumer failed exit=%d err=%v: %s", exit, err, out)
		}
		return nil
	})
	if err != nil || !compiled.IsValid {
		t.Fatalf("%v %+v", err, compiled.Diagnostics)
	}
}

func TestUnrealCompilerUsesPrivatePluginCopy(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "Original")
	dst := filepath.Join(dir, "Staged")
	if err := os.MkdirAll(filepath.Join(src, "Source"), 0755); err != nil {
		t.Fatal(err)
	}
	writeTest(t, src, "GameData.uplugin", "{}")
	writeTest(t, src, "Source/Example.cpp", "// source")
	if err := os.MkdirAll(filepath.Join(src, "Binaries"), 0755); err != nil {
		t.Fatal(err)
	}
	writeTest(t, src, "Binaries/existing", "binary")
	if err := copyUnrealPlugin(src, dst); err != nil {
		t.Fatal(err)
	}
	writeTest(t, dst, "Source/Example.cpp", "// modified private copy")
	if got := mustRead(t, filepath.Join(src, "Source/Example.cpp")); got != "// source" {
		t.Fatal("source changed")
	}
	if _, err := os.Stat(filepath.Join(dst, "Binaries")); !os.IsNotExist(err) {
		t.Fatal("copied binaries")
	}
}

func TestUnrealPacketIntegrity(t *testing.T) {
	p := modelingProject(t)
	d := Map(context.Background(), p.Schema, p.Inputs)
	packet, err := UnrealTransfer(d, unrealTestOutput(t.TempDir()))
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	filename := filepath.Join(dir, "catalog.gamedata.json")
	write := func() {
		t.Helper()
		b, err := json.MarshalIndent(packet, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(filename, b, 0644); err != nil {
			t.Fatal(err)
		}
	}
	write()
	r, err := ValidateUnrealPackage(filename)
	if err != nil || !r.IsValid {
		t.Fatal(err, r)
	}
	packet.Catalog = "Changed"
	write()
	r, err = ValidateUnrealPackage(filename)
	if err != nil || r.IsValid {
		t.Fatal(err, r)
	}
	hasCode(t, r, "UNREAL_CONTENT_MISMATCH")
	packet.ContentFingerprint = ""
	b, _ := json.Marshal(packet)
	packet.ContentFingerprint = unrealHash(b)
	write()
	r, err = ValidateUnrealPackage(filename)
	if err != nil || r.IsValid {
		t.Fatal(err, r)
	}
	hasCode(t, r, "UNREAL_SCHEMA_MISMATCH")
}

func TestUnrealSharedKeyGolden(t *testing.T) {
	var cases []struct {
		Parts []struct{ Type, Text, Number string }
		Token string
	}
	if err := json.Unmarshal([]byte(mustRead(t, "testdata/unreal/key-tokens.json")), &cases); err != nil {
		t.Fatal(err)
	}
	for _, fixture := range cases {
		nodes := []*Node{}
		for _, part := range fixture.Parts {
			var value any = part.Text
			typ := &Type{Shape: "Scalar", Scalar: scalarName(part.Type)}
			switch part.Type {
			case "string":
			case "bool":
				value = part.Text == "true"
			case "enum":
				typ.Enum = &Enum{Name: "Golden.Enum", Underlying: "System.Int64", Members: map[string]string{part.Text: part.Number}}
			default:
				value = json.Number(part.Text)
			}
			mapped, err := convertScalar(typ, &Node{Value: value})
			if err != nil {
				t.Fatal(err)
			}
			nodes = append(nodes, &Node{Value: mapped})
		}
		if got := composite(nodes); got != fixture.Token {
			t.Fatalf("Go contract mismatch: %s != %s", got, fixture.Token)
		}
	}
}

func TestUnrealRejectsBlankKeysAndGeneratedNameConflicts(t *testing.T) {
	for _, text := range []string{"", " \t", "\u0085\u00a0\u2003"} {
		p := modelingProject(t)
		d := Map(context.Background(), p.Schema, p.Inputs)
		d.Rows["tool"][0].At("code").Value = text
		if _, err := UnrealTransfer(d, unrealTestOutput(t.TempDir())); err == nil {
			t.Fatalf("accepted blank key %q", text)
		}
	}
	p := modelingProject(t)
	d := Map(context.Background(), p.Schema, p.Inputs)
	d.Schema.Get("cost").OutputType = "ToolRef"
	if _, err := UnrealTransfer(d, unrealTestOutput(t.TempDir())); err == nil {
		t.Fatal("accepted ref/type collision")
	}
}

func TestUnrealEngineQueries(t *testing.T) {
	if os.Getenv("GAME_DATA_UNREAL_ENGINE") == "" {
		t.Skip("requires UE 5.9 macOS arm64: GAME_DATA_UNREAL_ENGINE")
	}
	schema, _ := filepath.Abs("testdata/unreal/query-schema.yaml")
	rows, _ := filepath.Abs("testdata/unreal/query-rows.yaml")
	dir := t.TempDir()
	config := writeTest(t, dir, "game-data.yaml", "schema: {declaration: yaml, file: "+schema+"}\ninput: {include: ["+rows+"]}\n")
	p, err := LoadProject(context.Background(), config, false)
	if err != nil {
		t.Fatal(err)
	}
	runUnrealConsumer(t, p, mustRead(t, "testdata/unreal/query-consumer.cpp"))
}

func TestNestedOutputRootsPreserveFlatOwnership(t *testing.T) {
	dir := t.TempDir()
	project := &Project{Config: Config{Output: Output{CSharp: dir, Unity: filepath.Join(dir, "Definitions")}}}
	if _, err := outputRoots(project, "all"); err != nil {
		t.Fatal("legacy nested outputs", err)
	}
	prepare := func(roots map[string]map[string][]byte) (*Prepared, error) {
		p := &Prepared{Plan: Plan{Report: report(nil)}, Bytes: map[string][]byte{}, Original: map[string][]byte{}}
		return p.finish(roots)
	}
	plan, err := prepare(map[string]map[string][]byte{dir: {"Types.cs": []byte("code")}, filepath.Join(dir, "Definitions"): {"Data.asset": []byte("asset")}})
	if err != nil || !plan.IsValid {
		t.Fatal(err, plan)
	}
	if err = Apply(plan); err != nil {
		t.Fatal(err)
	}
	if got := mustRead(t, filepath.Join(dir, "Definitions/Data.asset")); got != "asset" {
		t.Fatal(got)
	}
	other := t.TempDir()
	if _, err = prepare(map[string]map[string][]byte{other: {"Nested": []byte("file"), "Nested-Other": []byte("other")}, filepath.Join(other, "Nested"): {"Child": []byte("child")}}); err == nil {
		t.Fatal("accepted a file as a parent directory")
	}
}

func unrealAssetProject(t *testing.T) *Project {
	t.Helper()
	schema, _ := filepath.Abs("testdata/unreal/asset-schema.yaml")
	rows, _ := filepath.Abs("testdata/unreal/asset-rows.yaml")
	config := writeTest(t, t.TempDir(), "game-data.yaml", "schema: {declaration: yaml, file: "+schema+"}\ninput: {include: ["+rows+"]}\n")
	p, err := LoadProject(context.Background(), config, false)
	if err != nil {
		t.Fatal(err)
	}
	p.Config.Output = unrealTestOutput(t.TempDir())
	p.Config.Output.Unreal.Assets = map[string]UnrealAssetBinding{
		"item.mesh":         {Class: "/Script/Engine.StaticMesh", Kind: "object", CppType: "UStaticMesh"},
		"item.actor":        {Class: "/Script/Engine.Actor", Kind: "class", CppType: "AActor"},
		"item.optionalMesh": {Class: "/Script/Engine.StaticMesh", Kind: "object", CppType: "UStaticMesh"},
	}
	return p
}
func TestUnrealAssetBindings(t *testing.T) {
	p := unrealAssetProject(t)
	d := Map(context.Background(), p.Schema, p.Inputs)
	assertValid(t, d.Report)
	packet, err := UnrealTransfer(d, p.Config.Output)
	if err != nil {
		t.Fatal(err)
	}
	if len(packet.Assets) != 3 {
		t.Fatal(packet.Assets)
	}
	files, err := UnrealCode(d, p.Config.Output, packet)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(files["TestDataCatalog.h"]), "TSoftObjectPtr<UStaticMesh> Mesh()") || !strings.Contains(string(files["TestDataCatalog.h"]), "TSoftClassPtr<AActor> Actor()") {
		t.Fatal(string(files["TestDataCatalog.h"]))
	}
	old := packet.SchemaFingerprint
	p.Config.Output.Unreal.Assets["item.mesh"] = UnrealAssetBinding{Class: "/Script/Engine.Object", Kind: "object", CppType: "UObject"}
	changed, err := UnrealTransfer(d, p.Config.Output)
	if err != nil {
		t.Fatal(err)
	}
	if old == changed.SchemaFingerprint {
		t.Fatal("asset binding omitted from schema fingerprint")
	}
	p.Config.Output.Unreal.Assets["missing.field"] = UnrealAssetBinding{Class: "/Script/Engine.Object"}
	if _, err = UnrealTransfer(d, p.Config.Output); err == nil {
		t.Fatal("unknown binding accepted")
	}
}
func TestUnrealEngineAssets(t *testing.T) {
	if os.Getenv("GAME_DATA_UNREAL_ENGINE") == "" {
		t.Skip("requires UE 5.9 macOS arm64")
	}
	path, _ := filepath.Abs("testdata/unreal/asset-map.json")
	runUnrealConsumer(t, unrealAssetProject(t), mustRead(t, "testdata/unreal/asset-consumer.cpp"), path)
}
