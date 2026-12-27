# 함수 설계 9 · 제작과 실행, 검사

[전체 설계](contract.ko.md) · [표기와 원본 대응](catalog.ko.md) · [시험 P](verification.ko.md#p) · [이전](api-08.ko.md)

[Animation Authoring](#d35) · [Animation Optimization](#d36) · [Inspection & Validation](#d37)

후보 이름과 값의 관계를 적었다. 작성 시 호출 ID는 첫 인수다. R 기존 경로, P 기본 연산, C 합성·위임, K 계산 방식, E 제작·입출력, O 실행 정책이다. !는 [상태와 시간](semantics.ko.md#state)을 추가로 요구한다.

<a id="d35"></a>

## 35. Animation Authoring · 제작 및 편집

`@everlight/motion-authoring` · [패키지 계약](packages.ko.md#motion-authoring) · 문서 B 1011~1023행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 1011 | `keyframe.insert(track,t,value) → TrackEdit` | E | 키프레임 추가 | 같은 시각 충돌 정책 |
| 1012 | `keyframe.remove(key,track) → TrackEdit` | E | 키프레임 제거 | 마지막 키 삭제 의미 확인 |
| 1013 | `keyframe.move(key,t,track) → TrackEdit` | E | 키프레임 시간 이동 | 순서 역전·보호 구간 검사 |
| 1014 | `keyframe.scale(selection,pivot,factor) → TrackEdit` | E | 키프레임 값 조정 | 단위와 회전 표현 보존 |
| 1015 | `keyframe.tangent(key,left,right) → TrackEdit` | E | 보간 접선 설정 | 초당 접선과 연결 정책 |
| 1016 | `keyframe.snap(grid,keys) → TrackEdit` | E | 시간 또는 값 정렬 | 동률과 중복 병합 정책 |
| 1017 | `keyframe.reduce(tolerance,keys) → Keys+Loss` | C | 불필요한 키 제거 | clip.reduceKeys와 같은 기준 |
| 1018 | `animation.bake(source,span,rate) → Artifact+Loss` | E | 계산 결과 저장 | 원본 보존, clip.bake로 전개 |
| 1019 | `animation.record(source,span,clock) → Take` | E! | 실행 결과 기록 | 확정 표본·누락 구간 기록 |
| 1020 | `animation.capture(session,calibration) → Take` | E! | 외부 모션 데이터 수집 | 권한·원시각·소실 표시 |
| 1021 | `animation.clean(filters,locks,take) → Take+Loss` | E | 노이즈 및 이상 표본 제거 | 원본 판과 수정 이력 |
| 1022 | `animation.compare(metric,a,b) → Diff` | C | 두 애니메이션 비교 | 키·시각 대응 뒤 최대 오차 |
| 1023 | `animation.preview(sample,requests) → Preview` | E | 특정 조건에서 미리보기 | 독립 조회와 사건 0건 |

<a id="d36"></a>

## 36. Animation Optimization · 실행 최적화

`@everlight/motion-runtime` · [패키지 계약](packages.ko.md#motion-runtime) · 문서 B 1029~1040행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 1029 | `animation.lod(tiers,importance) → Plan` | O | 애니메이션 상세도 정책 | 필수 출력 하한 |
| 1030 | `animation.cadence(clocks,outputs) → Plan` | O | 평가 주기 선언 | Execution 주기와 보간 검사 |
| 1031 | `animation.budget(limits,costs) → Plan` | O | 계산 예산 설정 | 시간·바이트·표본 별도 |
| 1032 | `animation.cull(visibility,required) → Plan` | O | 불필요한 평가 생략 정책 | 접촉·사건은 생략 금지 |
| 1033 | `animation.cache(key,retention) → Plan` | O | 계산 결과 재사용 정책 | 판·입력·상태 수명 |
| 1034 | `animation.sharePose(inputs,plan) → Groups` | O | 동일 자세 공유 정책 | 제약 직전까지 동등성 |
| 1035 | `animation.interpolateFrames(a,b,alpha) → ViewSample` | C | 저주기 표본 사이 보간 | 표시 중간값만 |
| 1036 | `animation.batch(layouts,plans) → Batches` | O | 다수 캐릭터 일괄 처리 | 쓰기 범위와 세대 분리 |
| 1037 | `skeleton.reduce(keep,S) → S+Map` | E | 저상세도 골격 생성 | 필수 소켓의 조상 보존 |
| 1038 | `skin.reduceInfluences(count,binding) → Binding+Loss` | E | 정점별 영향 관절 수 감소 | prune 후 재결합과 변형 오차 |
| 1039 | `clip.compress(codec,error,clip) → Blob+Loss` | K | 모션 데이터 압축 | 13번과 동일 계약 |
| 1040 | `deform.bounds(geo) → Bounds` | K | 변형 경계 계산 | 모든 최종 점 포함 |

<a id="d37"></a>

## 37. Inspection & Validation · 관측과 검증

`@everlight/motion-inspect` · [패키지 계약](packages.ko.md#motion-inspect) · 문서 B 1048~1060행

| B행 | 후보와 값 시그니처 | 분류 | 의미 | 조립·제약·실패 |
| ---: | --- | :---: | --- | --- |
| 1048 | `inspect.skeleton(S) → Tree` | C | 골격 구조 조회 | 키·부모·평가 행 |
| 1049 | `inspect.pose(sample,key) → TransformTrace` | C | 자세 및 관절 변환 조회 | 로컬·누적·단위 |
| 1050 | `inspect.rig(plan,control) → Links` | C | 제어 관계 조회 | 공개 제어와 구동 채널 |
| 1051 | `inspect.constraints(request) → Rules` | C | 활성 제약 조건 조회 | 활성·제외 사유 |
| 1052 | `inspect.residuals(solution) → Residuals` | C | 제약 잔차 조회 | 원 단위·목표·실제 |
| 1053 | `inspect.weights(binding,point) → Influences` | C | 스키닝 가중치 조회 | 원본 슬롯·합·전이 |
| 1054 | `inspect.deformation(sample,point) → Stages` | C | 형상 변형 단계 조회 | 단계별 위치·방향·경계 |
| 1055 | `inspect.motion(instance,tick) → MotionTrace` | C | 모션 및 궤적 조회 | 의도·선택·승인 경로 |
| 1056 | `inspect.contacts(commit) → Contacts` | C | 접촉 상태 조회 | 탄생·미끄럼·해제 이유 |
| 1057 | `inspect.solver(solution) → Report` | C | 수렴 상태 조회 | 종료 사유와 반복 기록 |
| 1058 | `inspect.dependencies(plan,output) → Graph` | C | 실행 의존 관계 조회 | 읽기·쓰기·지연·효과 |
| 1059 | `inspect.cost(capture,request) → Costs` | O | 연산 비용 조회 | CPU·GPU·전송·결측 분리 |
| 1060 | `inspect.provenance(sample,key) → Origins` | C | 선언 원본과 결과의 관계 조회 | 출력에서 원본·판·호출 위치까지 |
