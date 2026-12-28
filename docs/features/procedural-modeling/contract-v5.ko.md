# Procedural Modeling v5 공통 계약 · 원본, 함수, 조립과 전달

[03 구현 범위와 추가 함수 문법](execution-v5.ko.md#함수-표현-범위) · [원본 폴더](../../../examples/procedural-modeling/pickup/talus) · [실제 전달본](../../../examples/procedural-modeling/pickup/talus.model.json)

2026-12-28 · 02 Max 확정 · [01의 선택지](proposal-v5.ko.md) · [완전한 두 파일 예](verification/v5/axles/project.yaml) · [단일 전달본](verification/v5/axles.model.json) · [기대값](verification/v5/expected.json)

**한 부품의 동작을 고쳐 원본 폴더에서 열어도, 한 파일로 묶어 다른 컴퓨터에서 열어도 같은 조립이 나와야 한다.** 이 문서는 에디터·독립 앱·CLI가 지켜야 할 v5 규격이다. `v5`는 피처의 판이다. 아래 문서 태그와 새 진입점은 03의 구현 대상이다.

## 1. 문서 네 종류와 호환성

| `kind` | 버전 | 의미와 권한 |
| --- | --- | --- |
| `modeling.source` | 1 유지 | 현행 단일 라이브러리 호출. 기존 [스키마](../../../packages/engine/src/modeling/source.ts), `workshop@1…4`와 명시적으로 주입한 신뢰 정의의 해석을 유지한다. |
| `modeling.project` | 1 | 진입점 하나. 편집값·제약·공개 그룹·의존성 판을 소유한다. |
| `modeling.module` | 1 | 가져올 수 있는 순수 정의 모음. 파일 I/O, 실행 상태, 암묵적 루트 입력, 자체 시계가 없다. |
| `modeling.package` | 1 | 프로젝트 텍스트와 모든 도달 가능한 모듈을 담는 단일 JSON. 풀어도 같은 경로·바이트·참조가 남는다. |

[공용 스키마 등록부](../../../packages/engine/src/schemas/index.ts)와 [언어 도구](../../../packages/engine/src/language/index.ts)에 새 세 태그를 등록한다. 태그와 버전을 먼저 검사한다. 다른 버전을 시험 삼아 재해석하지 않는다. 최상위 `operation`은 기존 월드 명령이 차지한다. 계산의 `Document`는 형식이 정해진 내부 필드에서만 다룬다. `workshop@5`, 차량 전용 표준 정의, 이름이 일치하면 실행하는 호스트 함수는 추가하지 않는다.

### 원본 필드

아래에서 `?`가 붙은 필드만 생략 가능하다. 대상별 엄격한 스키마로 검사한다. 사전에 없는 키와 중복 키, 비유한 수, 실행 코드, YAML 별칭은 거절한다. 사전의 키 순서는 의미가 없고 배열의 순서는 의미가 있다.

- 프로젝트는 `kind, version, id, seed, library, lock, imports?, inputs, values, presets?, constraints?, let?, groups, finishes?`를 가진다. `id`와 `seed`는 현행 모델의 검사 규칙을 쓴다. 이 판에서 프로젝트의 `library`는 `workshop@4`다. `groups`는 비어 있지 않은 배열이다.
- 모듈은 `kind, version, id, imports?, functions?, controls?, presets?, finishes?`를 가진다. 최소 한 가지 정의를 제공한다. 모든 공개 이름은 모듈 안에서 유일하다. 같은 모듈을 다른 곳에서 여러 번 호출할 수 있다. 모듈을 호출하는 쪽에 있는 이름을 몰라도 같은 결과가 나와야 한다.
- `imports`는 별칭에서 상대 경로로 가는 사전이다. `alias.name`은 직접 가져온 모듈의 공개 이름 하나만 가리킨다. `inputs`의 각 값은 제어 정의 또는 `{use: controls.bedLength}` 같은 타입 지정 참조다. `presets`와 `finishes`도 같은 방식으로 항목을 참조한다. 함수의 `call`과 표준 솔리드의 `use`는 각자 지정된 위치에서만 해석한다.
- 모델·그룹·출력 ID는 [기존 id](../../../packages/engine/src/identifier.ts)를 따른다. 입력·함수·별칭·지역 이름은 [Operation 입력](../../../packages/engine/src/operation/plan.ts)에도 유효한 `[A-Za-z][A-Za-z0-9_]{0,63}`으로 제한한다. `input, tick, seed, result, constructor, prototype`와 원형 오염 키는 바인더로 쓸 수 없다. 유니코드 제목과 표시 이름은 별도 필드다. 참조는 표시 이름에 의존하지 않는다.
- 모든 파일은 UTF-8 텍스트다. 새 원본은 BOM 없이 LF를 쓴다. 열고 저장하는 동안 손대지 않은 원본의 주석·개행·공백은 바꾸지 않는다. [declarationSource](../../../packages/engine/src/diagnostics.ts)로 위치를 얻어 해당 값만 교체하고 전체를 다시 검증한다. 새 문서와 명시적인 형식 전환에는 [declarationWriter](../../../packages/engine/src/writing.ts)를 쓴다. 수치의 `-0`을 의미로 구별하는 원본을 손실 가능 형식으로 자동 변환하지 않는다.

## 2. 연결, 버전 고정과 단일 파일

`lock = {vocabulary: "modeling.standard@1", definitions: "everlight.modeling/4", modules: Record<Path,Digest>}`다. **잠금 정보는 루트에 둔다.** 01의 별도 `model.lock.json`은 쓰지 않는다. 루트에서 값 하나를 고칠 때 다른 파일까지 쓸 필요가 없고, 모듈을 바꿀 때는 새 참조와 그 내용을 한 번에 확정할 수 있다.

1. 호스트가 승인한 프로젝트 디렉터리를 기준으로 원본 스냅샷을 제공한다. 내부 경로는 대소문자를 보존한 NFC, 구분자 `/`, 확장자 `.yaml`·`.json`이다. 가져오기는 소유 파일의 폴더에서 해석한다. `.`와 `..`는 정리하되 루트를 벗어나면 거절한다. 절대 경로·빈 구성요소·역슬래시·제어문자·URL·심볼릭 링크·같은 물리 파일의 별칭 및 정규화나 대소문자만 다른 충돌을 거절한다. 묶음 안의 경로는 이미 정규형이어야 한다. 파일 열기 권한은 호스트가 검사한다.
2. 각 모듈의 `Digest`는 **원문 UTF-8 바이트**의 SHA-256을 소문자 64자리 16진수로 적고 `sha256:`을 붙인다. 루트와 모듈의 역할을 구분한다. 잠금표는 도달 가능한 모든 모듈을 한 번씩 담고 자기 자신과 루트를 제외한다. 의존성 누락·여분·내용 불일치·미지원 판은 실행 전에 거절한다. 자동으로 현재 버전에 맞추지 않는다.
3. [executionOrder](../../../packages/engine/src/composition/graph.ts)에 모듈, 함수, `let` 그래프를 각각 연결한다. 이름 검증 뒤 독립된 노드는 정규 경로와 이름의 코드 포인트 순서로 넣는다. 순환이면 시작점으로 돌아오는 경로를 보고한다. 도달한 모듈의 모든 공개 정의는 형식 검사하고 실제 계산은 요청된 결과만 수행한다.
4. 전달본은 `{kind:"modeling.package",version:1,entry:Path,files:[{path:Path,text:string}]}`다. 루트 하나와 잠금표에 있는 원문만 담는다. 경로를 [기존 compareKeys와 canonical](../../../packages/capability/src/canonical.ts)의 코드 포인트 순으로 정렬하고 검증된 봉투를 같은 규칙으로 직렬화한다. UTF-8, 끝에 LF 하나를 붙인다. 원본 텍스트는 JSON 문자열이므로 내부를 재정렬하지 않는다. 본문 바깥에서 계산한 전체 바이트의 `Digest`가 문서 내용 판이다. 파일 ID·수정 시간·도구 실행 경로는 넣지 않는다.
5. 파일과 묶음이 제공하는 논리 스냅샷은 같다. 묶음 안에서 누락된 파일을 옆 폴더나 네트워크에서 찾지 않는다. `modeling.standard@1`은 외부 바이너리 없이 전체 형상을 구성한다. 외부 변형·스킨 파일이 필요한 기존 `modeling.source`는 기존 자산 계약에서 계속 연다. 이 판의 휴대 가능한 프로젝트에 미해결 형상 포트나 외부 형상 자산을 끼워 넣으면 `model.project.external`이다.
6. `finishes`의 항목은 `{binding, version}`이며 역할 이름을 고정된 외관 자료에 대응시킨다. 같은 역할의 일부만 교체할 땐 정의를 복제하고 새 이름을 지정한다. CPU 재생은 역할과 참조를 보존한다. 외관이 없는 호스트는 누락 목록을 보이고 명시된 무광 모드에서만 대체한다. 외관 비교를 통과로 기록할 수 없다. 셰이더·광원·스튜디오와 사용자 카메라는 모델을 실행하는 데 필요하지 않다.

## 3. 입력과 계산

### 편집과 단위

`inputs`는 제어 ID 사전이다. 각 제어는 `{type,label,min,default,max,step,group?,description?,order?,bounds?}`다. `bounds`의 `min?`·`max?`는 같은 입력 묶음의 다른 값을 읽는 순수식이다. 평소에는 확정값을, 일괄 편집 검사 때는 모든 변경을 적용한 후보값을 쓴다. 두 슬라이더가 서로를 제한해도 상대의 제한식을 재귀 호출하지 않는다. 표시 순서는 `order` 뒤 ID 순이다. `constraints`는 `[{id,check,fields,message}]`다. `check`는 불리언이며 거절하면 관련 입력 경로를 함께 반환한다.

- `values`는 모든 루트 입력의 현재 값이다. 새 프로젝트를 만들 때만 기본값으로 채운다. 프리셋 항목은 `{label,values}`이고 적용하면 **기본값 + 지정한 차이**를 한 요청으로 검사한다. 저장본은 완성된 현재 값이 우선이다. 프리셋을 다시 적용하지 않는다. 공유 정의를 바꾸는 동작과 현재 차 한 대의 값을 고치는 동작을 분리한다.
- 제어값은 표시 단위의 정수 눈금이다. `min ≤ default ≤ max`, 양수 `step`, 정적·동적 범위의 교집합 안에서 `(value−min) mod step = 0`이어야 한다. 동적 하한은 위, 상한은 아래 눈금으로 맞춘다. 드래그 중에는 가까운 눈금으로 반올림하고 동률이면 큰 쪽을 쓴다. 파일·직접 수치 요청은 오류를 숨기지 않고 거절한다. 여러 값은 최종 후보로 한 번 검사한다. 예를 들어 22 in 림에 허용되는 타이어 최소 직경은 780 mm다.
- [단위 카탈로그](../../../packages/engine/src/units/catalog.ts)의 길이에 `mm = 0.001 m`와 `in = 0.0254 m`를 추가한다. 기존 `deg, rad`를 쓴다. 길이와 각도를 더하거나 단위가 다른 값을 직접 비교할 수 없다. `{convert: 식, to: 단위}`에서만 단위를 바꾼다. 시각화 경계의 `unit`도 명시적 변환이다. 길이 좌표와 행렬 평행이동은 m, 회전은 rad, TRS의 배율은 무차원이다. `mm→m`는 1,000으로 나누고, 림 직경은 `rim × 12.7`로 반경 mm를 얻는 현행 연산 순서를 보존한다. 등가식이라도 기계 계산 순서가 달라지는 변환은 버퍼 검사를 거친다.
- [TALUS의 17개 정의](../../../examples/procedural-modeling/pickup/parameters.ts)와 범위·단계·프리셋을 데이터로 이관한다. `tire`는 직경, `tread`는 폭, `rim`은 인치 직경이다. 측벽 최소 110 mm와 `bodyHeight − hoodHeight ≥ 45 mm`를 유지한다. X는 좌우, Y는 위, +Z는 뒤다. 같은 차 안에서도 부품 로컬 좌표와 배치 후 좌표를 구분한다.

### 함수와 식

함수는 `{inputs: Record<Name,Type>, returns: Type, let?, result}`다. 함수·루트의 `let`은 순환 없는 이름 사전이며 중복 정의나 같은 범위 이름 가리기는 금지한다. 함수가 다른 함수를 가져오고 조합한 결과도 같은 규칙으로 내보낸다. 스키마는 문서에 남기며 [Operation.compile](../../../packages/engine/src/operation/plan.ts)의 `inputs`에 줄 검사기는 검증된 타입으로 생성한다.

| 표기 | 의미와 연결 |
| --- | --- |
| `number, integer, boolean, string`, `length.mm` 등 | 유한한 무차원 수, 안전 정수, 논리값, 텍스트, 단위가 있는 길이·각도. `angle.deg`와 `angle.rad`를 구별한다. |
| `{vector: [3, length.mm]}`, `{record: {...}}`, `{list: Type, max: N}` | 고정 폭 2·3·4, 필드별 형식, 상한 있는 동종 행. `curve, surface, geometry, transform, prototype, assembly`는 태그가 정해진 별개 결과다. `solid`와 `emit`은 `prototype`, `groups`는 `assembly`다. 임의 JSON을 형상으로 취급하지 않는다. |
| 스칼라, `{value,unit}`, `{input:name}`, `{ref:name}`, `{local:name}` | 리터럴, 단위 리터럴, 인수, 지역 정의, 컬렉션 바인더. 주위 문맥이 단위를 명시한 수치 튜플 외에는 수치에 단위를 추측해 붙이지 않는다. |
| `{get:[name,key,...]}`, `{fields:{...}}`, `{list:[...]}` | `ref`의 필드 조회, 레코드와 순서열. `rows.lookup`, `fields`, `list`를 재사용한다. 동적 행 인덱스는 정수 범위를 검사한다. |
| `{op,args}` | [공개 Operation](../../../packages/engine/src/operation/index.ts)에서 버전별로 등록한 순수 작성 함수의 전체 이름과 위치 인수. 시그니처·단위·결과·비용 규칙을 가진 항목만 허용한다. 내부 포트 이름이나 임의 객체 속성 경로로 호출하지 않는다. |
| `{call:alias.name,with:{...}}` | 같은 모듈은 `name`만 쓴다. 인수 이름이 정확히 일치해야 한다. 각 인수를 한 번 바인딩한 뒤 [함수 합성](../../../packages/engine/src/composition/functional.ts)의 캡처 회피와 `rows.letIn`을 사용한다. 선언을 문자열로 치환하지 않는다. |
| `{op:collection.map,args:[원본,{as:name,by:식}]}` | 바인더의 범위는 `by`뿐이다. `filter, flatMap`도 같은 규칙을 쓴다. `range(a,b)`는 정수 반개구간, `logic.choose`는 선택한 분기만 평가한다. 결괏값 순서는 입력 행 순이다. |

파일에서 조회 가능한 이름과 호출 가능한 이름을 구별한다. 첫 판의 순수 어휘는 `math`·`compare`·`logic`·`vector`·`transform`의 결정적 수치식, `collection.range/map/filter/flatMap/zip/limit/first/count`, `rows.lookup`, [커널](../../../packages/engine/src/operation/kernels.ts)의 검증된 형상·곡선·곡면·수정·분석 질의다. `materialize` 같은 호스트 변환, 임의 포트, 시각·환경 읽기, 암묵적 난수는 제외한다. `{seed:true}`는 현재 프로젝트의 명시적인 정수 시드를 읽는다. 정수·실수·차원·좌표계·배열 길이 검사와 허용된 선택자의 종류는 작성·컴파일·언어 도구가 같은 카탈로그를 읽는다. `map(range(0,n), i → lookup(points,n−1−i))`로 단면 역순을 표현할 수 있어 별도 역순 커널을 만들지 않는다.

길이끼리 나누면 단위 없는 비가 되고 길이와 무차원 배율의 곱은 길이다. 합·차·대소 비교는 같은 차원과 단위에서만, 삼각함수는 라디안에서만 연결한다. 내적·외적의 차원은 인수 차원의 곱이며 정규화하면 무차원 방향이 된다. 규격에 없는 차원의 결과를 일반 수치로 암묵 변환하지 않는다. [기존 geometry.roundOutline](../../../packages/engine/src/operation/geometry.ts)은 같은 단위의 2차원 점 목록, 반경, 양의 정수 분할 수를 받는다. 휠하우스에서는 이 결과의 일부를 역순으로 읽는다.

## 4. 형상 출력과 선택 주소

`Group = {id,title,prototype,sites,inspectOrder?,display?}`. 그룹 배열 순서가 조립 순서다. `prototype`은 아래 셋 중 하나의 결과 또는 그 결과를 돌려주는 함수다.

| 결과 | 데이터 | 소비 경로 |
| --- | --- | --- |
| `{solid:{compose,output,role?}}` | 기존 모델 호출과 공개 결과 한 개. `role`을 명시하면 배치에서 그 마감 참조를 사용한다. 생략하면 솔리드 자체의 마감을 보존한다. 픽업 바닥은 `role: liner`다. 타입을 확인한 수치·좌표식은 현행 옵션 값으로 확정한다. | `program.version=1`과 루트의 라이브러리·시드로 [compileModelSource](../../../packages/engine/src/modeling/source.ts)에 넘긴다. 단위는 기존 m·rad다. |
| `{emit:[...]}` | 마감별로 합칠 순서 있는 출력. 열린 판과 삼각형 메시를 허용한다. | 공용 CPU 분할과 [mergeMeshes](../../../packages/engine/src/geometry/tessellation/shapes.ts)를 사용한다. |
| `{groups:[...]}` | 독립된 하위 조립. 같은 그룹 규칙으로 배치와 소유 경로를 합성한다. | 상위 행렬 × 하위 행렬, 상위 경로 뒤에 하위 경로를 붙인다. |

`sites`는 `{site: string[], position: Vec3, unit: "mm"|"m", rotation?: Vec3, scale?: Vec3}`의 순서열 또는 같은 결과의 식이다. 경로 토큰은 비어 있지 않고 같은 부모 아래에서 경로 전체가 유일해야 한다. 단일 배치도 `["self"]`를 명시한다. `position`의 단위는 `unit`, `rotation`은 XYZ 라디안, `scale`은 무차원이다. 기본 회전은 영벡터, 기본 배율은 `[1,1,1]`이다. [placed·multiply](../../../packages/engine/src/modeling/compile.ts)와 [repeatParts](../../../packages/engine/src/modeling/instance-set.ts)의 행·변환·중복·곱 검사를 공유한다. 음의 행렬식은 허용하고 0·비유한 변환은 거절한다. 최종 행렬은 축 세 열과 평행이동 열 순서의 12수다.

### 순서 있는 출력

각 항목은 `{id,role,make,at?,turn?}` 또는 `{id,each,as,key,emit}`이다. `role`은 `finishes`의 키다. `at`은 부품 로컬에서 단위가 지정된 위치, `turn`은 XYZ 라디안이다. 생략하면 영벡터다. `each`는 상한 있는 행, `as`는 지역 바인더, `key`는 해당 행에서 만든 비어 있지 않은 문자열·안전 정수의 경로 배열이다. 반복 본문의 `emit`은 다시 같은 출력 배열이다. 다른 모듈의 원형을 삽입할 때는 `{id,include:호출}`로 하위 출력과 경로를 인라인한다. 호출 결과는 `emit` 원형이어야 한다. 이 경우 배치된 조립은 허용하지 않는다.

| `make`의 한 가지 키 | 인수와 의미 |
| --- | --- |
| `box` | `size`. 모든 길이가 양수인 상자다. |
| `extrude` | `profile,depth,bevel,crease`. 프로필 정점 순서를 유지한다. `roundOutline`은 반경과 분할 수가 명시된 기존 단면 계산을 호출한다. |
| `revolve` | `profile,segments,closed,crease`. 프로필은 반경·축 방향 거리 순이다. Y축으로 돌리고 필요하면 출력의 `turn`으로 놓는다. |
| `tube` | `path,radius,segments`. 경로 점과 단면 시작 방향, 끝막음은 현행 `tubeMesh`와 같다. |
| `sheet` | `columns,rows,point,flipU`. `point`는 인수 둘 `u,v`가 바인딩된 위치식이다. 경계 밖의 한 줄을 포함한 표본과 `dv × du`를 사용한다. |
| `geometry` | 검증된 Geometry 식이다. [geometry.materialize](../../../packages/engine/src/operation/geometry-artifact.ts)의 코너 분리·변환을 쓰되 소유 주소는 별도로 전달한다. |

새 원형을 만들 때 공용 `make`의 길이값은 그 식의 타입에 지정된 단위에서 m로 한 번 변환한다. `sheet.point` 안에서 `{local:u}`·`{local:v}`는 무차원이다. `flipU`는 함수에 넣는 첫 좌표만 `1−u`로 바꾼다. `{quality:{preview:식,detail:식}}`은 명시된 두 실행 품질 중 하나를 고른다. 두 분기는 같은 출력 형식을 가져야 한다. `pad`, `panel`, `spin`과 `pads`는 이 규격으로 만든 공개 모듈 함수로 제공한다. 같은 이름의 새 원시 연산은 두지 않는다.

`logic.choose`와 `quality`는 값뿐 아니라 같은 종류의 원형끼리도 연결한다. 둘 다 `emit`인 분기에서 한쪽은 상자, 다른 쪽은 압출로 만들 수 있다. 계산·할당은 선택된 쪽에서만 수행한다. 분기 두 곳의 같은 논리 출력을 보존하려면 동일한 ID·역할을 명시한다. 생성 방법이 바뀌면 면의 대응을 다시 확인한다. `role`은 고정 이름 또는 `{input:name}` 형태의 문자열 인수로 전달한다. 연결 시 가능한 이름의 유한 집합을 확인하고 해당 프로젝트에 없는 역할은 거절한다. 장착 부위별로 같은 `pad`를 호출할 때 역할만 다르게 넘길 수 있다.

아래는 `tread` 역할과 `blocks` 행이 있는 타이어 원형에서 트레드 블록을 내보내는 **함수 본문 발췌**다. `station`과 `lane`은 표시 순서가 바뀌어도 유지하는 설계상의 구간과 열이다.

```yaml
emit:
  - id: blocks
    each: { ref: blocks }
    as: block
    key:
      - { op: rows.lookup, args: [{ local: block }, station] }
      - { op: rows.lookup, args: [{ local: block }, lane] }
    emit:
      - id: lug
        role: tread
        make:
          box:
            size: { op: rows.lookup, args: [{ local: block }, size] }
        at: { op: rows.lookup, args: [{ local: block }, at] }
        turn: { op: rows.lookup, args: [{ local: block }, turn] }
```

**원형 키와 배치 키를 분리한다.** 원형의 식별 경로는 정의 ID, 포함·출력 ID, 반복 키, 역할을 보존한다. 배치 주소는 문서 ID, 그룹 경로와 각 단계 `site`의 배열이다. 선택 주소는 둘에 원형의 요소 키와 토폴로지 판을 더한다. 토큰 경계를 보존하는 중첩 배열로 저장하며 이어 붙인 문자열이나 정점 수로 판정하지 않는다. 기존 `wheel_rubberRearR` 등은 호환 표시용으로 매핑하고 중복 시 거절한다. 바인딩 표에는 정의·호출 위치, 각 속성에 영향을 주는 입력, 출력 구간과 현행 표시 키를 함께 둔다.

`inspectOrder`는 해당 그룹의 모든 배치에 영향을 줄 수 있는 입력 ID의 순열이다. 각 배치에 실제 연결된 부분만 그 순서로 보여 준다. 지정하지 않으면 제어 정의의 순서를 쓴다. 의존성을 이 목록에서 유추하지 않는다. `display`는 이전 표시 ID를 보존하는 선택적 사전이다. `{meshByRole, instanceBySite}`에서 역할별 메시 ID와 배치별 역할→표시 ID를 지정한다. `instanceBySite`의 키는 `site` 배열을 JSON 문자열로 쓴 값이다. 메시와 배치는 별도 이름 공간을 사용한다. 각 공간 안의 표시 ID는 유일하다. 지정하지 않으면 구조화된 경로에서 결정적으로 생성한다. 구형 어댑터가 만든 자동 번호는 공개 주소가 아니다.

## 5. 연결 오류와 비용 한도

[EngineIssue](../../../packages/engine/src/result.ts)의 `kind, code, phase, path, context, cause?`를 유지한다. `path`는 **원본 파일의 필드 경로**다. `context`에 파일 경로, 실패한 참조·실제값·허용값과 관련 위치를 담는다. [SourceSpan](../../../packages/engine/src/diagnostics.ts)의 UTF-16 오프셋은 0부터, 행·열은 1부터 세고 끝은 제외한다. 에디터는 주 위치와 호출 경로를 따로 보여 준다. 정규화된 노드 하나가 여러 곳에서 쓰이면 대응하는 모든 호출을 기록한다. 기존 오류는 원인과 원래 코드를 보존한다.

| 실패 시점 | 대표 코드 | 결과 |
| --- | --- | --- |
| 읽기·구문 | `declaration.invalid`, `schema.invalid`, `model.project.path` | 잘못된 파일을 실행하거나 수정하지 않는다. |
| 연결 | `model.project.version`, `.missing`, `.lock`, `.cycle`, `.reference`, `.unit`, `.type`, `.external` | 뒤의 점 표기는 같은 `model.project` 접두사다. 첫 불일치와 관련 원본을 표시하고 컴파일을 멈춘다. |
| 값·조립 | `schema.invalid`, `model.project.constraint`, `model.duplicateKey`, `model.transform` | 요청 전체를 거절한다. 이전 확정 상태·표시·이력을 유지한다. |
| 자원 | `model.project.limit`, 기존 `declaration.limit`·`model.limit` | 예산 이름과 요청량·상한을 기록한다. 넘치는 작업을 시작하지 않는다. |
| 저장·표시 | `model.project.conflict`, `model.stale`, `model.staleDisplay` | 외부 파일 및 최신 화면을 덮어쓰지 않는다. 저장되지 않은 정상 편집본을 보존한다. |

### `modeling.standard@1` 기본 한도

다음은 [측정한 사용량](verification/v5/design.ko.md)과 현행 제한에서 정한 **첫 판의 호스트 정책**이다. 수치는 포함 상한이다. 프로젝트가 상한을 늘릴 수 없다. 호스트가 더 낮은 한도를 적용하면 열기 전에 유효값과 미지원 이유를 보고한다.

| 대상 | 상한과 집계 단위 |
| --- | --- |
| 파일과 입력 | 루트 포함 128개, 파일당 1 MiB, 원본 합계 3 MiB, 봉투 4 MiB. 각각 실제 UTF-8 바이트로 검사한다. 경로 512바이트, 모듈 의존 깊이 32다. |
| 선언과 연결 | 파일당 250,000노드·깊이 64를 넘지 않는다. 함수 호출 깊이는 32다. 확장 뒤 Operation 하나당 250,000노드, 연결 결과 총 1,000,000노드다. 더 낮은 엔진 내부 검사도 유지한다. |
| 조립과 반복 | 루트와 하위 그룹의 확장 합 1,024개, 원형을 한 번씩 계산한 출력 항목 합 8,192개, 최종 마감별 배치 4,096개다. 기존 솔리드 원본은 전개 전후 각각 1,024호출 한도를 유지한다. |
| 평가 한 번 | 품질 한 판에서 생성한 행 1,000,000개, `sheet` 경계 포함 표본 합계 262,144개, 한 축 4,096칸, 병합 후 고유 정점·삼각형 각 524,288개, 배치 삼각형 2,097,152개다. |
| 버퍼 | 품질 한 판의 고유 출력 속성·인덱스 총 32 MiB. 진행 중인 한 후보가 동시에 보유할 수 있는 생성·병합·변환용 수치 버퍼 한도는 96 MiB다. 공유 버퍼는 한 번 센다. 이 수치는 JS 힙이나 GPU 메모리 전체를 뜻하지 않는다. |

형식·참조와 반복 본문의 비용을 먼저 검사한다. 계산 도중 길이가 정해지는 행은 그 길이부터 평가하고 곱·덧셈의 안전 정수 여부와 남은 예산을 확인한다. 정적으로 셀 수 없는 출력은 상한이 있는 생성기에서 **다음 할당 전** 예약하고 완료·취소 때 반납한다. 동적 길이를 확정할 수 없고 안전한 상한도 없으면 거절한다. 선택되지 않은 분기의 실행 비용은 빼되, 양쪽 분기의 선언 비용은 센다. 같은 결과를 공유하거나 캐시해도 논리적 한도를 우회할 수 없다.

## 6. 구현자가 대조할 예

[루트](verification/v5/axles/project.yaml)가 [치수 함수](verification/v5/axles/layout.yaml)를 부른다. `end`는 한 번 계산한 지역 값으로 정규화되고 `math.subtract`는 기존 `add`와 `mul`로 풀린다. `get: [bed,rear]`는 이 함수 결과의 `rear`다. 원형은 표준 상자 하나다. 좌우는 ±800 mm로 고정한 시험용 치수다.

| 입력 mm | `end` mm | `rear` mm | `tail` mm | 앞 두 곳 Z | 뒤 두 곳 Z |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1,580 | 2,620 | 1,750 | 2,718 | −1.65 m | 1.75 m |
| 2,080 | 3,120 | 2,250 | 3,218 | −1.65 m | 2.25 m |

`layout.yaml` 14행의 `mm`를 `rad`로 바꾸고 그 수정본에 맞춰 잠금표를 갱신하면 `model.project.unit`이어야 한다. 주 위치는 `functions.stations.result.fields.rear.args[1].unit`, 시작은 14행 77열, 호출은 `project.yaml` 18행 11열이다. 잠금표를 갱신하지 않으면 앞서 `model.project.lock`에 걸린다. `bedLength=1581`은 `schema.invalid`, 입력 스키마 없이 Operation만 다시 컴파일하면 `operation.input`, 같은 배치 경로를 복제하면 `model.duplicateKey`다.

```sh
node --import tsx docs/features/procedural-modeling/verification/v5/contract.probe.mts
```

[02 검산](verification/v5/contract.probe.mts)은 두 파일의 바이트와 원본 위치를 확인하고 **사람이 해당 예제를 현행 API로 옮긴 결과**를 실행한다. [봉투](verification/v5/axles.model.json)와 [계산 문서·배치·오류 기대값](verification/v5/expected.json)을 함께 고정했다. 실제 프로젝트 연결과 단위 오류 진단은 03에서 위 파일 자체를 입력해 확인한다. 실행 최적화에 따른 내부 노드의 차이는 허용하되 최적화 전 치수식의 정규화 결과, 순서, 값, 위치와 오류 의미는 보존한다.
