# 첫 개발 과제 · 기본 월드에서 내 캔버스 만들기

[설계](design.ko.md) · [원안](proposal.ko.md)

## 현재 구현에서 출발할 지점

| 원자료 | 재사용할 기능과 추가할 부분 |
| --- | --- |
| [CLI layout](../../../packages/cli/src/layout.ts) · [Editor workspace](../../../packages/editor/src/model/workspace.ts) | Workspace v1의 도구 참조, 자유 배치, 탭, 분할과 변경 검증을 재사용한다. 현재 layout의 canvas는 배치 노드다. 재사용할 캔버스 정의는 도구·배치·관계·입력을 함께 다룬다. |
| [Registry](../../../packages/editor/src/model/registry.ts) | 현재 13종 표현이 viewport와 inspector를 기반으로 한다. 등록 정보에 입력과 기능을 점진적으로 추가한다. |
| [Canvases](../../../packages/editor/src/model/canvases.ts) · [Editor 패키지](../../../packages/editor/src/model/package.ts) | 탭 간 이동·복제와 everlight.editor v1의 도구 정보, 북마크, 설명선을 보존한다. 설명선을 실행 바인딩으로 해석하지 않는다. |
| [Project Explorer M1](../project-explorer/development.ko.md) | 원본 파일 쓰기, 외부 충돌과 재시작은 프로젝트 호스트와 연결한다. 캔버스 합성 자체는 메모리의 문서 입력으로 먼저 시험할 수 있다. |

기존 파일은 기존 검증기로 읽는다. 새 캔버스에서 v1으로 표현 가능한 부분만 명시적으로 변환한다. 손실이 생기면 누락 항목을 보여 주고 원본 덮어쓰기를 막는다. 새 버전 형식과 패키지 분리는 호환성 시험을 거쳐 확정한다.

## 지금 재현할 수 있는 범위

[기존 Boreal 배치](../spatial-editor/boreal.workspace.json)는 이미 동쪽 고정과 선택 추적을 제공한다. [변경 목록](comparison.changes.json)은 여기에 서쪽 고정 인스펙터를 추가하고 탭과 분할로 재배치한다. 아래 명령은 저장소 루트에서 실행한다. 현재 v1의 변경 합성만 검사하며 새 Canvas API나 화면 동작을 검증하지 않는다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { changeWorkspace, defineWorkspace } from './packages/cli/src/layout.ts'
const read = path => JSON.parse(readFileSync('docs/features/' + path, 'utf8'))
const base = read('spatial-editor/boreal.workspace.json')
const changes = read('composable-canvas/comparison.changes.json')
const result = changeWorkspace(base, changes)
assert.deepEqual(base, read('spatial-editor/boreal.workspace.json'))
assert.deepEqual(result.objects.find(t => t.id === 'west').target,
  { kind: 'feature', id: 'west-guard' })
assert.deepEqual(result.layout, changes.at(-1).layout)
assert.deepEqual(defineWorkspace(JSON.parse(JSON.stringify(result))), result)
const next = changeWorkspace(result, [{ kind: 'target', id: 'west',
  target: { kind: 'selection', scope: 'scene' } }])
assert.equal(next.objects.find(t => t.id === 'west').target.kind, 'selection')
assert.equal(result.objects.find(t => t.id === 'west').target.id, 'west-guard')
console.log('Workspace v1 OK')
JS
```

## 후속 구현 순서와 완료 기준

- [ ] **C1 · 기본 선언 배포** — 기본 월드를 편집 가능한 데이터로 제공한다. 기본 목록과 사용자 목록에서 같은 검증기와 생성 경로를 사용한다. 원본을 복제해 수정한 뒤 기본 선언의 바이트가 같은지 확인한다.
- [ ] **C2 · 함수 합성과 직렬화** — [첨탑 비교 예시](design.ko.md)를 함수와 JSON·YAML로 작성한다. 같은 입력에서 해석 결과가 일치하고, 변환을 묶어 적용한 결과와 순서대로 적용한 결과가 같아야 한다. 결과에 다른 변환을 한 번 더 적용한다.
- [ ] **C3 · GUI와 CLI** — 캔버스 선택, 복제, 대상 지정, 재배치, 저장과 다시 열기를 구현한다. GUI에서 저장한 선언을 CLI로 검증하고 변경한 뒤 GUI에서 다시 연다. 도구 ID, 탭 순서, 고정과 선택 추적을 대조한다.
- [ ] **C4 · 실패와 호환성** — ID 충돌, 누락된 대상, 순환 의존성, 호환되지 않는 입력, 기본 버전 누락과 미지원 도구를 시험한다. 오류 위치가 일치하며 실패 전후 게임 문서·기존 배치·이력이 같아야 한다. 기존 v1 예제의 읽기·저장 회귀를 검사한다.
- [ ] **C5 · 실제 제작 흐름** — 기본과 파생 캔버스에서 같은 Boreal을 연다. 서쪽 높이를 한쪽에서 바꾸면 두 뷰에 반영되고 동쪽 고정은 유지된다. 배치만 되돌려도 높이는 유지된다. 앱 재시작 후 파생 배치를 복원하고 다른 프로젝트에서는 대상 재연결을 확인한다.

첫 과제 이후에는 하위 캔버스 포함과 분리, 오버레이, 사용자 정의 컨트롤과 패널 조합을 검증한다. 이후 재질 그래프와 애니메이션 타임라인처럼 실행 의미가 다른 도메인에서 같은 등록·배치·관계 규칙을 재사용할 수 있는지 확인한다.
