# 01 Ultra · 변형된 표면과 뷰별 표시 이력

[제안서 v2의 표시 조건](proposal-v2.ko.md#L322) · [재현 코드](rendering.probe.mts) · [공통 표면](references.ko.md#scene) · [표시 이력](references.ko.md#history)

**현재 장면은 여러 뷰가 같은 메시를 읽기에 적합하다. 각 뷰가 마지막으로 수락한 자세를 복원하려면 이력을 따로 보관해야 한다.** 한 프레임을 건너뛴 뷰에서 카메라 이력은 유효했지만 인스턴스의 이전 위치는 다른 뷰가 본 값이었다. 골격을 추가하기 전에도 드러나는 문제다.

## 같은 월드를 세 뷰로 읽은 결과

[실험](rendering.probe.mts#L72)은 위치가 X축으로 움직이는 한 변 1 m 상자, 고정 카메라, 불투명 표준 재질, 태양광과 2단 그림자를 쓴다. 세 뷰가 월드 버전 10에서 X = 0 m를 수락했다. 11에서 0.25 m, 12에서 0.5 m로 옮겼다. A에서 월드를 갱신한 뒤 각 뷰를 독립적으로 제출했다. 버전 번호는 실험의 표본 키이며 렌더러가 세는 프레임 번호와 구분한다.

| 뷰 | 버전 11 처리 | 12의 현재 / 이전 X 실측(m) | 12의 `historyValid` | v2가 요구하는 이전 X(m) |
| --- | --- | --- | --- | --- |
| A | 수락 | 0.5 / 0.25 | 참 | 0.25 |
| B | 장치가 수락하기 직전 `submit()` 예외 주입 | 0.5 / 0.25 | 거짓 | 0 |
| C | 제출 생략 | 0.5 / 0.25 | 참 | 0 |

- [공유 범위](../../../packages/rendering/src/host/scene.ts#L43)에서 장면 표는 월드가 소유한다. [동기화](../../../packages/rendering/src/scene/pack.ts#L612)는 뷰별로 본 버전을 기록하지만 [이전 변환](../../../packages/rendering/src/scene/pack.ts#L341)은 인스턴스 슬롯에 한 벌만 쓴다. C의 경우 이전 카메라가 있어도 그 카메라에 보였던 물체 위치가 없다.
- [수락 경계](../../../packages/rendering/src/host/view.ts#L805)에서 제출이 성공해야 뷰의 일정과 카메라를 채택한다. `scene.upload`에서 등록한 [afterSubmit](../../../packages/rendering/src/host/types.ts#L29) 알림은 버전 11에 A만 호출됐다. B는 [독립 렌더 실패 처리](../../../packages/rendering/src/host/view.ts#L504)에서 카메라가 지워졌다. 이전 표본을 보존하려면 당시 투영 정보도 함께 보존해야 한다. [그룹 재시도 시험](../../../packages/rendering/tests/group.test.ts#L264)은 같은 요청에서 수락한 형제를 다시 제출하지 않는 경우다. 독립 뷰가 바로 다음 버전으로 넘어간 이번 입력과 구분한다.
- [형상 교체 대조군](rendering.probe.mts#L169)은 버전 13에 A에서 같은 ID와 위상의 상자를 2 m로 키웠다. 위치는 0.5 / 0.5 m이고 경계 반지름은 약 0.86613 → 1.73217 m였다. 카메라 이력은 참이고 이어서 같은 버전에 명시적 컷을 주면 거짓이다. 여기서는 정점 대응이 유지된다. v2의 13번 **바인딩 교체로 대응이 사라지는 경우**는 아직 표현할 수 없다.

## 선언과 실행이 만나는 곳

| 현행 경로와 근거 | 캐릭터와 절차적 형상에 공통으로 필요한 연결 |
| --- | --- |
| [Mesh와 Instance](../../../packages/rendering/src/scene/types.ts#L8) → [sceneData의 월드 버퍼](../../../packages/rendering/src/scene/layout.ts#L51). 정점은 위치·색·법선·접선·UV, 인스턴스는 메시·재질과 배치를 갖는다. LOD 색인은 같은 정점 집합을 참조한다. | 정점별 관절·가중치, 모프, 이전 변형의 대응이 없다. 원본 점에서 UV 이음새의 여러 표시 정점으로 이어지는 대응과 바인딩 버전을 보존한다. 같은 메시를 쓰는 두 인물의 자세는 인스턴스별로 선택해야 한다. |
| [syncMeshes](../../../packages/rendering/src/scene/pack.ts#L239)는 같은 객체를 건너뛰고 교체된 메시를 다시 등록한다. [배치](../../../packages/rendering/src/scene/pack.ts#L414)는 재질 프로그램과 메시 행으로 묶고 LOD별 멤버·그리기 인수·그림자 인수를 만든다. | CPU로 변형한 메시를 교체하면 현재 모양과 경계를 전달할 수 있다. 매번 전체 메시를 교체할 때의 비용과 배치 분할을 비교할 기준이다. 정적 색인·UV와 자주 바뀌는 위치·방향·경계를 분리할 수 있는지 검토한다. |
| [깊이와 본체](../../../packages/rendering/src/features/geometry/draw.ts#L10)는 `geometry_place`를 공유한다. 현재와 이전 배치 모두에 현재 정점 `p`를 넣고 [material.offset](../../../packages/rendering/src/features/material/contract.ts#L192)을 현재 시각과 `time - delta`에서 평가한다. | 이 슬롯의 [입력](../../../packages/rendering/src/features/material/contract.ts#L77)은 카메라 상대 위치·법선·UV·색·인스턴스다. 같은 자리에 속성이 같은 두 점도 가중치가 다를 수 있다. 관절 회전에 따른 법선·접선과 모프만 달라진 이전 위치도 필요하다. 시간만 되감아 이전 입력을 유추할 수 없다. |
| [그림자](../../../packages/rendering/src/features/shadow/casters.ts#L9)는 태양과 지역광에 별도 `shadow_place`를 쓴다. 지도 기준점으로 변환하며 본체의 `geometry_limit` 없이 재질 변위를 더한다. [태양광 갱신](../../../packages/rendering/src/features/shadow/sun.ts#L47)은 변위 모듈의 존재와 변경 구를 본다. | 변위 상한을 넘으면 두 식의 위치가 갈릴 수 있다. 공통 변형 표본을 먼저 얻고 카메라·광원 투영만 분리한다. 정지한 뿌리에서 팔이나 줄기만 휘어도 [변경 구 입력](../../../packages/rendering/src/features/shadow/host.ts#L174)에 전후 경계를 전달하고, 분할 갱신 동안 표본을 고정한다. |
| [본체 출력](../../../packages/rendering/src/features/geometry/draw.ts#L169)은 안정 투영한 현재 UV에서 이전 UV를 뺀다. [모션과 반응도](../../../packages/rendering/src/features/frame/resources.ts#L28)는 각각 `gbuffer.motion`과 `gbuffer.material.a`에 있다. | 정점 대응의 유효성을 전달해 첫 표시·컷·탐색·대응 소실 때 모션 0과 반응도 1을 함께 쓴다. 움직임이 없는 정상 표면과 구별한다. |

버전 10의 [깊이·본체·첫 그림자 명령](rendering.probe.mts#L108)은 같은 정점 및 색인 버퍼를 바인딩했다. 버전 11의 A는 `scene.*` 버퍼 중 인스턴스 192 B만 썼다. 버전 13은 정점 768 B, 색인 144 B, 메시 48 B, 인스턴스 192 B를 썼다. 이는 상자 한 개에서 기록한 논리 쓰기량이다. 실제 전송량과 GPU 비용은 별도 측정 대상이다.

## 두 구현을 선택할 때

[geometry](../../../packages/rendering/src/features/geometry/index.ts#L188)의 가시성·LOD 처리는 두 기록 장치에서 각각 `compute`와 `host`를 선택했다. 둘 다 위 결과가 같았다. [선택기](../../../packages/rendering/src/compile/select.ts#L70)는 요구 기능을 지원하는 첫 구현을 고른다. 이후 [한도 검사](../../../packages/rendering/src/compile/validate.ts#L641)에서 실패해도 다음 구현으로 자동 전환되지 않았다. [별도 합성 입력](rendering.probe.mts#L62)에서 한도 하나만 1로 낮춰 확인했다.

| 가정한 장치 | 최초 거절 | 실제 백엔드의 고려 사항 |
| --- | --- | --- |
| compute 가능 | `geometry.lod`가 저장 버퍼 3개를 요구해 `render.limit` | [WebGPU](../../../packages/rendering/src/device/webgpu/capabilities.ts#L107)의 단계별 저장 버퍼 수와 바인딩당 크기, 전체 버퍼 크기를 확인한다. |
| compute 불가 | `geometry.marks`가 텍스처 2개를 요구해 `render.limit` | [WebGL 2](../../../packages/rendering/src/device/webgl2/context.ts#L157)는 읽기 전용 버퍼도 텍스처 단위를 쓴다. [버퍼 구현](../../../packages/rendering/src/device/webgl2/buffers.ts#L65)은 용도에 따라 정점 버퍼와 RGBA32UI 표를 함께 만들 수 있다. |

**02 Max에서 확정할 사항**은 다음 세 가지다.

1. 모델링과 외부 스킨이 공유할 최종 표면의 공간·방향·경계·정점 대응, 그리고 각 패스가 읽을 현재 표본과 뷰별 이전 표본을 선언한다. 소켓만 읽는 요청에서는 표면 계산을 생략할 수 있어야 한다.
2. 뷰·실행·인스턴스 세대와 골격·바인딩·정점 대응 버전을 키로 수락본을 관리한다. 공유할 불변 입력, 제출 후보, 수락본, 장치 사용 중인 버퍼의 수명과 한도를 구분한다. 수락 알림은 장치 완료를 보장하지 않는다. B의 거절과 C의 생략, 그룹 재시도를 별도 시험으로 둔다.
3. 정점 단계·사전 계산·CPU 업로드 후보별로 이전 표면까지 포함한 자원 수와 크기를 비교한다. 한계를 넘으면 같은 결과를 내는 대체 계획을 준비하거나 원인을 반환한다. 선택된 경로와 실제 사용량을 각각 검증한다.

## 재현 범위

저장소 루트에서 아래 명령을 실행했다. [기록 장치](../../../packages/rendering/src/device/recording.ts#L111) 두 설정의 단언이 통과했고 기존 시험은 39건 통과, 실패·건너뜀 0건이었다. 표의 현재값을 고정한 분석용 검사다. 바이트를 해석할 때 내부 `elementLayout`을 사용했다. 실기 셰이더, 모션 픽셀, 그림자 윤곽, GPU 시간과 v2의 동적 스키닝은 검증하지 않았다.

```sh
node --import tsx docs/features/character-animation/rendering.probe.mts
node --import tsx --test packages/rendering/tests/scene-pack.test.ts packages/rendering/tests/shadow-host.test.ts packages/rendering/tests/group.test.ts
```
