# Virtualized Field System의 여섯 도메인과 상태 소유권

**01 Ultra · P0~P4 분석**　[피처 안내](README.md) · [전체 분석](analysis.ko.md) · [제안서의 여섯 도메인](proposal.ko.md#domains) · [추가 검산](#probes)

모래 1 kg을 지면과 공중이 나눠 갖고 두 카메라가 관측한다고 하자. 두 카메라가 요구하는 먼지 표본은 달라도 된다. 어느 한쪽에서 표본을 더 만들 때 지면에서 모래가 추가로 빠지면 안 된다. 그런데 **합계가 계속 1 kg인 시스템도 이 조건을 위반할 수 있다.** 현재 공개 함수에 같은 0.25 kg 전달을 두 번 적용하면 수신량은 0.5 kg이 된다. 합계, 목적지, 원인별 처리 횟수를 따로 검사해야 한다.

이 문서에서 ①은 직접 재사용, ②는 기존 선언·함수의 합성, ③은 확장, ④는 명시적 변환, ⑤는 새 기본 연산 후보, ⑥은 현재 경로에서 미지원이다. 링크는 추적 중인 파일을 가리킨다. 경로와 행으로만 적은 로컬 자료는 이 작업 폴더의 미추적 파일이다. 아래의 물리 모드와 결합 조건은 평가 대상이며, 동작을 확인한 부분은 별도로 표시한다.

<a id="owners"></a>

## 1. 상태와 변화 법칙은 누가 맡는가

공통 Field로 읽을 때에는 **대상 월드와 판, 관측 구간, 좌표와 측도, 값의 의미와 단위, 오차 근거**가 필요하다. 쓰기가 있으면 원천과 도착지, 권한을 가진 대상과 몫, 읽은 판, 전달량의 시간 범위와 처리 여부까지 필요하다. 이 정보가 언제 필요한지 여섯 도메인에서 비교했다.

| 도메인 | 원본과 법칙의 소유자 | 외부 입력 → 다른 도메인에 주는 값 | 공통으로 다룰 부분 | 도메인에 남는 연산과 해법 |
| --- | --- | --- | --- | --- |
| Virtualized Radiance | 월드·광원·재질이 방출과 기하를 확정한다. Radiance는 이 입력에 대한 방향별 빛과 적분의 의미를 맡는다. | 방출, 표면 법선·반사, 가시성, 매질 계수 → 위치·방향·파장별 복사휘도 또는 명시한 범위를 적분한 값 | 방향·파장·면적·시간 범위, 경로에 포함한 효과, 입력 판, 오차 | 광수송, 위상함수와 반사 분포의 방향 적분, 다중 산란, 경로 표본화와 캐시 재구성 |
| Virtualized Multi-scale Matter | 물질 원천과 성분별 몫을 가진 주체가 재고·상태·이동 중 수량을 확정한다. | 하중, 유속, 온도·열량, 경계 → 위치별 질량·조성·상, 이동률과 구간 이동량 | 점과 면·체적·구간의 구별, 몫의 분할·결합과 잔량 추적 | 침식·수송·퇴적, 상변화·다짐 법칙, 보존형 유한체적법 또는 재료별 입자 해법 |
| Particle System | 표시 입자는 효과가 수명과 모양을 맡는다. 물질 입자는 위임받은 몫만 진화시키며 개별 충돌 대상은 정체성과 이력도 갖는다. | 생성 위치, 원천별 가중치, 힘·유동·충돌 → 궤적, 가중 표본, 모멘트, 실제 교환량 | 표본이 대표하는 범위·가중치와 손실, 좌표·시각, 읽기와 위임 구별 | 발생·소멸, 재표본화, 이웃 탐색, 입자 적분과 입자–격자 전송. 필요할 때만 입자 간 접촉을 풂 |
| Physics | 몸체와 제약의 소유자가 자세·관성·접촉 이력과 운동을 확정한다. | 경계·재료·외력·제어·흐름 → 운동 상태, 접점, 법선, 힘 또는 구간 충격량 | 벡터 기준계, 힘의 작용점과 단위, 구간, 수신 대상과 세대 | 충돌 후보·접촉 판정, 강체·제약 해법, 마찰, 파괴·결합 해제, 반작용 |
| Cloud | 절차적 구름은 피복과 형태를 정의한다. 물리 모드는 대기와 나눈 물의 각 상에 소유자가 필요하다. | 바람·변위·기상, 물리 모드의 수증기·에너지 → 피복·수직 분포, 물방울 분포 또는 광학 계수, 실제 강수량 | 기준 고도, 시각·변위의 출처, 지지 영역, 관측 판의 대응 | 구름 형태·발달, 물리 모드의 응결·증발·강수와 잠열. 그림자 맵 갱신은 관측 정책 |
| Volumetric Field | 온도·속도·질량은 공급 도메인이 관리한다. 광학 매질은 각 공급자의 계수와 유효 범위를 제공한다. | 체적 분포, 입자 단면적·조성, 유효 경계 → 점·셀 값, 소광·산란·방출 계수, 제한된 광선 구간의 광학 깊이 | 공간과 단위, 셀 평균과 점 표본, 누락, 광선 구간, 중첩 근거 | 매질별 계수 변환, 경계 재구성, 광선 순회·구적. 산란광의 방향별 수송은 Radiance와 결합 |

### 어떤 오차를 허용할 수 있는가

| 도메인 | 관측에 허용할 수 있는 근사 | 시뮬레이션·판정에서 보존하거나 재확인할 것 | 현행 근거와 한계 |
| --- | --- | --- | --- |
| Radiance | 원경 픽셀의 면적 평균과 제한된 방향 표본 | 반사 방향이 달라지면 분포를 다시 읽는다. 흡수 열량에는 물리 단위와 에너지 수지가 필요하다. | ② [GI의 수광면·조도·이력 조합](../../../packages/rendering/src/lighting/policy.ts#L65). ⑥ 이 결과만으로 임의 파장·방향 복원. [GI v1 측정](../virtualized-gi/v1/measurements.ko.md#L7)은 인수 미완료다. |
| Matter | 표면 높이·색·젖음의 축소 표시 | 성분별 kg, 위치와 경계 유출입, 이동 중 수량, 운동량·에너지·이력 중 법칙이 요구하는 값 | ① [비정규 면적까지 고려한 질량 이동](../../../packages/rendering/src/features/material/environment.ts#L211). ③ 복수 영역의 커서·권한과 열·운동량 수지 |
| Particle | 통계가 맞는 대표 표본과 가린 입자의 표시 생략 | 총 가중치·질량중심·운동량, 필요시 속도 분산과 각운동량. 특정 개체를 다시 찾는 질의에는 키와 이력이 필요하다. | ① [시간 기준 표시 평가](../../../packages/engine/src/vfx/frame.ts#L89). ⑥ [현재 VFX 선언](../../../packages/engine/src/vfx/schema.ts#L11)만으로 물질 재고와 충돌 이력 소유 |
| Physics | 표시 자세 보간과 낮은 메시 해상도 | 접촉 시점·작용점, 양측 선·각충격량, 외력과 마찰·파괴로 전환된 에너지. 판정 경계의 불확실성은 해소해야 한다. | ① [평면 충돌 후보](../../../packages/engine/src/physics/geometry.ts#L112). ② [바람 표본을 삼각형 하중으로 적분](../../../packages/cloth/src/wind.ts#L35). ③ 역방향 공기 운동량 |
| Cloud | 거친 날씨 격자, 그림자 보간과 뷰 이력 | 구름과 그림자가 읽은 변위·고도·시각, 물리 모드의 물 총량·상별 교환·열 | ② [절차적 피복과 이동](../../../packages/rendering/src/features/cloud/layer.ts#L270) 및 [그림자](../../../packages/rendering/src/features/cloud/shadow.ts#L52). ⑥ 피복률만으로 물의 질량 결정 |
| Volumetric Field | 화면용 구간 구적과 낮은 해상도 | 가려진 지점까지의 적분, 미측정 길이와 유효 경계. 물질 셀은 부피를 곱한 양을 별도 검증한다. | ① [복셀 중심 표본](../../../packages/rendering/src/representation/voxel.ts#L75)과 [구간 적분](../../../packages/rendering/src/representation/voxel.ts#L122). ④ 질량밀도와 소광 사이의 변환 |

[Observation](../../../packages/engine/src/observation/match.ts#L88)은 상한이 없거나 추정치를 허용하지 않은 요청을 구별한다. 예컨대 투과율이 0.5 이상인지 결정할 때 보증 구간이 [0.49, 0.52]라면 [임계값 판정](../../../packages/engine/src/observation/match.ts#L100)은 미정이다. 더 좋은 입력이나 세밀한 적분이 필요하다. 표본 분산이 작아도 누락된 먼지층의 기여는 별도로 제한해야 한다. 여섯 도메인에 동일한 해상도나 상대 오차 하나를 적용할 근거는 없다.

<a id="sand"></a>

## 2. Physics → Matter → Particle → Volumetric Field → Radiance

### 접촉을 읽는 순간과 모래를 옮기는 순간

1. **Physics → Matter · ④**　접점에서 일정한 10 N을 0.02 s 동안 받았다면 충격량은 0.2 N·s다. 이미 적분한 값에 시간을 다시 곱하면 0.004가 된다. 어느 값도 모래의 kg을 정하지 못한다. 접촉 면적·전단·재료별 임계값과 공급 가능한 재고로 이탈량을 구하는 책임은 물질 모델에 있다. 이탈한 모래에 속도를 주면 지면·바람·몸체 중 어디가 반대 운동량과 일을 부담했는지도 정해야 한다.
2. **Matter → Particle · ②③**　표시용이면 공중 재고 0.25 kg을 100개 또는 1,000개로 보일 수 있다. 균등 표본 하나가 대표하는 양은 각각 2.5 g과 0.25 g이다. 두 뷰의 대표량을 합산하지 않는다. 입자가 직접 진화하면 그 몫의 쓰기 권한을 옮기고 원래 격자의 같은 몫은 더 이상 갱신하지 않는다. 재퇴적 시점에 확정된 목적지와 회수량을 기록한다. 입자가 화면에서 사라지는 시점은 이 조건을 만족하지 않는다.
3. **Particle → 체적장 · ④**　질량 가중치 `mᵢ`와 셀 분배율 `wᵢⱼ`가 주어지면 `ρⱼ = Σᵢ mᵢ wᵢⱼ / Vⱼ`다. 내부 셀 분배율 합과 경계로 빠진 비율의 합이 각 입자에서 1이어야 한다. 속도는 셀 운동량을 질량으로 나눠 얻으며 빈 셀의 속도는 별도 정책이 필요하다. 개수 밀도에 입자당 유효 소광 단면적을 곱하거나 질량밀도에 물질별 질량 소광 계수를 곱해야 `1/m`가 된다. 조성·입경이 바뀌면 같은 kg에서도 같은 광학 깊이를 보장할 수 없다.
4. **체적장 → Radiance · ②④**　[안개 공급자](../../../packages/rendering/src/features/fog/ground.ts#L59)의 네 채널은 산란 계수 RGB와 소광 계수다. [광선 적분](../../../packages/rendering/src/features/fog/march.ts#L125) 후 네 채널은 누적 광량 RGB와 무차원 투과율이다. 같은 배열 폭으로 두 결과를 연결하면 계수에 이미 계산한 투과를 다시 적용할 수 있다. [가림 깊이별 검산](verification.ko.md#fog)처럼 광선 끝도 입력의 일부다.

**현재 어디까지 재사용할 수 있는가.** [표면 퇴적물 계산](../../../packages/rendering/src/features/material/environment.ts#L258)은 정렬된 두 표면에서 운반 용량과 현재 부유량의 차이로 침식·퇴적을 결정한다. 정지층과 부유층에 같은 교환률을 반대로 넣고 부유층만 확산하며 [합계 오차를 초기 합계의 10⁻⁵와 비교](../../../packages/rendering/src/features/material/environment.ts#L318)한다. [기존 시험](../../../packages/rendering/tests/procedural-domain-state.test.ts#L121)은 주변 셀 이동, 건조 후 재퇴적과 저장 복원을 확인한다. 따라서 표면 두 상의 교환은 ①이다. 물을 읽기 전용으로 두고 공통 셀 면적을 요구하므로 XYZ 공중 이류, 개별 충돌과 공기 반작용은 ③④다. [3D 역추적](../../../packages/engine/src/field/volume.ts#L142)을 추가하는 것만으로도 [합계가 달라질 수 있다](verification.ko.md#transport).

**반작용과 중복.** 로컬 03 자료 `docs/features/composable-physics/progress.ko.md:5`와 `packages/physical-control/src/reaction.ts:94–135,161–222`에는 접촉 사건을 닫힌 구간별로 읽고 N과 N·s를 구별해 부호를 바꾸며 작용점의 모멘트를 계산하는 경로가 있다. 같은 순번·다른 내용은 거절한다. `tests/physics-program-domains.test.ts:155–192,230–232`가 거부 후 재시도, 복원과 중복, 즉시 되먹임과 다른 시계 거절을 검사한다. 이 경로가 보장하는 것은 특정 수신자의 충격량 처리다. 같은 접촉을 입자 방출과 물질 이탈에서 각각 차감하는 오류까지 검출하려면 양쪽이 참조하는 원천과 분량이 필요하다. 로컬 `packages/physical-control/src/coupling.ts:180–210`의 흐름 항력도 시각과 밀도를 검사하지만 힘은 계수와 상대속도로 계산한다. 공기 쪽 운동량 차감은 별도 검토 대상이다.

**집계 손실.** [평균속도 반례](analysis-algebra.ko.md#meaning)처럼 질량과 운동량을 남겨도 운동에너지는 달라질 수 있다. 분산을 추가해도 두 입자의 충돌 이력을 복원할 수 없다. [표현 통계](../../../packages/rendering/src/representation/statistics.ts#L19)는 면적·피복·색·기울기 정보에 특화되어 있다. [VFX의 발생](../../../packages/engine/src/vfx/emitter.ts#L22)과 [누적 용량 제한](../../../packages/engine/src/vfx/plan.ts#L96)도 표시 표본에 적합하다. 두 경로를 물질 소유자로 승격하려면 손실을 허용하는 질의와 계속 보존할 이력을 먼저 분리해야 한다.

<a id="cloud"></a>

## 3. Atmosphere → Cloud → Volumetric Field → Radiance

[Red Mesa](../../../examples/procedural-world/red-mesa/sky.ts#L115)는 구름층·그림자·뷰를 함께 선언한다. 실제로 공유하는 것은 [구름 밀도 식](../../../packages/rendering/src/features/cloud/layer.ts#L303)과 [바람·변위 공급](../../../packages/rendering/src/features/cloud/host.ts#L34)이다. 다음 차이가 결합의 정확도를 결정한다.

- **시간과 좌표 · ②③**　확정된 `weather.drift`가 있으면 그대로 읽는다. 없으면 마지막 제출 이후 경과 시간에 현재 바람을 곱한다. [기존 일정한 바람 시험](../../../packages/rendering/tests/cloud.test.ts#L191)의 성질은 시변 바람에 그대로 적용되지 않는다. [아래 검산](#probes)에서 같은 2초에도 관측 간격에 따라 0.5 m 차이가 났다. 물리 관측에는 대기가 적분한 변위를 공유하고, [사용자 피복 식](../../../packages/rendering/src/features/cloud/layer.ts#L177)이 이미 이동한 좌표인지 확인해야 한다.
- **공유와 시차 · ②④**　[대략적인 날씨 갱신](../../../packages/rendering/src/features/cloud/layer.ts#L270), [뷰 이력](../../../packages/rendering/src/features/cloud/view.ts#L73), [그림자 갱신과 보간](../../../packages/rendering/src/features/cloud/shadow.ts#L71)의 시점은 다를 수 있다. 그림자는 태양 광선상의 네 높이에서 깊이와 투과율을 각각 저장한다. [반복 타일 판정](../../../packages/rendering/src/features/cloud/inspect.ts#L32)도 캡처 위치에 따라 바뀐다. 같은 월드·시각을 요청해도 캡처 판, 태양 방향, 이동량과 반복 여부를 확인해야 국소 일사량의 근거가 된다.
- **중첩과 방향 · ④**　서로 독립적인 소광 기여가 같은 구간에 겹치면 그 구간에서 계수를 더하고 한 번 적분할 수 있다. [기존 순서 합성](../../../packages/rendering/src/representation/statistics.ts#L201)은 겹치지 않는 앞뒤 구간에 대해 `L₁ + T₁ L₂`와 `T₁ T₂`를 구한다. 같은 구름을 두 계층으로 입력하면 이름만 바꿔도 중복될 수 있다. [태양 입사광](../../../packages/rendering/src/features/lighting/slots.ts#L63)에 이미 포함한 구름 투과율 0.6을 동일 태양 구간에 다시 곱하면 0.36이 된다. 카메라 방향으로 진행하는 별도 구간은 따로 적분한다.
- **통계 · ④⑥**　두 광선의 깊이가 0과 2라면 같은 가중치로 평균한 투과율은 `(1 + exp(-2))/2 ≈ 0.568`, 평균 깊이의 투과율은 `exp(-1) ≈ 0.368`이다. 임계값 0.5에서 판정이 갈린다. 이는 [깊이와 투과율을 분리하여 저장하고 공간·시간 방향으로 거르는 이유](../../../packages/rendering/src/features/cloud/shadow.ts#L105)를 설명하는 계산 예다. 실제 셰이더 오차 측정값은 아니다. 두 층의 피복률만으로 같은 광선을 가렸는지도 알 수 없어 [공동 피복 질의](../../../packages/rendering/src/representation/statistics.ts#L180)는 광선 표본의 대응을 요구한다.

기상에서 이미 이동·응결을 계산했다면 구름은 그 판에서 광학 계수를 만든다. 구름이 응결을 직접 계산한다면 수증기에서 빠진 만큼과 구름물에 들어간 만큼, 잠열과 강수로 떠난 양의 수신자를 정해야 한다. 절차적 피복과 그림자만으로 이 순환을 닫을 수 없다.

<a id="thermal"></a>

## 4. Radiance → Thermal → Matter → Atmosphere

**가장 큰 단절은 흡수 에너지다.** 로컬 02 자료 `docs/features/virtualized-radiance/contract.ko.md:15–60`의 방향·파장별 질문과 현재 [태양 조도 슬롯](../../../packages/rendering/src/features/lighting/slots.ts#L69)의 lx는 서로 다른 정보다. 조도는 분광 복사조도에 시감도 가중치를 적용해 적분한 값이다. [CIE S 017의 조도 정의](https://cie.co.at/eilvterm/17-21-060)

두 가상 대역의 가중치가 1과 0.5라고 가정하자. 첫 대역만 1 W/m²로 비출 때와 둘째만 2 W/m²로 비출 때의 가중합은 같다. 1 m²가 1초 동안 전부 흡수하면 에너지는 각각 1 J과 2 J이다. 같은 조도에서 다른 열 입력이 가능하다. 방사량 기준 입력과 흡수율이 없을 때는 열 구동을 보류하거나 외부 열원을 명시해야 한다.

| 경계 | 필요한 변환과 수지 | 현행 근거와 실패 조건 |
| --- | --- | --- |
| Radiance → Thermal · ④⑥ | 표면이라면 입사 복사휘도에 파장·방향별 흡수율과 양의 입사 코사인을 곱해 입체각·파장·면적·시간에 걸쳐 적분한다. 체적은 흡수 계수와 부피를 쓴다. | 소광에는 산란도 포함된다. [PBRT §11.1](https://www.pbr-book.org/4ed/Volume_Scattering/Volume_Scattering_Processes) [광선에서 제거한 양](../../../packages/rendering/src/features/fog/march.ts#L127)을 모두 열로 넣으면 산란광과 이중 계상한다. 태양과 간접광의 경로 중복도 검사한다. |
| Thermal → Matter · ③④ | 열 모델이 공급·전도·복사 손실과 내부에너지 변화를 계산하고, 같은 상변화 에너지를 한 곳에서만 정산한다. 물질이 이동하면 함께 옮긴 에너지와 조성을 추적한다. | [현재 재질의 기상 재생](../../../packages/rendering/src/features/material/environment.ts#L168)은 기온에 열 마스크 × 80을 더하고 융해·건조·감쇠를 계산한다. [재생 시험](../../../packages/rendering/tests/procedural-domain-state.test.ts#L65)은 일관성을 확인한다. 마스크와 열량의 물리적 환산 근거는 없다. |
| Matter → Atmosphere · ③④ | 증발한 실제 kg과 운반한 열량을 같은 구간의 대기 수지에 넣는다. 배수·넘침·강수는 각각 도착 영역이 다르다. | [표면 상태](../../../packages/rendering/src/features/material/runtime-state.ts#L237)는 유입과 총유출을 기록한다. 아래 실험에서 증발과 배수는 같은 결과를 냈다. `outflowKg` 전체를 수증기로 읽으면 배수도 공기로 간다. |
| Atmosphere → Cloud → Radiance · ③ | 새 수증기·온도로 응결과 구름 계수를 갱신하고 다음 유효 구간의 흡수량을 다시 계산한다. | 이번 구간의 흡수를 결정하기 위해 이번 흡수로 만든 구름을 즉시 요구하면 순환한다. 화면용 그림자 이력의 지연이 물리적 지연으로 섞이면 카메라별 열량이 달라질 수 있다. |

시간 지연을 허용한다면 직전 확정 상태에서 다음 구간의 교환을 계산하고 수지를 검사할 수 있다. 빠른 상변화나 강한 피드백에서는 지연만으로 발산·진동을 막지 못한다. 같은 구간에서 연립해를 구하거나 구간을 쪼갠 결과와 비교해야 한다. 반복 중에는 가상 교환을 외부에 게시하지 않고 수렴한 한 결과만 잔액에 반영해야 한다. 수렴 기준과 실패 시점은 해당 해법에서 정할 문제다.

<a id="ownership"></a>

## 5. 경계를 넘는 결합의 검증 조건

| 검증 질문 | 재사용 근거 | 반례와 02에서 비교할 선택 |
| --- | --- | --- |
| 여러 주기의 값을 어떻게 합칠까 | [Execution의 읽기 조건](../../../packages/engine/src/execution/link.ts#L71)과 [시계 검산](verification.ko.md#time) | 상태값은 마지막 값을 유지할 수 있다. 구간 사건은 직전 소비 시각을 제외하고 이번 시각까지 모두 처리해야 한다. 다른 시계의 `windowOf`는 ⑥이다. 동일 시계의 다른 빈도와 명시적으로 변환한 외부 누적값을 비교한다. |
| 새 사건이 없는 주기는 어떻게 구별할까 | 로컬 설계 `docs/features/environment-interaction/v2/contract.ko.md:120–150` | `before`에서 발행을 생략하면 더 오래된 목록을 다시 읽을 수 있다. 매번 빈 목록을 발행하는 방식과 처리 위치를 유지하는 방식은 느린 수신자가 놓친 구간까지 포함해 검증해야 한다. |
| 두 주체가 동시에 써도 되는가 | 로컬 설계 `docs/features/virtualized-multi-scale-matter/contract.ko.md:66–122,136–184`의 몫별 권한과 이동 중 수량, [표면 이동 함수](../../../packages/rendering/src/features/material/environment.ts#L225) | 원천에서 차감한 뒤 도착지가 거부하면 이전 판을 유지하거나 이동 중 몫을 명시해야 한다. 개별 함수가 양쪽 새 값을 반환해도 별도 저장소·지연된 장치까지 한 번에 확정되지는 않는다. |
| 캐시를 비우거나 월드를 나누면 무엇이 남는가 | [지형 타일 재사용](../../../packages/terrain-deformation/src/field.ts#L122), [월드 순수 전이와 저장 조건](../../../packages/engine/src/worlds/execution.ts#L37), [표면 복원 시험](../../../packages/rendering/tests/procedural-domain-state.test.ts#L135) | 관측 타일은 다시 만들 수 있다. 원본 재고·이력·미수신 전달·난수 진행·커서·세대는 저장하거나 재현할 수 있어야 한다. 분기 후 부모의 지연된 결과가 자식에 적용되지 않아야 한다. 장치 핸들만 저장해서는 재현할 수 없다. |
| 화면 밖에서는 무엇을 계속 계산할까 | [Copperbend의 토양·식생 갱신](../../../examples/rendering/copperbend/ecology.ts#L222)과 [표시용 양자화](../../../examples/rendering/copperbend/ecology.ts#L257) | 화면 밖에서도 다른 영역에 영향을 주는 유출·침강·열교환은 진행한다. 지연 계산은 중간 사건과 경계 교환까지 재구성할 수 있을 때만 성립한다. 저해상도 표시에서 원래 수분을 복원할 수 없다. |

기존 [표면 상태는 대기 중인 사건 ID의 중복을 검사](../../../packages/rendering/src/features/material/runtime-state.ts#L120)하며 [같은 tick의 재실행과 중간 저장·복원을 시험](../../../packages/rendering/tests/procedural-runtime-state.test.ts#L31)한다. [표면 이송 재시도](#probes)에서 구분하지 못한 것은 두 표면을 가로지른 개별 요청의 처리 여부다. 먼저 [여러 영역을 묶는 월드 순수 전이](analysis-algebra.ko.md#primitive)에 식별자와 처리 위치를 포함해 비교할 수 있다. ⑤에 해당하는 공통 기본 연산을 이 사례만으로 확정할 수 없다. 별도 Field 스케줄러를 추가해도 경계 권한과 물리량의 의미가 자동으로 정해지지 않는다.

<a id="extension"></a>

## 6. 장기 확장에 필요한 구별

| 후보 | 다시 쓸 수 있는 근거 | 독립 검증이 필요한 경계 |
| --- | --- | --- |
| Fluid | ① [수심 가중 평면 흐름 보정](../../../packages/rendering/src/features/water/flow.ts#L64) | ③④ 경계 유량, 수직 구조, 압력·점성·자유표면. XZ 깊이 평균만으로 특정 높이의 XYZ 유속을 알 수 없다. |
| Atmosphere | ② [날씨 입력과 구름 이동](../../../packages/rendering/src/features/cloud/host.ts#L8) | ③ 바람이 정해진 외력인지, 반작용을 받는 공기인지 구분한다. 후자는 수증기·열·운동량 수지가 필요하다. |
| Terrain | ① [물과 침전물의 경계 유출과 유량 제한](../../../packages/rendering/src/features/terrain/erosion.ts#L174) | ④ 높이차를 kg으로 바꿀 때 면적·밀도·공극률과 원천 층을 확인한다. 표시 변형과 실제 침식을 중복 적용하지 않는다. |
| Thermal | ② [기상과 젖음의 재생](../../../packages/rendering/src/features/material/environment.ts#L134) | ③④ 온도와 에너지를 구분하고 열용량·열전도·상변화 모델로 검산한다. 마스크만으로 열원 역산은 ⑥이다. |
| Acoustic | ① [오디오 버스와 출력 계획](../../../packages/engine/src/audio/graph.ts#L15)은 청취 결과를 연결하는 후보 | ③④ 압력의 부호·위상, 대역·지연, 경계 반사와 감쇠를 보존할 전파 해법이 필요하다. 세기가 같은 두 음파는 위상에 따라 강화되거나 상쇄되므로 세기 평균만으로 합성할 수 없다. |
| Vegetation | ② [토양·종자·일조를 읽는 식생 사례](../../../examples/rendering/copperbend/ecology.ts#L234) | ③④ 군락 피복과 개체 생장 이력의 구분, 뿌리의 물 흡수와 증산의 수신자. 개별 손상·채취를 판정하면 식별 가능한 개체를 남겨야 한다. |

따라서 Entity는 추적할 개체, Collection은 특정 판의 구성원과 집계, Field는 위치·방향·시간 등에 대한 질의로 함께 쓰기 적합하다. 한 나무가 세 관점에 모두 등장해도 증산량의 원천은 하나다. 격자만 남길지 개체 이력을 보존할지는 이후 요청 가능한 질의가 결정한다.

<a id="probes"></a>

## 7. 결합 경계의 추가 검산

저장소 루트에서 아래 명령을 실행했다. [패키지의 공개 경로](../../../packages/rendering/package.json#L7)를 사용한다. 구름은 호스트 입력 함수에 즉시 제출되는 단일 월드의 시험 문맥을 제공했다. 기기의 그림자 픽셀이나 전체 렌더링 결과까지 측정한 실험은 아니다.

```sh
node --import tsx --input-type=module <<'JS'
import * as features from '@everlight/rendering/features'
import * as material from '@everlight/rendering/material'
const grid = {columns:3, rows:3, spacing:1, origin:[0,0]}
const state = m => material.createSurfaceState(
  features.createRaster(grid, Float32Array.of(0,0,0,0,m,0,0,0,0)))
const a = state(1), b = state(0), request = {fromCell:4,toCell:4,kg:0.25,capacity:1}
const x = material.transferSurfaceMass(a,b,request)
const y = material.transferSurfaceMass(x.from,x.to,request)
console.log(x.to.massKg, y.to.massKg, y.from.massKg + y.to.massKg)
const cfg = {tick:1, dt:1, capacity:1, diffusion:0}
for (const kind of ['drainage','evaporation']) {
  const u = material.advanceSurfaceState(a,{...cfg,[kind]:0.25})
  console.log(kind, u.massKg, u.outflowKg)
}
const wet = material.advanceSurfaceState(a,cfg)
console.log(a.tick, b.tick, wet.tick, material.advanceMaterialSediment(a,b,wet,
  {dt:1, erosionRate:1, depositionRate:1, carryingRatio:1, diffusion:0}).suspended.massKg)
function run(times,explicit) {
  let saved
  const drift = features.cloudHost().inputs['cloud.drift']
  return times.map(time => drift({time, input:()=>[time,0,0],
    optionalInput:k=>explicit && k==='weather.drift' ? [time*time/2,0] : undefined,
    state:(_,init)=>saved??=init(), afterSubmit:fn=>fn()})).at(-1)[0]
}
for (const ts of [[0,1,2],[0,0.5,1,1.5,2]]) console.log(run(ts,false), run(ts,true))
for (const x of [0,1]) console.log(features.inspectCloudShadow({
  place:[500,0,0], capturedXZ:[x,0], towardSun:[0,1,0], bottomM:100, topM:200, rangeM:1000}))
JS
```

| 항목 | 실행 결과 | 확인 범위 |
| --- | --- | --- |
| 같은 요청을 다음 상태에 재적용 | 수신 0.25 → 0.5 kg, 합계 1 kg | 호출에는 전달 ID가 없다. 두 독립 요청인지 한 요청의 재시도인지 호출자가 구분해야 한다. |
| 배수와 증발을 따로 적용 | 두 번 모두 잔량 0.75 kg, 유출 0.25 kg | 반환된 총유출에서 원인을 역산할 수 없다. |
| 정지층·부유층·물의 tick을 0·0·1로 전달 | 부유층 0.6321205496788025 kg | [입력 검증](../../../packages/rendering/src/features/material/environment.ts#L282)은 정지층·부유층의 tick을 비교한다. 물을 어느 시점의 강제 입력으로 볼지는 호출자가 정한다. |
| 바람 `vₓ(t)=t`, 0~2 s, 간격 1 s와 0.5 s | 호스트 누적 3 m와 2.5 m, 확정 변위 입력은 모두 2 m | 이 입력의 해석 적분은 `t²/2`다. 현재 바람을 각 구간 전체에 적용한 결과와 일치한다. |
| 태양이 수직, 1,000 m 타일에서 x=500 m | 캡처 x=0이면 표본 x=−500과 반복 참, x=1이면 x=500과 반복 거짓 | [검사 함수](../../../packages/rendering/src/features/cloud/inspect.ts#L16)의 반개구간 판정이다. 실제 텍스처의 값 차이는 검증하지 않았다. |

다음 기존 시험도 함께 실행해 **35개 통과, 실패·건너뜀 0개**를 확인했다. 첫 파일은 미추적 로컬 구현의 시험이므로 해당 자료가 없는 체크아웃에서는 나머지 세 파일의 결과를 별도로 기록해야 한다.

```sh
node --import tsx --test tests/physics-program-domains.test.ts \
  packages/rendering/tests/cloud.test.ts \
  packages/rendering/tests/procedural-domain-state.test.ts \
  packages/rendering/tests/procedural-runtime-state.test.ts
```

이 시험으로 확인한 범위는 각 경계의 기존 동작이다. 여섯 도메인을 연결한 물리 모드, 장치 간 원자적 확정, 실제 구름과 그림자 픽셀의 동시성, 에너지 수지가 닫힌 대기 순환은 이 명령에 포함되지 않는다.
