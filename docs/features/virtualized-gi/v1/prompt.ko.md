# Virtualized GI v1 개발 모드별 프롬프트

[제안서](proposal.ko.md) · [개발 계획](development.ko.md) · [검증 기준](verification.ko.md) · [01 분석 결과](analysis.ko.md) · [02 통합 설계](contract.ko.md) · [공통 지침](#common)

**[03 통합 기록](progress.ko.md)과 [V0 실행법](evidence/03/run.ko.md)부터 확인한다.** 다음 단계는 [04 Persistent](#measure)의 동일 빌드 비교다. 03의 실행 근거와 미판정을 구분하고 아래에서 해당 모드의 블록 하나만 복사한다.

[01 분석](#analysis) · [02 설계](#design) · [03 구현](#implementation) · [04 측정과 개선](#measure) · [05 최종 검증](#verify)

<a id="common"></a>
## 공통 지침

1. 현재 워크트리의 [AGENTS.md](../../../../AGENTS.md), [헌법 전문](../../../../rules/constitution/README.md), [결정 이력](../../../records/history.ko.md#virtualized-gi), [작업 규칙](../../../../rules/README.md)과 [개발 모드](../../../../rules/development-mode/README.md)를 읽는다. 기존 작업과 증거를 보존한다. 다른 작업본은 비교에 사용하고 변경하려는 범위와 출처를 구분한다.
2. [제안서](proposal.ko.md), [P0~P5](development.ko.md#phases), [두 장면의 진단](verification.ko.md#receivers)과 기존 진행 기록을 코드·시험에 대조한다. 각 모드는 피처 전체를 다룬다. 세션 재개 시 이미 검증된 범위와 누적 한도를 이어 쓴다. 외부 근거가 부족하면 의존하는 판정만 보류하고 독립 작업을 계속한다.
3. 공개 API를 [CLI와 실제 소스](development.ko.md#checks)에서 찾고 도메인 이름을 붙여 호출한다. 선언에는 값·단위·버전·참조·의존성을 두고 실행 효과와 수명은 호스트가 관리한다. 기존 합성을 먼저 시도하고 빠진 의미가 드러난 최소 반례에만 확장을 제안한다. 신규 역할과 현재 제공되는 함수를 명확히 구분한다.
4. 사전 베이크, 필수 조명 파일, 수동 프로브, 숨은 예열, 장면별 엔진 분기를 두지 않는다. 빈 캐시에서 표시와 조작을 시작한다. 네이티브 FHD 이상과 원래 다섯 관측을 유지한다. 화면 축소·희소 픽셀 복원·프레임 생성·반복 표시로 성능을 맞추지 않는다.
5. [공통 입력과 계측법](development.ko.md#measure), [품질 기준](verification.ko.md#quality)을 유지한다. 장치당 GPU 작업은 하나씩, 작업당 90초 한도를 지킨다. 저장 자료 검산, 기록 장치, 실기, 실제 표시를 구별한다. 미지원·미실행·미판정을 통과로 세지 않는다.
6. 산출물은 `docs/features/virtualized-gi/v1/`에 연결한다. 실행 명령·판과 변경 지문·입력·기대값·실제값·통과·실패·미실행 사유·남은 범위와 재개 지점을 남긴다. 이전 증거는 보존하고 통합 동작, 광량·수렴, 조작·성능을 따로 보고한다.

<a id="analysis"></a>
## 01 Ultra · 전체 시스템 분석

[조사 범위와 완료 조건](development.ko.md#analysis)

```text
docs/features/virtualized-gi/v1/prompt.ko.md의 공통 지침과 01 Ultra에 따라 현재 워크트리에서 Virtualized GI v1의 P0~P5 전체를 분석해 주세요. 제품 코드는 유지하고 analysis.ko.md와 evidence/01/에 재현 근거를 남겨 주세요.

1. development.ko.md의 확인 명령부터 실행하세요. Virtualized Representation과 Precomputed Lighting & Hybrid Rendering이 어느 소스 판, 공개 모듈, 타입 매핑, CLI 색인에 있는지 대조하세요. 작업본이 나뉘어 있으면 각 루트에서 시험하고 같은 빌드로 연결하기 위해 필요한 변경을 기록하세요.
2. 두 장면에서 FixedFrame부터 직접 표시, 표현 선택, 수요, 작업 허용, 완료, 게시, 셰이더의 실제 기여까지 따라가세요. 거대 구조물과 검은 사막의 7.68초 원본으로 evidence/receivers.json의 네 가지 16셀 조건을 검산하세요. 프레임에 셀이 연결된 횟수, 가중치 양수, 0.8 이상, 실제 간접광 변화가 서로 다른 이유를 밝히세요.
3. A01을 보존하고 A·B의 다섯 관측과 편집·원복, R 두 시드의 표본 범위를 확인하세요. 같은 판에서 면 ID와 투과율 요구를 바꾸고, 미도착 페이지, 두 뷰, 늦은 완료, 얇은 벽 사례를 재현하세요. 기록 장치와 실기에서 확인한 범위를 나누세요.
4. 기존 실행기·판정기가 V를 표현하는지, 셀 제외 검사가 제품 경로를 보존하는지 조사하세요. P0~P5별로 재사용할 선언과 함수, 현재 합성으로 빠지는 의미, 최소 반례, 시험 명령과 02에서 결정할 질문을 남기세요. 이번 요청은 분석까지입니다.
```

<a id="design"></a>
## 02 Max · 통합 설계

[합성 경계와 설계 쟁점](development.ko.md#design) · [실기와 최소 반례](analysis.ko.md#handoff) · [재현 명령](analysis.ko.md#replay)

```text
docs/features/virtualized-gi/v1/prompt.ko.md의 공통 지침과 02 Max에 따라 01 분석을 실제 코드·시험과 대조한 뒤 P0~P5 전체를 한 번에 설계해 주세요. 제품 코드 변경은 03에 두고 contract.ko.md와 fixtures/02/에 계약, 검산기, 고정 입력과 기대값을 남겨 주세요.

1. 같은 프레임의 A·B·V와 평가용 R을 선언하는 방법을 정하세요. lighting.progressive를 펼치고 render.defineFeature, render.parameter, render.compose, render.define, render.override, render.remove를 사용해 역할 하나를 교체·제거·복원한 뒤 다시 합성하세요. 원본 보존, 직렬화 왕복, 단위 오류, 필수 역할 누락과 충돌의 기대 결과를 고정하세요.
2. observation.pin으로 읽을 판과 권한을 고정하고 observation.match로 요구 속성·오차·지연을 검사하세요. representation.compile과 representation.plan으로 표현을 선택하고 representation.open 또는 representation.stream으로 읽는 경계를 정하세요. representation.augment와 representation.replace가 보존하는 속성과 면 분할을 검증하세요. 선택 자료가 늦어도 주 화면을 먼저 제출하고, 누락·경계·재질·타일 상한과 넘친 요청의 처리법을 정하세요.
3. 동일한 16셀로 요청 순서, 표면 배치, 계층 복원 효과를 각각 비교할 대조군을 설계하세요. 논리 주소와 장치 행, 지분과 신뢰도, SH·거리·반사, 원자적 게시, 편집 영향, 뷰 이력, 장치 손실과 합산 예산의 수명 및 거부 규칙을 정하세요.
4. 두 호스트와 두 API에서 실행할 정상·거부·회귀 시험을 단계별로 연결하세요. 0·0.5·0.75·1의 지지율과 광량, 얇은 벽, 세 편집, 잘못된 판과 미완성 묶음, 실제 표시 미확인의 기대값을 독립 계산하세요. 03이 곧바로 구현할 수 있게 남은 의존성과 실행 명령을 명시하세요.
```

<a id="implementation"></a>
## 03 Ultra · 남은 P0~P5 통합 구현

[02 계약과 인수 시험](contract.ko.md#implementation) · [Virtualized Representation 연결](contract.ko.md#representation) · [검산기](fixtures/02/) · [P0 표면](development.ko.md#p0) · [P1 요청](development.ko.md#p1) · [P2 배치](development.ko.md#p2) · [P3 복원](development.ko.md#p3) · [P4 광량](development.ko.md#p4) · [P5 제품 연결](development.ko.md#p5)

```text
docs/features/virtualized-gi/v1/prompt.ko.md의 공통 지침과 03 Ultra에 따라 현재 워크트리에서 Virtualized GI v1의 남은 P0~P5를 한 번에 구현해 주세요. 기존 엔진의 선언형 구조와 함수 합성을 최대한 활용하세요. contract.ko.md, fixtures/02/와 진행 기록을 실제 코드·시험과 대조하고 첫 미완료 항목부터 시작하세요. 각 단계에서 정상·거부·회귀 시험을 실행하고 실패 원인을 고친 뒤 다음 단계로 계속 진행하세요.

Virtualized Representation은 현재 통합된 공개 모듈을 사용하세요. contract.ko.md의 공동 실행 경계와 fixtures/02/residency.mts를 확인하세요. 표시 선택은 representation.open과 기존 표시 그룹에 연결하고, GI는 같은 판의 별도 representation.query로 읽으세요. 화면 피복·광선 투과율·원본 면 대응을 구별하세요. 장치 페이지에는 representation.createBufferResidency와 representation.published를 사용하고 같은 물리 할당을 한 번만 청구하세요.

P0. A01과 비교용 A·B, R의 두 시드 입력을 보존하세요. 현재 통합된 표현·조명 소스와 CLI 색인을 대조하고 두 정책을 같은 실행본에 연결하세요. 01과 지문이 달라진 진단 번들은 현재 실행본에서 다시 측정하세요. 같은 월드 판·권한에서 네이티브 수신면을 관측하고 타일의 깊이·법선 단절을 보존하세요. 선택 자료가 없어도 빈 캐시의 직접 표시와 조작이 먼저 동작해야 합니다.
P1. 후보 전체를 제한 안에서 수집한 다음 중복 면적을 빼고 비용·기한·뷰별 공정성으로 정렬하세요. 위치와 보간을 고정한 16셀 대조와 두 뷰의 중복 제거 시험을 남기세요.
P2. 안정된 표면 주소와 실제 캡처 위치를 분리하세요. 얇은 벽을 관통하지 않는 열린 쪽 배치, 이동·LOD 교체·원복과 이전 주소 폐기를 검증하세요.
P3. 캐시 상태를 보기 전에 지분을 정하고 같은 면의 부모가 빈 지분만 채우게 하세요. 기존 probe.irradiance 슬롯과 검사 레이어에서 같은 조도와 신뢰도를 사용하세요. 미확인과 암실을 구분하고 분모 축소와 이중 합산을 거부하세요.
P4. 선형 입사 휘도, 거리, SH, 반사 필터가 같은 판으로 완료된 뒤에만 게시하세요. 하늘·직접광·발광·반사의 중복을 막고 영향 범위만 무효화하세요. 마지막 작업의 취소와 늦은 게시, 장치 손실, 원복을 시험하세요.
P5. 공유 월드 셀, 카메라별 이력과 장치 임대를 분리하세요. 동일 페이지를 두 임대로 읽고 한 번만 전송하는지, GI 취소 뒤 표시가 유지되고 마지막 제출 완료 뒤 회수되는지 확인하세요. 주 화면 제출 후 남은 실측 예산으로 갱신하세요. 에디터와 독립 실행본, WebGPU와 WebGL 2에서 gain·sunSide·seam 편집과 원복, A·B·V 전환, 두 뷰와 메모리 압박을 시험하세요. 공개 API·타입·CLI·가이드·빌드 및 기존 렌더러 회귀를 확인하세요.

편의 함수를 펼친 선언과 동일한 결과, 한 역할 교체·제거·복원, 외부 공급자와의 재합성을 검증하세요. V가 직접 경로로 대체된 경우를 구분하는 측정기까지 연결하세요. 기능 누락은 03에서 해결하고, progress.ko.md와 evidence/03/에 단계별 근거, 첫 통합본 V0와 04용 측정 입력을 남기세요. 구현과 성능·화질 목표 달성을 구분해 보고하세요.
```

<a id="measure"></a>
## 04 Persistent · 기준 측정과 제한된 개선

[기준·완료·중단 조건](development.ko.md#measure) · [광량과 실시간 판정](verification.ko.md#quality)

```text
docs/features/virtualized-gi/v1/prompt.ko.md의 공통 지침과 04 Persistent에 따라 Virtualized GI v1 통합본을 측정하고 개선해 주세요. 먼저 progress.ko.md와 measurements.ko.md가 있으면 기존 근거, V0의 지문, 변경안 누적 횟수와 남은 검증을 확인하세요. 누락된 기능은 03 범위로 분리하고 수치 개선으로 덮지 마세요.

04A. 동일 장치·입력·실행 조건에 A·B·V0를 고정하세요. 거대 구조물과 검은 사막의 다섯 관측에서 WebGPU와 WebGL 2 각각 새 세션 3회, 빈 캐시·재방문·편집·원복 각 720프레임을 60 Hz 입력으로 비교하세요. 실제 표시와 제출·완료, 에디터와 독립 실행본을 구분하세요. 두 시드 1306·1879 각각 실제 256 SPP인 R의 유효 범위를 확인하세요. 기준에서 모두 통과하면 변경 없이 종료하세요.

04B. 가림과 편집 정확성 → 도달 범위와 광량 → 지연과 처리량 순으로 미달 원인 하나씩 바꾸세요. 매번 가설, 교체할 역할, 기각 조건을 먼저 기록하고 동일 입력으로 비교하세요. 기존 선언의 의미, 네이티브 FHD 이상과 주 화면 우선을 보존하세요. 장치당 GPU 작업 하나, 작업당 90초 한도를 지키세요.

완료 조건은 verification.ko.md의 모든 인수 기준입니다. 정지 후 2초 이내 유효 표면 90% 이상에서 c ≥ 0.8, A 대비 지정 영역 간접광 오차 20% 이상 개선, 보호 영역과 가림·편집 회귀 통과, 첫 조작은 A 대비 추가 1프레임 이내, 편집 지연 p95 2프레임 이내입니다. 구간별 완료와 고유 표시 각각 60 fps 이상, 완료 간격 p95 1/60초 이내, 주 화면 GPU p95 12 ms 이내, 갱신 GPU p95 2 ms 이내, 추가 CPU·GPU 메모리 동시 최고점 합계 128 MiB 이내를 모두 확인하면 즉시 종료하세요.

중단 조건은 v1 변경안 누적 6개입니다. 두 장면과 모든 재개 세션에 걸쳐 기각·중단·원복한 후보도 포함하세요. 한도에 닿았는데 미달·미실행·미판정이 남으면 미완료로 종료하세요. measurements.ko.md와 evidence/04/에 채택본, 원시 행, 비교 화면, 마지막 실패 원인, 누적 횟수와 재개 지점을 남기세요.
```

<a id="verify"></a>
## 05 Ultra · 최종 교차 검증

[독립 검증과 판정](development.ko.md#verify)

```text
docs/features/virtualized-gi/v1/prompt.ko.md의 공통 지침과 05 Ultra에 따라 Virtualized GI v1의 P0~P5 전체를 새 세션에서 독립적으로 검증해 주세요. contract.ko.md와 fixtures/02/부터 progress.ko.md, measurements.ko.md, 채택 실행본과 원시 기록까지 대조하세요.

1. 같은 공개 선언으로 편의 함수와 펼친 조합을 재현하세요. 한 역할 교체·제거·복원, 직렬화 왕복, 외부 공급자, 잘못된 단위·권한·판·조합 거부와 기존 A·B 보존을 확인하세요.
2. 두 장면, 두 호스트와 두 API에서 빈 캐시 첫 표시, 16셀 대조, 선택 자료 지연, 두 뷰, 편집·원복, 컷과 이력, 취소·손실·복구를 재현하세요. 같은 시각의 셀 제외 → 사용 → 제외 대조와 독립 R을 확인하세요.
3. 04의 요약값에 의존하지 말고 원시 표본과 행에서 가림·광량 오차·수렴·지연·완료·고유 표시·메모리를 다시 계산하세요. 중복 행, 누락 시드, 이전 세대, 해상도 축소와 표시 증거 부재가 통과하지 않는지 확인하세요. 공개 타입·CLI·가이드·빌드와 기존 렌더러 회귀도 재검사하세요.
4. 결함은 원인이 있는 부분에서 수정하고 영향받은 시험과 측정을 다시 실행하세요. 04의 누적 한도를 초기화하지 마세요. validation.ko.md와 evidence/05/에 통합 동작, 광량과 수렴, 조작과 실시간 성능을 별도로 판정하고 미달·미실행·남은 위험과 재현 방법을 남기세요. 필수 근거가 빠졌으면 전체 완료로 보고하지 마세요.
```
