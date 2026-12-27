# 패키지 경계와 조립 방법

**03 구현 경로** · [빌드와 설치 검사](progress.ko.md) · [28개 선택 패키지의 목록](../../../tsconfig.motion.json). 아래 표는 설계 의존을 보존한다. 실제 설치 의존은 각 `package.json`의 `peerDependencies`에 있다. 형식 선언에서 직접 참조하는 패키지까지 포함하고, 호스트가 값으로 전달하는 공급자는 설치 의존에서 뺀다. 빌드가 이 관계를 따라 `dist/motion/install.json`을 만든다.

[통합 설계](contract.ko.md) · [함수 사전](catalog.ko.md) · [추가 영역](extensions.ko.md) · [구현 순서](verification.ko.md) · [기존 경로 조사](analysis.ko.md)

**선택 설치 패키지 28개와 엔진 하위 모듈 9개를 제안한다.** 설치 단위는 기능이 필요한 작품과 개발 도구가 다르거나, 무거운 알고리즘과 의존성을 따로 배포해야 하는 경우에 나눴다. 함수 사전의 37개 분류와 패키지는 다대다 관계다. 예를 들어 곡선·물리 상태·형상 대응을 조합하는 머리카락에는 여러 공급자가 필요하고, 얼굴을 제어하려고 머리카락까지 설치할 이유는 없다.

`everlight-engine`의 [기존 진입점](../../../package.json#L246)을 유지한다. 아래 **첫 연결**은 최초로 필요한 기능의 단계다. 각 행에서 [도메인 시험](verification.ko.md)까지 지원할 범위가 넓어진다. 직접 의존 열은 **이 설계가 관리하는 37개 경계 사이의 정적 의존**만 표시한다. 공통 의존은 엔진의 기존 선언·스키마·단위·결과·수식·집합·활성화된 실행 API다. 외부에서 주입하는 실제 자료 공급자는 별도다.

## 엔진 안에서 공유할 것

`packages/engine/src`에 둔다. `time`·`field`·`signals`는 기존 경로 확장이다. `spatial`·`geometry`·`weights`·`curves`·`constraints`·`solver`는 **신설 하위 경로 제안**이다. 기존 `space.ts`의 공간과 단위를 재사용한다. 기하학·모델링·물리·UI가 쓰는 값에 동작 전용 패키지를 요구하지 않는다.

| 경계 | 첫 연결 | 직접 의존 | 제공하는 자료와 기능 | 독립적으로 확인할 것 |
| --- | :---: | --- | --- | --- |
| <a id="spatial"></a>`everlight-engine/spatial` | P0 | 공통 | 축과 단위가 붙은 변환, 강체와 아핀을 구별하는 연산 | 내부 rigid 계산을 대조하고 전단 있는 왕복과 역실패를 검사한다. |
| <a id="geometry"></a>`everlight-engine/geometry` | P0 | [spatial](#spatial) | 모델링의 기준 점·면·코너, 표면 앵커와 위상 전이 표 | 정적 메시를 받지 않아도 원본 키로 D의 이음새를 재현한다. |
| <a id="weights"></a>`everlight-engine/weights` | P0 | [geometry](#geometry) | 키 집합과 잠금, 점수·마스크·정규화된 영향 분리 | 고정 몫 0.25와 남은 점수 2대1에서 0.25·0.5·0.25가 된다. |
| <a id="curves"></a>`everlight-engine/curves` | P0 | 공통 | 입력축과 값 단위가 있는 곡선, 접선과 미분 | UI의 제어값 곡선과 시간 곡선에 같은 보간기를 쓴다. |
| <a id="time"></a>`everlight-engine/time` | P0 | [curves](#curves) | 기존 시계 위의 지역 시각 함수, 방향 있는 통과 구간 | 역방향과 반복 경계에서 마커 중복 0건이다. |
| <a id="field"></a>`everlight-engine/field` | P1 | [geometry](#geometry) | 기존 XZ 표본과 별개의 3차원 영역·벡터·미분 형식 | 같은 바람에서 지면 표본과 높이별 풍속을 구분한다. |
| <a id="signals"></a>`everlight-engine/signals` | P0 | [curves](#curves) · [time](#time) | 기존 신호에 시계·초기값·기한을 가진 파형과 필터 추가 | 복원 뒤 위상과 저역 필터 값이 일치한다. |
| <a id="constraints"></a>`everlight-engine/constraints` | P0 | [spatial](#spatial) | 변수 주소·공간·단위가 붙은 조건과 잔차 형식 | 대상만 바꿔 로봇과 관절에서 같은 거리 조건을 쓴다. |
| <a id="solver"></a>`everlight-engine/solver` | P0 | [constraints](#constraints) | 문제와 방법 연결, 종료 상태·오차 표와 방법 등록 | 지원하지 않는 변수와 방법의 조합을 계산 전에 거절한다. |

## 별도 배포할 후보

각 `@everlight/name`의 제안 경로는 `packages/name/src/index.ts`다. 이름 충돌은 공개 전 저장소와 배포 레지스트리에서 확인한다. 설치나 배포는 이번 설계에 포함하지 않았다. 모든 외부 패키지는 호환되는 엔진을 한 번만 주입받는다. 아래 순서는 정적 의존이 먼저 나오는 순서다.

| 경계 | 첫 연결 | 직접 의존 | 제공하는 자료와 기능 | 독립적으로 확인할 것 |
| --- | :---: | --- | --- | --- |
| <a id="articulation"></a>`@everlight/articulation` | P0 | [spatial](#spatial) | 골격 생성·구조 편집, 역할·부착점과 양방향 키 표 | 대칭 다리를 두 번 붙여도 원래 사슬과 키가 충돌하지 않는다. |
| <a id="pose"></a>`@everlight/pose` | P0 | [articulation](#articulation) · [weights](#weights) | 기존 채널과 부분 자세 연결, 로컬 합성·누적·복원 | 누락 위치와 위치 0을 구별하며 B를 재현한다. |
| <a id="kinematics"></a>`@everlight/kinematics` | P0 | [pose](#pose) · [solver](#solver) | 사슬과 전신의 자유도, 해석해·CCD·FABRIK·야코비안 구현 | 단독 사슬과 공유 골반을 구별하고 각 목표의 잔차를 돌려준다. |
| <a id="rigging"></a>`@everlight/rigging` | P1 | [kinematics](#kinematics) · [curves](#curves) | 리그 작성·제어·공간 전환, 구동 키와 제약 묶음 | 손잡이의 기준을 바꿔도 전환 순간 손이 튀지 않는다. |
| <a id="trajectory"></a>`@everlight/trajectory` | P1 | [spatial](#spatial) · [curves](#curves) · [time](#time) | 시간이 있는 경로, 속도·곡률과 예측 표본 | 예측 결과를 읽어도 캐릭터 배치를 바꾸지 않는다. |
| <a id="motion"></a>`@everlight/motion` | P1 | [pose](#pose) · [trajectory](#trajectory) · [time](#time) | 클립·전이·동기화와 루트 요청, 편집용 코덱 | 전환을 중단해도 통과 사건·루트 이동을 두 번 더하지 않는다. |
| <a id="contact"></a>`@everlight/contact` | P2 | [geometry](#geometry) · [kinematics](#kinematics) · [trajectory](#trajectory) | 표면과 말단의 잠금, 지지 다각형과 균형 목표 | 이동 발판에서 상대 미끄럼과 월드 속도를 구분한다. |
| <a id="retarget"></a>`@everlight/retarget` | P1 | [motion](#motion) · [kinematics](#kinematics) | 역할·사슬·축 정렬과 재표본, 손실 보고 | 팔 길이가 달라도 목표를 유지하고 불가할 때 잔차를 남긴다. |
| <a id="deformation"></a>`@everlight/deformation` | P1 | [geometry](#geometry) · [curves](#curves) · [weights](#weights) · [field](#field) | 모프·격자·케이지·표면 연산과 위상 보존 계약 | 골격 없는 형상에 붙여도 선택과 경계를 되돌려 준다. |
| <a id="skinning"></a>`@everlight/skinning` | P0 | [pose](#pose) · [geometry](#geometry) · [weights](#weights) | 가중치 제작과 검사, 바인딩·팔레트·LBS와 강체 DQS | 기준 변환의 재현과 비강체 DQS 거절을 확인한다. |
| <a id="procedural-motion"></a>`@everlight/procedural-motion` | P1 | [pose](#pose) · [signals](#signals) · [field](#field) | 호흡·바람·지연·반동을 입력값과 자세 변화로 조립 | 클립 없이 같은 시드의 궤적을 다시 읽는다. |
| <a id="locomotion"></a>`@everlight/locomotion` | P2 | [trajectory](#trajectory) · [contact](#contact) | 사지 위상·스텝·잠금·착지와 지형 대응 | 2·4·6·8개 사지를 같은 계획기로 평가한다. |
| <a id="motion-search"></a>`@everlight/motion-search` | P2 | [motion](#motion) · [contact](#contact) | 특징 스키마·불변 색인, 검색과 순위 근거 | 작은 자료의 전수 순위와 색인 결과를 대조한다. |
| <a id="dynamics"></a>`@everlight/dynamics` | P2 | [spatial](#spatial) · [solver](#solver) | 질량·관성·힘·시간 적분과 위치 제약 커널 | 수치 적분과 접촉 해결을 분리하며 같은 하위 스텝에서 한 번만 적용한다. |
| <a id="secondary"></a>`@everlight/secondary` | P2 | [dynamics](#dynamics) · [pose](#pose) · [field](#field) | 꼬리·귀·로프·장신구의 후속 움직임 | 이전 상태를 복원하면 뷰 수와 무관하게 같은 끝점을 얻는다. |
| <a id="cloth"></a>`@everlight/cloth` | P2 | [dynamics](#dynamics) · [geometry](#geometry) · [field](#field) | 천·연체의 점·봉제·충돌과 체적 제약 | 솔기와 자체 충돌을 구분하고 파괴 요청에서 위상 편집 경계로 나간다. |
| <a id="physical-control"></a>`@everlight/physical-control` | P3 | [dynamics](#dynamics) · [contact](#contact) | 래그돌·모터·제어기·균형 회복과 제어권 전환 | 관절축마다 쓰는 주체 하나와 포화량을 확인한다. |
| <a id="tissue"></a>`@everlight/tissue` | P3 | [dynamics](#dynamics) · [deformation](#deformation) · [pose](#pose) | 근육·힘줄·지방층·피부의 힘과 시각적 보정 | 구동 힘과 외형 팽창을 독립적으로 끈다. |
| <a id="face"></a>`@everlight/face` | P2 | [pose](#pose) · [deformation](#deformation) · [signals](#signals) | 행동 단위·음소·시선에서 자세와 모프 계수 생성 | 하나의 발음 표본으로 서로 다른 얼굴의 턱과 입술을 구동한다. |
| <a id="strands"></a>`@everlight/strands` | P2 | [geometry](#geometry) · [curves](#curves) · [dynamics](#dynamics) · [field](#field) | 뿌리·가이드·가닥 제작과 충돌·표시 LOD | 털 수가 달라도 필수 뿌리와 실제 표면의 대응을 유지한다. |
| <a id="motion-capture"></a>`@everlight/motion-capture` | P2 | [motion](#motion) | 장치 독립 관측·교정과 품질 마스크, 원본 테이크 | 늦게 온 한 표본 때문에 기록된 과거가 바뀌지 않는다. |
| <a id="motion-authoring"></a>`@everlight/motion-authoring` | P1 | [motion](#motion) | 비파괴 키 편집·레이어·테이크 비교와 베이크 | 실행 중인 원본은 고정하고 변경·취소·재실행 판을 추적한다. |
| <a id="motion-exchange"></a>`@everlight/motion-exchange` | P1 | [motion](#motion) · [skinning](#skinning) · [deformation](#deformation) | 중립 자산과 형식별 채널·기저·메타데이터 변환 | 생략·재표본·미지원 기능을 형식별 왕복 손실로 보고한다. |
| <a id="motion-runtime"></a>`@everlight/motion-runtime` | P0 | [time](#time) | Execution과 월드의 연결, 요청 선택·공유·예산 정책 | 뷰 0개에서도 필수 소켓과 게임 사건을 유지한다. |
| <a id="motion-inspect"></a>`@everlight/motion-inspect` | P0 | [motion-runtime](#motion-runtime) | 공개 설명·의존성·비용·진단 투영, CLI 조회 | 패키지 없는 환경에서도 기록한 출력의 원본 호출을 찾는다. |
| <a id="motion-interaction"></a>`@everlight/motion-interaction` | P2 | [contact](#contact) · [trajectory](#trajectory) | 두 개체의 공통 앵커·접촉 예약·소유권 교환 | 한쪽이 취소하면 상대에게도 반쪽 인계를 남기지 않는다. |
| <a id="motion-synthesis"></a>`@everlight/motion-synthesis` | P2 | [motion](#motion) · [trajectory](#trajectory) | 의도와 계획 후보, 모션 그래프·연속 보간·대안 선택 | 검색·규칙·정책 제공자를 바꾸고 같은 출력 검사를 수행한다. |
| <a id="motion-policy"></a>`@everlight/motion-policy` | P4 | [motion-synthesis](#motion-synthesis) | 관측·동작 규격과 추론 제공자, 오프라인 기록과 평가 | 세계별 순환 상태를 격리하고 모델 누락과 잘못된 출력을 검출한다. |

## 실제 코드가 연결되는 방향

1. [기존 animation](../../../packages/engine/src/animation/index.ts)은 v1 `skeleton`·`rig`·`clip`·`Pose<C>`를 유지한다. [첫 02 설계](../character-animation/contract-source.ko.md#plan)의 원본 연결·평가 인터페이스와 최소 교환형도 이 경로에 둔다. 선택 설치 구현은 이 인터페이스를 가져와 버전 있는 정의를 **호스트에 제공**한다. 엔진에서 `@everlight/pose`를 역으로 가져오지 않는다. 새 패키지와 이름이 겹치는 기존 인수형은 어댑터로 보존한다.
2. [모델링](../../../packages/engine/src/modeling/index.ts)과 동적 파일 해석기는 같은 `geometry` 형식을 생산한다. `skin.bind`와 `deform.skin`의 소유자는 `skinning` 하나다. `deformation`은 `deform.morph`와 일반 변위를, `tissue`는 `deform.muscle`을 제공한다. 네임스페이스는 검색용으로 합칠 수 있고 서로의 비공개 파일은 가져오지 않는다. `clip.compress`는 `motion` 한 곳이 소유하고 `motion-runtime`은 비용에 따라 방법을 요청한다.
3. `rig.footPlant`는 접촉을 제공하는 포트와 사슬의 목표를 선언한다. 실제 `contact`가 잠금을 공급하고 `kinematics`가 해결한다. `motion-synthesis`는 후보의 출력 계약만 본다. 검색·보행·학습 패키지는 형식에 맞는 자료를 공급한다. `motion-capture`와 `motion-authoring`도 같은 테이크를 교환한다. 필수 입력을 공급하지 않으면 연결 시 구체적인 포트와 호출 경로를 낸다. 동적 플러그인 등록으로 의존성을 숨기지 않는다.
4. [렌더링 통합](../../../packages/rendering/src/integration/index.ts)은 기존 정적 `loadGltf`와 새 동적 디코더, 변형된 표면과 장치 실행을 소유한다. `motion-exchange`는 중립 자료의 입출력과 변환을 맡는다. 파일 문법·장치 핸들을 엔진의 원본이나 저장본에 넣지 않는다. GPU·워커·네이티브 구현은 같은 수치 계약을 따르는 선택 구현이다.
5. `motion-runtime`은 [Execution](../../../packages/engine/src/execution/index.ts)에 읽기·쓰기와 재생 작업을 등록한다. 만들어진 `WorldProgram`은 [worlds](../../../packages/engine/src/worlds/execution.ts)가 연다. `motion-inspect`는 그 결과의 읽기 전용 설명만 요구한다. 모델링·동역학·검색 등 각 공급자가 같은 설명 형식으로 자료를 내므로 CLI가 구현 패키지를 모두 로드할 필요가 없다.

## 패키지 하나를 추가할 때

`index.ts`는 작성 함수·불변 값 형식과 `definitions`를 제공한다. `./schemas`는 버전·기호·입출력·오류와 이행 자료를, `./cpu`는 기준 계산이 필요한 경우에만 구현 표를 노출한다. 별도 `./device`·`./worker`·`./tools`가 있으면 같은 공개 계약을 참조하되 기본 가져오기에서 실행하지 않는다. 묵시적 전역 등록·파일 읽기·시계 시작·장치 생성은 금지한다. 타입만 참조하는 역방향 연결도 공통 자료로 끌어낸다.

| 배포 검사 | 확인 방법 |
| --- | --- |
| 독립 설치 | 비어 있는 소비 프로젝트에 엔진과 해당 패키지, 선언한 의존성만 설치한다. 출력된 타입과 JS로 선언을 만들고 JSON·YAML 왕복 후 공개 경로로 실행한다. 소스 상대 경로를 금지한다. |
| 선언만 읽기 | 장치가 없는 환경에서 목록과 원본 진단을 읽는다. 알려지지 않은 구현은 판을 표시하며 실행을 요구할 때만 막는다. 필수 정의·출력 의미가 없다면 컴파일이 실패한다. |
| 합성·교체 | 같은 정의 키와 판의 다른 본문은 거절한다. 패키지의 코드 판과 자료 스키마 판을 분리한다. 새 판은 원본 사본·키 대응·손실 보고를 남긴다. |
| 도구 | [API 조회 규칙](../../../rules/engine-usage/README.md)에 따라 `@module`·JSDoc·시그니처·입력 스키마·반례와 예제의 참조를 함께 등록한다. 지원 근거와 설계 후보 표시는 다른 필드다. |
| 의존성 | [검산기](check.mjs)는 표의 누락·순환·선행 단계만 검사한다. 03에서는 배포 산출물과 실제 가져오기 그래프의 누락·미선언 의존·중복 엔진·역참조를 검사한다. |

**설치 예**. 기계식 팔의 도달 범위만 확인하는 도구는 `kinematics`와 그 선행 의존만 사용한다. 표정은 `face`와 필요할 때 턱 리그를 연결한다. 바람에 흔들리는 풀은 `field + deformation`만으로 시작할 수 있다. 여러 마디에 가지와 잎을 붙일 때 `articulation + pose + skinning`을 추가한다. [데모](demos.ko.md)에 필요한 입력 제공자와 표시 경계를 별도로 적었다.
