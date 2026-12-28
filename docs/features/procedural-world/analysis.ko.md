# Procedural World · 현행 엔진과 추가 기술 분석

2026-12-28 · 01 Ultra · `main@1be56707` · [세 장면의 관찰 근거](references.ko.md) · [6개 비교 실험과 기존 시험 108건](verification/reproduction.ko.md)

**분지 전체에서 결정되는 것, 도로를 따라 이어지는 것, 한 위치에서 결정되는 것을 분리한다.** 현재 엔진에는 산맥을 침식시키는 코드와 정밀한 곡면, 반복 배치, 지형 표시, 카메라가 있다. 각 기능을 출력 타일마다 독립적으로 돌리면 같은 입력 좌표에서도 다른 결과가 생긴다. 이 문서의 ‘현행’은 기준 커밋의 소스와 예제, ‘관측’은 연결한 시험, ‘제안’은 02에서 검토할 변경을 뜻한다.

## 1. 후디니급이라는 목표를 어떤 작업으로 검증할까

비교 단위는 제작자가 수정 후에도 보존할 수 있는 관계다. 아래의 SideFX 문서는 작업 방식의 근거다. Houdini 설치·실행이나 장면 간 품질 비교는 수행하지 않았다.

| 원자료에서 확인한 기능 | Everlight로 재현할 작업 | 빠지면 드러날 실패 |
| --- | --- | --- |
| [Geometry Attributes](https://www.sidefx.com/docs/houdini/model/attributes.html)에서 서로 다른 범위에 속성을 저장 | 지형 표본에는 경사와 암종, 도로 구간에는 차로 수, 단면 꼭짓점에는 횡방향 좌표, 개별 배치에는 원본 모듈과 변형을 둔다. | 경계에서 UV를 분리하거나 단순화할 때 횡단면·재질·선택의 출처가 섞인다. |
| [HeightField Erode](https://www.sidefx.com/docs/houdini/nodes/sop/heightfield_erode.html)와 [Mask by Feature](https://www.sidefx.com/docs/houdini/nodes/sop/heightfield_maskbyfeature.html) | 암층 저항과 경사로 침식 흔적을 만들고 같은 층을 암석·흙·식생과 도로 비용에 전달한다. | 돌이 모인 곳과 골짜기, 배수 방향이 맞지 않는다. |
| [Sweep](https://www.sidefx.com/docs/houdini/nodes/sop/sweep.html)과 [Labs Road Generator](https://www.sidefx.com/docs/houdini/nodes/sop/labs--road_generator.html) | 선을 고치면 횡단면·교차부·도로 가장자리·부속 배치가 함께 갱신된다. | 도로만 이동해 갓길과 진입로가 끊긴다. |
| [HeightField Project](https://www.sidefx.com/docs/houdini/nodes/sop/heightfield_project.html)와 [Tile Split](https://www.sidefx.com/docs/houdini/nodes/sop/heightfield_tilesplit.html) | 절·성토 범위를 격자에 투영하고 경계 여백을 보존한다. 같은 XZ의 복수 표면은 메시로 유지한다. | 다리 아래가 흙으로 채워지거나 타일 끝이 배수구가 된다. |
| [HeightField Scatter](https://www.sidefx.com/docs/houdini/nodes/sop/heightfield_scatter.html)와 [Labs Building Generator Utility](https://www.sidefx.com/docs/houdini/nodes/sop/labs--building_generator_utility-2.0.html) | 분포와 모듈의 규칙을 따로 편집하고 특정 관목 군락이나 차고 한 칸에만 예외를 둔다. | 시드 변경 때 수동 수정이 다른 창문이나 나무에 붙는다. |
| [PDG와 TOPs](https://www.sidefx.com/docs/houdini/tops/intro.html)의 작업 의존성 | 시드·유역·노선·출력별로 변경 원인과 산출물을 조회하고 중단된 작업을 재개한다. | 길 한 곳을 고칠 때마다 산맥을 전부 다시 만들거나 취소한 결과가 복원된 장면을 덮는다. |

우선순위는 **형상과 접촉의 일관성 → 재편집과 복구 → 규모 확장** 순이다. Houdini 파일 호환, 그래프 UI 복제, 범용 볼륨·유체 솔버, 분산 작업 팜은 이 코스의 채택 조건에서 제외한다.

## 2. 지형을 만들고 나누는 순서

[미국 국립공원관리청의 메사 설명](https://www.nps.gov/subjects/nnlandmarks/plateaus-and-mesas.htm)은 침식 후 남은 단단한 상부층과 평평한 정상, 급한 측면을 구분한다. ①·③의 절벽을 만들 때 먼저 넓은 융기면과 분지, 서로 다른 높이의 암층을 잡는다. 그 다음 물길과 사면 붕괴로 벽 밑을 깎고 퇴적 부채와 마른 하상을 만든다. 이는 이미지에 맞춘 조형 가설이다. 실제 장소의 지층 연대나 유량을 추정하지 않는다.

- **산맥의 시작점은 기존 예제다.** [산맥 예제](../../../examples/rendering/terrain/heights.ts#L16-L103)는 8,192m 영역에서 계곡, 융기, 침식 저항과 128→256→512→1,024셀 계산을 조합한다. [기존 지형 함수](../../../packages/engine/src/terrain.ts#L32-L52)의 고원 단차를 참고한다. [월드 검사](../../../packages/engine/src/world.ts#L393-L401)에서 `desert`는 측량 표고 경로이며 [층리 등과의 조합](../../../packages/engine/src/world.ts#L536-L547)을 제한한다. 경관 이름만 보고 이 옵션을 선택하거나 검사를 완화하지 않는다.
- **침식 결과를 다음 단계가 읽는다.** [기존 연산](../../../packages/rendering/src/features/terrain/index.ts#L35-L46)의 `streamErosion`, `slideErosion`, `waterErosion`과 `drain`으로 물길·사면·운반을 계산한다. [물 침식의 deposit](../../../packages/rendering/src/features/terrain/erosion.ts#L162-L169)은 부호가 있는 길이 변화다. [마스크 입력](../../../packages/rendering/src/features/ground-masks.ts#L33-L103)에는 같은 격자의 `max(deposit,0)`와 범위를 주고 `max(-deposit,0)`은 노출량으로 따로 둔다. 수심(m)에서 수분율(0~1)로 가는 반응 곡선과 건조 기간을 선언한다.
- **배수는 유역에서 먼저 푼다.** [배수 경계](../../../packages/rendering/src/features/terrain/flow.ts#L40-L83)에서 래스터 가장자리는 유출구다. [5×5 실험](verification/observed.json)은 중앙을 공유해도 수심이 10m에서 0m로 바뀐다. 첫 코스는 외곽 유출 조건을 고정한 큰 유역에서 먼저 계산한다. 도로를 넣은 뒤 상류의 막힘, 하류의 사라진 하상과 암거 연결을 다시 검사한다. 유역 경계를 넘는 편집은 영향 유역과 연결된 출구까지 재계산한다. 기울기 필터는 연산 반경만큼 여백을 주되 배수를 고정 폭 여백으로 근사하지 않는다.
- **돌출부에는 별도 형상이 필요하다.** 한 XZ에 한 높이를 갖는 격자는 넓은 바닥과 완만한 비탈을 담당한다. 상단이 튀어나온 붉은 절벽·깎인 옹벽은 등고선에서 층별 띠를 추출해 별도 곡면으로 만들고 하단을 낙석 사면과 잇는다. 가까운 턱의 실루엣·차폐·충돌에는 그 형상을 쓴다. 원경 단순화 후 능선의 화면 이동도 검사한다.

### 두 높이 표현을 연결할 때

[엔진 Field](../../../packages/engine/src/field/scalar.ts#L16)의 65,536표본 한도와 [렌더링 terrain](../../../packages/rendering/src/features/terrain/index.ts#L51-L102)의 축당 최대 8,193표본은 다른 계약이다. 8,192m 전체를 0.125m 간격으로 만들면 한 축에 65,537점, 단일 Float32 층만 약 16GiB다. 반면 1,025² 한 층은 약 4MiB, 241²는 약 227KiB다. 모두 원시 수치량이며 임시 버퍼·LOD·GPU 복제·압축을 제외했다.

[현행 정밀 창](../../../examples/rendering/graphics/ground.ts#L63-L120)의 큰 격자와 이동 창을 재사용한다. [window.ts](../../../packages/rendering/src/features/terrain/window.ts#L68-L158)는 짝수 셀 수 최대 254, 정렬된 정사각 격자, 선형 보간·가장자리 고정과 단계 비율을 검사한다. 예를 들어 2m 바탕에 0.125m 간격 240셀, 경계 8셀이면 폭 30m이고 보호 반경은 14m **미만**이다. 이 창은 네 바퀴 주변의 상세 표현에 쓰고 고속 전방 접촉은 더 먼 구간까지 별도 준비한다.

[정밀 창의 차이값](../../../packages/rendering/src/features/terrain/window.ts#L250-L281)은 상세 높이에서 바탕을 뺀 양이다. 도로 토공은 원지형과 설계면에서 별도로 구한다. [groundOf](../../../packages/rendering/src/features/terrain/query.ts#L7-L33)는 기본 보간이 cubic이므로 이 창과 함께 쓸 때 linear, 동일한 상세값과 경계 감쇠를 명시한다. 렌더 LOD가 바뀌어도 고정 틱의 물리 접촉은 바뀌지 않아야 한다. 대조할 때 바퀴 아래의 렌더 삼각형과 물리 표면도 직접 비교한다.

## 3. 노선은 연속적이고 타일은 잘라도 된다

[Curve](../../../packages/engine/src/operation/curve.ts#L41-L101)와 [Surface](../../../packages/engine/src/operation/surface.ts#L25-L98)의 재표본화·로프트·스윕·접합·삼각화를 재사용한다. 월드의 Y축이 위인 경우 평면 오프셋의 법선을 명시한다. `curve.offset`의 기본 법선은 Z축이다. [fields.path](../../../packages/rendering/src/features/field/fields.ts#L222-L230)는 2~256점의 지역 XZ 마스크에 적합하다. [최근접 계산](../../../packages/rendering/src/features/field/operators.ts#L161-L195)은 같은 평면 좌표의 두 통과를 구분하지 못한다. 실험에서 누적거리 14.142m와 62.426m 중 첫 값만 나왔다.

| 필요한 추가 연산과 데이터 | 현행 기능 위에 얹을 규칙 | 02에서 비교할 반례 |
| --- | --- | --- |
| 연결과 선형 | 끝점·분기·층·진행 방향을 명시하고 통과점 사이의 경로 후보를 길이, 경사, 하상 횡단, 토공량으로 비교한다. 제약을 어긴 후보는 비용으로 상쇄하지 않는다. | 평면 T자 진입부와 높이가 다른 두 통과를 같은 XZ에 놓는다. 경로가 없으면 실패 원인을 구간에 표시한다. |
| 전역 거리와 프레임 | 기준점부터 호 길이 `s`, 가로 거리 `t`, 경사·편경사와 단면 축을 갖는 표를 만든다. 단면의 오차와 회전으로 세분한다. | [프레임 수송](../../../packages/engine/src/operation/surface-kernel.ts#L169-L184)을 구간마다 다시 시작하면 중심은 일치해도 옆선은 각각 약 160mm 어긋났다. 전체 곡면을 잘랐을 때 관측 간격은 0이었다. |
| 경계와 교차부 | 이웃은 동일한 경계 표본·인덱스 대응·법선·차선 위상을 읽는다. 폭이 커 안쪽 오프셋이 접히면 분할 또는 거부한다. 합류점은 중첩 포장을 잘라 공통 테두리에서 메운다. | 경사 변곡, 역방향 열기, 좌우 LOD 변경, 차선 점선의 반복 길이, 기하 역전과 중복 접촉을 검사한다. |
| 토공과 배수 | 원지형 위에 노면·어깨·측구·비탈 단면을 투영한다. 절토와 성토 체적은 부호별 높이차×면적으로 따로 합산한다. 암거는 상하류에 연결하고 교량은 노면 아래를 비운다. | 예산 초과, 배수 폐쇄, 교량과 지면의 잘못된 접속을 진단한다. 첫 구간에서는 미지원 교량 후보를 명시적으로 거부할 수 있다. |

**거리와 물체의 신원은 별개다.** 기준 구간의 길이가 바뀌면 다음 구간까지 점선의 시작과 UV가 달라질 수 있다. 영속 키는 작성한 구간 ID·고정 기준점·측면·항목으로 만들고 `s`와 메시 번호는 계산값으로 둔다. 선이 갈라지면 이전 키가 어느 자식에 속하는지 남긴다. 자동 대응이 둘 이상이면 예외 편집을 보류하고 사용자에게 대상 후보를 보여 준다.

## 4. 식생과 건축물은 같은 위치 정보를 다르게 쓴다

[Operation의 숲 회귀](../../../tests/operation-domains.test.ts#L179-L245)는 격자 후보를 생성하고 `readSurface`로 위치·법선을 읽은 다음 `math.keyedRandom`과 `collection.map/filter`로 고도·경사·서식지를 적용한다. [Collection](../../../packages/engine/src/operation/collection.ts)으로 종류·필지별 후보를 묶고 수량과 비용을 집계한다. 다음 세 경로는 역할이 다르다.

| 경로 | 유지할 성질 | 이번에 추가할 것 |
| --- | --- | --- |
| [렌더링 scatter](../../../packages/rendering/src/features/scatter.ts#L37-L116) | 최소 간격만큼 이웃을 읽고 최소 경계 포함·최대 경계 제외로 한 영역만 소유 | 풀·자갈 같은 장식은 가벼운 배치 경로에 둔다. [직선 예제](../../../examples/rendering/graphics/ground.ts#L91-L148)의 사후 필터를 굽은 길에 그대로 쓰지 않는다. 도로·배수 홈·건물과 겹친 후보는 간격 경쟁 **전**에 제외한다. |
| [모델 배치 판정](../../../packages/engine/src/modeling/distribution.ts#L58-L139) | 간격·우선순위·제외 사유·예산을 조회 | 충돌을 갖는 큰 바위, 관목 군락과 구조물은 첫 코스의 고정 후보 집합에서 승자를 정한 뒤 타일에 배분한다. 첫 후보 하나를 빼면 승자가 0·2·4·6에서 1·3·5·7로 전부 밀렸다. 대규모 확장 시에는 충돌 의존 범위를 추적하거나 국소 규칙의 결과 차이를 먼저 검증한다. |
| [모델 프로젝트](../../../packages/engine/src/modeling/project-plan.ts#L254-L314) | 단위·반복·배치 키·공유 메시와 비용 검사 | 옆길의 정비소와 창고는 필지의 건축 가능 다각형, 바닥 높이, 도로 진입점, 차량 회전 여유를 먼저 구한다. 폭에서 모서리·차고문을 빼고 반복 칸 수를 정한다. 나머지는 허용 범위 안에서 벽체에 나눠 준다. 불가능하면 모듈을 찌그러뜨리지 않고 거부한다. |

사업장 외벽에 배치한 문 하나를 지정해 둔 뒤 필지 폭과 시드를 바꿔 본다. 필지·면·칸의 논리 키를 보존할 수 있으면 지정한 문을 유지하고 사라진 칸은 미해결 편집으로 보고한다. 같은 규칙을 다른 크기의 창고에도 적용한다. 건물이 늘어날 때도 본선 시야 보존 구역과 배수 홈은 점유할 수 없다.

## 5. 파일·실행·편집

1. [Operation 공개 어휘](../../../packages/engine/src/operation/index.ts#L13-L38)는 `curve`·`surface`·`geometry`·`modifier`를 포함한다. [v5 바인딩](../../../packages/engine/src/modeling/project-operation.ts#L36-L74)은 크기를 예상할 수 있는 일부 연산만 허용한다. `curve.resample`의 거절을 확인했다. **월드 생성 연산에는 별도 입출력과 비용 목록을 제안한다.** 정의 파일에서 임의 함수를 실행하지 않는다. 기존 모델을 부품 자산으로 참조해 v5 읽기·검증은 그대로 유지한다.
2. 속성마다 소유 범위, 타입, 단위, 좌표계, 보간, 누락값, 시드 범위, 생산자·읽는 쪽을 명시한다. 퇴적량은 면적 가중으로 축소하고 방향은 정규화하며 암종·식별자는 산술 평균하지 않는다. 중복 생산자·단위 불일치·순환 참조·예상 바이트 초과는 생성 전에 경로와 함께 거부한다. 침식 반복은 한 연산이 횟수·경계·종료 조건을 가진다.
3. [Execution](../../../packages/engine/src/execution/plan.ts#L8-L26)의 실행 계획과 [모델 작업](../../../packages/engine/src/modeling/publication-channel.ts#L20-L80)의 취소·게시 검사를 이용한다. 위에 필요한 것은 공간 의존 정보다. 입력 판·연산 버전·방향 있는 의존 범위·이웃과 공유하는 경계값·상세 수준을 결과 키에 넣고, 값이 변한 출력만 자식에 전파한다. 타일 ID만으로 캐시를 다시 쓰지 않는다. 중단·재개 때 같은 키의 검증된 중간 결과만 쓴다.
4. [모델 출처](../../../packages/engine/src/modeling/project-document-location.ts#L28-L69)와 [문서 편집](../../../packages/engine/src/modeling/project-document.ts#L575-L612)을 참고해 화면 선택에서 인스턴스 → 생성 규칙 → 원본 파일과 위치까지 연결한다. [현행 편집기](../../../examples/procedural-modeling/pickup/project.tsx#L71-L81)는 픽업용이다. 새 예제의 에디터와 독립 앱에는 같은 월드 문서를 여는 어댑터가 필요하다.
5. 미리보기는 별도 판으로 표시한다. 편집을 확정할 때 영향 집합의 표시·접촉·선택·마스크를 모두 준비하고 틱 경계에서 한 번에 바꾼다. 값이 안 바뀐 출력은 같은 참조를 재사용한다. 취소·실패·세대 불일치는 마지막 유효 판을 유지하고 임시 자원을 반환한다. 주행 중 접촉 지형을 고칠 때는 우선 정지 후 새 접촉을 검사하고 재개한다.

## 6. 월드의 규모와 실행 비용

| 책임 | 현행 기준 | 필요한 연결 |
| --- | --- | --- |
| 논리 좌표 | [셰이더 셀](../../../packages/rendering/src/shader/view.ts#L1-L33)은 1,024m, [기존 원점 정책](../../../packages/engine/src/policy.ts#L54-L59)은 8,192m 반올림이다. | 절대 미터 좌표와 안정 키를 보존하고 각 호스트 경계에서만 환산한다. 음수와 ±1,024m, 원점 이동·역주행에서 [이전·현재 카메라](../../../packages/rendering/src/scene/camera.ts#L160-L215), 그림자와 바퀴를 함께 본다. |
| 게임 상태 | [compileStreaming](../../../packages/engine/src/streaming/index.ts#L20-L97)은 [사전 선언된 최대 16,384청크, 반경 0~8셀](../../../packages/engine/src/streaming/schema.ts#L10-L30)에 대해 [세션 전환과 복원](../../../packages/engine/src/streaming/session.ts#L103-L211)을 맡는다. | 첫 코스의 상호작용과 변경 상태를 맡긴다. 차량은 상위 세션에서 한 번만 유지한다. 지형 생성 작업과 GPU 페이지 적재는 별도 수명으로 관리한다. |
| 정적 형상 | [호스트](../../../packages/rendering/src/host/index.ts#L33-L42)의 `openGeometrySource`·`createVirtualGeometry`와 [페이지 선택](../../../packages/rendering/src/virtual/world.ts#L10-L76)은 준비된 대체 형상·페이지와 여러 뷰의 요청을 다룬다. | 반복 식생은 기존 인스턴스·LOD, 큰 절벽과 건물은 단순 LOD를 기준으로 페이지 방식과 비교한다. [가시성 경로 제한](../../../packages/rendering/tests/virtual-host.test.ts#L168-L176)에 따라 투명 유리와 양면 풀을 불투명 단면 경로로 보내지 않는다. 인코딩 바이트와 실제 CPU·GPU 메모리는 별도로 기록한다. |
| 하늘·빛·마감 | [대기·구름·그림자·환경광·시간 누적](../../../packages/rendering/src/features/index.ts#L35-L72)과 [석양 예제](../../../examples/rendering/sky/sunset.scene.ts) | [스튜디오 촬영](../../../examples/procedural-modeling/pickup/studio.ts#L78-L88)과 야외 환경을 분리한다. 하늘·직사광·차체 반사·구름 그림자가 같은 시각의 환경을 읽도록 연결한다. 지형 판이나 시점이 뛰면 영향받은 누적 이력을 무효화한다. |

카메라에 보이는 원경, 바퀴가 갈 수 있는 근방, 상태가 살아 있는 청크는 각각 요구 범위가 다르다. 전방 준비 거리는 속도×준비 지연 상한에 제동 거리와 안전 여유를 더해 산정한다. 지연 분포와 최악의 지연을 함께 기록한다. 지연이 가정을 넘으면 검증된 경계 전에 감속·정지하고 진단을 노출한다. 표시만 늦으면 이전의 유효한 대체 형상을 사용한다. 퇴거 시에는 진행 중인 작업과 화면·그림자·접촉의 참조가 전부 끝났는지 확인한다.

## 7. 실제로 굴러가는 TALUS

[치수식](../../../examples/procedural-modeling/pickup/talus/design.json#L436-L517) → [배치](../../../examples/procedural-modeling/pickup/talus/project.yaml) → [러닝기어](../../../examples/procedural-modeling/pickup/talus/runninggear.json) → [완성 파일](../../../examples/procedural-modeling/pickup/talus.model.json) 경로를 보존한다. 앞은 로컬 −Z, 좌우 중심은 X = ±0.8337m다. `track` 값을 전체 윤거로 다시 반분하지 않는다. 적재함 변경 뒤 축거가 3.4m에서 3.9m로 변했다. 좌우 회전축·휠 반경·카메라 기준점은 검증된 조립 결과에서 가져온다. 주행 틱에서는 바퀴·허브·로터의 회전, 조향부와 캘리퍼, 현가부와 차체의 변환을 구분하고 트레드 메시를 다시 만들지 않는다.

- [평면 캐릭터 물리](../../../packages/engine/src/physics/index.ts#L1-L5), [Passage의 조향 입력](../../../examples/passage/vehicle.ts#L319-L340), [입자와 메시 접촉](../../../packages/dynamics/src/index.ts#L1-L17), [이동 지지면의 세대 검사](../../../packages/contact/src/index.ts#L1-L28)는 각자 쓰임이 있다. 확인한 경로에서 TALUS의 네 바퀴를 직접 구동하는 완성된 차량 시스템은 찾지 못했다. [지면 변형](../../../packages/terrain-deformation/README.md)은 접촉 하중을 받아 흔적을 만든다. 먼저 접촉과 하중을 계산해야 한다.
- **첫 후보**는 고정 틱의 저속 조향 기하와 네 지점 노면 질의, 바퀴별 스프링·감쇠, 제동·구동 한계와 차체 자세다. 구동 방향·속도와 조향을 입력에서 적분한다. 네 접점의 위치·표면·법선·압축·하중을 기록하고 공중에서는 지지력을 0으로 둔다. 질량·무게중심·감쇠·마찰은 별도의 명시적 가정이다. 외형만으로 알아낼 수 없다. 고속 횡슬립·전복까지 주장하려면 강체와 타이어 동역학을 별도 대조해야 한다.
- **독립 대조**는 평지 직진에서 미끄럼이 없을 때 회전량 = 이동거리 / 반지름, 저속 정상 원운동에서 앞·뒤 축 중심의 반경 제곱 차 = 축거²다. 직진과 원운동 모두 짧은 차와 긴 차로 반복한다. 한쪽 요철, 경사 정지, 급제동·후진, 노면을 비운 경우도 넣는다. 축거가 바뀌어도 같은 조향각에서 회전 반경이 같다면 바인딩을 점검한다.
- [카메라 리그](../../../packages/engine/src/camera/index.ts#L55-L78)의 추적·탑재·레일과 [높이장·상자 회피](../../../packages/engine/src/camera/solve.ts#L19-L55)를 쓴다. 운전 시점은 조향 결과를 관찰하고 레일은 외부 촬영에만 쓴다. 돌출 암벽과 벽체는 회피용 형상 누락을 따로 검사한다.

## 8. 추가 기술을 채택할 순서

| 구분 | 없으면 막히는 일 | 도입 판단 |
| --- | --- | --- |
| 먼저 | 범위·단위가 있는 속성, 노선과 단면 공유, 토공·물길 결합, 접촉·표시의 공동 갱신 | 6개 실험에서 확인한 제약을 새 월드 조합에서 직접 검증한다. 기존 연산의 유효한 독립 사용법은 유지한다. |
| 첫 코스 안에서 | 필지·입면 생성, 도로 제외와 종간 경쟁, 바퀴 구동, 선택·원복, 거리별 표시와 적재 | 같은 도로를 왕복하고 옆길에 들어가 건물과 지형을 편집할 수 있어야 한다. 재사용이 확인된 부분만 공용 연산으로 옮긴다. |
| 근거가 생기면 | 분산 유역 계산, 무한 셀 공급, GPU 생성, 범용 불리언·거리장, 교량망·교통·대도시 | 제한 코스의 고정 입력에서 남은 비용·표현 실패와 해결 효과를 비교한 뒤 추가한다. 첫 코스의 선행 의존성으로 넣지 않는다. |

이 분석은 [World Rendering & Viewport 설계](../world-rendering-viewport/proposal.ko.md)와 역할을 나눈다. 이 피처는 공간을 어떻게 만들고 편집 결과를 유지하는지 다룬다. 다른 월드의 실행·선택을 다시 정의하지 않는다. 기준 커밋에 포함되지 않은 별도 기술 제안의 구현을 전제하지 않는다.
