# 편집할 원본과 합성 연산

[통합 설계](contract.ko.md) · [제작과 게시](contract-tools.ko.md) · [실행](contract-runtime.ko.md) · [배치](contract-surface.ko.md)

**저장할 단위는 다시 해석할 수 있는 정의와 그 정의에 가한 변경이다.** 소스 언어가 달라도 같은 선언을 만들 수 있다. 이미 갖고 있는 웹 컴포넌트는 그 컴포넌트가 공개한 입력·출력과 자리를 통해 참여한다.

## 세 종류의 경계

| 구분 | 남기는 것 | 편집·실행 규칙 |
| --- | --- | --- |
| 이식할 선언 | 원본 참조, 구성, 값 계산, 관계, 상태·사건 규칙, 역할, 배치·표현 조건, 공개 출력과 효과 요구 | 함수·독립 JSX·시각 편집·JSON·YAML로 작성한다. 사용자가 내부를 열고 교체할 수 있다. 실행 코드를 제거하고 새 호스트에서 다시 연결한다. |
| 등록된 구현을 쓰는 선언 | 제공자 기호와 판본, 공개 타입, 필수 능력, 효과 상한과 대체 경로 | 기존 React 뷰, CSS, 사용자 정의 조판기나 장치 구현을 연결한다. 편집기는 공개 속성과 슬롯까지만 다룬다. 지원하는 호스트를 명시하고 재현에 실제 구현 판본을 남긴다. |
| 로컬 실행 | 살아 있는 함수·Hook·DOM·GPU 자원·구독·캡처·권한·세션 | 소유한 호스트에서만 유효하다. 임의 JS를 선언에 넣거나 파일 경로로 실행하지 않는다. 필수 콜백을 기호로 바꾸지 못하면 해당 위치에서 저장을 거절한다. 웹 앱 자체의 빌드와 사용은 유지한다. |

앞 두 종류는 섞을 수 있다. 내보내기 결과에 필요한 제공자와 대상 제한을 전파한다. 한번이라도 실제 함수를 저장했다가 JSON이 버린 뒤 검사하면 [교체가 사라진다](analysis-evidence.ko.md#실제-결과). 작성 시점과 내보내기 **전**에 모두 검사한다. 함수형 제작 코드에서 클로저가 선언을 만드는 일은 허용한다. 확정한 선언을 다시 열기 위해 그 클로저를 호출해야 하면 이식 대상에서 제외한다.

## 원본 형식

`schema: 1`은 이번 UI 자산 문법이다. v3는 제안 버전이다. UTF-8 JSON과 같은 값 집합의 YAML을 받는다. 표준 파일명은 `*.widget.json` 또는 `*.widget.yaml` 등 종류를 붙인 형태다. 파일명으로 종류를 추측하지 않는다. 기존 `.ui.json`은 현행 [readUI](../../../../packages/engine/src/ui/schema.ts)로 계속 읽는다.

| 이름 | 필수 내용과 불변식 |
| --- | --- |
| 문서 | `schema, kind, id, version`과 종류별 내용. `kind`는 `widget, tool, workspace, tokens, presentation, interaction` 중 하나다. `presentation`은 저장하는 표현 규칙이며 기존 `presentation()`의 실행 저장소와 다르다. |
| 정의 | `widget, tool, workspace`에는 `inputs, outputs, body`가 있다. 선택적으로 `state, rules, requires, effects, slots, context`를 둔다. 도구도 같은 합성 단위다. `tokens`는 타입 있는 값·별칭, `presentation`은 배치·그리기·의미 관계, `interaction`은 상태·규칙·입출력을 내보낸다. |
| 파생 | 같은 종류의 `base: Ref`와 순서 있는 `changes`만 추가한다. 자체 본문과 동시 지정은 거절한다. 원본이 공개한 범위 안에서 변경한다. 더 넓은 계약은 새 상위 정의로 감싸서 선언한다. |
| 참조 | `Ref = {pkg,id,version}`. `pkg`는 manifest 안의 논리 패키지 ID, `id`는 내보낸 정의 ID, `version`은 그 정의의 양의 정수 판본이다. 세 필드를 하나의 키로 비교한다. `latest`, 묵시적 전역 검색, 파일 주소를 허용하지 않는다. |
| 사용 | `{kind:"use",key,ref,inputs,outputs,changes}`. 해당 부모의 공개 입력·상태·문맥·반복 항목만 읽는다. 자식의 비공개 상태를 경로로 꺼내지 않는다. |
| 자리 | `{kind:"slot",key,contract,content}`. `contract`는 전달할 입력, 허용할 출력·효과와 필수 역할을 정한다. `content`는 기본 사용이다. 같은 자리를 교체하면 기존 연결과 키를 유지하고 구현 참조를 바꾼다. |
| 배치 | 작업 공간의 `placements` 행은 `key, use, target, anchor, presentation, overrides`를 가진다. 실행 중 대상은 `anchor`의 참조를 호스트가 해석한다. 도킹·HUD·표식·표면은 사용처의 선택이다. |
| 변경 | `{op,path,…}`의 순서 있는 배열이다. 경로는 부모부터의 지역 키 배열이다. 추가는 부모와 새 자식·삽입 기준 키, 제거는 대상, 교체는 대상과 `use` 참조, 필드 수정은 대상·공개 필드 경로·새 값이다. 배열 인덱스로 편집 대상을 고르지 않는다. |

정의·포트·지역 키는 현행 [식별자](../../../../packages/engine/src/identifier.ts)의 단일 토큰을 쓴다. 계층은 토큰 배열로 표현한다. 반복 항목의 키는 데이터에 속하는 비어 있지 않은 문자열 또는 안전한 정수다. `1`과 `"1"`은 구별하고 반복 정의의 경로 안에서만 비교한다. 같은 대상의 세대가 달라지면 새 항목으로 취급한다. 계산용 자유 변수는 [Operation 입력 이름](../../../../packages/engine/src/operation/plan.ts)의 제약을 따른다.

객체 키의 순서에는 의미를 두지 않는다. 순서가 중요한 항목은 배열이다. 알 수 없는 필드·중복 키·참조 순환·YAML 사용자 태그와 병합·별칭·비유한 수·비직렬화 값은 거절한다. 위치가 사라지기 전에 중복을 검사한다. 객체는 자체 데이터 속성만 읽는다.

**표기 축약.** 작성 함수는 `schema:1`, 비어 있는 지도와 목록, 선택 기능의 부재를 채운다. 공개 포트의 기본은 필수다. `kind`, 키, 단위, 필요한 권한, 참조 판본은 추측하지 않는다. [01의 내구도 예](authoring.ko.md#위젯의-최소-계약)에서 `label, meter, button`은 당시의 편의 표기다. 03의 가져오기 예제는 예제에 동봉한 명시적 기본판 참조표로 이를 `use`로 전개하고 슬롯 계약과 읽을 이름을 채운다. 표가 없거나 매핑이 모호하면 진단한다. 공통 판독기에 기본판 이름을 내장하지 않는다.

## 값과 동작의 연결

기본 단위는 포트, 표현식, 구성과 사건 규칙이다. 값을 읽는 선과 변경을 요청하는 선을 구별한다.

- **포트.** `type`과 필요한 `unit, range, space, clock, optional, default`를 선언한다. 값·사건·효과 요청을 서로 암묵 변환하지 않는다. 구조는 유한한 스칼라·레코드·목록·선택형과 패키지에 공개된 스키마 참조로 기술한다. `ratio`는 [0,1]의 유한한 수다. `range`는 같은 단위의 `current, max`와 선택적 `min`(기본 0)을 가진다. `message`는 문자 또는 지역화 키와 인자다. 같은 수라도 내구도·체력·시간은 호환되지 않는다.
- **연결.** 공급자가 만들 수 있는 모든 값이 수신 범위에 들어가야 한다. 필수 입력마다 공급자는 하나다. 선택 값을 필수로 바꾸려면 누락 처리 규칙이 있어야 한다. 시계·좌표·단위가 다르면 등록된 변환이나 명시한 식을 넣는다. 부분 연결은 남은 포트를 다시 공개한 정의로만 보관하고, 미해결 필수 포트가 있는 실행은 열지 않는다.
- **식.** 상수, `input`, `state`, `context`, `item`, `event`의 필드 읽기와 `{compute: Document, args}`를 허용한다. 계산은 [Operation 문서](../../../../packages/engine/src/operation/normal.ts)의 `kind, version, value, views`를 보존한다. `args`는 명명된 입력마다 읽을 값을 지정한다. 공개 포트에서 검사 타입을 만들고 기존 `compile`을 사용한다. 런타임 사용자 함수 본문, 문자열 코드, 숨은 게임 접근은 넣지 않는다.
- **구성.** 공통 구조에는 `group, use, slot, when, repeat`와 범위 적용이 있다. 등록한 구현은 [provider 본문](contract-tools.ko.md#기존-react-화면을-연결하는-경우)으로 연결한다. 텍스트·도형·이미지·입력 영역·지역 변환·잘림·의미 관계를 [표시 계약](contract-surface.ko.md)으로 조립한다. 조판 규칙은 그룹·사용·배치에 지정하거나 외부 표현 참조로 제공한다. 그룹은 순서와 범위를 주며 특정 배치를 강요하지 않는다.
- **규칙.** `{id,on,when?,set?,emit?,request?}`에서 사건과 조건, 바꿀 로컬 값, 공개할 사건, 요청할 효과를 데이터로 기술한다. `on`은 선언된 사건 기호, `when`은 불리언 식, `set`은 지역 상태 이름에서 식으로의 지도다. `emit`은 출력 포트와 인자, `request`는 허용한 효과 포트와 인자를 가리킨다. 조건·우선순위·소비·실패 시점은 [실행 계약](contract-runtime.ko.md)을 따른다.
- **자리의 대체 가능성.** 교체 부품은 자리가 주는 모든 입력을 받을 수 있어야 한다. 새 필수 입력을 만들 수 없다. 필수 출력은 모두 보존하고 내보내는 값은 허용 타입에 포함돼야 한다. 허용하지 않은 효과·새 권한·독립 행동을 추가하거나 필수 의미를 없애면 실패다. 대상별 대체도 같은 검사를 거친다.

## 아홉 합성 연산

아래는 공개 `ui`의 함수군과 반환 계약이다. `Ref`는 미해결 참조, `Part`는 다른 정의의 자식으로 다시 넣을 수 있는 구성이다. `Edit`도 조합할 수 있는 값이다. 작성 중 의미 검사는 공개 검사기에서 일괄 수행한다.

| ID · 연산 | 서명과 결과 | 순서와 실패 |
| --- | --- | --- |
| C01 정의와 사용 | `define(spec) → Definition`, `ref(pkg,id,version) → Ref`, `use(key,ref,inputs,outputs?) → Part` | 정의를 공유해도 사용마다 수명은 독립이다. 포함 순환과 중복 형제 키는 거절한다. |
| C02 연결과 변환 | `input(name) → Expr`, `compute(operation,args) → Expr`, `bind(from,to,map?) → Link` | 변환 없이는 의미가 일치해야 한다. 항등 변환은 값·출처를 유지한다. 계산은 쓰지 않는다. |
| C03 포함과 공개 | `group(key,children) → Part`, `expose(ports,links) → Definition 변환` | 내부 이름을 한정하고 선택한 포트만 노출한다. 같은 범위에서 묶는 괄호만 바꾸면 순서와 효과는 같다. |
| C04 교체와 파생 | `slot(key,contract,content) → Part`, `add/remove/replace/setField → Edit`, `derive(base,identity,...edits) → Definition` | 왼쪽부터 적용한다. 빈 변경은 새 주소를 제외한 의미가 같다. 삭제한 대상 재수정, 잘못된 자리나 필수 부분 삭제는 전체 실패다. |
| C05 조건과 반복 | `when(key,test,yes,no?) → Part`, `repeat(key,{items,keyBy,layout?},child) → Part` | 항목의 불변 키를 사용한다. 중복은 실패다. 정렬 순번을 상태 키로 쓰지 않는다. |
| C06 문맥 적용 | `scope(values) → Part 변환`, `inherit(name) → Edit` | 가까운 명시값을 우선한다. 같은 값에 고정하면 출처가 바뀐다. 해제하면 상속을 다시 따른다. |
| C07 공간과 표현 | `decorate(spec) → Part 변환`, `place(key,use,target,options) → Placement` | 안에서 밖으로 순서를 보존한다. 비가역 변환으로 입력을 복구하거나 필수 클립을 생략하지 않는다. |
| C08 동작과 효과 연결 | `rule(spec) → Rule`, `connect(output,owner) → Link` | 입력 하나의 확정 소유자는 하나다. 구독자 수만큼 요청하지 않는다. 결과에 따른 동작은 새 결과 사건으로 적는다. |
| C09 도구와 작업 공간 | `tool(spec) → Definition`, `workspace(spec) → Definition`, `pack(roots,lock) → Result<Bundle>` | 도구도 C01~08의 대상이다. 재게시하려면 필요한 정의·자산·제공자와 출처가 모두 해결돼야 한다. |

`ui`의 작성 연산은 실행과 등록을 하지 않는다. `pipe(x,f,g)`와 `g(f(x))`가 같은 선언을 만든다. 헬퍼는 위 데이터로 펼치며 추가·제거·교체 뒤에도 다시 정의하고 사용할 수 있다. 테마는 우선순위, 자식과 꾸밈은 순서, 등록은 유일성, 명령은 단일 소유로 처리한다. 이들을 공통 객체 병합으로 대체하지 않는다.

**예제에서 쓰는 축약의 의미**도 공개한다. `derive`의 `identity`는 `{kind,id,version}`이다. 원본의 종류를 확인한 뒤에만 변경을 허용한다. `tool`과 `workspace`는 종류를 지정하는 `define`이다. `constant(v)`는 `{constant:v}`, `input(k)`는 `{input:k}`, `item()`은 가장 가까운 반복의 `{item:[]}`을 만든다. `emit(k)`는 자식의 사건 인자를 부모의 출력 `k`로 그대로 연결한다. `distribute`와 `rect`는 [분배와 도형의 규칙](contract-surface.ko.md#레이아웃을-작성하는-방법)으로 전개한다. 게임이나 기본판에 관한 특별 처리는 없다.

**합성 검사.** 편집 두 묶음 `a, b`를 차례로 적용한 결과와 두 변경 목록을 이어 적용한 결과는 같은 기준에서 값·효과·출처 순서가 같아야 한다. 중간 판본을 별도로 게시했다면 그 판본 이력은 구분한다. 동일한 자리에 `ticks → 숫자`를 적용한 경우와 역순은 최종 표시가 달라야 한다. 각 중간 변경을 그 시점의 계약으로 검사한다. 뒤에서 덮였다고 앞의 잘못된 권한 요구를 무시하지 않는다.

## 표시 교체의 저장 결과

[첫 코드](contract.ko.md#두-팀이-같은-기반을-쓰는-가장-작은-예)의 `segmented`를 `fleet` 패키지에 저장하면 다음 파생 문서가 남는다. 원본 `everlight/meter`의 `body → fill`은 `ratio` 하나를 주며 효과와 독립적인 접근성 항목이 없는 장식만 받는다. 색과 높이는 상위 표현이 제공한다. `density`는 예제의 문맥 키다.

```json
{
  "schema": 1,
  "kind": "widget",
  "id": "segmented",
  "version": 1,
  "base": { "pkg": "everlight", "id": "meter", "version": 1 },
  "changes": [
    {
      "op": "replace",
      "path": ["body", "fill"],
      "use": { "pkg": "relay", "id": "ticks", "version": 1 }
    }
  ]
}
```

기본 `meter`는 `amount: range`와 `title: message`를 받는다. 범위 단위는 하나의 타입 매개변수로 유지한다. 사용처에서 `durability`를 결정하면 현재값·최솟값·최댓값에 모두 같은 의미를 적용한다. 내부에서 `(current−min)/(max−min)`을 계산해 `ratio`로 전달한다. `relay/ticks`는 `meter`의 존재를 알 필요가 없다. `relay`의 독립 표시도 자기 입력을 변환해 같은 `ticks`를 사용한다.

## 독립 JSX와 함수가 만드는 같은 장착 버튼

[기존 장착 예](../proposal-revised.ko.md#작성-방식과-동등성)의 `shield-7`을 쓴다. 아래 두 식은 `equipment` 정의의 같은 자리에 들어가는 대안이다. 자동 JSX 런타임의 `ui.Use`는 JSX의 `key`와 공개 속성을 받아 `ui.use`로 전개한다. `button`은 기본판의 정의다. 외부 팀은 같은 자리 계약으로 직접 만든 정의를 넣을 수 있다.

```tsx
/** @jsxImportSource everlight-engine/ui */
import { ui } from 'everlight-engine/ui'

const button = ui.ref('everlight', 'button', 1)
const inputs = { label: ui.constant('장착') }
const outputs = {
  activate: ui.request('equip', { target: ui.input('selected') }),
}
const byFunction = ui.use('equipButton', button, inputs, outputs)
const byJSX = <ui.Use key="equipButton" refId={button} inputs={inputs} outputs={outputs} />
```

`refId`는 구성의 `ref`로 정규화한다. `request(port,args)`는 C08의 출력 연결 표현이다. 두 식 모두 `activate`의 수신처로 `{request:{port:"equip",args:{target:{input:"selected"}}}}`를 남긴다. 상위 `effects.equip`은 `{pkg:"inventory",id:"equip",version:1}`의 공개 행동 계약을 가리킨다. 이 참조는 해당 종류의 제공자 목록에서만 해석한다. `selected`는 같은 실행에서 대상 세대까지 확인할 장비 참조다. 사용자가 선택을 바꿔도 이미 누른 행동의 인자는 바뀌지 않는다. 그 누름을 취소한다.

작성·저장·복원은 장착 0회다. 새 호스트가 행동과 장비를 다시 연결한 뒤 유효한 활성화만 1회다. `activate`에 실행 함수 자체를 넣어 내보내면 그 경로에서 `ui.nonportable`로 거절한다. 등록한 행동의 판본이나 필수 인자가 없으면 실행 전에 실패한다. 이 대조에 React 런타임을 사용하지 않는다.

## 읽기부터 실행까지

| 시점 | 입력과 반환 | 이 시점에 해서는 안 되는 일 |
| --- | --- | --- |
| 읽기 | `ui.read(text,format) → Result<Source>`. [기존 작성기](../../../../packages/engine/src/authoring.ts)와 위치 정보를 쓴다. | 파일에 지정된 모듈 실행, 원본 자동 저장 |
| 정규화 | `ui.normalize(source) → Result<Normalized>`. 지역 축약을 풀고 기본값을 확정한다. | 참조를 인라인 복사한 뒤 파생 관계 삭제 |
| 검사·컴파일 | `ui.compile(normalized,catalog,profile) → Result<Plan>`. 참조·타입·연결·순환·효과·필수 대상 기능을 해석한다. | 실행 핸들 획득, 구독·게임 읽기와 쓰기 |
| 준비·개시 | `plan.prepare(host,scope) → Result<Prepared>`, `prepared.commit()` 또는 `discard()`. 실행마다 세션을 분리한다. | 준비 단계에서 외부 효과 발생, 이전 실행의 권한 공유 |
| 실행과 종료 | `session.read/subscribe/dispatch/dispose`. 읽은 값, 실행한 규칙, 표시와 입력 결과를 출처에 연결한다. | 다시 그리기·재연결 중 명령 재전송 |

1. **정규화.** 함수와 독립 JSX는 같은 작성 함수를 부른다. 자동 JSX 변환의 `key`를 지역 키로 보존하며 자식 순서를 유지한다. 편집기도 같은 데이터만 쓴다. 정의 ID·판본, 포트, 기본값, 단위, 상태, 자식·효과 순서, 참조와 인자, 슬롯 경로와 변경 순서를 남긴다. 이름 지도는 키를 UTF-8 바이트 순으로 정렬하고 유한한 수의 −0만 0으로 통일한다. 문자열의 공백과 지역화 텍스트는 그대로 둔다. 동일성은 정규 데이터 구조로 비교한다. 파일 위치·주석·실행 핸들은 분리한다.
2. **해석.** 버전 고정 → 참조와 사용 경로 전개 → 원본부터 파생·사용처 순으로 변경 → 타입·의미·상태·효과와 시간 검증 → 대상 선택 → 실행 계획과 출처표 생성 순이다. 구성·토큰 별칭·즉시 값 연결의 순환은 거절한다. 이전 확정 상태를 다음 사건에서 읽는 경우에만 시간 경계를 건넌다.
3. **최적화.** 데이터의 배열 배치, 동일 계산 공유와 묶음 제출은 컴파일러가 정한다. 출력 항목에서 모든 작성 위치와 사용처를 역으로 찾을 수 있게 한다. 최적화 전후 공개값·행동·오류 순서·효과가 같아야 한다. 같은 정의와 잠금·대상으로 만든 계획은 재사용하고 세션은 공유하지 않는다.
4. **실패.** 공개 경계는 [Result와 EngineIssue](../../../../packages/engine/src/result.ts)를 반환한다. `path`는 원본 필드 경로, `context`에는 허가된 문서·판본·소스 구간·사용 키·관련 출처, 기대 조건과 실제 종류를 담는다. 누락된 참조는 `ui.reference`, 순환은 `ui.cycle`, 단위 불일치는 `ui.unit`, 잘못된 교체는 `ui.slot`, 실행 전용 값은 `ui.nonportable`다. 실패 배열의 첫 항목은 문서·원본 경로·코드 순으로 정한다. 비공개 대상이나 값은 존재 여부까지 숨긴다.

## 기존 자산의 이동

원본 판독기를 먼저 실행한다. 에디터의 `progress` 기본 최대값은 100, 게임은 1이다. 에디터의 `text` 편집과 게임의 `text` 표시를 구별한다. 옛 패널 최소 폭 120과 ID 검사는 유지한다. 월드 폭 96은 추출한 내용의 새 배치에만 적용한다. 옛 유효값이 최대치를 넘는 경우에는 기존 포화 표시를 명시적으로 변환하고 원래 수치를 보존한다. 새 비율 입력에 75를 연결하는 경우는 거절한다.

원본은 그대로 열고 별도 변환 명령에서 새 자산과 대응표를 만든다. 미지원 필드는 원문과 경로를 유지해 원래 편집기에서 다시 열 수 있게 한다. 필수 의미를 잃는 변환은 발행하지 않는다. [현행 반례](verification.ko.md)에서 정상 동작과 고쳐야 할 입력 결함을 구분한다.
