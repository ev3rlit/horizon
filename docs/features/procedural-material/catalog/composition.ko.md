# 공개 선언의 구성과 버전 관리

[02 전체](contract.ko.md) · [조립표](structures.ko.md) · [저장 예제](coupon.material.json) · [실행](execution.ko.md) · [검산](contract.test.mjs)

**저작 원본은 기존 `MaterialDefinition`과 `rendering.source`의 호출이다.** 목록은 무엇을 열지 결정하고, 선택한 정의의 본문이 무엇을 계산할지 결정한다. 에디터, CLI, 외부 패키지에는 같은 규격을 적용한다. 아래에서 `Material…`으로 연결한 기존 타입은 가져다 쓴다. `IndexRow` 등은 03에서 검증 스키마를 갖춰야 할 설계안이다.

## 1. 상태와 관계의 소유자

| 자료 | 안정된 키와 소유자 | 갱신 시점과 저장 범위 |
| --- | --- | --- |
| 조사 대상 | 제공처·원본 ID·자료 판. 참조 작업 공간 | 새 판은 행을 추가한다. 기존 측정은 원래 자료에 남긴다. 불변량은 [원본표](polyhaven-878.tsv)와 [파일 구성](channels.json)이다. |
| 이름과 검색 | 공급자·항목 키·발행 판. 프로젝트의 읽기 전용 목록 | 레이블과 태그, 선택한 대표 키, 본문 주소만 먼저 읽는다. 번역·정렬은 생성 결과를 바꾸지 않는다. |
| 함수 | 버전 붙인 `use`와 정의 내용 지문. 라이브러리 또는 제작자 | 공개한 내용은 불변이다. 이름이 같은 두 의미는 같은 그래프에 묵시적으로 들어갈 수 없다. |
| 저작 원본 | 문서·`finish`·호출명 경로·포트. 프로젝트 | 함수 본문, 선택한 인자, 바탕과의 파생 관계를 보존한다. 순번은 재배열 후 주소가 될 수 없다. |
| 연결 | 배치·부품·역할·좌표 판·선택한 제작 판. 모델과 장면 | 한 부품의 시드, 강도, 국소 피복과 재질 연결은 그 배치가 소유한다. 형상 판 변경 시 다시 확인한다. |
| 외부 상태 | 확정한 입력 판·공간 영역·틱·사건 키. 월드 또는 독립 실행 주체 | 재생과 중복 방지에 필요한 값만 저장한다. 함수 내부의 시간이나 숨은 난수를 허용하지 않는다. |
| 제작 배치 | 프로젝트·저작 원본·로컬 호출 경로. 편집기 | 노드 위치·접힘·선택·보기 배율. 배치만 편집할 때 표면 계산과 품질 판을 재생성하지 않는다. |
| 파생물 | 계산 판·좌표·영역·실행 조건. 컴파일러와 런타임 | 계획·썸네일·페이지·임대·장치 핸들은 버릴 수 있다. 원본 파일에 넣지 않는다. |
| 평가 | 대상·원본 판·후보 판·촬영 조건·평가 규격. 독립 평가자 | 실행 주체는 판정에 사용할 원본을 읽지 못한다. 제작 변경은 이전 결과를 삭제하지 않고 새 평가 대상을 만든다. |

`catalog.ph.<asset_id>@1`은 [878행](targets-878.tsv)의 최초 공개 정의 이름이다. `catalog.x.<slug>@1`은 [추가 대상](optics.ko.md)의 이름이다. 예를 들어 `denmin_fabric_02`는 이 철자 그대로 유지한다. 상품명·오역·검색 별칭은 키와 분리한다. `F`, `D`, `C`, `X` 번호는 각각 분석군·설계 행·파일 구성·추가군을 찾는 문서 키다. 제품의 유효한 함수 이름이나 재질 집합을 이 표로 제한하지 않는다.

## 2. 작은 목록, 선택한 선언, 검증 자료

다음은 직렬화 가능한 관계를 설명하는 타입 표기다. `Digest`는 아래 판 규칙을 따른다. `Key`는 호스트에서 확인하는 패키지 내부 자료 키다. 주소로 임의 코드나 파일을 실행하지 않는다.

```ts
type Digest = string
type Key = string
type Pin = { use: string, revision: string, digest: Digest }
type IndexRow = {
  key: Key, edition: number, label: string, tags: string[],
  entry: Pin, sourceKey: Key, closureDigest: Digest,
  previewKey?: Key
}
type DefinitionRow = {
  pin: Pin, bodyKey: Key, requires: Pin[],
  inputs: MaterialDefinition["inputs"],
  outputs: Record<string, { kind: string, unit?: string }>
}
type Product = {
  key: Key, edition: number, entry: Pin,
  root: RenderingSource, finish: string,
  dependencies: Pin[], host: Pin[],
  extentM: [number, number], basis: Key, edge: "repeat" | "clamp",
  opticsKey?: Key, responseInputs: Key[],
  parent?: { key: Key, edition: number, change: MaterialOverride }
}
type Bundle = {
  product: Product, definitions: MaterialDefinition[],
  resources: { key: Key, digest: Digest }[]
}
```

- **제품에는 단 하나의 실행 의미가 있다.** `Product.root`는 `room@1` 등 승인된 호스트 호출과 `finish@1`을 포함한다. 선택한 마감은 보통 `entry.use` 한 번과 명시한 인자, 결과 `out`을 갖는다. `Product.root`와 `definitions`를 합쳐 기존 [`MaterialGraphFile`](../../../../packages/rendering/src/features/material/graph.ts)로 연다. `{kind:"material.graph",version:1,source:root,finish,definitions}`다. `material.graph`와 `finish`는 엄격한 기존 형식을 보존하고 나머지는 옆의 패키지 기록에서 관리한다.
- **정의 한 벌을 공유한다.** `DefinitionRow`의 서명·의존성은 원본에서 계산한 색인이다. 읽은 `MaterialDefinition`이 다른 포트나 다른 하위 호출을 가지면 게시를 막는다. `dependencies`는 진입 정의를 포함한 도달 가능한 데이터 정의의 정확한 집합, `host`는 실제 외부 생성기와 필요한 최상위 환경 호출의 판이다. `resources`는 좌표·형상·광학 등 승인된 자료에 한정한다. 참조 사진·원본 맵·좌표별 측정 배열의 경유도 거절한다.
- **측정은 분리한다.** 실물 두 축은 검증된 mm÷1,000이다. 근거 없는 치수는 조사 단계에서 `null`과 사유로 남기며 유효한 `Product`를 만들 수 없다. 독립 평가용 `MaterialReference`, 특징값·오차·대조 이미지·근거 지문은 별도 저장소에서 제품 판을 가리킨다. 편집과 실행은 그 저장소 없이 가능하다.
- **파생은 스냅샷으로 연다.** `parent.change`는 재검토·이행용 이력이고 `root`와 고정 정의는 변경을 이미 반영한 결과다. 열 때 패치를 다시 적용하지 않는다. 원본 판에서 변경을 재생해 같은 결과가 나오는지 게시 시 검산한다. 편집 이력을 잃고 독립 제작하는 경우 새 키로 복제하며 원전 참조는 별도 이력에 남긴다.
- **상위 결합도 다시 함수가 된다.** `entry`의 결과 중 `value`는 `surface`다. `fill`·`profile` 등 의미 있는 중간값을 추가로 공개할 수 있다. 유리나 상태 의존 재질이 다른 곳에서 쓰일 때는 `opticsKey`와 `responseInputs`의 계약도 함께 따라간다. 바탕만 의도적으로 추출하는 경우 소실되는 광학·상태 항목을 명시한 새 파생을 만든다.

### 읽기와 의존성 선택

1. `list`는 태그·이름·입력 의미·출력 서명을 검색하고 안정된 키 순으로 반환한다. 같은 색인 판·필터·마지막 키로 다음 쪽을 연다. 색인 판이 바뀌면 기존 순서를 섞지 않고 다시 찾을 위치를 보고한다.
2. `open(key, edition)`은 패키지 키를 같은 판에서 해석한다. 루트의 모든 호출을 방문해 정의와 호스트 의존성을 가른다. `requires`는 도움말이다. 실제 본문의 호출과 대조하며, 방문 중 재진입하면 순환 경로를 출력한다. 동일한 `use`와 지문은 한 번만 포함한다. 이름 충돌은 명시적 이름 변경과 모든 참조 재작성 없이 자동 선택하지 않는다.
3. 호출 순서는 원문대로 유지한다. 의존성 목록은 하위 정의부터, 동률은 `use`의 코드 단위 순으로 정규화한다. 도달하지 않는 호출도 원본에 남아 있으면 편집을 위해 해석한다. 제거 최적화는 실행 계획에서만 한다. 결합된 새 문서가 일부 함수만 사용하면 그 문서에서 다시 도달 집합을 계산한다.
4. [`materialSource`](../../../../packages/rendering/src/features/material/source.ts)의 `resolve`와 [`materialSignature`](../../../../packages/rendering/src/features/material/variants.ts)를 모두 통과해야 한다. 호스트는 `materialPrimitives`와 승인된 등록부로 선택한다. `materialRecipe`로 미리 등록한 동일 이름을 `definitions`에 이중으로 넣지 않는다. 외부 제공자도 같은 판·서명·단위·출처 검사를 거친다.
5. `createMaterialGraph`로 유효한 결과를 얻은 후에만 열려 있는 판과 교체한다. 취소·누락·타입 오류는 요청 키, `use` 경로, 기대 판·발견 판, 재시도 가능한 경계를 남긴다. 다른 ID는 독립적으로 연다.

현재 [본문과 정의 배열](../../../../packages/rendering/src/features/material/graph-catalog.ts)의 한도는 각각 1,024개다. [펼친 호출](../../../../packages/rendering/src/features/material/source.ts)은 16,384개, 읽는 참조는 65,536개다. `resolve`와 별개로 서명 탐색에서 출력 생산자를 따라간 [단순 연쇄 15개는 통과, 16개는 거절](verification.ko.md#library)됐다. 개수만 세지 않고 두 검사를 실행한다. 한도에 걸리면 가장 긴 경로와 확대에 기여한 호출을 표시하고, 공유·인라인 대안은 원본 보존 후 표본·포트·출처가 동등한 경우에만 제안한다.

## 3. 본문과 편집의 계약

[검산용 표면](coupon.material.json)의 구조를 그대로 사용한다. 아래 두 명령은 이 그래프를 연 뒤 **각각 독립된 분기에서** 수행하는 예다.

```json
[
  { "op": "set", "as": "back", "input": "metallic", "value": 0 },
  { "op": "connect", "as": "layer", "input": "cover", "from": { "ref": "chips", "port": "profile" } }
]
```

`study.grain@1`은 셀 크기(m)와 시드를 받아 `cells.random → smooth`의 `fill`과 `cells.distance → remap`의 `profile`을 반환한다. `study.facing@1`은 `surface` 기재와 두 비율을 받아 `pigment → surface → coat`로 도장을 만든다. 위에서 `tint@1`이 다시 그 표면을 받는다. 기재를 바꾸면 피복과 높이는 그대로이고 금속도가 바뀌었다. 반면 피복에 다른 비율 포트를 연결하면 타입이 맞아도 노출 면적이 달라졌다. 따라서 입력 단위 검사와 시편 관찰이 모두 필요하다.

| 연결 | 계약 | 실패와 수정 |
| --- | --- | --- |
| 숫자 인자 | `kind:number`, 단위, 닫힌 범위와 필요시 기본값을 지정한다. `{arg:"cellM"}`으로 본문에 전달한다. | 숫자 범위 검사가 물리 단위 호환까지 증명하지 않는다. 제작기에서 공급자·수신자 단위와 정수 제약을 함께 확인한다. |
| 다른 계산의 출력 | `{ref,port}`로 앞선 호출을 가리킨다. 외부 인자는 `{arg}`로 들어오며 내부 이름과 충돌하지 않는다. | 여러 출력을 가진 호출은 `value` 또는 선택한 포트를 명시한다. 순환·전방 참조·중복명은 해당 경로에서 거절한다. |
| 길이와 피복 | `tilePattern.edge`는 m, `tilePattern.tile`은 비율이다. 비율이 필요하면 후자를 쓰거나 거리·폭을 같은 단위로 받는 명시적 변환을 사용한다. 반대로 `noise.value`를 물리 변위로 만들려면 `distance@1(from, scaleM)`을 거쳐 `warp.offsetM`의 축에 넣는다. | 비율 전용 `remap`에 길이를 그대로 보내지 않는다. 공개 호출로 선형 변환이 안 되면 기존 필드 수학을 단위가 드러나는 공개 정의로 노출한다. |
| 색·방향·높이 | 선형 반사색과 데이터 맵을 나눈다. `point`의 실제 좌표·축과 UV→m 변환, 법선 기준·부호를 입력에 남긴다. | 단위 문자열 하나로 좌표계까지 같다고 판단하지 않는다. 범위가 다른 두 기복을 섞으면 공통 높이 영점과 진폭부터 정한다. |
| 상태 | 확정 틱과 단위가 있는 호스트 입력만 사용한다. 시드와 국소 식별자는 명시한 인자에서 결정한다. | `input@1`은 현재 등록된 키만 허용한다. 새 키를 문자열로 끼워 넣지 않고 [기존 외부 속성 연결](../../../../packages/rendering/src/features/material/environment-attributes.ts) 또는 검증된 공급자를 사용한다. |

팔레트가 채워 주는 값은 저장 전 해석한 명시 옵션으로 확정한다. 편집 경로에서 자동으로 붙는 기본값과 직접 불러온 정의의 생략값은 동등하지 않을 수 있다. 그래프의 함수별 시드 범위를 지킨다. 낱알·조각·오염은 독립된 이름의 시드를 쓴다. 관계없는 호출의 추가, 노드 위치와 목록 순서가 시드에 영향을 주지 않는다.

### 기존에 내부가 닫힌 함수

[기본 등록](../../../../packages/rendering/src/features/material/primitives.ts)과 [효과 구현](../../../../packages/rendering/src/features/material/collection.ts)을 `use`별로 기본 계산, 공개 본문, 아직 펼칠 수 없는 복합 생성기로 분류한다. [기존 `rust@1`](../../../../examples/rendering/materials/recipes.ts)이 공개 본문의 예다. 03에서는 실제 사용하는 복합 생성기마다 다음 규칙을 적용한다.

1. 기존 콜백의 입력·출력·마스크·높이와 미분, 경계·시드·클램프 동작을 먼저 고정한다. 예를 들어 `corrosion`을 표면 전체와 피복으로 구분하고, 도장 밑이 드러나는 규칙을 산화 색과 분리한다.
2. 이미 등록된 조건·필드·표면으로 새 정의를 만들고, 공개 필드에만 있는 의미는 같은 서명 검사를 받는 얇은 호출로 노출한다. 인터페이스 연결을 위해 거대한 새 효과 연산을 만들지 않는다.
3. 이전과 동등하면 동일한 호환 서명으로 이행하고 구현 판을 올린다. 결과 의미가 달라지면 새 `@N`을 발행한다. 기존 자료는 이전 판에 남기며 이전 본문을 열 수 없다면 그 한계를 표시한다. 두 개의 독립 구현을 제작 원본으로 관리하지 않는다.
4. 새로 제공하는 완성 재질의 모든 고수준 호출은 공개 정의가 있거나 동등한 공개 전개를 제공해야 한다. 편집자는 교체 가능한 하위 정의까지 펼칠 수 있다. 원자 계산과 호스트 자원 접근의 경계는 서명·효과·비용을 표시한다. 전개 후 다시 합성할 수 없는 경우 해당 제작 승인을 막는다.

## 4. 판과 변경의 원자성

| 판 | 실제 검사 경계 |
| --- | --- |
| 파일 판 | CLI가 읽은 바이트의 `revision`. 외부 파일 변경과 동시 저장을 가린다. |
| 원본 판 | `materialSourceInfo(source, finish).digest`. `applyMaterialVariant`의 `baseDigest`가 비교하는 원본 문서다. |
| 그래프 판 | `graph.read().digest`. `source`·`finish`·`definitions`을 포함한다. `propose/review/apply`와 AI의 `material.proposal`이 사용한다. |
| 제작 판 | 정규화된 원본·선택 정의·해석된 공급자 판·좌표·척도·경계·외부 계약과 광학 자료의 지문. 별도 발표 판 번호와 함께 고정한다. |
| 실행 판 | 제작 판에 입력 스냅샷, 형상과 좌표 판, 계획·장치 조건, 목표 격자·영역·표본 수를 더한다. 보정·표시 변환은 실제로 읽는 단계에만 영향을 준다. |

저장용 내용 지문은 키를 코드 단위 순서로 정렬한 유한 JSON의 UTF-8 바이트에 SHA-256을 적용한다. 배열 순서와 실제 이름을 보존하고 음수 영은 0으로 통일한다. 누락과 `null`을 구별한다. 자기 지문·표시명·편집 배치·조회 시간·진단 이력은 계산에서 제외한다. 해석한 정의와 호스트 판의 지문으로 의존성을 잠그고, 단순 검색 레이블만 바뀌면 내용 판을 유지한다. 엔진 내부의 기존 지문과 외부 파일·자료 지문은 각자의 검사에 쓴다.

**실제 반례.** [시험](contract.test.mjs)에서 하위 `smooth.high`만 0.6에서 0.9로 바꾸면 원본 판은 같고 그래프 판과 표본은 달라진다. 원본 지문을 기대하는 함수에 그래프 지문을 보낸 요청은 거절됐다. 한 종류의 지문으로 모든 검사를 대체할 수 없다.

1. 편집 시작 시 파일·원본·그래프·제작 판과 호출 경로를 읽는다. 편집 명령은 [기존 명령 스키마](../../../../packages/rendering/src/features/material/graph-catalog.ts)를 쓴다. `material.proposal`은 `review`로 먼저 검토한다. 중첩된 원본 변경은 [`MaterialOverride`](../../../../packages/rendering/src/features/material/variants.ts)의 순서 있는 경로와 기대값으로 재생한다.
2. `propose`의 `ok`와 결과 `valid`는 별개다. 유효하지 않은 초안은 보존할 수 있지만 이전 계획에는 `lastGoodDigest`를 붙이고 현재 판으로 게시하지 않는다. 독립 사본에서 정의·사용처·광학·좌표·리소스 및 역참조를 검사한다. 이름을 바꾸면 저작 연결과 부속 참조를 같은 변경에 포함한다.
3. 공통 함수 변경은 새 불변 판을 만들고 역참조에서 영향받는 모든 소비자를 열거한다. 기존 고정 소비자는 그대로 두고 사용자가 선택한 이행 목록만 검증한다. 같은 호출을 참조하는 한 부품만 변경하면 배치별 파생과 해당 연결만 갱신한다.
4. 모든 파일을 임시 위치에 준비하고 검사한 판이 모두 같을 때 하나의 묶음 포인터를 교체한다. 다른 편집이 먼저 확정됐거나 중간 취소가 오면 아무 항목도 교체하지 않는다. 부분 성공을 묵인하지 않는다. 독립 변경을 원하면 별도 이행 목록으로 제출한다. 작업 중단 후 참조되지 않는 임시물을 회수한다.
5. 원복은 진행 중인 새 세대를 무효화하고 이전 정상 묶음을 다시 선택하는 변경이다. 이미 공유한 판은 삭제하지 않는다. 그래프의 세션 `undo/redo`와 장면·자료의 게시 이력을 구분한다. 오래된 작업자 응답은 승인된 판과 세대가 모두 맞는 경우에만 수용한다.
