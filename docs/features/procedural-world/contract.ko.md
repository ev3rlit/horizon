# Procedural World · 파일과 공통 계약 v1

2026-12-28 · 02 Max 확정 · `main@5123b631` · [01 제안](proposal.ko.md) · [월드 선언 전체](verification/red-mesa.world.json) · [검사](verification/contract.check.mts) · [기대값](verification/contract-expected.json)

이 문서의 v1은 첫 월드 교환 규약이다. P0에서 쓰는 도로 한 구간과 P4에서 쓰는 전체 코스는 같은 규약의 부분집합과 전체다. **P0부터 파일 키, SI 변환, 실행 시각, 유효한 판을 바꾸는 방법을 고정한다.** `@everlight/procedural-world`와 아래 월드 API는 03에서 추가할 표면이다. 링크한 엔진 API는 현행이다. 02 검사 파일은 구현의 의존성이 될 수 없다.

## 1. 저작 원본과 전달본

에디터와 독립 앱은 다음 두 입력 중 하나를 연다. 실제 파일 읽기와 쓰기는 호스트가 맡는다. 상대 경로의 기준은 루트 선언이 있는 디렉터리다. 타입 표기에서 `[]`는 순서열, `?`는 생략 가능 항목이다.

```ts
type WorldInput =
  | { entry: string, files: readonly { path: string, text: string }[] }
  | { packageText: string }

type Recipe = {
  kind: "procedural-world", version: 1, id: Id
  space: { id: Id, unit: "m", up: "+Y" }, seed: number
  assets: Record<Id, { type: "model-project", path: string, digest: Digest }>
  nodes: readonly { id: Id, op: string, read: Record<Id, Id>, args: JsonObject }[]
  emit: Id
}
type Delivery = {
  kind: "procedural-world-package", version: 1, entry: string
  files: readonly { path: string, text: string, digest: Digest }[]
  lock: { profile: "world@1", operations: Record<string, Digest>, source: Digest }
}
```

- **원본**은 루트 `*.world.json` 또는 `*.world.yaml` 한 개와 참조하는 모델 전달본이다. [검사 입력](verification/red-mesa.world.json)은 가상 파일명 `talus.model.json`에 [기존 TALUS 파일](../../../examples/procedural-modeling/pickup/talus.model.json)을 넣어 연다. 저장소 밖의 절대 경로를 기록하지 않는다. 버전 1에선 외부 스크립트·동적 import·URL·임의 include를 허용하지 않는다.
- **가져오기**는 [declarationSource](../../../packages/engine/src/diagnostics.ts)와 [authoring](../../../packages/engine/src/authoring.ts#L97-L111)의 검사·위치·요약 함수를 쓴다. 경로는 UTF-8 512바이트 이내, `/` 구분 상대 경로다. 빈 조각, `.`·`..`, 역슬래시, 드라이브·스킴, NUL, 중복·대소문자 충돌 및 호스트에서 동일 실파일로 해석되는 별칭을 거절한다. 원본 텍스트의 중복 키와 비유한 수, 알 수 없는 필드·연산·버전은 입력 위치에서 실패한다. 파일 집합은 도달 가능한 참조와 정확히 같아야 한다.
- **검증**은 외부 봉투 → 개별 바이트 수·요약 → 루트 → 연산·의존성 → 모델 내부의 잠금과 허용 어휘 → 정적 예산 순이다. 모델은 `readModelProjectSync/compileModelProject`를 사용한다. [modeling의 허용 목록](../../../packages/engine/src/modeling/project-operation.ts#L36-L74)은 유지한다. `rig.values`는 기존 모델 제어값에 덧씌우는 월드별 입력이다. 월드를 저장할 때 TALUS 원문에 굽지 않는다.
- **전달**은 UTF-8 JSON이다. `Digest`는 [projectDigest](../../../packages/engine/src/modeling/project-source.ts)의 `sha256:` 표기다. 각 파일은 BOM이나 줄끝을 바꾸기 전의 유효한 텍스트를 검증한다. `source`는 `[entry, [[path,digest],…]]`를 경로순으로 정렬해 공백 없는 JSON으로 쓴 값의 요약이다. `operations`에는 실제 사용한 버전별 선언·기본값·하위 합성·알고리즘 버전의 요약을 둔다. 읽는 쪽의 등록된 정의와 다르면 거절한다. 인쇄 순서는 UTF-8 바이트 오름차순으로 고정하고, 의미 순서가 있는 배열은 보존한다. 다시 저장할 때 수정하지 않은 파일은 원문을 보존한다.
- **동일성**을 나눈다. 원문 요약은 저장 충돌과 출처, 정규화된 선언과 실제로 읽은 값의 요약은 산출물 캐시에 사용한다. 정규화는 객체 키 정렬, `-0 → 0`, 유한 JSON 숫자의 최단 왕복 표기와 배열 순서 유지다. [모델 contentId](../../../packages/engine/src/modeling/project-source.ts#L232-L251)는 정의 잠금이다. 적재함 길이 같은 값도 포함하는 입력 키와 구별한다. 공백 수정은 위치 정보를 갱신해도 같은 형상을 공유할 수 있다.

## 2. 연산과 합성

`Id`는 [엔진 id](../../../packages/engine/src/identifier.ts)다. `seed`는 0~2³¹−1 정수다. `space.up`은 프레임 규약이며 `space(id,'m')`에는 id와 단위만 전달한다. `read`는 **입력 슬롯 이름 → 해당 출력을 내는 노드 ID**다. 모든 참조는 같은 문서에 있어야 한다. 순서는 [executionOrder](../../../packages/engine/src/composition/graph.ts)로 구한다. 중복·누락·순환·입력 슬롯 누락 또는 초과·출력 타입 불일치·미사용 노드를 거절한다. 독립 노드의 평가 완료 순서는 결과에 영향을 주지 않는다. `emit`은 최종 제품 하나를 가리킨다. 샘플 진입점은 `Drive`를 요구하고, 작성 도구는 도달 가능한 부분 그래프를 잘라 다른 결과 타입도 검사할 수 있다.

아래 등록표와 [표본 선언](verification/red-mesa.world.json)의 각 `args` 필드 이름·자료형을 v1로 확정한다. 표본의 값은 Red Mesa 프리셋이다. `offsetM`만 생략 시 0이다. `read`와 `args` 모두 필수이며 빈 입력은 `{}`다. 표의 출력은 큰 배열을 복사하는 대신 불변 자료와 식별자·출처를 함께 가리킨다.

| op | read 슬롯과 타입 | 출력과 최소 내용 | 최초 사용 |
| --- | --- | --- | --- |
| `relief@1` | 없음 | `Relief` · 영역, 기준면, 암층, 융기·저항과 유출점 | P1 |
| `erode@1` | relief → Relief | `Land` · 원지형, 흐름, 퇴적·노출·경사, 원래 유역 연결 | P1 |
| `align@1` | land → Land | `Road` · 방향 있는 구간, 연결점·층, 거리·단면표와 시야 보호 영역 | P1 |
| `parcel@1` | land → Land, road → Road | `Parcel` · 건축선, 마당과 도로의 접속선, 기초면과 회차 예약 | P2 |
| `grade@1` | land → Land, road → Road, parcel → Parcel | `Ground` · 최종 표면, 원본 노선 참조, 토량, 배수·제외 마스크와 경계 | P1 |
| `build@1` | parcel → Parcel, ground → Ground | `Buildings` · 모듈, 배치, 충돌·선택, 예외의 적용 결과 | P2 |
| `distribute@1` | ground → Ground, parcel → Parcel, road → Road | `Sites` · 후보 키·승자·탈락 이유와 표현 규칙 | P2 |
| `tiles@1` | ground → Ground, buildings → Buildings, sites → Sites | `Landscape` · 공간 인덱스, 타일 목록, 공유 경계, 표시·접촉·선택 자료 | P0 |
| `rig@1` | 없음 | `Rig` · 검증된 모델·치수, 운동 역할별 배치와 원래 면의 대응 | P0 |
| `daylight@1` | 없음 | `Sky` · 공통 태양·대기·구름·환경광·노출 설정 | P0 |
| `drive@1` | terrain → Landscape, vehicle → Rig, sky → Sky | `Drive` · 재사용 가능한 개시 상태와 읽기 포트. 열린 세션은 포함하지 않는다. | P0 |

**단계 의존성**. P0은 계약 시험에서 준비한 짧은 `Ground`를 `tiles` 입력 포트에 바인딩한다. P0·P1의 빈 필지·건물·배치는 명시적으로 생성한 `none` 값이다. `none`은 해당 제품의 빈 목록이며 실패·미적재와 구별한다. P1은 본선과 도로 토공부터 확인한다. P2에서 옆길을 포함한 파일의 전체 생산자를 연결한다. P3 전에 필요한 검증과 바인딩도 각 단계에서 구현한다. P3는 편집·전달·복원을 완성하는 시점이다. 완성본 로더에서 누락된 생산자를 빈 목록으로 대신하지 않는다.

**설계 제약**. `cells`와 `steps`는 같은 길이의 증가 격자와 양의 반복 수다. `anchors`는 순서 있는 고유 ID·유한 xyz 세 수이며 최소 2개, 최대 256개다. 참조한 끝점·분기·보호 시야와 생성 위치를 검증한다. 가로·세로 크기, 거리와 각도의 범위, 그리드 정렬, 필지 수용성은 생성 전 또는 해당 기하가 처음 확정되는 단계에서 확인한다. `families`와 건물 ID, 예외 키에는 중복을 허용하지 않는다. `values`는 원 모델의 부분 입력이고 `preset`은 `day | sunset`이다. 정밀도·해상도, 캐시 경로와 장치 ID는 파일 의미에 포함하지 않는다.

**하위 합성**. 각 등록 항목은 입력·출력과 읽는 속성, 유효 범위, 비용 계산식, 효과, 확장 가능한 하위 선언을 노출한다. 예를 들어 `distribute`는 격자 → 지면 읽기 → 제외 → 간격 선별 → 배치로 펼친다. 상위 합성도 같은 형식의 입력과 출력으로 교체할 수 있다. 사용자가 설치한 순수 조합도 같은 검사와 버전 잠금을 거친다. 파일은 호스트가 등록하지 않은 실행 코드를 공급할 수 없다. 노드 연결은 도메인의 자료 의존성만 나타내며 수식·조건·배열을 해석하는 별도 언어를 추가하지 않는다.

## 3. 좌표·속성·신원

| 항목 | 변경할 수 없는 의미 |
| --- | --- |
| 월드 | XZ 수평면, +Y 위, m·s·rad. `Deg`·`Mm` 또는 모델 제어에 붙은 원 단위는 경계에서 한 번 변환한다. 위치·거리·계산은 float64, 기본 래스터와 장치 업로드는 명시적 float32다. |
| 격자 | `(ix,iz)` 정수, `offset = iz × columns + ix`, `xz = originXZ + stepM × (ix,iz)`. 표본은 양쪽 끝 포함, 셀과 배치 소유는 각 축 `[min,max)`. 외곽 최댓값 표본은 마지막 셀의 읽기 경계다. |
| 방향 | 차의 앞은 로컬 −Z, 오른쪽 +X다. 시작 방향의 전방 단위벡터를 F라 하면 수평 우측은 `normalize(F × Y)`다. `s`는 3차원 누적 호 길이, `t`는 우측 양수인 횡방향 거리다. 역주행해도 노선 자체의 측면과 거리 원점은 불변이다. |
| 속성 | `{name,owner,type,unit,space,clock,range,interpolation,missing,producer}`. owner는 region·sample·edge·section·point·corner·face·site·instance 중 하나다. 수치 포트에는 [checkConnection](../../../packages/engine/src/composition/ports.ts#L28-L66)을 적용한다. 그 외 자료는 소유 범위·축·배열 길이·표본 규칙까지 대조한다. |
| 변환 | 높이는 선형, 방향은 가중 후 정규화, 범주는 명시한 원본 상속, 퇴적 깊이 축소는 면적 가중, 총량은 합산한다. 차선 UV와 분리 법선은 corner 소유다. ID의 보간, 수심 m에서 수분율로 암묵적 연결, 결측을 0으로 대체하는 처리를 거절한다. |
| 시드 | 월드 시드와 버전별 채널 이름의 정규 JSON 요약 앞 32비트를 unsigned로 읽어 채널 시드를 정한다. 위치 변화는 `math.keyedRandom(i,j,seed)`와 독립 채널을 사용한다. 로딩 순서·배치 개수·프레임·타일별 난수 소비량은 입력에서 제외한다. |

`Key`는 문자열 토큰의 순서열이며 비교에는 전체 배열을 사용한다. 구분자 문자열을 이어 붙이지 않는다. 후보 키는 `[rule,family,String(i),String(j),ordinal]`, 도로 키는 `[route,from,to,layer,side,part,localAnchor]`, 건축은 `[parcel,building,face,bay,part]`, 차는 `[rig,sourceInstance,role]`다. 건축 예외의 4토큰은 지정한 필지 안에서 해석한다. 좌표·배열 인덱스·세계 `s`·삼각형 순번·GPU 슬롯은 영속 키가 아니다.

[geometry](../../../packages/engine/src/geometry/index.ts#L20-L68)의 point·corner·face 키, topology, anchor를 쓴다. `(scope,generation,publication,view,device,frame,topology)`가 일치할 때만 화면의 삼각형을 직접 해석한다. 위상이 달라지면 `correspond/remesh`의 명시적 부모나 원본 키로 다시 찾는다. 유일한 대응이 없으면 세부 선택을 풀고 원래 부분과 미해결 사유를 남긴다. 예외가 다른 칸에 조용히 적용될 수 없다.

## 4. 입력 판과 변경 전파

**파일 저장 판**, **월드 내용**, **실행 중 게시 번호**, **장치가 확인한 화면**을 구별한다. `Scope = {id,generation}`은 기존 Execution 타입이다. 문서를 다시 열거나 복원할 때 generation을 높인다. 아래 값은 불변이며 비교할 때 객체의 저장 주소에 의존하지 않는다.

```ts
type Cut = {
  scope: Scope, publication: number, source: Digest, content: Digest
  products: Readonly<Record<string, Digest>>
}
type Provenance = {
  key: string[], node: Id, inputPaths: SourcePath[], definition: SourceSpan
  parents: string[][], topology?: string, reason?: string
}
type FrameKey = {
  scope: Scope, publication: number, tick: number, view: Id
  device: number, seq: number, quality: "preview" | "detail"
}
```

`Cut`은 월드 산출물을 묶는 문서의 지역 타입이다. [Execution의 시간 경계 Cut](../../../packages/engine/src/execution/types.ts#L46-L74)에는 `through,revision`을 그대로 쓴다. 전체 활성 집합의 게시 번호는 성공할 때만 단조 증가한다. 원복은 이전 **내용**을 회복하되 게시 번호를 되돌리지 않는다. P0부터 모든 표시·접촉·선택 결과에는 같은 내용과 소유자를 추적할 방법이 있어야 한다.

1. **컴파일**은 정적 읽기 집합과 지리적 의존 유형을 기록한다. `point`, 반경이 있는 `halo`, 순방향 `prefix`, 연결된 `watershed`, 고정 `competition`, `whole`를 구별한다. 읽지 않는 입력을 캐시 키에 넣지 않는다.
2. **결과 키**는 연산 버전·정규화한 실제 인자·사용한 자산과 채널 시드·입력 제품 중 읽은 범위의 요약·경계 출력·필요한 정밀도로 만든다. 시뮬레이션 키에는 표시 LOD를 넣지 않는다. 결과에 따라 읽는 대상이 달라지는 경우 이전 조회 범위와 새 후보 범위를 모두 무효화한다.
3. **전파**는 이전·현재 점유 영역의 합집합에서 시작한다. 구간 길이 변경은 뒷구간의 거리·차선 위상, 물길은 이전과 새 수계, 간격 경쟁은 고정 후보 영역으로 이어진다. 해당 출력의 정규화된 값이 같으면 그 출력의 전파만 멈춘다. 관련 없는 제품의 재사용을 막는 전역 revision을 키로 쓰지 않는다. 국소성을 입증하지 못하면 해당 연산의 전체 범위로 올리고 사유를 남긴다.
4. **비교**는 원본·의존·입력 검사와 생성은 다시 하고 결과 캐시를 완전히 비운 실행과 대조한다. 같은 환경에서 키, 클래스, 선택·탈락, 인덱스, 순서와 고정 CPU 버퍼는 일치해야 한다. 표시 시각과 세대·통계는 비교에서 분리한다. 수치의 외부 기대값은 인수 시험 허용오차로 따로 판정한다.

### 편집 규약

`edit`은 `{scope,basePublication,request,kind,changes:[{node,path,before,value}]}`를 받는다. `path`는 `args`에 상대적인 키와 순서 인덱스다. 배열의 안정 대상 ID도 검증한다. `kind`는 preview 또는 detail이며 preview는 `drag`가 필요하다. 충돌·다른 판·중첩 경로·필드 간 제약 위반은 전체를 거절한다. 무변경은 이력과 번호를 소비하지 않는다. 프리뷰는 별도 후보이며 원복·저장·시뮬레이션·상세 선택의 입력에서 제외한다. 취소는 마지막 상세 판으로 돌아간다.

스키마에 맞는 한 묶음이 한 번의 undo다. redo 뒤 새 편집은 남은 분기를 지운다. 저장은 마지막 상세 원본과 `expectedFileRevision`을 함께 받고 원자적으로 바꾼다. 저장 중 입력이 달라지면 이전 응답이 새 수정 표시를 지우지 않는다. 실패하더라도 편집 이력과 저장 전 파일은 보존한다. 모델 변경은 부속 후보 문서에서 검증하고 전체 월드가 승인할 때만 반영한다. 한 프로젝트에 두 개의 독립적인 undo 포인터를 노출하지 않는다.

## 5. 비용과 실패

표의 상한은 첫 `world@1` 프로필의 **거절 기준**이다. 장치 성능 측정값과 구별한다. 예산을 넘긴 일부 결과를 성공으로 게시하지 않는다. 호스트는 기준을 낮출 수 있다. 예상 수·바이트는 곱하기 전에 안전 정수 범위를 확인하고, 실제 생성 시 다시 차감한다.

| 단위 | 상한과 적용 범위 |
| --- | --- |
| 소스 | 루트 1MiB, 참조 포함 32파일·원본 합계 12MiB, 전달 텍스트 24MiB. 256노드·깊이 32·연결 1,024개. 내장 TALUS는 [v5 한도](../../../packages/engine/src/modeling/project-source.ts#L32-L59)도 독립 적용 |
| 지형과 노선 | 원지형 축당 1,025표본, 표시 바탕 축당 2,049표본, 정밀 창 241², 침식 단계 4개 이하·단계당 반복 1~32. 노선당 기준점 256개, 상세 단면 65,536개, 단면당 점 64개 |
| 배치 | 큰 부재 전체 경쟁 1,024후보, 한 장식 질의 262,144후보·8,388,608이웃 방문 이하. 분할 질의는 여백 포함. 건물 16동·동당 모듈 512개. 중복 키는 예산과 무관하게 거절 |
| 산출물 | 단일 타일의 고유 정점 262,144개·삼각형 524,288개. 생성·검증·미리보기·현재/대기 판·업로드 중의 CPU 소유 버퍼 합 1,024MiB, 장치에 예약한 월드 전용 버퍼·텍스처 512MiB. 공유 버퍼는 한 번 세고 마지막 참조가 끝나야 뺀다. 렌더러 공용 사진·화면 버퍼는 별도 계측한다. |

오류는 기존 [Result와 EngineIssue](../../../packages/engine/src/result.ts#L10-L45)로 보낸다. `path`는 원본 토큰, `context`에는 file·node·key·range·expected·actual 중 해당 항목과 판을 넣는다. 중첩 오류는 `cause`에 남긴다. `pw.` 접두사는 월드 어댑터의 새 진단이다.

| 단계 | 첫 진단 | 실패 이후 |
| --- | --- | --- |
| validation | `pw.version / path / duplicate / digest / schema` | 소스와 위치를 표시한다. 생성 작업 없음 |
| compile | `pw.reference / cycle / type / unit / space / operation / budget` | 첫 잘못된 입력과 생산자·순환 목록·비용을 반환한다. 부분 계획 없음 |
| runtime | `pw.alignment / seam / drainage / parcel / role / contact / incomplete / budget` | 실패한 영역·노선·원본 부품을 추적한다. 마지막 유효 판과 활성 접촉을 유지한다. |
| runtime 또는 effect | `pw.stale / conflict / cancelled / device / storage` | 만료된 결과와 예약을 한 번 회수한다. 유효 판으로 복구하거나 일시정지한다. |

같은 입력에서 진단 순서는 파일 경로, 원본 토큰, 코드 순으로 고정한다. 도메인 내부의 실제 거부 코드와 최초 원인을 지우지 않는다. 실패 후 명시적인 수정·재시도에도 성공과 같은 예산과 검사 규칙을 적용한다.
