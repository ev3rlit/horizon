# 제작 원본과 합성 함수

[02 통합 설계](contract.ko.md) · [일반 합성의 범위](analysis-composition.ko.md) · [선택과 배포 분석](analysis-authoring.ko.md) · [검산용 원본](verification/wall.source.json)

## 같은 함수를 두 수준에서 쓴다

작품에는 `finish@1`에 건네는 호출과 입력을 저장한다. 예제 라이브러리의 `plaster@1` 하나로 시작하고, 박리의 모양만 바꾸고 싶을 때 그 함수의 본문을 펼친다. 펼치기 전후로 입력과 출력 계약, 난수의 키, 원본으로 돌아가는 경로를 유지한다. **표면을 반환하는 함수는 원본 안에서 몇 번이든 다시 쓸 수 있다.**

다음은 [검산용 원본](verification/wall.source.json)의 `body`에서 발췌한 호출이다. `tone@1`은 예제에서 등록한 이름이다.

```json
{ "use": "tone@1", "options": { "as": "paint", "from": { "ref": "base" }, "gain": 0.9 } }
```

| 단위 | 형식과 판정 |
| --- | --- |
| 외부 원본 | [`rendering.source` v1](../../../packages/rendering/src/ir/source.ts)의 엄격한 봉투와 `bindings`를 유지한다. `program.compose[i]`의 `use`는 이름과 양의 판 번호, `options`는 JSON이다. `finish@1`은 `{id, body, out}`를 받는 등록 함수다. `id`는 렌더 문서 내 재질 ID다. 기존 `wall@1`처럼 바로 `Material`을 만드는 함수도 계속 읽는다. |
| 함수 본문 | `body={version:1,compose:[…]}`를 [기존 library](../../../packages/engine/src/composition/library.ts)에 준다. 각 `options.as`는 그 본문에서 유일한 지역 이름이다. 리터럴과 `{ref:name}`을 각 포트의 엄격한 스키마로 구분한다. 여러 결과가 필요한 함수는 `{ref:name,port:key}`로 명시하고 단일 결과는 `port`를 생략한다. `out`은 같은 범위의 출력 참조다. 최상위는 `Surface`여야 한다. |
| 순서와 공유 | 입력은 앞서 선언한 이름으로만 찾는다. 같은 참조는 같은 계산을 가리킨다. 독립 호출을 이동해도 결과와 선택은 유지된다. 덮는 순서는 `below,top`의 연결과 층 배열 순서로 정한다. 이름의 사전순으로 덮지 않는다. 출력으로 도달할 수 없는 호출도 검증한 뒤 실행에서 제거한다. |
| 배포와 판 | 프로젝트의 고정된 라이브러리 명세에 `use, schemaDigest, definitionDigest, dependencies`를 둔다. 같은 `use`의 다른 내용, 순환하는 정의, 누락 판은 자동 최신화하지 않는다. 본문은 참조로 저장하거나 해당 판을 복사해 인라인으로 편집한다. 두 곳을 동시에 수정 가능한 원본으로 두지 않는다. |
| 입력 경계 | [공통 선언 검사](../../../packages/engine/src/declarations.ts)와 한 본문의 1~1,024호출 제한을 유지한다. 03 기본 한도는 중첩 정의 16단계, 전개 후 16,384개 고유 호출, 참조 65,536개다. 호출을 전개하며 누적 검사하고 초과 전에 중단한다. 해시·수치 계산 전 미등록 키, 중복 이름, 비유한 수와 알 수 없는 단위를 거절한다. |

### 재사용 가능한 정의와 편집

**선택한 부분을 다시 함수로 만든다.** 선택 영역으로 들어오는 외부 참조를 이름 있는 입력으로 올리고 나가는 값을 결과 포트로 올린다. 내부 호출 이름을 보존한다. 정의 데이터는 `{use, inputs, body, outputs}`로 고정하며 `inputs`는 포트 이름별 타입·단위·범위·기본값, `outputs`는 이름별 결과 참조다. 본문에서만 `{arg:key}`를 허용한다. 호출 시 리터럴 또는 참조로 치환하고 다시 한번 같은 서명을 확인한다. 입력의 일부만 고정한 파생 함수도 같은 형식이다. 인스턴스 밖의 값을 몰래 읽을 수 없다.

- **펼치기**는 읽기 동작이다. `[wall,coat,pores]`처럼 호출 경계를 배열로 보존한다. 포트에는 `valueKind, unit, domain, basis, range, sampleTime`을 명시한다. `below`는 해당 층의 바로 전 표면에 묶여 있을 때만 유효하다. 이 값을 영역 밖으로 꺼낼 때 입력으로 승격하지 않으면 거절한다.
- **사용자 함수**는 같은 `defineFeature(schema, expand, {sourcePath})`와 `library`로 등록한다. 선언형 정의는 위 본문을 반환하고, 호스트에 설치된 순수 생성자는 검사된 얕은 호출 자료를 반환한다. `Surface` 객체를 깊은 트리로 등록부 경계에 통과시키지 않는다. 함수 안의 외부 코드, 임의 JS·WGSL 문자열, 파일 읽기와 장치 접근은 문서에서 실행할 수 없다.
- **직접 작성한 TypeScript**는 공개 생성자로 같은 `Surface`를 만들 수 있다. 코드를 다시 쓸 수 있는 범위는 직렬화한 호출과 노출한 입력으로 한정한다. 내부를 공개하지 않은 함수는 이름·서명·호출 위치와 공개한 옵션까지만 편집한다. 표준 고수준 함수와 예제는 모두 펼칠 본문을 제공한다. 그래프 편집을 임의의 TypeScript 파일 덮어쓰기로 구현하지 않는다.
- **재정의**는 `{baseDigest, changes:[…]}`를 저장한다. 변경은 `set`(리터럴), `connect`(다른 결과), `replace`(서명 호환 함수), `insert/remove`(호출), `extract/inline`(함수 경계)다. 각 변경에는 지역 이름 경로, 입력 이름과 예상 이전 값을 둔다. 목록 순서대로 복사본에 적용하고 최종 그래프를 한 번 검증한다. 남은 참조, 순환·앞선 정의 누락, 충돌은 전부 취소한다. 단일 배치 수정은 해당 배치의 마감 참조만 파생 판으로 바꾼다.

## 원본과 계산 사이를 잇는다

[검산 코드](verification/contract.test.mts)의 작은 등록부는 실제 `expandSource` 안에서 이름을 해석한다. 03은 이 경로를 다음처럼 일반화한다. 아래 이름은 구현할 책임을 나타내며 새 공개 API로 이미 제공되는 이름은 아니다.

1. `parseSource`와 등록부가 입력을 검사한다. 안쪽 `library.expand`는 검사한 호출 조각과 `sourcePath`를 내놓는다. 이름→결과 포트 표를 호출마다 새로 구성하되 하나의 참조를 아래쪽에서 여러 번 읽어도 생성자는 한 번만 호출한다. 중간값은 해당 전개 범위에만 둔다.
2. 생성자는 공개 `point/field/color/slope/surface`를 호출한다. [기존 Node](../../../packages/rendering/src/features/material/node.ts)의 `gives,args,uses,uniforms,derives,role`를 유지하고 생성자에서 **연산 키·판, 상수 인수, 포트와 읽기 특성**을 함께 기록한다. `code`는 해당 의미의 셰이더 출력이다. `matter_cover`의 분기와 `below`를 명시해 문자열 정규식에 기대는 경우를 새 경로에서 없앤다.
3. `steps`와 [공간 필드의 선행 참조](../../../packages/rendering/src/features/field/node.ts)를 따라 의존 순서로 번호를 준다. 실행에 필요한 기록은 `{op,version,args:number[],literals,output,reads,domain,footprint,derivative,frequency,determinism,capabilities,resources,cost}`다. `args`는 더 작은 번호만 참조한다. 이 표는 파생 캐시다. 작업자가 편집하거나 두 번째 문서로 동기화하지 않는다.
4. 같은 순회에서 `호출·입력 ↔ 단계·출력 성분 ↔ 패스·자원`의 다대다 관계를 남긴다. 최적화로 합쳐진 단계의 출처는 합집합으로, 제거된 단계는 사유와 함께 둔다. 노드 한 개가 `Surface`를 반환해도 채널별 읽기를 전파한다. `with(color)`는 교체한 색의 입력과 유지한 채널의 입력을 구별한다. 선언하지 않은 외부 연산은 영향 가능 채널 전체로 넓혀 표시한다.
5. 호출 전개가 렌더 문서 조각과 출처를 함께 반환하도록 `expandSource`에 **요청별 선택적 추적 수신자**를 연결한다. 전역 등록부에 현재 문서 상태를 쓰지 않는다. 기존 `origins`와 계획 키는 유지한다. 조회할 때 함수를 재실행하지 않는다. 계획에는 장치 실행에 필요한 자료만 남긴다.

### 구현할 공개 연결

다음은 **03에서 추가할 최소 호출 예시**다. `defineFeature`, `library`, `compileSource`는 기존 함수다. 재질 등록 함수와 입력·출력 서명을 묶는 `materialSource`를 `@everlight/rendering/material`에 추가한다. 최상위 렌더 등록부에는 그 결과를 그대로 넣는다.

```ts
const finishes = materialSource({ functions, request, trace })
const calls = library({
  'room@1': defineFeature(roomOptions, () => studio('room')),
  'finish@1': finishes.entry,
})
const result = compileSource(source, calls, device.capabilities, ports)
```

| 값 | 계약 |
| --- | --- |
| `functions` | `use`별 입력 스키마, 출력 포트, 내용 판과 명시적인 의존성, 공개한 함수 본문 또는 호스트 생성자를 묶은 불변 목록이다. 여기서 본문용 `library`를 만든다. 외부 패키지도 같은 목록에 등록한다. |
| `request` | 마감 ID별 출력 포트, 평가 방식·허용 대체, 격자·고정 입력 판과 예산이다. 장면의 기본은 직접 표시다. 원본에 장치나 저장 위치를 기록하지 않는다. |
| `trace` | 선택적인 호출별 출처 수신자다. 수신한 기록은 해당 컴파일에만 속하고 성공한 판과 함께 게시한다. 실패 때는 진단 자료로만 쓴다. |
| `finishes.entry` | 기존 `defineFeature`로 만든 등록 함수다. 전개 중에만 로컬 `Surface`를 유지한다. 직접 경로는 `Material`, 굽기와 혼합은 굽기 피처와 복원된 표면의 `Material`을 기존 문서 조각으로 반환한다. 계획 선택에 필요한 후보들은 **전개 시** 구성하며 장치별 선택은 `compileSource` 안의 기존 계획 단계가 수행한다. |
| `finishes.resolve(options)` | 같은 순수 전개 함수를 월드·장치 없이 호출한다. 성공은 `Result`에 출력 참조와 포트·출처·표본 계획용 단계표를 담는다. 호출 뒤 `sample`이나 오프라인 굽기를 요청할 수 있다. 표시 경로에서 `entry`와 별도로 중복 호출하지 않는다. |

문서 결과에는 거대한 표면 트리를 싣지 않는다. 모듈별 셰이더·자원 의존성은 기존 렌더 문서에 남기고, CPU와 원본 추적에 필요한 단계표는 전개가 만든 불변 자료로 유지한다. 기존 렌더 문서만 열었을 때 원본이 없다면 표시와 패스 조회는 가능하되 함수 편집에는 원본 판을 요구한다.

## 한 번 선택해서 여러 화면에서 고친다

선택의 기준은 `{document,sourceDigest,finish,callPath,port,argumentPath}`다. `callPath`는 `as`의 배열이다. `compose[2]` 같은 인덱스는 표시 중인 문서에서 다시 계산한다. `gain`을 1.2로 편집하면 [시편](verification/wall.source.json)에서는 `program.compose[1].options.body.compose[2].options.gain`과 범위 [0,1], 이전 값 0.9를 보여 준다. 외부 `feature.expand`와 내부 검증 오류의 `cause`도 보존한다.

| 조작 | 같은 선택에서 보여 줄 내용 | 확정 가능한 변화 |
| --- | --- | --- |
| 코드·그래프·Inspector에서 박리 선택 | 원본 범위, 입력 단위와 한도, 원인 마스크와 후행 채널, 실제 사용한 시드 | 값 수정, 연결 교체, 함수를 펼쳐 복사하거나 다시 묶기 |
| 2D 채널·3D 표면 클릭 | 해당 판의 배치·면·차트·표본 좌표, 원인별 기여 경로, 가려짐·비활성 여부 | 표시 판과 소유자 검사가 통과한 마감만 편집한다. 여러 원인이 겹치면 목록에서 고른다. |
| 비교·프로파일러 | 같은 입력에서 해당 호출을 제외하거나 대체한 전후 차이, 공동 사용 패스와 비용 | 기여도는 대조 실험으로 표시한다. 공유 패스의 시간을 모든 노드에 중복 합산하지 않는다. |

`compileContexts`의 세션에 선택·임시 입력·비교 대상을 둔다. 도구 배치와 줌은 편집 이력 및 실행 키에서 제외한다. `preview → 변경·영향 보고 → compileSource → prepare → 승인 판 대조 → publish` 순서다. [createSourceEditor](../../../packages/rendering/src/ir/source.ts#L214-L262)의 최신 요청 검사를 쓰고 편집 요청 번호는 검증 시작 때 발급한다. 더 늦은 잘못된 입력도 이전 대기 요청이 새 선택에 덮어쓰는 것을 막는다. 미리보기를 취소하면 구독·임시 자원을 해제한다. 저장은 별도 파일 판 검사 후 교체하며, 실패 시 미저장 상태를 표시한다. 실행 취소는 앞 판의 내용을 새 요청으로 적용한다.

### CLI와 AI

[현재 조회 결과와 한계](analysis-authoring.ko.md)를 기준으로 `find api`, `describe api`, `find example`, `describe example`에 예제와 서명·효과·지원 근거를 싣는다. 아래는 **03의 목표 명령**이다. CLI·패널·자동 탐색은 동일한 요청과 `Result`를 사용한다.

```text
get material --json
inspect material -f wall.source.json --finish concrete --call paint --json
edit material -f wall.source.json --finish concrete --call paint --field gain --value 0.7 --dry-run --json
run material -f wall.source.json --finish concrete --action bake --resolution 2048 --json
```

`--action`은 `compile,render,bake,profile,benchmark,optimize,export`다. `inspect`는 서명·출처·유효값·영향 채널·장치 지원 이유를, `edit`는 이전 값·새 값·판과 손실을, `run`은 선택 경로·실행 상태·측정·출력 위치를 반환한다. 중첩 호출 경로는 `--call`을 순서대로 반복한다. 쓰기는 예상 판과 명시한 대상 안에서만 수행한다. 비용이 있는 실행은 장치·횟수·한도를 요청에 포함한다. 자동 탐색은 후보와 증거를 저장하며 승인된 원본을 자동 교체하지 않는다. API 색인 누락, 미설치 함수, 입력 오류, 장치 미지원과 실패를 분리한다.

## 모델링과 정적 배포

[배치별 연결표 v1](../graphics/v2/contract.ko.md)의 `instance,part,path,owner,role,finish,coordinates,optics`를 그대로 쓴다. `role=instance.material`이며 `finish`는 마감 표의 키다. 마감 표에서 원본 판, `finish@1` 호출 ID, 변형 판과 입력을 찾는다. 같은 역할의 기본값에 정확한 경로 재정의 한 건만 허용한다. 동일한 메시를 둔 두 배치에서 한쪽만 바꾸면 다른 쪽의 마감과 두 배치의 기하 버퍼를 유지한다.

- `part`는 실제 길이를 유지하는 부품 좌표다. `chart`와 `assemblyBake`는 `chartId,basisDigest`를 요구한다. 자른 조각들의 내부 골재는 휴지 자세의 공통 원점·축·시드를 사용해 조립 공간에서 평가한 뒤 UV에 굽는다. [`point.object({shared:true})`](../../../packages/rendering/src/features/material/point.ts)만으로 원점이 일치하지 않는다. 가공면·파단면은 다른 역할 또는 명시한 가공 마스크로 선택한다.
- `pickModelFace → owner 확인 → modelSurfaceAddress → resolveModelSurface`와 표시 판·LOD를 대조한다. 분할은 [모델링 대응표](../procedural-modeling/architecture-v4.ko.md)로만 이전한다. 모호하면 부품만 선택한다. `assembly`에는 원본 면 편집 권한이 없다. 실제 변위는 모델링에서 기하·경계·충돌·가림을 재평가한다. 표면 범프는 음영만 바꾼다.
- 정적 출력은 승인된 상세본에서 `paint(item), finish(item)`와 텍스처를 함께 만든다. [`pbr-static@2`](../../../packages/rendering/src/scene/static-pbr.ts)의 지원 프로그램과 RGBA8 PNG 슬롯으로 변환한다. 바탕색과 발광은 색, AO는 R, 거칠기는 G, 금속도는 B, 노멀은 접선 데이터다. 변위·수분 시점·방향성·소실 분산·비표준 광학은 원본 경로별로 `보존/고정/근사/손실/거절`을 기록한다. 높이와 영점은 별도 자료이고 GLB의 허용 슬롯에 끼워 넣지 않는다.
- `sourceFeatures`에 텍스처 없는 효과도 열거한다. `{sourceDigest,outputRevision,path,kind,replacement}`별 승인에서 `allowLoss`를 만들고 [내보낸 보고서](../../../packages/rendering/src/scene/glb.ts)와 다시 대조한다. 새 손실은 `render.glbRequired`, 잘못된 프로그램은 `render.glbMaterial` 등 기존 오류와 함께 거절한다. 내보내기 실패는 마지막 성공 파일과 원본을 보존한다.

| 출력 | 최소 인수 범위 |
| --- | --- |
| JSON/YAML · TypeScript · 셰이더 | 판이 고정된 호출 문서를 다시 읽어 의미를 대조한다. TypeScript는 그 호출 자료를 만드는 코드로 내보낸다. WGSL·GLSL은 장치·모듈·입력 명세를 동반한 파생 결과다. |
| PNG · EXR · KTX2 | PNG는 위 채널, EXR은 선형 HDR와 부호 있는 높이(m), KTX2는 밉·색 공간·압축 프로필을 기록한다. 03에서 각 형식의 최소 시편을 독립 판독하고 구현이 없거나 한도를 넘으면 `material.exportUnsupported`로 거절한다. |
| glTF/GLB · MaterialX | GLB는 기존 정적 경로로 왕복한다. MaterialX는 상수·곱·혼합과 표준 표면의 대응 가능한 부분을 왕복한다. 비대응 함수는 범위와 손실을 승인받아 굽거나 해당 경로에서 거절한다. |
