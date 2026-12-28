# 데모 사례 · 같은 함수를 어디까지 다시 쓸 수 있는가

[통합 설계](contract.ko.md) · [고정 입력 검산](cases.mts) · [시험 H~U](verification.ko.md) · [패키지](packages.ko.md)

**[에디터 예제 월드 상세 기획](demo-world.ko.md)**에서 아래 사례의 기술을 한 월드에 조립한다. [구역별 조작](demo-world.ko.md#walk)과 [결과에서 원본 선언을 찾아 수정하는 과정](demo-world.ko.md#edit)을 함께 설계했다.

**모션 기술 데모를 제안하기 전에** [기술 데모 공통 규칙](../../../rules/technical-demos/README.md)과 [모션 장면 검토 항목](one-beat-ahead-retrospective.ko.md#review)을 읽는다. 아래 D1~D12는 설계 사례다.

**첫 세 장면에서 조작하는 값은 바람, 지지체의 속도, 여행자의 목표다.** 화면을 멈추고 한 점이나 발 하나를 선택하면 원본 호출, 입력의 판, 적용된 제약, 최종 위치까지 거슬러 올라갈 수 있어야 한다. 화면 제작과 독립적으로 실행한 [CPU 검산](verification.ko.md#run)은 아래에 따로 표시했다. 코드는 03의 제안 문법이다.

<a id="tree"></a>

## D1 · 바람을 나눠 읽는 숲

**장면**. 같은 원형으로 만든 두 나무 사이로 돌풍이 지나간다. 뿌리는 고정되고 얇은 가지가 먼저 휜다. 바람이 멈추면 줄기는 기준으로 돌아오고, 잎은 남은 관성으로 잠시 흔들린다. 옆의 깃발과 먼지도 같은 바람을 읽는다.

- 한쪽 나무의 가지 길이만 편집한다. 바람과 편집을 번갈아 꺼서 기준 형상과 시간에 따른 변위를 구분한다. 마디를 선택하면 원본 점과 UV 코너, 두 관절의 영향을 다른 색으로 표시한다.
- `field`와 `signals`가 풍속을 제공하고 모델링이 `geometry`와 마디 속성을 만든다. `articulation + pose + skinning`으로 줄기를, `secondary`로 관성 있는 가지를, `deformation`으로 잎의 국부 세부를 처리한다. 가닥·천은 풍속을 힘으로 바꾸는 자기 응답식을 가진다.

```ts
const gust = field.modulate('gust', pulse, wind)
const angle = windToAngle('response', gust, rootFrame, responseCurve)
const bent = pose.drive('bent', { bend: angle }, axis)
const branch = secondary.springBone('lag', chain, stiffness, bent)
const local = pose.fill('tips', branch, bent)
const placed = pose.forward('placed', local)
const canopy = pipe(stem,
  partial(deform.skin, 'flex', binding, placed, 'linearBlend'),
  partial(deform.displace, 'detail', leafField))
```

`windToAngle`는 작품의 레시피다. `[0,10] m/s → [0,90]°`를 원점에 놓인 두 관절의 시험에만 쓴다. [D1 검산](cases.mts#L33)에서 0·5·10 m/s의 잎 소켓 XY는 (1,0), (√½,√½), (0,1)이다. 10 m/s에서 자식 영향 절반인 점은 (0.5,0.5)다. 관성과 필드 공유·표시·선택은 03에서 검증한다.

<a id="spider"></a>

## D2 · 여덟 발로 건너는 움직이는 다리

**장면**. 조작자가 발판을 멈추거나 옆으로 밀면 접지한 발은 발판 위에 남고 반대편 네 발은 다음 자리를 찾는다. 중앙의 지지 다각형, 질량중심과 다음 발의 궤적을 켠다. 여덟 다리를 여섯 다리로 바꾸고 같은 제어기를 다시 사용한다.

```ts
const path = trajectory.fromVelocity('route', origin, velocity, horizon)
const steps = gait.generate('steps', gaitSpec, path)
const anchors = projectFeet('feet', movingPlatform, steps)
const support = contact.supportPolygon('support', anchors.points, plane)
const balanceGoals = balance.adjust('level', supportMargin, limits, rest)
const goals = compose(anchors.rules, balanceGoals, legLimits)
const problem = kinematics.fullBody('body', freeAxes, goals, bounds)
const result = solver.solve('stance', method, problem)
const placed = pose.forward('placed', result.value)
```

`projectFeet`는 다리별 `contact.project → contact.lock → constraint.position`을 조립하는 레시피다. `method`는 공유 골반이 자유로울 때 감쇠 최소제곱, 골반이 고정된 독립 사슬만 있을 때 각각 FABRIK으로 선언한다. 궤적·접촉·보행과 운동학 패키지는 [26~27번](api-06.ko.md#d26)의 계약을 따른다.

[검산](cases.mts#L54)에서는 척추 6개와 다리당 4개씩 38개 관절을 조립한다. 60 Hz 한 주기, 접지 비율 0.5의 두 조는 {0,3,4,7}과 {1,2,5,6}이다. 29→30틱에 교대한다. 발판 X 1→1.2 m, 발 X 1.25 m면 새 목표 X 1.45 m다. 월드 좌표를 고정해 버리면 0.2 m 미끄러진다. 실제 조립 순서 역전과 이 수치를 검사했다. 전신의 동적 균형 검증은 남아 있다.

<a id="human"></a>

## D3 · 몸집이 다른 두 여행자의 같은 동작

**장면**. 여행자가 방향을 바꿔 계단에 올라서고 손잡이를 잡으며 말을 건넨다. 다른 체형으로 교체하면 같은 동작을 새 팔 길이에 맞춰 재생한다. 손목에는 등불을, 얼굴에는 시선과 발음 제어를, 외투와 머리카락에는 같은 바람을 연결한다. 손·발의 오차와 검색 후보 세 개를 화면 옆에 보여 준다.

```ts
const match = motionSearch.select('choice', history, ranking)
const lifted = pose.sample('clip', match.clip, match.time)
const complete = pose.fill('base', lifted.patch, sourceRest)
const actor = retarget.pose('transfer', mapping, complete)
const upper = pose.layer('aim', upperMask, aimPatch, aimWeight, actor.pose)
const action = pose.add('kick', recoil, strength, upper)
const solved = solveContacts('plant', bodyFrame, anchors, action)
const body = pipe(mesh,
  partial(deform.morph, 'face', expressions, faceWeights),
  partial(deform.skin, 'body', binding, solved, method),
  partial(deform.muscle, 'bulge', activation, muscleBinding),
  partial(deform.corrective, 'fix', residuals, solved))
```

`solveContacts`는 최종 몸에서 양손·양발을 동시에 맞춘 뒤 누적 자세를 반환한다. 보폭 워핑과 관성 전환은 이 함수 **전**에 적용한다. `actor.pose`는 전달 결과의 자세이며 누락·잔차도 함께 노출한다. 외투는 `solved`를 읽는 다른 바인딩이다. 표정, 보정, 근육 각각을 꺼서 동일 부위의 중복 적용을 찾는다.

[검산](cases.mts#L96)에서는 필수 접촉이 틀린 비용 0의 후보를 제외하고 비용 1로 동률인 A와 B 중 A를 선택한다. 단위 점을 0°와 90° 회전에 반씩 묶으면 LBS의 원점 거리는 √½이고 이동 없는 강체 DQS의 특수한 경우는 1이다. 같은 화면에서 이 차이를 관찰하되 서로 다른 알고리즘에 같은 정점을 요구하지 않는다. [기존 여행자 사례](../character-animation/contract-verification.ko.md#e)의 양손·양발·이벤트 조건을 유지한다.

## D4~D12 · 같은 부품의 다른 조립

| 사례와 제어 | 조립 및 장면 변화 | 재현할 판정 |
| --- | --- | --- |
| D4 · 두 손으로 밸브 돌리기 | rigging·solver·weights. 손잡이를 멀리 보내고 한쪽 손의 우선순위를 바꾼다. | 두 강제 구간이 겹치지 않으면 실패다. 연성 목표 0과 1에 가중치 1과 3이면 공유 변수 0.75다. [검산](cases.mts#L126) |
| D5 · 기계 팔과 매달린 케이블 | physical-control·dynamics·secondary. 모터 최대 토크와 줄의 유연도를 조절한다. | 4 N·m 요청은 3 N·m로 제한되고 1.2 m 링크의 XPBD 예는 1.1 m다. [검산](cases.mts#L143) |
| D6 · 움직이는 갑판에서 상자 인계 | motion-interaction·contact. 두 사람의 손이 만나는 순간 한쪽을 취소한다. | 취소 때 A가 유지되고 두 조건이 성립하면 7판→8판 B 한 번이다. [검산](cases.mts#L160) |
| D7 · 자라는 덩굴과 끊어진 그물 | modeling·articulation·cloth. 마디를 추가하고 봉제 연결 하나를 끊는다. | 이전 키를 유지하고 새 점 대응이 없는 필수 속성은 채택 전에 거절한다. |
| D8 · 표정과 발음의 교체 | face·motion-capture. 같은 비짐·시선에 사실적 얼굴과 과장된 얼굴을 교체한다. | 눈·턱의 제한과 잃어버린 채널을 보여 주고 잠깐 끊긴 입력만 보간한다. |
| D9 · 포유류의 털과 근육 | tissue·strands. 다리 수축, 털 개수와 바람을 독립 조절한다. | 일정 부피 모델의 길이를 절반으로 줄이면 반경은 √2배다. 털 LOD 교체 시 뿌리 위치는 같다. |
| D10 · 넘어지는 로봇과 일어서기 | physical-control·motion-policy. 같은 충격을 규칙 제어와 작은 고정 모델에 입력한다. | 두 월드의 상태·접촉 키를 분리한다. 늦은 추론은 0회 적용하고 대안의 판을 표시한다. |
| D11 · 편집실과 공연장 | motion-authoring·motion-exchange. 궤적을 고치고 원본과 베이크 결과를 겹쳐 본다. | 고정 접촉을 건드리는 키 축약은 실패한다. 취소 후 원본 키·사건을 복원한다. |
| D12 · 바람 속 군집과 두 관찰자 | motion-runtime·motion-inspect·rendering. 개체를 늘리고 뷰 하나를 잠시 멈춘다. | 미리 합친 보행과 각기 다른 발 잠금을 구분한다. 재개한 뷰는 마지막으로 본 표면을 읽는다. |

D4~D6 검산은 표의 숫자와 상태 전이만 확인한다. D1~D12를 제작할 때는 실제 설치 패키지의 [인수 시험](verification.ko.md)과 [데모 착수 조건](../execution/v2/integration.ko.md#데모-착수-조건)을 확인한다. 예제 프로젝트는 [저장소 시작 가이드](../../guides/start.ko.md)를 따른다. 동작 검사는 에디터의 예제 목록에서 같은 장면을 열어 재생·선택·수정할 수 있게 한다.
