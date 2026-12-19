package data

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"sort"
)

type UnrealNativeMapping struct{ Field, Property string }
type UnrealNativeRecord struct {
	RowName, Source string
	Value           json.RawMessage
}
type UnrealNativeAssetReference struct{ Key, Object, Class string }
type UnrealNativeAsset struct {
	RowName, Field string
	Reference      UnrealNativeAssetReference
}
type UnrealNativeSource struct {
	Order                                      int
	EditorContentFingerprint                   string
	NativeAssets                               []UnrealNativeAsset
	Asset, Entity, RowType, ContentFingerprint string
	Generated                                  bool
	Mapping                                    []UnrealNativeMapping
	Records                                    []UnrealNativeRecord
}
type UnrealNativeRequest struct {
	ProtocolVersion   int
	SchemaFingerprint string
	Sources           []UnrealNativeSource
}
type UnrealNativeRowStamp struct {
	RowName, KeyToken, Source string
	SourceOrder               int
}
type UnrealNativeSourceStamp struct {
	Order                                      int
	EditorContentFingerprint                   string
	NativeAssets                               []UnrealNativeAsset
	Asset, Entity, RowType, ContentFingerprint string
	Generated                                  bool
	Mapping                                    []UnrealNativeMapping
	Rows                                       []UnrealNativeRowStamp
}
type UnrealNativeResult struct {
	Report
	ProtocolVersion   int
	SchemaFingerprint string
	Sources           []UnrealNativeSourceStamp
}

func readUnrealNative(p *Project, path string) (*UnrealNativeRequest, []Input, error) {
	bytes, err := os.ReadFile(path)
	if err != nil {
		return nil, nil, err
	}
	var request UnrealNativeRequest
	if err = decodeJSON(bytes, &request); err != nil {
		return nil, nil, err
	}
	if request.ProtocolVersion != UnrealProtocolVersion {
		return nil, nil, failure("UNREAL_PROTOCOL_MISMATCH", "native 입력 프로토콜이 일치하지 않습니다", "input", source(path))
	}
	inputs := []Input{}
	for index, src := range request.Sources {
		obj := p.Schema.Get(src.Entity)
		if src.Asset == "" || obj == nil || obj.Collection == "" || obj.Abstract || obj.Interface {
			return nil, nil, failure("UNREAL_NATIVE_SOURCE", "native 소스/구체 엔티티가 올바르지 않습니다", "input", source(src.Asset))
		}
		document := &Document{Version: p.Schema.Version, Collections: map[string][]*Node{src.Entity: {}}, Order: []string{src.Entity}, Source: source(src.Asset), EntityNames: true}
		seen := map[string]bool{}
		for _, record := range src.Records {
			if record.RowName == "" || seen[record.RowName] {
				return nil, nil, failure("UNREAL_NATIVE_ROW", "누락되거나 중복된 RowName", "input", source(src.Asset))
			}
			seen[record.RowName] = true
			node, err := ReadJSON(record.Value, src.Asset)
			if err != nil {
				return nil, nil, err
			}
			var locate func(*Node)
			locate = func(n *Node) {
				if n == nil {
					return
				}
				if n.Source != nil {
					if n.Source.Path == "" {
						n.Source.Path = record.RowName
					} else {
						n.Source.Path = record.RowName + "." + n.Source.Path
					}
				}
				for _, child := range n.Object() {
					locate(child)
				}
				for _, child := range n.List() {
					locate(child)
				}
			}
			locate(node)
			document.Collections[src.Entity] = append(document.Collections[src.Entity], node)
		}
		inputs = append(inputs, Input{Path: fmt.Sprintf("%09d", index), Document: document})
	}
	return &request, inputs, nil
}

// Native exports are input documents, not prevalidated game-data packages.
// The same Map path applies conversions, rules, global keys and relationships.
func ValidateUnrealNative(ctx context.Context, p *Project, path string) (UnrealNativeResult, error) {
	request, inputs, err := readUnrealNative(p, path)
	if err != nil {
		return UnrealNativeResult{}, err
	}
	mapped := Map(ctx, p.Schema, inputs)
	result := UnrealNativeResult{Report: mapped.Report, ProtocolVersion: UnrealProtocolVersion, Sources: []UnrealNativeSourceStamp{}}
	if !mapped.IsValid {
		return result, nil
	}
	packet, err := UnrealTransfer(mapped, p.Config.Output)
	if err != nil {
		return result, err
	}
	result.SchemaFingerprint = packet.SchemaFingerprint
	if request.SchemaFingerprint != packet.SchemaFingerprint {
		return UnrealNativeResult{Report: report([]Diagnostic{diag("UNREAL_SCHEMA_MISMATCH", "native 테이블과 생성 스키마가 다릅니다", "schema", source(path))})}, nil
	}
	offsets := map[string]int{}
	for _, src := range request.Sources {
		stamp := UnrealNativeSourceStamp{Order: src.Order, EditorContentFingerprint: src.EditorContentFingerprint, NativeAssets: src.NativeAssets, Asset: src.Asset, Entity: src.Entity, RowType: src.RowType, ContentFingerprint: src.ContentFingerprint, Generated: src.Generated, Mapping: src.Mapping, Rows: []UnrealNativeRowStamp{}}
		obj := p.Schema.Get(src.Entity)
		for i, record := range src.Records {
			row := mapped.Rows[src.Entity][offsets[src.Entity]+i]
			origin := record.Source
			if origin == "" {
				origin = src.Asset
			}
			stamp.Rows = append(stamp.Rows, UnrealNativeRowStamp{record.RowName, key(row, obj.Key), origin, i})
		}
		offsets[src.Entity] += len(src.Records)
		if !src.Generated {
			sort.SliceStable(stamp.Rows, func(i, j int) bool { return stamp.Rows[i].KeyToken < stamp.Rows[j].KeyToken })
			for i := range stamp.Rows {
				stamp.Rows[i].SourceOrder = i
			}
		}
		result.Sources = append(result.Sources, stamp)
	}
	return result, nil
}

func DescribeUnreal(p *Project) (*UnrealPackage, Report, error) {
	r := ValidateSchema(p.Schema)
	if !r.IsValid {
		return nil, r, nil
	}
	packet, err := UnrealTransfer(&Mapped{Report: r, Schema: p.Schema, Rows: map[string][]*Node{}, Sources: []string{}}, p.Config.Output)
	return packet, r, err
}

// The overlay contains native source documents, never engine/runtime objects.
type UnrealNativeOrigin struct{ Source, Row int }
type UnrealNativeOverlay struct {
	Request *UnrealNativeRequest
	Inputs  []Input
	Origins map[*Source]UnrealNativeOrigin
}

func AttachUnrealNative(p *Project, path string) error {
	request, inputs, err := readUnrealNative(p, path)
	if err != nil {
		return err
	}
	packet, report, err := DescribeUnreal(p)
	if err != nil {
		return err
	}
	if !report.IsValid {
		return &DataError{report.Diagnostics[0]}
	}
	if request.SchemaFingerprint != packet.SchemaFingerprint {
		return failure("UNREAL_SCHEMA_MISMATCH", "native overlay 스키마가 다릅니다", "input", source(path))
	}
	overlay := &UnrealNativeOverlay{Request: request, Inputs: inputs, Origins: map[*Source]UnrealNativeOrigin{}}
	for i, src := range request.Sources {
		if src.Generated {
			return failure("UNREAL_NATIVE_OVERLAY", "overlay에는 native 소스만 포함합니다", "input", source(src.Asset))
		}
		for j, row := range inputs[i].Document.Collections[src.Entity] {
			overlay.Origins[row.Source] = UnrealNativeOrigin{i, j}
		}
	}
	p.UnrealNative = overlay
	return nil
}
func applyUnrealNativeOverlay(packet *UnrealPackage, overlay *UnrealNativeOverlay) error {
	if overlay == nil {
		return nil
	}
	for _, src := range overlay.Request.Sources {
		packet.NativeSources = append(packet.NativeSources, UnrealNativeSourceStamp{Order: src.Order, EditorContentFingerprint: src.EditorContentFingerprint, NativeAssets: src.NativeAssets, Asset: src.Asset, Entity: src.Entity, RowType: src.RowType, ContentFingerprint: src.ContentFingerprint, Mapping: src.Mapping, Rows: []UnrealNativeRowStamp{}})
	}
	var external []UnrealRecord
	for _, record := range packet.Records {
		origin, native := overlay.Origins[record.Source]
		if !native {
			external = append(external, record)
			continue
		}
		src := overlay.Request.Sources[origin.Source]
		raw := src.Records[origin.Row]
		file := raw.Source
		if file == "" {
			file = src.Asset
		}
		stamp := &packet.NativeSources[origin.Source]
		stamp.Rows = append(stamp.Rows, UnrealNativeRowStamp{RowName: raw.RowName, KeyToken: record.KeyToken, Source: file})
	}
	if external == nil {
		external = []UnrealRecord{}
	}
	packet.Records = external
	for i := range packet.NativeSources {
		rows := packet.NativeSources[i].Rows
		sort.SliceStable(rows, func(i, j int) bool { return rows[i].KeyToken < rows[j].KeyToken })
		for j := range rows {
			rows[j].SourceOrder = j
		}
	}
	packet.ContentFingerprint = ""
	bytes, err := json.Marshal(packet)
	if err != nil {
		return err
	}
	packet.ContentFingerprint = unrealHash(bytes)
	return nil
}
