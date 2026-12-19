package data

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

const pendingName = ".game-data-pending.json"

// Empty fingerprints mean absent files; an existing empty file has a hash.
// Paths are flat names relative to this output root, just like the manifest.
// This is a retry journal, not a power-loss-safe multi-file transaction log.
type pendingOutput struct {
	Version int                    `json:"version"`
	Files   map[string]pendingFile `json:"files"`
}
type pendingFile struct {
	Before string `json:"before"`
	After  string `json:"after"`
}

func safeOutputName(name string) bool {
	return safeName(name) && name != manifestName && name != pendingName
}
func outputFingerprint(b []byte) string {
	if b == nil {
		return ""
	}
	return stableID(base64.StdEncoding.EncodeToString(b))
}
func sameFileBytes(a, b []byte) bool {
	return (a == nil) == (b == nil) && bytes.Equal(a, b)
}

// Planning only reads the journal. Check/dry-run can diagnose an interrupted
// generation and show the repair without mutating any output or metadata.
func recoverOutputOwnership(root string, previous map[string]string) (map[string]string, []byte, error) {
	path := filepath.Join(root, pendingName)
	b, err := readOptional(path)
	if err != nil || b == nil {
		return previous, b, err
	}
	var pending pendingOutput
	if err := json.Unmarshal(b, &pending); err != nil {
		return nil, nil, fmt.Errorf("출력 복구 기록 오류 %s: %w", path, err)
	}
	if pending.Version != 1 || len(pending.Files) == 0 {
		return nil, nil, fmt.Errorf("지원하지 않거나 빈 출력 복구 기록: %s", path)
	}
	if _, ok := pending.Files[manifestName]; !ok {
		return nil, nil, fmt.Errorf("출력 복구 기록에 manifest가 없습니다: %s", path)
	}
	for _, name := range sortedKeys(pending.Files) {
		if name != manifestName && !safeOutputName(name) {
			return nil, nil, fmt.Errorf("잘못된 출력 복구 파일 이름: %s", name)
		}
		state := pending.Files[name]
		current, err := readOptional(filepath.Join(root, name))
		if err != nil {
			return nil, nil, err
		}
		hash := outputFingerprint(current)
		if hash != state.Before && hash != state.After {
			return nil, nil, fmt.Errorf("중단 후 생성 출력이 수정되었습니다; 파일을 보존하고 복구를 중단합니다: %s", filepath.Join(root, name))
		}
		if name != manifestName {
			// Include both old and newly created ownership. The next plan may
			// target a different schema and must clean either stale set safely.
			previous[name] = hash
		}
	}
	return previous, b, nil
}

func (p *Prepared) publishPending() ([]string, error) {
	journals := map[string]*pendingOutput{}
	for path := range p.Bytes {
		if filepath.Base(path) == manifestName {
			journals[filepath.Dir(path)] = &pendingOutput{Version: 1, Files: map[string]pendingFile{}}
		}
	}
	changed := map[string]bool{}
	for path, before := range p.Original {
		root := filepath.Dir(path)
		journal := journals[root]
		if journal == nil {
			continue
		} // Low-level writer tests without a manifest.
		after, written := p.Bytes[path]
		if !written {
			after = nil
		}
		journal.Files[filepath.Base(path)] = pendingFile{Before: outputFingerprint(before), After: outputFingerprint(after)}
		if p.Overwrite || !sameFileBytes(before, after) {
			changed[root] = true
		}
	}
	paths := []string{}
	for _, root := range sortedKeys(journals) {
		path := filepath.Join(root, pendingName)
		if !changed[root] && p.PendingOriginal[path] == nil {
			continue
		}
		b, err := json.MarshalIndent(journals[root], "", "  ")
		if err == nil {
			err = os.MkdirAll(root, 0755)
		}
		if err == nil {
			paths = append(paths, path)
			err = atomicWrite(path, b)
		}
		if err != nil {
			return nil, errors.Join(err, p.restorePending(paths))
		}
	}
	return paths, nil
}

func (p *Prepared) restorePending(paths []string) error {
	var errs []error
	for _, path := range paths {
		var err error
		if old := p.PendingOriginal[path]; old != nil {
			err = atomicWrite(path, old)
		} else {
			err = os.Remove(path)
			if os.IsNotExist(err) {
				err = nil
			}
		}
		if err != nil {
			errs = append(errs, fmt.Errorf("출력 복구 기록 복원 실패 %s: %w", path, err))
		}
	}
	return errors.Join(errs...)
}
