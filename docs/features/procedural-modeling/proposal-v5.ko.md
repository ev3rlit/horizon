# Procedural Modeling v5 기술 제안서 · 파일만으로 다시 만드는 TALUS 픽업트럭

2026-12-28 · 01 Ultra · 병합한 `main` `6493ad43` 기준 · [CPU 재현 코드](verification/v5/talus.probe.mts) · [픽업트럭 검증 기록](pickup.ko.md) · [형상 연산](geometry-operations.ko.md) · [v4 제안](proposal-v4.ko.md) · [v4 설계](architecture-v4.ko.md)

**02 Max에서 설계를 확정했다.** [03 통합 구현 요청과 아키텍처](architecture-v5.ko.md) · [공통 계약](contract-v5.ko.md) · [P0~P4 인수 시험](acceptance-v5.ko.md) · [CPU 비교](verification/v5/design.ko.md). 아래 본문은 01 시점의 제안이다. 잠금표는 루트에 포함하고, 곡면은 컴파일한 표본식을 기존 CPU 분할기에서 직접 읽는다. 실제 파일의 표기는 [차축 예제](verification/v5/axles/project.yaml)를 따른다.

**저작자는 적재함, 차대, 캐빈과 바퀴를 각각 파일로 편집한다. 받는 사람은 파일 하나를 열어 트럭 전체를 다시 만들고 같은 슬라이더로 고친다.** 이를 입증할 가장 강한 시험은 픽업 예제 코드를 설치하지 않은 새 프로세스에서 파일을 열고, 후륜을 선택해 적재함을 500 mm 늘린 뒤 저장하고 다른 호스트에서 다시 여는 것이다.

현재 저장되는 17개 값은 좋은 출발점이다. 여기에 그 값으로 치수를 유도하는 식, 부품을 만드는 방법, 조립과 선택 관계까지 담자. **실행은 기존 Operation과 모델 문서에 맡기고, 파일에서 빠져 있는 입력 계약과 형상 출력 경로를 보강하는 방안**을 권한다. v5는 피처 제안의 판이다. 아래 새 파일 형식·기호·예산과 단계별 판정은 02 Max에서 결정할 후보이며, 이번 01에서 구현한 범위는 현행 동작을 검산하는 코드까지다.

## 1. 지금 파일을 다른 곳으로 가져가면 무엇이 남는가

[저장·불러오기](../../../examples/procedural-modeling/pickup/edits.ts) → [원본 정의](../../../examples/procedural-modeling/pickup/source.ts) → [섹션 목록](../../../examples/procedural-modeling/pickup/truck.ts) → [조립](../../../examples/procedural-modeling/pickup/assembly.ts) 순으로 추적했다. 저장할 때 `modeling.source` v1의 `library`는 `talus@1`, 호출은 `talus.pickup@1` 하나, 공개 출력은 `deck` 하나다. 이 호출을 구현한 TypeScript가 `shape.box@1`과 `part.place@1`을 만들어 적재함 바닥을 낸다. 별도의 `assemble`이 바닥을 받아 차의 나머지를 만든다.

다음 명령을 의존성을 설치한 저장소 루트에서 Node.js 24로 실행한다. 장치나 브라우저 없이 검사할 수 있다.

```sh
node --import tsx docs/features/procedural-modeling/verification/v5/talus.probe.mts
```

| 같은 데이터로 수행한 실험 | 병합 직후 관찰 | 설계에 주는 제약 |
| --- | --- | --- |
| 기본형을 저장해 기본 `openModelSource`로 열기 | 774바이트, 입력 17개. `model.library`로 거절 | 예제에 설치된 정의가 필요하다. 파일 크기는 기본형의 현행 들여쓰기 기준이다. |
| 현행 `talus@1` 정의를 명시해 열기 | `deck` 1개. 기본 상세형 첫 메시와 위치 버퍼 일치 | 호출 이름만 저장하면 나머지 형상을 복원할 수 없다. |
| 일반 `workshop@4`에서 상자 1개와 `part.instances@1` 실행 | 실제 바퀴 중심 네 곳에서 메시 1개, 배치 4개와 좌표 일치 | 행과 좌표 변환을 담은 Operation 문서를 이미 내장할 수 있다. 이 시험은 네 위치를 바인딩한 상자를 사용했다. |
| `tyrePlan.document`를 JSON으로 왕복 | 16,853바이트. 단독 컴파일은 `operation.input`, `tyreInputs`를 함께 주면 원래 결과와 일치 | 입력 검사, 범위와 상호 제약도 파일에 필요하다. |
| 세 프리셋을 저장·복원하고 각각 독립된 현행 `truck` 세션 두 개에서 대조 | 두 해상도 모두 산출물, 부품 바인딩, 배치별 메시 공유 관계 일치 | 현재 앱의 재현 기준이다. 양쪽 모두 예제 코드가 있는 상태다. |

### 전체 차의 비교 기준

더블캡·롱베드·오프로드에서 각각 아래 수치를 얻었다. 바닥 하나와 25개 섹션을 합치면 **부품 그룹 26개, 중복을 제거한 메시 107개, 배치 198개, 실제 사용한 마감 21종**이다. 메시 59개는 여러 곳에 쓰이고 48개는 한 곳에 쓰인다.

| 해상도 | 메시별로 한 번씩 센 삼각형 | 배치별로 합산한 삼각형 |
| --- | ---: | ---: |
| 드래그 미리보기 | 51,404 | 110,914 |
| 놓은 뒤 상세 | 155,112 | 286,100 |

다음은 기본 상세형에서 한 번에 입력 하나만 바꾼 결과다. `rebuilt`는 바닥을 제외한 섹션 기록이다. 오른쪽 두 열의 단위는 **배치 수**다. 같은 ID에서 같은 메시 객체를 계속 가리키는지, 그중 행렬만 달라졌는지 셌다.

| 편집 | 다시 만든 섹션 | 메시 유지 | 그중 이동 |
| --- | --- | ---: | ---: |
| `bedLength` 1,580 → 2,080 mm | frame, inside, quarter, liner, hoop | 183 | 63 |
| `rim` 19 → 22 in | axle, wheel | 146 | 0 |
| `tread` 275 → 315 mm | axle, suspension, wheel, inside, tub, liner | 127 | 0 |
| `crown` 32 → 60 mm | side, frontDoor, rearDoor, quarter, bonnet, corner, cab, canopy, mirror, wiper | 124 | 0 |

적재함을 늘리면 바닥도 새로 만들어진다. 우측 후륜 고무의 +Z 이동량은 0.5 m, 우측 전륜 이동량은 0이다. [바퀴 회귀 시험](../../../examples/procedural-modeling/pickup/tyre-operation.test.ts)에서도 네 곳의 모든 휠 부품이 메시를 유지하고 후륜만 이동하는지 확인한다. 이 차이가 **부품 형상과 놓이는 위치를 별개로 선언할 이유**다.

### 변환 전에 잡아야 할 두 가지 실패

**같은 점을 써도 곡면이 뒤집힌다.** `P(u,v) = (u,v,u²)`의 3×3 표본에서 원점 법선을 비교했다. [기존 sheetMesh](../../../packages/engine/src/geometry/tessellation/shapes.ts)는 `(0,0,−1)`, [geometry.sheet](../../../packages/engine/src/operation/geometry.ts)는 `(−0.447214,0,0.894427)`, 내적은 약 **−0.894427**이다. 전자는 경계 밖까지 한 칸씩 더 계산해 중앙 차분으로 `dv × du`를 구한다. 후자는 격자 축과 UV 인수를 교환하고 가장자리 값을 반복한다. 부호만 바꿔도 약 26.6°가 남는다. 조명·마감 없이 나타나는 차이다.

**마지막 섹션이 실패하면 원래 값과 다른 프레임이 남을 수 있다.** 실제 `frame` 뒤에 시험용 섹션 하나를 붙여 긴 적재함에서만 예외를 냈다. 기본 → 실패 → 원복의 문서 리비전은 `0 → 1 → 2`였고 `frame_liner`와 `frame_dark`의 위치 버퍼가 최초 값과 달랐다. `documentSession.update`가 먼저 문서를 확정하고, `assemble.evaluate`가 섹션마다 캐시를 갱신한 뒤 마지막에만 비교 치수를 바꾸기 때문이다. 정상 드래그에서 예외가 발생했다는 뜻은 아니다. 실패를 주입해서 확인한 경계다. v5에서는 이 시험의 기대값을 **실패 시 발행 리비전 유지, 원복 후 다른 메시 0개**로 둔다.

## 2. 파일로 옮기는 범위

다음 표의 수는 기본형에서 섹션별로 직접 센 것이다. 각 행에서 ID의 순서와 수의 순서가 같다. `메시/배치`의 합은 위의 전체 수와 맞아야 한다.

| 저작 단위와 현재 원자료 | 포함하는 ID | 메시/배치 | 파일에서 보존할 관계 |
| --- | --- | --- | --- |
| [바닥](../../../examples/procedural-modeling/pickup/source.ts)과 [차대](../../../examples/procedural-modeling/pickup/structure.ts) | deck, frame | 1/1, 2/2 | 실제 바닥 상면, 두 레일과 크로스멤버, 차축 위 단면 변화 |
| [구동부](../../../examples/procedural-modeling/pickup/running-gear.ts)와 [타이어](../../../examples/procedural-modeling/pickup/tyre-operation.ts) | axle, suspension, wheel | 5/20, 3/12, 8/32 | 앞뒤·좌우 네 곳, 브레이크·림·고무·패턴의 원형 공유 |
| [적재함](../../../examples/procedural-modeling/pickup/structure.ts)과 [후면](../../../examples/procedural-modeling/pickup/tail.ts) | inside, bulkhead, tub, gate, step, liner | 1/2, 2/2, 1/2, 6/6, 7/7, 2/2 | 휠하우스 공통 단면, 후방 기준점, 리브 분할과 닫힌 게이트 |
| [외판](../../../examples/procedural-modeling/pickup/body.ts)과 [문](../../../examples/procedural-modeling/pickup/closures.ts) | side, frontDoor, rearDoor, quarter, bonnet | 5/10, 2/4, 2/4, 3/6, 2/2 | [아치와 공통 외판식](../../../examples/procedural-modeling/pickup/panels.ts), 절곡선과 정수 격자 |
| [전면](../../../examples/procedural-modeling/pickup/face.ts)과 [코너](../../../examples/procedural-modeling/pickup/corners.ts) | nose, lights, corner | 7/7, 10/20, 8/16 | 램프와 그릴 반복, 뒤 코너의 단면과 외판 경계 |
| [캐빈](../../../examples/procedural-modeling/pickup/cab.ts) | cab, canopy, cabin | 5/10, 7/7, 2/2 | 필러·지붕·유리의 공통 위치와 접선, 실내 형상 |
| [부착물](../../../examples/procedural-modeling/pickup/fittings.ts) | mirror, cockpit, wiper, hoop | 6/12, 5/5, 3/3, 2/2 | 차체와 유리 표면의 부착 좌표, 실내 부품, 스포츠 바 |

‘전체’의 경계는 **형상을 다시 만들고 편집하고 선택하는 데 필요한 모든 데이터**다. 치수와 제한, 프리셋, 단면·경계 함수, 반복·조건, 조립 순서, 좌우 반사, 마감 역할, 두 해상도, 선택 주소와 입력의 연결을 포함한다. [기존 스튜디오](../../../examples/procedural-modeling/pickup/studio.ts)가 사용하는 [Rally 마감](../../../examples/procedural-modeling/rally/paint.ts)은 버전이 고정된 역할 매핑으로 연결한다. 장치, UI 코드, 광원·노출과 셰이더 구현은 호스트가 소유한다. 형상을 맞추기 위해 조명이나 반사값을 보정하지 않는다. GLB와 구운 정점 버퍼는 확인·배포용 파생물로만 쓴다.

## 3. 권장 구조와 대안

| 선택지 | 재사용하는 기능 | 차량 코드 없는 재생 | 저작·검증 비용 |
| --- | --- | --- | --- |
| `talus.pickup@2`에 모든 함수를 등록 | `defineFeature`와 기존 앱 전체 | 차량별 TypeScript가 있어야 한다 | 이관 도구와 기준기에는 유용하다. 다른 프로젝트에서 함수 본문을 고치기 어렵다. |
| 거대한 Operation 문서 하나를 직접 저작 | 기존 정규화·실행과 형상 연산 | 입력 계약·조립·출력 어댑터 추가 후 가능 | 최적화로 사라질 수 있는 이름에 선택과 편집을 연결하면 소스 복원이 어렵다. |
| **작은 선언 파일을 연결해 기존 실행 계획으로 컴파일** | 원본 파서, 함수 합성, Operation, 모델 문서, CPU 형상, 발행 경로 | 표준 엔진과 선언 묶음으로 검증 가능 | 모듈 연결과 원본 위치 추적이 추가된다. 차량 전용 동작은 파일에 남는다. |

세 번째 방식을 권한다. 예제에 있는 `Press`의 일반적인 처리만 엔진의 공용 연산과 출력 어댑터로 옮긴다. `truck`, `wheel`, `wiper`, `talus` 같은 이름은 프로젝트의 선언과 테스트에서만 해석한다. 표준 엔진에 등록된 차량 전용 분기 수는 0개를 목표로 한다.

### 저작할 때와 전달할 때

아래는 **제안하는 예제 디렉터리**다. `truck.yaml`이 진입점이고 같은 라이브러리의 두 부품이 서로 다른 파일을 가져올 수 있다. 도구가 트리를 편집한 경우에도 한 부품을 검토할 수 있는 크기로 변경을 남긴다.

```text
talus/
  truck.yaml                    # 조립 순서, 노출 입력·출력과 현재 편집값
  controls.yaml                 # 17개 입력, 표시 단위, 연동 범위와 설명
  layout.yaml                   # 기준면·차축·파생 치수
  sites.yaml                    # 단일, 좌우, 앞뒤 네 곳, 후방 이동
  functions/
    profiles.yaml               # 둥근 단면, 아치, 휠하우스 공통 단면
    body-skin.yaml              # 외판과 문이 공유하는 표면식
    roof-glass.yaml             # 지붕과 앞유리, 부착 위치·접선
  parts/
    chassis.yaml                # frame
    running-gear.yaml           # axle, suspension, wheel이 tyre를 호출
    tyre.yaml                   # 카커스, 리브, 블록과 표식
    bed.yaml                    # deck, inside, bulkhead, tub, liner
    tail.yaml                   # gate, step, corner
    panels.yaml                 # side, frontDoor, rearDoor, quarter, bonnet
    face.yaml                   # nose, lights
    cab.yaml                    # cab, canopy, cabin
    fittings.yaml               # mirror, cockpit, wiper, hoop
  finishes.yaml                 # 마감 역할과 그래픽 자산 참조
  presets.yaml                  # 더블캡, 롱베드, 오프로드의 값 차이
  model.lock.json               # 해석된 의존성 버전과 내용 식별자
```

- **원본**은 사람이 읽는 JSON 또는 YAML이다. 입력, 지역 이름, 함수, 공개 출력, 단위, 주석과 원본 위치를 보존한다. 일반 편집은 루트의 값만 바꾸며 공유 함수의 기본값 변경은 명시적인 별도 편집으로 다룬다. 프리셋은 기본값 위에 적용하고 사용자 변경을 마지막에 덮는다. 읽을 때마다 기준값이 바뀌지 않게 사용한 버전을 고정한다.
- **전달본** `talus.model.json`은 루트와 도달 가능한 모듈 원본, 파일별 논리 경로, 버전, 단위, 편집값, 잠금 정보와 필요한 데이터 자산을 함께 담는다. 원본 텍스트를 보존하면 꺼낼 때 주석도 살릴 수 있다. 같은 입력을 두 번 묶으면 경로 순서와 인코딩이 같아야 한다. 절대 경로·현재 시각·기계별 캐시는 넣지 않는다. 그림을 그리지 않아도 마감 역할과 선택을 읽을 수 있어야 한다. 선택한 외관에 외부 자산이 필요하면 포함 여부와 누락을 별도로 보고한다.
- **실행본**은 검증을 통과한 Operation 문서, 모델 호출, 부품별 실행 계획과 원본 위치 표다. 캐시를 지워도 전달본으로 재생성 가능해야 한다. 저작용 데이터를 최적화된 `views`에서 역산하지 않는다.
- **결과**는 기존 `ModelArtifact`와 부품·입력·원본 경로를 잇는 표다. 각 단계의 ID와 리비전을 분리한다. 형상 버퍼와 GPU 자원은 저장 이력에 넣지 않는다.

### 파일 한 곳이 바뀌면 어디까지 달라지는가

다음 YAML 두 조각은 **새 저작 형식의 설명용 발췌**다. 현재 CLI 입력 규격으로 사용할 수 없다. `input`, `ref`, `get`은 스키마로 구별하는 참조이고 `op`는 허용한 기존 연산으로 연결하는 기호다. 참조 경로는 문자열 수식으로 실행하지 않는다.

```yaml
# layout.yaml
kind: modeling.module
version: 1
id: layout
inputs:
  start: { type: length, unit: mm }
  bedLength: { type: length, unit: mm }
let:
  end: { op: math.add, args: [{ input: start }, { input: bedLength }] }
outputs:
  rear:
    op: math.subtract
    args: [{ ref: end }, { value: 870, unit: mm }]
  tail:
    op: math.add
    args: [{ ref: end }, { value: 98, unit: mm }]
```

```yaml
# truck.yaml에서 후륜 원형과 배치를 잇는 부분
kind: modeling.project
version: 1
id: talus
imports:
  stations: ./layout.yaml
  gear: ./parts/running-gear.yaml
values: { bedLength: 1580 }
let:
  bed:
    call: stations
    with: { start: { ref: start }, bedLength: { input: bedLength } }
  wheel:
    call: gear.wheel
    with: { radius: { ref: radius }, tread: { input: tread }, rimRadius: { ref: rimRadius } }
placements:
  - id: RearR
    prototype: { ref: wheel }
    position: [{ ref: track }, { ref: radius }, { get: [bed, rear] }]
    unit: mm
```

실제 루트에는 발췌에서 생략한 `start`, `radius`, `rimRadius`, `track`의 정의와 나머지 입력·배치가 있어야 한다. 누락된 참조를 암묵적으로 전역에서 찾지 않는다. 기본 `start = −2490 + 1240 + 2210 + 80 = 1040 mm`다. `bedLength`를 2,080으로 바꾸면 `end`는 2,620에서 3,120, `rear`는 1,750에서 2,250, `tail`은 2,718에서 3,218 mm로 바뀐다. `wheel`의 세 입력은 그대로다. 따라서 재생성 없이 후륜의 변환만 바뀐다. 이 사례를 모듈 연결기, 실행 계획 설명, 편집기 표시와 독립 재생이 공유하는 수치 시험으로 사용한다.

타이어 파일에도 같은 원칙을 적용한다. 다음 발췌는 기존 `tyrePlan`의 **결과를 순서대로 형상으로 만드는 부분**이다. 프로필과 배치 행을 계산하는 선언 및 스키마도 `tyre.yaml`에 함께 둔다.

```yaml
emit:
  - { id: carcass, op: spin, role: rubber, profile: { ref: carcass }, segments: 96 }
  - id: ribs
    each: { ref: ribs }
    as: ring
    make: { op: spin, role: tread, profile: { local: ring }, segments: 80 }
  - { id: blocks, op: pads, role: tread, rows: { ref: blocks } }
  - { id: marks, op: pads, role: rubber, rows: { ref: marks } }
```

여기서 `spin`과 `pads`는 제안한 공용 작성 편의 기호다. 각각 회전체와 변환된 상자들의 순서 있는 묶음으로 풀린다. 회전축·닫힘·주름 각도·기본 변환은 버전이 정해진 공용 정의에 둔다. **기존 타이어 단면 14점, 리브 4개, 56구간 × 7블록, 표식 60개**를 파일에서 계산해 같은 순서로 내보낸다. 같은 규격의 상자는 한 번 만들고 블록마다 고유한 요소 경로를 남긴다. 섹션 내부 반복과 차체에 네 번 배치하는 연산을 구분해야 `wheel`의 메시 8개와 배치 32개를 유지할 수 있다.

## 4. 엔진에서 그대로 쓸 부분과 추가할 부분

### 4.1 파일 읽기와 연결

1. [declarationReader](../../../packages/engine/src/authoring.ts), [sourceText](../../../packages/engine/src/source-text.ts), [declarationWriter](../../../packages/engine/src/writing.ts)의 JSON·YAML 파싱, 위치 추적과 쓰기를 공유한다. [스키마 목록](../../../packages/engine/src/schemas/index.ts)에 독립된 모델링 루트와 모듈을 등록하는 방안이 유력하다. `kind: operation`은 이미 월드 명령의 태그이므로 계산 문서는 모델 문서의 타입이 정해진 필드 안에서만 [Operation 스키마](../../../packages/engine/src/operation/normal.ts)로 해석한다.
2. 파일 접근은 [프로젝트 호스트](../../../packages/editor/src/host/project-host.ts)가 허가한 스냅샷을 사용한다. 엔진은 전달받은 가상 경로와 내용만 읽는다. 정규화 후 루트 탈출, 심볼릭 링크 우회, 대소문자·유니코드 경로 충돌, 원격 URL, 실행 코드와 동적 import를 거절한다. 동일한 모듈을 여러 번 호출해도 읽기는 한 번이다.
3. 가져오는 이름·공개 출력·버전·내용 ID와 형식을 확인하고 [의존 순서 계산](../../../packages/engine/src/composition/graph.ts)을 활용한다. 모듈 순환, 함수 재귀, 같은 위치 키, 누락된 재료·입력과 단위 불일치는 발행 전에 거절한다. `model.lock.json`은 해석된 모듈과 표준 연산·자산 의존성을 고정한다. 루트의 사용자 값, 잠금 파일 자체와 캐시는 자기 참조하는 해시 대상에서 뺀다. 모듈 원본을 수정할 때는 변경을 보여 주고 그 편집에 한해 잠금 정보도 함께 갱신한다.
4. 입력 계약은 이름·자료형·표시 단위·기본값·범위·간격·설명·그룹·의존 제약을 데이터로 보존한다. 기존 [Operation 컴파일러](../../../packages/engine/src/operation/plan.ts)에 넘길 검증기를 제한된 데이터 스키마에서 만든다. 실행하는 쪽에서 임의의 Zod 콜백을 주입할 필요가 없어야 한다. 부분 적용 뒤에도 남은 인수와 결과의 형식을 검사한다.
5. 연결한 호출마다 `파일 → 원본 경로·행/열 → 정의와 호출 지점 → 섹션 → 반복 키 → 출력`을 기록한다. 예를 들어 블록 17번의 너비가 음수면 타이어의 해당 식과 호출한 휠, 연결된 `tread` 입력까지 함께 가리킨다. 여러 곳에서 참조한 함수는 호출 목록을 유지한다. 기존 `Result`와 [EngineIssue](../../../packages/engine/src/result.ts)에 위치와 관련 경로를 붙인다.

[현행 원본](../../../packages/engine/src/modeling/source.ts)은 언어 버전 1, 라이브러리 한 개, `m`·`rad`, 호출과 출력 각각 최대 1,024개이며 확장된 호출에도 1,024개 한도가 있다. `modelDefinitions`는 신뢰한 정의의 지역 이름과 단일 공개 결과를 처리한다. [modelWorkshop](../../../packages/engine/src/modeling/request.ts)은 내장 `workshop@1…4`를 해석한다. `length.operation@1`과 `part.instances@1`은 각각 수치와 배치 행을 연결하는 선례다. 이를 유지하면서 **부품의 순서 있는 형상·마감 출력과 복수의 타입 있는 반환값**을 추가하는 것이 핵심이다.

트레드 한 블록이나 표본 한 점을 모델 호출 하나로 확장하면 한도를 낭비한다. 반복 본문을 한 번 컴파일하고 실행 시 길이가 검증된 행을 처리한다. 파일별 한도 외에 전체 바이트, 깊이, 참조 수, 함수 확장 후 노드, 반복 곱, 경계 포함 표본, 꼭짓점·삼각형·배치·임시 버퍼 바이트를 **할당 전에** 합산한다. [기존 배치 검사](../../../packages/engine/src/modeling/instance-set.ts)의 곱 검사처럼 중첩한 반복도 합산하고 정수 범위를 벗어나면 거절한다. 02에서 실제 차량의 최댓값을 측정해 호스트 예산과 경계 시험을 정한다.

### 4.2 값·함수와 실행 계획

- **입력과 단위** — [현재 17개 제어값](../../../examples/procedural-modeling/pickup/parameters.ts)을 그대로 출발점으로 삼는다. `tire`는 직경, `tread`는 폭, `rim`은 인치 단위 직경이다. `radius = tire / 2`, `rimRadius = rim × 12.7 mm/in`, `radius − rimRadius ≥ 110 mm`, `bodyHeight − hoodHeight ≥ 45 mm`를 양방향 슬라이더 범위와 저장 검사 양쪽에서 사용한다. 예를 들어 22 in 림에는 최소 780 mm 타이어가 필요하다. 입력 중에는 기존 눈금에 맞춰 제한하고, 파일의 잘못된 값은 조용히 고치지 않는다. [단위 카탈로그](../../../packages/engine/src/units/catalog.ts)는 `deg↔rad`를 처리한다. `mm`와 `in`은 추가가 필요하다. 기준 차는 X가 좌우, Y가 위, +Z가 뒤다. 설계 치수는 mm로 계산하고 메시와 배치 경계에서 정확히 한 번 m로 변환한다.
- **계산** — [함수 데이터](../../../packages/engine/src/composition/functional.ts)의 `lambda`·`partial`·`invoke`, [Collection](../../../packages/engine/src/operation/collection.ts)의 `range`·`map`·`flatMap`과 `rows.letIn`을 조합한다. 예를 들어 타이어의 어깨 반경은 56회 반복 바깥에서 계산한다. 표면의 공통식은 인수를 받는 함수로 재사용한다. 정규화가 만드는 `views`는 일부 닫힌 컬렉션 계산을 공유한다. 모든 산술식이 자동으로 공유된다고 가정하지 않는다. 역순 단면·구간 추출을 기존 연산으로 표현하기 어렵거나 비용이 큰 것으로 측정될 때만 공용 연산을 추가한다.
- **실행** — 검증된 연산을 [기존 커널](../../../packages/engine/src/operation/kernels.ts)과 `compile`로 연결한다. `execute`는 독립 재생의 기준이고 연속 편집에서는 [세션](../../../packages/engine/src/operation/session.ts)을 문서별로 연다. 외부 포트, 자산, 시드, 해상도는 명시적인 입력이다. 정적 모델은 벽시계나 네트워크를 읽지 않는다. 파일·GPU 쓰기는 호스트 효과로 분리한다. 새 인터프리터나 차량 전용 스케줄러를 만들 이유가 없다.
- **변경 추적** — [모델 후보 평가](../../../packages/engine/src/modeling/evaluate.ts)와 [의존성](../../../packages/engine/src/modeling/dependencies.ts)을 확장한다. [기존 증분 집계](../../../packages/engine/src/composition/materialized.ts)는 특정 테이블과 행 단위 계산에 적용된다. 임의의 곡면 재평가까지 해결해 주지는 않는다. 섹션마다 형상 입력, 배치별 입력, 마감과 편집 메타데이터 의존성을 따로 추출한다. 기존 `uses`·`sites.depends`·`upstream` 목록과 비교한 뒤 수기 중복을 없앤다. 입력을 바꿔도 형상에 쓰인 유도값이 같으면 메시를 재사용한다.

### 4.3 형상과 조립

| 책임 | 활용할 엔진 경로 | 보강하거나 대조할 항목 |
| --- | --- | --- |
| 상자·판재·회전체·관 | [geometry](../../../packages/engine/src/operation/geometry.ts)의 `box`, `extrude`, `revolve`, `tube`와 [공통 분할 코드](../../../packages/engine/src/geometry/tessellation/shapes.ts) | [Press](../../../examples/procedural-modeling/pickup/forming.ts)의 모서리 반경, 베벨, 닫힘, 주름, 오일러 회전 순서, 단면 방향, 미리보기 분할 규칙을 명시한다. |
| 정밀 곡선·곡면 | [curve](../../../packages/engine/src/operation/curve.ts), [surface](../../../packages/engine/src/operation/surface.ts)의 Bézier·NURBS·로프트·스윕과 [v4 곡면망](../../../packages/engine/src/modeling/surface-network.ts) | 기존 제어망으로 정확히 표현되는 부품에 적용한다. 수식 표면은 같은 함수에서 위치와 미분을 구하는 경로를 보존한다. 임의의 재피팅으로 바꾸지 않는다. |
| 편집·검사 | [modifier](../../../packages/engine/src/operation/modifier.ts), [analysis](../../../packages/engine/src/operation/analysis.ts), [표면 미분](../../../packages/engine/src/modeling/surface-differential.ts) | 연산마다 적용 가능한 형상을 검사한다. 열린 외판에는 방향·경계·거리, 닫힌 부품에는 필요한 경우 자기 교차·포함·부피까지 적용한다. |
| 원형과 배치 | `geometry.instances`, `part.instances@1`, [combineAssembly](../../../packages/engine/src/modeling/assembly.ts) | 기존 강체 계층·앵커와 평행 원통 검사를 활용한다. 기존 솔리드는 마감별 메시를 공유할 수 있고 배치 행렬은 좌우 반사도 허용한다. 열린 외판에도 같은 배치 키와 마감 순서를 연결하고 부품 간격은 형상에 맞게 검사한다. |
| 결과와 선택 | [geometry.materialize](../../../packages/engine/src/operation/geometry-artifact.ts), [openModelMaterializer](../../../packages/engine/src/modeling/artifact.ts), [표면 주소](../../../packages/engine/src/modeling/repick.ts) | 생성 순서에 따른 `shape0`·`item0`을 공개 ID로 저장하지 않는다. [indexed](../../../packages/engine/src/operation/geometry-mesh.ts)의 같은 좌표 병합과 접선 누락 가능성을 비교한다. |

**곡면에 최소한으로 필요한 추가 기능**은 표본 함수와 경계 규칙을 보존하는 경로다. 한 후보는 컴파일한 `P(u,v)`로 경계 바깥 한 줄까지 `(열+3) × (행+3)` 점을 계산하고, 기존 `sheetMesh`에 해당 격자를 제공하는 방식이다. 다른 후보는 공용 CPU 커널에서 검증된 함수 본문을 일괄 평가하는 방식이다. 둘 다 축 순서, UV, 앞면, `flip`, 대각선 방향, 경계 연장·고정 및 퇴화 시 처리를 선언해야 한다. 기존 `geometry.sheet`의 의미는 보존한다.

- 일반 `Press.sheet` 미리보기는 열 8·행 6을 넘으면 각 축을 40%로 반올림하되 해당 하한을 유지한다. 문 절곡부처럼 격자 번호가 경계의 의미를 가지면 [전용 분할식](../../../examples/procedural-modeling/pickup/closures.ts)을 별도 데이터로 보존한다. 와이퍼는 앞유리의 `±0.0001` 표본으로 얻은 `dv × du`의 바깥 방향을 검사한다. 내적의 절댓값만 검사하면 뒤집힌 면을 놓친다.
- `Press.bake`처럼 한 섹션·마감 안에서 선언 순서대로 병합하고 그 뒤에 배치한다. [좌우·차축 배치](../../../examples/procedural-modeling/pickup/assembly.ts)의 음수 행렬식, 실제 변환 순서, 법선·접선 방향과 선택 광선을 함께 대조한다. `site`는 `FrontR`, `RearL` 같은 중복 없는 경로로 식별한다. 삼각형 수나 배열 순서가 같다는 이유만으로 요소 키를 물려주지 않는다.
- 예를 들어 `liner`는 `|x| + 23 < half − tread − 60`에 따라 리브 한 줄이 앞뒤 두 조각으로 갈라진다. 키에 리브 번호와 구간을 포함하고, 분할 전 선택을 하나의 후속 면으로 확정할 수 없으면 같은 의미의 상위 부품으로 돌아가 사유를 표시한다. 미리보기와 상세 메시 사이도 같은 원칙을 적용한다.
- 열린 판을 강제로 `SolidPart`로 변환하지 않는다. 새 형상 결과에 대해 일반 메시와 기존 솔리드의 허용 연산을 구분하고, 공통 `ModelArtifact` 경계에서 합친다. 처음에는 기존 CPU 분할·병합으로 만든 버퍼와 선택표를 그대로 전달하는 어댑터를 둔다. `geometry.materialize`로 직접 전환하는 경로는 동일성을 입증한 부품부터 적용한다.

## 5. 실시간 편집과 실패 복구

### 모델 한 세션의 생명주기

[Execution 편집 계획](../../../packages/engine/src/modeling/editing-plan.ts)과 [openModelDocument](../../../packages/engine/src/modeling/publication.ts)의 예약·완료·표시·선택·저장 절차를 유지하고, 현재 예제가 그 밖에서 하는 섹션 조립을 준비 단계로 옮긴다.

기존 `validateCandidate`는 최초 열기·편집·되돌리기에서 확정 전 검사를 이미 수행한다. [조립 실패와 화면 이력 시험](../../../tests/modeling-network-publication.test.ts)이 그 선례다. 이 검사기의 반환값은 `Result<void>`라서 새 메시와 캐시의 소유권을 전달할 수 없다. 검사는 그대로 활용하고 요청별 후보를 확정하거나 폐기할 책임을 `ModelJob`과 연결하는 부분만 확장한다.

1. **준비** — 입력을 바꿀 때 문서 세대, 기준 리비전, 요청 번호, 의존 파일 내용 ID 집합과 해상도를 고정한다. `stage`가 만든 요청의 후보 저장소에 새 유도값, 바닥, 모든 영향 섹션, 배치와 선택표를 준비한다. 기존 캐시는 읽기만 한다. `openModelMaterializer`는 한 번의 성공만으로 내부 캐시를 교체한다. 따라서 기존 캐시를 참조한 새 캐시도 후보가 소유하고 전체 조립이 성공한 뒤에만 다음 평가의 기준으로 넘긴다.
2. **확정** — 형상 검사와 중복 ID 검사를 마친 최신 후보만 `complete`로 확정한다. 문서·형상 캐시·비교 치수·선택 바인딩을 함께 교체한다. 오류, 취소, 세대 변경, 더 늦게 끝난 과거 요청은 후보 자원만 반납한다. 되돌리기도 기존 문서 이력에서 같은 절차를 거친다.
3. **표시** — 미리보기와 상세 캐시는 분리한다. `present`에서 화면 제출과 실제 표시 확인을 나눈다. 같은 편집과 틱에서도 미리보기와 상세에 서로 다른 `displayRevision`을 주고 각 `artifact.revision`을 그 값에 맞춘다. 상세 화면을 늦게 도착한 미리보기로 덮지 않는다. 장치 소실은 해당 장치의 표시 세대만 무효화한다.
4. **보관** — 마지막 정상 미리보기와 상세, 진행 중인 최신 후보, 명시적으로 대여한 자원만 유지한다. 다른 트럭이나 다른 문서의 같은 이름으로 캐시를 찾지 않는다. 같은 모듈의 여러 호출이 동일 입력으로 만든 불변 메시를 공유하되 편집 이력과 결과 발행 권한은 세션마다 독립적이다.

선택은 확인된 프레임과 같은 선택표에만 허용한다. 현재 `pick`은 소유 부품의 `solid.faces`에 해당 키가 있는지 확인한다. 열린 외판도 같은 검증을 받을 수 있도록 형상 출력마다 소유 부품과 면 키의 대응표를 제공한다. 직전 정상 화면, 확정한 CPU 결과와 저장 파일의 리비전이 서로 다르면 편집기에 그 차이를 표시한다.

### 세 가지 호스트와 저장

| 사용자가 하는 일 | 현재 경로 | v5에서 확인할 결과 |
| --- | --- | --- |
| 에디터에서 뒤 바퀴 선택 | [모델 인스펙터](../../../packages/editor/src/ui/ModelInspector.tsx), [픽업 편집 패널](../../../examples/procedural-modeling/pickup/inspector.tsx) | 원형·마감·배치, 정의 위치와 호출 위치, 형상 입력과 배치 입력을 구별한다. 앞바퀴에 적재함 길이를 잘못 노출하지 않는다. |
| 독립 앱에서 드래그·취소·저장 | [공용 화면](../../../examples/procedural-modeling/pickup/project.tsx), [입력 이력](../../../examples/procedural-modeling/pickup/edits.ts), [큐](../../../examples/procedural-modeling/pickup/queue.ts), [뷰포트](../../../examples/procedural-modeling/pickup/viewport.ts) | 두 호스트가 파일의 같은 제어 정의를 읽는다. 드래그 한 번은 이력 한 건, 취소는 0건이다. 앱에서 내보낸 파일을 에디터에서 편집하고 다시 앱에서 연다. |
| CLI에서 파일 검사와 변경 검토 | [모델 명령](../../../packages/cli/src/model.ts), [문서 처리](../../../packages/cli/src/documents.ts) | 같은 연결기와 CPU 실행기로 누락된 참조, 입력별 영향 범위, 섹션별 비용, 저장 전 차이와 결과를 보여 준다. 검사·미리보기는 파일을 바꾸지 않는다. |

**다중 파일 저장은 별도의 문제다.** 현행 파일 내용과 리비전을 확인하는 절차를 재사용하되, 실제 쓰기 직전에 읽었던 모든 의존 파일의 정체성과 내용을 다시 확인한다. 예를 들어 드래그 중 다른 편집기가 `roof-glass.yaml`을 바꾸면 이전 결과로 덮어쓰지 않고 두 버전과 영향 부품을 제시한다. 사용자가 값을 바꾸는 일반 저장은 루트 한 파일로 제한할 수 있다. 여러 파일을 고치는 경우 새 세대에 먼저 쓴 뒤 진입점 하나를 교체하거나 호스트가 제공하는 트랜잭션을 쓴다. 중단 후 재열기에서 이전 세대나 완성된 새 세대 중 하나만 보이게 한다. 이를 보장할 수 없는 환경에서는 단일 전달본으로 저장한다.

### 기존 TALUS 파일 이관

1. 기존 `modeling.source`와 `workshop@1…4` 경로를 보존한다. `talus@1`은 [기존 values 검사](../../../examples/procedural-modeling/pickup/source.ts)가 허용한 문서 형태, `seed`, 출력과 17개 유효값을 확인한다. 구형 파일은 제작에 쓴 앱 소스의 내용 ID가 없으므로 그 값만으로 과거 버전을 증명할 수 없다.
2. `6493ad43` 기준의 표준 변환 템플릿을 명시적으로 고른 경우에만 입력을 옮긴다. 사용한 템플릿 ID, 원본 내용 ID, 대응하지 못한 필드와 차이를 보고한다. 출처가 불명확하거나 다른 정의가 필요한 경우 원본을 유지하고 진단한다. 임의의 TypeScript를 읽어 파일로 자동 변환하는 일반 기능은 범위 밖이다.
3. 새 경로에 저장하고 빈 세션에서 다시 연다. 원본과 새 결과의 부품·버퍼·행렬·선택·프리셋을 비교한다. 원본과 브라우저의 `everlight.pickup.document.1`을 자동으로 덮어쓰지 않는다. 이후 v5 전달본은 구형 변환 템플릿 없이도 열려야 한다.

## 6. 통과를 어떻게 증명할 것인가

**시험을 두 계통으로 분리한다.** 기준을 만드는 쪽만 `6493ad43`의 예제를 호출한다. 후보는 예제 폴더와 TALUS 라이브러리를 제외한 표준 엔진과 전달본으로 실행한다. 네트워크와 이전 캐시를 제거하고, 빌드 의존성 목록과 실제 읽은 파일 목록까지 기록한다. 같은 함수를 두 경로에서 호출해 일치하는 오류를 피한다.

| 판정 대상 | 입력과 관찰 | 통과 후보 |
| --- | --- | --- |
| 파일의 완결성 | 모듈 원본과 묶음에서 3개 프리셋 × 2개 해상도 재생. 새로 풀어서 재저장 | 6개 모두 1절의 수와 2절의 전체 ID가 일치한다. 패키지 안에서 타이어의 56구간을 48로 직접 바꾸면 블록은 336개가 되고 네 바퀴에 반영된다. 원복하면 최초 기준으로 돌아온다. |
| 형상 동등성 | [타이어의 버퍼 검사](../../../examples/procedural-modeling/pickup/tyre-operation.test.ts)를 전체로 확장. 형상과 배치의 대응, 정점·면 키, 인덱스, 위치·법선·UV·접선의 존재와 값, 역할·색·행렬을 기록 | 같은 CPU 경로의 기준은 바이트와 순서 일치다. 다른 경로를 허용하려면 02에서 속성별 허용차와 키 대응을 먼저 정한다. 수량만 같은 결과는 탈락한다. |
| 치수와 조립 | [17개 입력의 경곗값과 복합 입력](../../../examples/procedural-modeling/pickup/truck.test.ts), [차대](../../../examples/procedural-modeling/pickup/structure.test.ts), [휠하우스](../../../examples/procedural-modeling/pickup/wheelhouse.test.ts), [레일](../../../examples/procedural-modeling/pickup/rails.test.ts), [문](../../../examples/procedural-modeling/pickup/doors.test.ts), [코너](../../../examples/procedural-modeling/pickup/corners.test.ts), [와이퍼](../../../examples/procedural-modeling/pickup/wipers.test.ts) | 기존 검사를 양쪽 결과에 적용한다. 법선 반전, 좌우 뒤바뀜, 리브 분할 및 같은 면 수에서 인덱스만 바뀐 결함도 검출한다. |
| 변경 전파 | 1절의 네 편집, 미리보기→상세, 원복과 새 세션 전체 재평가 비교 | 결과가 전체 재평가와 일치한다. 배치만 변한 메시의 재생성은 0건이다. 네 편집에서 이전보다 더 많은 섹션을 다시 만들면 원인을 기록하고 통과를 보류한다. |
| 실패 격리 | 마지막 섹션 예외, 취소, 오래된 응답, 세션 2개, 부분 저장 실패, 파일 충돌과 장치 소실을 주입 | 이전 정상 결과와 이력 보존, 다른 문서 영향 0건, 취소 자원 회수, 낡은 선택 거절. 실패 후 기본값의 프레임 위치 버퍼 차이 0건이다. |
| 입력과 자원 한도 | 순환, 잘못된 단위·눈금, 경로 이탈, 미등록 연산, 자산 버전 불일치, 중첩 반복 폭증과 예산 경계 ±1 | 정확한 위치와 원인을 보고한다. 거절된 문서에서 저장·장치 제출·부분 발행이 모두 0건이다. |
| 두 화면에서의 사용 | 같은 파일을 양방향으로 저장·재개하고 앞·뒤 바퀴와 유리 너머 부품을 선택한다. 고정한 무광 전후·측면·¾ 및 근접 화면을 대조한다. | 같은 변경과 한 번의 실행 취소·재실행을 재현한다. 틈, 반전, 관통, 선택 대상 바뀜이 없어야 한다. |

48구간 시험은 루트에 있는 17개 입력값만 덮어쓰는 구현을 구별한다. 피치와 블록 길이가 구간 수를 따르는지도 확인한다. 두 번째 독립 시험에서는 공용 앞유리 식의 계수를 바꿔 유리와 와이퍼 부착점이 함께 움직이고 차대는 유지되는지 본다. 이 두 시험에서 소스 재빌드와 차량 전용 플러그인 추가는 허용하지 않는다.

### 다음 단계와 종료 기준

**02 Max에서 한 번에 결정할 사항**은 다음 네 가지다.

1. 기존 `modeling.source`의 새 버전으로 모듈을 표현할지, 별도 `modeling.project`를 연결해 현행 원본과 확장 출력을 만들지 정한다. 기존 파일 해석과 단일 파일 재생이 둘 다 되는 쪽을 택한다.
2. 함수 결과와 입력 스키마의 최소 타입, 단위 변환 지점, 공개 ID와 반복 키 규칙을 정한다. 위 YAML의 실제 정규화 결과와 진단을 한 쌍으로 고정한다.
3. 경계 표본을 행으로 계산할지 공용 커널에서 일괄 평가할지, 기존 메시를 언제 직접 변환할지 정한다. 3×3 반례, 문·와이퍼·타이어 원형의 버퍼와 비용을 같은 조건에서 비교한다.
4. 편집 후보의 소유권, 다중 파일 저장 방식, 예산과 이관 허용 범위를 고정한다. 세션 격리·실패 복구와 실기 측정 절차를 구현 전에 시험표로 만든다.

**03 Ultra는 아래 순서로 한 번에 구현·통합한다.** 각 행은 시험과 재개 지점이다.

| 구간 | 작업 | 다음 구간으로 가는 증거 |
| --- | --- | --- |
| P0 | 현행 기준 보존, 파일 연결·스키마·위치·잠금·예산 | 표준 상자 네 곳의 독립 재생, 잘못된 파일 거절과 결정적 묶기 |
| P1 | 17개 입력, 제약, 치수, 바닥과 휠 원형·배치 | 긴 적재함의 후륜 이동, 48구간 편집과 입력 스키마 독립 재생 |
| P2 | 공용 형상 출력, 표면 표본, 차대·외판·후면·캐빈·부착물 전체 이관 | 26개 그룹과 6개 비교 결과, 물리적 접합 및 표면 반례 통과 |
| P3 | 변경 전파, 원자적 후보 확정, 선택과 이력, CLI·에디터·앱 연결 | 전체 재평가 대조, 실패 주입, 양쪽 호스트의 같은 파일 편집 |
| P4 | 구형 이관, 예제 의존성 제거, 전달본 배포·독립 인수 | 새 환경에서 픽업 예제 코드 없이 형상 함수 편집·재저장·재생, 기존 파일 회귀와 실기 증거 |

**04 Persistent**는 [픽업 실기 기준](pickup.ko.md)을 이어간다. 04A에서 같은 장치·해상도·입력 기록으로 현행과 후보를 각각 3회 재생한다. 두 호스트와 WebGL 2·WebGPU 네 조합을 따로 기록한다. 적재함 1,580↔2,080 mm 왕복에서 각 실행의 입력→표시 p95 ≤100 ms, 놓기→상세 ≤1초, 드래그 중 초당 서로 다른 형상 ≥10개, 반복 뒤 자원 누적과 장치 오류 0건을 요구한다. 표시 지연은 [현행 계측](../../../examples/procedural-modeling/pickup/live.ts)과 동일하게 프레임 완료 뒤 첫 `requestAnimationFrame`의 `seen`을 기준으로 삼는다. 이는 브라우저 측 대리 측정값이다. 실제 모니터에 나타난 시각으로 해석하지 않는다. CPU 준비와 제출도 구분한다. 파일 크기, 첫 열기·연결·평가 시간, 섹션별 재생성 수와 메모리 최고치도 기록한다.

04A에서 전부 통과하면 즉시 종료한다. 04B는 미달한 원인만 개선하고 **전체 변경안 최대 6개, 원인당 3개**로 제한한다. 같은 원인에서 연속 2회 수치가 개선되지 않거나 동일 결함이 남으면 그 원인을 중단한다. 재개해도 횟수는 합산한다. 한도에 이르거나 필수 증거가 없으면 미완료로 남기고 마지막 정상 결과와 재개 조건을 기록한다. GPU는 공유 잠금을 확보해 한 번에 한 호스트만 실행한다. 잠금 충돌·장치 소실·정지·증거 누락 시 해당 검사를 자동 재시도하지 않는다.

**05 Ultra**에서 다른 검증자가 별도 환경에서 전달본과 원본 양쪽의 수정·저장·독립 재생, 구형 파일 이관과 실제 화면을 다시 검증한다. 실패한 경로와 미실행 조합을 구별해 판정한다.

## 7. 이번 01에서 확인한 범위

- `main` 병합 기준 `6493ad43`에서 [재현 코드](verification/v5/talus.probe.mts)로 1절의 원본·조립·편집·실패·법선 결과를 얻었다. 이 코드는 과거 동작을 관찰하는 기준기다. 변환 구현 뒤에는 기존 실패가 사라져야 하는 별도 인수 시험을 둔다.
- 병합 후 픽업 및 관련 렌더링·에디터 CPU 시험 90건과 렌더링·에디터·예제 타입 검사, 코어·에디터·픽업 빌드를 확인했다. 이후 Graphics v2 병합 `10a457ac`에서 같은 대상의 CPU 시험 94건과 모델 발행 회귀 시험 1건이 통과했다. 이 수치에는 향후 v5 인수 시험이 포함되지 않는다.
- 이번 작업에서는 파일 연결기와 변환기를 제품에 추가하지 않았다. v5 독립 재생, 다중 파일 저장, 실기 화면과 성능은 미검증이다. 다음 작업의 시작점은 02의 네 결정과 그에 필요한 비교 실험이다.
