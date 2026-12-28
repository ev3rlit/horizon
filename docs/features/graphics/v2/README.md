# Everlight Engine

# **Declarative by Design.**

# **Composable by Nature.**

# **Data-Driven by Definition.**

# **Data-Oriented by Execution.**

# **AI-Native by Architecture.**

**An engine that turns imagination into game worlds.**

**Everlight — Built for AI to Create Without Limits.**

## Engine Philosophy

> We are rethinking how we express games.
>
> **Learning a few simple concepts should let us create countless worlds.**
>
> We measure the engine’s progress by the variety of worlds we can express through new combinations of those same concepts.
>
> Every feature must be expressible as a declaration.
>
> Every declaration must be composable.
>
> Every composition must be usable as a feature in its own right.
>
> Every feature must be reusable as a library.
>
> Every library must expand what the engine can express.
>
> When a feature resists declarative expression, we stay with the problem. We revisit what the feature means and discover the concepts and composition rules we need to express it.
>
> Developers and AI should be free to focus on imagination and creativity without getting lost in implementation details.
>
> Every game we build should improve the engine. As the engine evolves, we should be able to express more complex and beautiful worlds at lower cost.

## Core Paradigms

**Functional Composition + Declarative Programming + Data-Driven Design + Data-Oriented Design + ECS + Reactive Programming + Event-Driven Architecture + Effect System + Relational Modeling + Graph-Based Execution + Rule-Based Programming + Constraint-Based Programming + Schema-Driven Development + Compiler Optimization + AI-Native Architecture**

Declarative programming and functional composition guide every design decision. We draw on other paradigms as needed.

**Object-oriented programming is optional. Composition is essential.**

## Graphics v2 · 공용 렌더링 실행 03 Ultra

[구현 결과](execution-implementation.ko.md) · [남은 작업과 데모 피드백](execution-implementation.ko.md#handoff) · [80개 조건 기록](verification/03-native/matrix.json) · [02 통합 설계](execution-contract.ko.md) · [실기 인수 기준](execution-acceptance.ko.md)

공용 실행과 갤러리를 연결한 뒤 D01과 D20을 메인 병합 시점과 대조했다. FHD와 4K 원본 해상도에서 [8개 조건의 프레임당 평균 처리 시간](execution-implementation.ko.md#paired)이 17.9~25.5% 줄었다. [D01 WebGPU 색차 35곳](execution-implementation.ko.md#pixels)과 WebGL 2 GPU 시간 유효성은 미해결이다. 04 Persistent의 반복 평가와 추가 최적화는 별도 단계다.

[원 제안](execution-proposal.ko.md) · [01 전체 분석](execution-analysis.ko.md) · [원본 격자 기록 장치 시험](execution-analysis-native.ko.md) · [기존 GPU 표본 재계산](execution-analysis-evidence.ko.md) · [장면별 반례](execution-validation.ko.md)

<a id="rally-design"></a>
## Graphics v2 × Procedural Modeling v4 · 03 Ultra

[통합 구현 기록과 실기 화면](progress.ko.md) · [실행과 재검사](progress.ko.md#실행과-재검사) · [Rally 07 뷰어](../../../../examples/procedural-modeling/rally/viewer.ts)

기본형과 편집형에서 제어망, 반사각, 윤곽, 부품 접촉, 선택과 GLB를 검사한다. 실제 차체와 조명 변경은 네 조합으로 분리해 비교한다. 사진 적합 판정에는 별도의 보정 사진과 독립 검수가 필요하다.

## 02 Max 통합 설계

Rally 07의 앞 펜더를 넓히고 도장과 조명을 바꿔도 같은 부품을 다시 선택하고, 화면에서 본 조립을 정적 파일로 전달할 수 있어야 한다. **형상과 마감을 따로 편집하고 같은 촬영표에서 함께 검증한다.**

<details>
<summary>Rally 07 공동 설계에 한정된 기존 P0~P4 구현 요청</summary>

> **03 Ultra 통합 구현 요청**
>
> [공통 계약](contract.ko.md), [Graphics v2 설계](architecture.ko.md), [Procedural Modeling v4 설계](../../procedural-modeling/architecture-v4.ko.md)와 [통합 인수 기준](acceptance.ko.md)에 따라 두 피처의 P0~P4를 한 번에 구현해주세요. 기존 엔진의 공개 경로를 우선 사용하고 변경 전 입력을 보존해주세요. 단계마다 구현·시험·커밋 후 다음 단계로 이어가세요. Rally 07에서 형상과 광학 변경을 분리해 비교하고 두 API의 통합 결과와 미완료 항목을 남겨주세요. 장치 단독 사용과 중단 조건을 지키고, 확보하지 못한 실사 자료에 의존하는 판정은 보류한 채 독립 작업을 계속해주세요.

</details>

| 확인할 결정 | 구현자가 먼저 볼 근거 |
| --- | --- |
| 배치별 소유자, 마감, 좌표, 광학 판과 화면 수명 | [한 메시를 다른 마감으로 쓰고 표시한 부품을 원본에서 찾는 검사](verification/contract.test.mjs) |
| 환경 입력과 조명, 코트·유리, 미세 결, 촬영과 표시 | [기존 렌더링 문서의 교체와 충돌 검사](verification/composition.probe.mts) |
| 외판 곡률, 조립 단면, 편집과 선택 | [차폭을 고정하고 비교한 앞 8구간·뒤 4구간의 근거](../../procedural-modeling/verification/v4/fit.ko.md) |
| 도면·사진·장치 비용의 독립 판정 | [P0~P4와 04·05의 완료 및 중단 조건](acceptance.ko.md) |

02에서 기존 API와 수치 대안을 확인했다. 03의 통과·미달과 남은 실기 범위는 [구현 기록](progress.ko.md)을 기준으로 본다. 03의 기능 검증 뒤 04 Persistent에서 공동 한도로 측정·개선하고 05 Ultra에서 교차 검증한다.

## 01 Ultra · 분석과 제안

[기술 제안서](proposal.ko.md)에서 시작한다. [현행 경로와 반례](analysis.ko.md)는 Rally 07의 반사, 렌즈, 그림자와 출력에 영향을 준 코드와 시험을 설명한다.

| 기술 주제 | 첫 비교 |
| --- | --- |
| [환경과 조명](environment-lighting.ko.md) | 같은 도장과 카메라에서 광원과 주변 반사를 교체한다. |
| [물리 기반 소재](materials.ko.md) | 도장·유리·고무·가죽·금속을 시편과 차체에서 대조한다. |
| [미세 표면](micro-surface.ko.md) | 같은 부품을 따라가며 입자와 제조 흔적이 움직이는지 관찰한다. |
| [사진적 출력](photographic-output.ko.md) | 노출·색상·톤매핑과 시간축 복원을 따로 비교한다. |

[자동차 공동 검증안](verification/rally-07.ko.md)에 [Procedural Modeling v4 제안](../../procedural-modeling/proposal-v4.ko.md)과 공유하는 기존 화면과 재현 명령이 있다. [이전 Graphics v1의 측정과 남은 항목](../v1/recovery.ko.md)은 기존 장부에 보존한다.
