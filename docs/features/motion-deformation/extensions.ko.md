# 추가 설계 · 제작에서 상호작용과 동작 생성까지

[통합 설계](contract.ko.md) · [함수 사전](catalog.ko.md) · [패키지](packages.ko.md) · [인수 시험 Q~U](verification.ko.md#q)

첨부에서 개념 또는 한두 호출로 나타난 영역을 실제 입력과 교체 단위로 나눴다. 아래는 새 함수 후보다. 사전과 같은 작성 ID·판·공간·결과 계약을 사용한다. `!`는 직전 확정 상태를 요구한다.

<a id="model"></a>

## Q · 자라거나 갈라지는 구조

[모델링의 EvaluatedModel](../character-animation/references.ko.md#modeling)은 배치하기 전 원형과 키·속성·선택·출처를 제공한다. 바람과 호흡처럼 위상 보존 변형은 같은 `K`의 새 표본을 만든다. 새 가지, 자른 머리카락, 끊어진 케이블, 찢어진 천은 구조 변경이다. 솔버는 새 정점 번호를 임의로 발급하지 않는다.

| 소유자와 호출 | 결과와 실패 계약 |
| --- | --- |
| geometry · `geometry.correspond(oldK,newK,parents)` | 점·코너·면·가닥·셀별 대응과 손실. 분할 부모 합 1, 새 점은 생성 규칙 필수 |
| geometry · `geometry.anchor(face,bary,offset,K)` / `geometry.follow(anchor,surface)` | 동일한 원본 면에서 현재 위치·방향 산출. 퇴화 면이면 보류·거절 중 선택 |
| geometry · `geometry.transfer(attribute,map,policy)` | 연속값 보간, 범주값은 지정한 부모, 보호 키는 명시적 선택. UV 섬은 건너지 않는다. |
| articulation · `skeleton.fromPath(path,sampling,roles)` / `skeleton.grow(tip,segment,S)` | 원본 곡선의 구간 키를 관절에도 사용한다. 새 키는 부모와 생성 호출·지역 ID로 정한다. |
| skinning · `skin.weights.fromSegments(u,j0,j1,K)` | 모델의 구간 속성에서 점별 영향 초안 생성. 결손 구간·잘못된 u 거절 |
| motion-runtime · `structure.prepare(edit,versions)` / `structure.adopt!(ticket,candidate)` | 모델링의 기존 구조 변경 경계에 묶어 K·S·바인딩·상태 대응을 한 번에 바꾼다. 옛 표본의 표시 참조는 반납 때까지 살려 둔다. |

**식물 한 그루의 성장**. 같은 마디 길이 입력이 점 위치, 관절 간격, 잎 부착 기준으로 전개된다. 길이만 달라지면 기준 판을 올리고 역바인드를 갱신한다. 새 마디가 생기면 이전 키와 수동 영향은 유지하고 새 자유도의 자세와 속도는 명시한 초기화 규칙으로 만든다. 새 점의 부모 대응이 없으면 필수 보정·모프·천 고정이 소실되는지 확인한 뒤 거절한다. 모델링 작업을 취소하면 같은 원본 판을 다시 읽는다. 표시 이력은 호환 판이나 증명한 대응에서만 재사용한다. [P4-C~E](../procedural-modeling/development.ko.md#p4-고급-형상)는 이 경로의 기존 공동 시험이다.

<a id="capture"></a>

## R · 캡처·편집·교환과 실시간 전달

| 소유자와 호출 | 결과와 실패 계약 |
| --- | --- |
| motion-capture · `capture.calibrate(basis,rest,latency)` | 센서 좌표·길이 단위·동기 오차·기준 자세 판. 잘못된 축과 미교정 입력 거절 |
| motion-capture · `capture.ingest!(source,packet)` / `capture.align!(clock,window)` | 원시각·수신 시각·순번·채널별 신뢰도 보존. 중복은 동일 본문만 무효과 |
| motion-capture · `capture.fillGaps(take,maxGap,method)` / `capture.solveMarkers(take,rig)` | 양 끝점이 있는 짧은 공백만 보간하고 합성 표본 비트와 잔차를 기록한다. |
| motion-authoring · `take.layer(mask,mode,take)` / `take.trim(span,take)` / `take.undo(revision)` | 원본을 고정하고 비파괴 레이어와 접촉 잠금으로 편집한다. |
| motion-authoring · `take.fitControls(samples,rig,locks)` / `take.compare(a,b,metric)` | 기록 자세로부터 편집할 제어 키 후보를 역산한다. 다해인 경우 기준과 오차를 보여 준다. |
| motion-exchange · `exchange.decode(bytes,profile)` / `exchange.encode(asset,profile)` / `exchange.diff(before,after)` | 노드·키·축·단위·채널·빈 구간·변환 손실 보고. 필수 자료의 조용한 생략 금지 |
| motion-runtime · `stream.encodeDelta(base,sample)` / `stream.reconcile!(snapshot,events)` | 원본 판·세대·기준 순번을 보내고 기준이 없으면 완전 표본을 요청한다. 원격 표시 예측은 게임 사건을 발행하지 않는다. |

첫 교환 범위는 [glTF/GLB 동적 읽기](../character-animation/contract-geometry.ko.md#import), BVH의 지정된 채널 순서·축 회전과 루트 위치, UsdSkel의 명시한 관절·기준·부분 TRS 표를 중립 자료로 변환하는 것이다. BVH는 호스트가 길이 단위와 축을 지정한다. UsdSkel은 호스트가 해석한 표를 입력으로 받는다. 전체 USD 장면 합성과 모든 도구의 리그 평가를 요구하지 않는다. 내보내기는 중립 JSON과 베이크한 표본으로 시작한다. 지원하지 않는 도구 고유 제약은 `unsupported` 또는 허용받은 `baked`다. [UsdSkel](https://openusd.org/26.08/api/_usd_skel__schemas.html) · [glTF](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#animations)

<a id="interaction"></a>

## S · 여러 개체와 움직이는 지지체

`@everlight/motion-interaction`은 둘이 긴 상자를 운반하거나, 사람이 기계의 손잡이를 받아 쥐거나, 로봇이 움직이는 갑판을 밟는 경우를 묶는다.

1. `interaction.anchor(owner,key,offset) → Anchor`로 팔·물체·발판을 각자의 로컬 공간에 둔다. `interaction.reserve!(anchor,participant,until) → Claim`은 공유 앵커의 사용 요청이다. 독점·공유 수·동률 우선순위와 안정 키를 선언한다.
2. `interaction.synchronize(claims,window) → Schedule`은 같은 시각의 참여 집합과 허용한 지연을 검증한다. `interaction.couple(actors,object,goals) → Problem`은 두 사람이 공유하는 물체의 자유도를 한 번만 등록한다. 결합이 필요 없는 이동 발판은 확정된 배치만 읽는다.
3. `interaction.transfer!(expectedRevision,giver,taker,solution) → OwnershipCandidate`는 두 손의 오차와 판이 모두 맞을 때만 인계를 제안한다. `interaction.release!(claim,reason)`은 취소·소멸·시간 초과를 구분한다. 소유권과 효과는 동일한 게임 확정에 속한다. 서로 다른 월드는 동시 쓰기 대신 한 월드가 소유하고 다른 월드는 확정본을 구독한다.
4. `contact.rebase(lock,newOrigin)`은 원점 이동 후에도 지지체의 로컬 좌표를 보존한다. `contact.slip`에서는 지지체 자체의 이동을 뺀다. 지지체 소멸 시 해제 사건은 잠금당 한 번이다.

<a id="synthesis"></a>

## T · 의도, 모션 그래프와 연속 생성

`@everlight/motion-synthesis`의 공통 결과는 `{origin, validUntil, localPose?, rootIntent?, controls?, contacts, costs, confidence, nextState?}`다. 적어도 하나의 동작 출력이 필요하다. 후보는 제어권을 얻지 않는다. 미리 주어진 클립·절차적 생성·검색·학습 제어 모두 같은 제약과 승인 경로로 들어간다.

| 함수 | 설계 |
| --- | --- |
| `intent.combine(required,preferred) → Intent` | 목적지·회피·균형·손 목표를 합친다. 동시에 만족할 수 없는 필수 조건은 충돌 집합으로 반환한다. |
| `motionGraph.build(clips,windows,metric) → Graph` | 전이 가능한 표본끼리 정렬 변환·비용·접촉 호환성과 겹침 길이를 기록한다. [Motion Graphs](https://research.cs.wisc.edu/graphics/Gallery/kovar.vol/MoGraphs/) |
| `motionGraph.plan(start,intent,horizon,budget) → Route` | 시간 범위와 확장 노드 수를 제한하고 같은 비용은 키순으로 푼다. 경로가 없을 때 지정한 정지 경로나 실패를 반환한다. |
| `motionField.fit(samples,frame,metric) → MotionField` / `motionField.sample(query,field) → Candidate` | 동작 특징 공간에서 가까운 후보를 위상 정렬해 보간한다. 물리적 3D 바람장과 정의역이 다르다. 잠금 상태가 다른 후보를 섞지 않는다. |
| `motion.generate(providers,intent,observation) → Candidates` / `motion.choose!(policy,candidates) → Decision` | 필수 위반을 먼저 제외하고 비용·연속성·동률 키·전환 억제 시간을 적용한다. 기각 이유와 차선의 총비용도 보존한다. |

검색의 기준은 원본과 동일한 스키마·기준축·시각 오프셋의 행이다. `cost=Σ wᵢ((qᵢ−xᵢ)/σᵢ)²+transitionPenalty`를 쓴다. σ=0 채널은 인덱스에서 제거한 사실을 기록하고 필수 범주 조건은 거리 계산 전에 검사한다. 가중치가 전부 0이면 거절한다. 작은 집합은 [Collection](../../../packages/engine/src/operation/collection.ts)의 필터·합·정렬로 전수 비교한다. 큰 자료는 같은 상위 k개를 내는 색인을 우선하고 근사 검색은 허용 오차와 재현율을 별도 승인한 계획에서만 허용한다. 데이터베이스 판이 달라지면 이전 행 번호를 다시 쓰지 않는다.

<a id="policy"></a>

## U · 학습 동작, 학습 변형과 평가

[멀티 월드의 강화학습 제안](../multi-world-runtime/multi-world-reinforcement-learning.md)과 같은 외부 제공자 경계를 사용한다. 정책을 바꿔도 월드의 시간과 실제 운동을 정하는 주체는 유지한다. [동작 모방 연구](https://xbpeng.github.io/projects/DeepMimic/index.html)와 [학습 변형 자료](https://dev.epicgames.com/documentation/en-us/unreal-engine/ml-deformer-framework-in-unreal-engine)를 서로 다른 출력으로 다룬다.

| 소유자 | 함수와 범위 |
| --- | --- |
| motion-policy | `policy.define(modelRevision,inputs,outputs,device) → Policy`는 모델 판·텐서 순서·단위·허용 범위·기한과 대안을 선언한다. 공개 원본은 승인된 자료의 참조만 가진다. |
| motion-policy | `policy.observe(world,mask,history) → Observation`은 보이는 자료와 실제 시각만 담는다. `policy.infer!(provider,observation) → Proposal`은 개체별 은닉 상태와 제안을 돌려준다. |
| motion-policy | `policy.project(proposal,limits) → Controls+Loss`는 승인한 축과 포화량을 기록한다. 결측·잘못된 차원·비유한 수·늦은 판은 거절하고 지정한 규칙 제어를 사용한다. |
| motion-policy | `policy.rollout!(scenario,seeds,controller) → Episodes` / `policy.evaluate(episodes,metrics) → Report`는 외부 훈련과 분리된 재현 평가다. 시드·환경·정책·관측·결정·거절을 기록한다. |
| deformation | `deform.predictResidual(features,model,K) → DeltaK`는 학습한 기준 공간·위상 전용이다. `deform.corrective`에서 한 번 적용하며 실패 시 명시한 기준 표면을 선택한다. |

03의 필수 자료는 가중치와 입출력을 공개한 작은 고정 모델, 두 독립 실행과 동일 관측에 대한 규칙 제어다. 신경망 백엔드의 비결정적 결과는 확정한 응답을 저장해 재생한다. 실제 학습·외부 모델 취득·훈련된 품질 주장은 별도의 자료와 평가가 있어야 한다.
