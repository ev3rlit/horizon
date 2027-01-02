# **Virtualized Radiance**
> **2027-01-01 결정**　빛의 내부 기준은 Virtualized Field의 방향별 대역 복사휘도 W/(m²·sr)다. 표현 방식은 선택할 수 있다. [통합 기준과 추가 검토](#field-review) · [제공된 원문 보존본](original.ko.md)
### **대규모 실시간 광원 가상화 및 포토리얼리스틱 도시 야경 렌더링 시스템 제안서**

| 항목    | 내용                                                |
| ----- | ------------------------------------------------- |
| 프로젝트  | Everlight                                         |
| 시스템   | Virtualized Radiance                              |
| 기술 데모 | SEOUL — AFTER DARK                                |
| 핵심 목표 | 대규모 광원 처리 및 실시간 포토리얼리즘                            |
| 설계 철학 | Declarative, Composable, Field-based, Virtualized |
| 실행 환경 | WebGPU 기반 실시간 렌더링                                 |
| 기술 제약 | 특정 광원 표현 및 광선 추적 알고리즘에 종속되지 않음                    |

## **1. 제안 배경**

현대 도시의 야경은 수많은 독립적인 광원과 빛의 상호작용으로 구성된다.

건물의 창문, 실내 조명, 가로등, 자동차 헤드라이트, 신호등, 전광판, 항공 장애등뿐 아니라 건물 표면에서 반사되는 빛, 대기 중에서 산란되는 빛, 젖은 도로에 반사되는 빛이 복합적으로 존재한다.

기존의 광원 중심 렌더링 접근 방식에서는 이러한 광원의 증가가 연산 비용의 증가로 이어지기 쉽다.

그러나 관측자가 실제로 인지하는 것은 개별 광원 자체가 아니라, 광원들이 공간에 만들어낸 종합적인 시각적 결과다.

원거리 도시를 바라볼 때 수백만 개의 광원에 대한 개별적인 광선 경로를 정밀하게 계산할 필요는 없다. 적절한 조건에서는 광량, 색상, 방향성, 밀도, 가시성 등의 정보를 집계하여 시각적으로 유사한 결과를 얻을 수 있다.

본 제안서는 이러한 관점에서 빛의 물리적 의미와 계산 및 표현 방식을 분리하는 **Virtualized Radiance** 시스템을 제안한다.

## **2. 비전**

> 수많은 빛이 존재하는 세계를 구축하되, 모든 빛을 개별적으로 계산해야 한다는 제약에서 벗어난다.

Virtualized Radiance는 광원 개수 자체보다 관측 결과에 필요한 정보량과 허용 오차를 중심으로 렌더링 비용을 관리하는 것을 목표로 한다.

기존 광원 중심 접근

개별 광원 중심의 계산

Virtualized Radiance

공간적 집계 및 결과 재사용

광원의 수와 실제 렌더링 연산량을 가능한 한 분리한다.

이 시스템은 야경에만 국한되지 않는다. 대규모 실내 공간, 미래 도시, 우주 정거장, 발광 식생, 마법 효과, 대규모 전투 등 수많은 빛이 존재하는 모든 환경을 지원하는 범용 기술로 개발한다.

## **3. 시스템 헌법**

Virtualized Radiance의 구현은 다음 원칙을 준수한다.

| 원칙                          | 정의                                |
| --------------------------- | --------------------------------- |
| Semantic First              | 빛의 의미와 물리적 특성을 먼저 정의한다.           |
| Representation Independence | 빛은 특정 데이터 표현에 종속되지 않는다.           |
| Algorithm Independence      | 특정 렌더링 알고리즘을 강제하지 않는다.            |
| Composability               | 빛의 발생과 전달은 특성과 연산의 합성으로 구성한다.     |
| Spatial Adaptivity          | 공간적 중요도에 따라 표현의 정밀도를 결정한다.        |
| Temporal Adaptivity         | 변화의 속도에 따라 갱신 주기를 결정한다.           |
| Observability               | 모든 조명 계산과 캐싱 상태를 관측할 수 있어야 한다.    |
| Progressive Refinement      | 제한된 결과에서 시작하여 점진적으로 정밀도를 높인다.     |
| Energy Consistency          | 표현이 변경되더라도 광량과 에너지 전달의 일관성을 유지한다. |
| World Consistency           | 관측 위치가 변경되어도 동일한 세계의 빛을 표현한다.     |
| Budget Awareness            | 연산량, 메모리, 시간 예산에 따라 실행 계획을 조정한다.  |

레이트레이싱을 사용하지 않는 것을 목표로 하지 않는다. 레이트레이싱이 필요한 곳과 필요하지 않은 곳을 구분할 수 있는 시스템을 목표로 한다.

## **4. 빛의 본질적 구성**

빛을 Point Light, Spot Light, Directional Light와 같은 고정된 광원 유형으로만 정의하지 않는다.

광원은 여러 물리적·공간적·시간적 특성의 합성 결과물로 정의한다.

Emission

빛의 발생

Spectrum

색상과 파장

Intensity

광량

Distribution

배광 분포

Visibility

가시성과 차폐

Transport

빛의 전달

Reflection

반사

Transmission

투과

Absorption

흡수

Scattering

산란

Temporal

시간적 변화

Spatial

공간적 특성

**Composed Radiance**

특성 및 연산의 합성으로 구성된 빛

가로등은 특정 배광 분포와 광량, 색온도, 공간적 위치를 합성한 결과다.

자동차 헤드라이트는 여기에 이동, 방향 변화, 시간적 활성 조건이 추가된 결과다.

건물의 창문은 발광 표면과 실내 활동 상태, 투과 특성이 합성된 결과다.

이러한 정의는 광원의 유형을 지속적으로 추가하는 방식보다 새로운 조명 표현을 유연하게 구성할 수 있도록 한다.

## **5. 전체 시스템 아키텍처**

**Declarative World / IR**

광원 · 머티리얼 · 지오메트리 · 환경 · 시뮬레이션

**Semantic Radiance**

발광 · 전달 · 가시성 · 반사 · 산란

**Radiance Field Composition**

공간 및 방향에 따른 빛의 합성

#### **Virtualized Representation**

Analytic

Surface

Probe

Voxel

Statistical

Directional

Impostor

Volume

Hybrid

**Radiance Execution Planner**

Lazy Evaluation · Importance · Error · Budget

**Transport Solver**

빛의 전달 계산

**Radiance Cache**

계산 결과 재사용

**Multi-rate Execution**

선택적 갱신 · 비동기 실행 · 점진적 정밀화

**Render Graph**

Direct · GI · Shadow · Reflection · Atmosphere · HDR

기존 Everlight의 IR, Operation, Field, Collection, Virtualized Geometry, Multi-rate Execution, Render Graph와의 통합을 전제로 한다.

새로운 조명 전용 생태계를 독립적으로 구축하기보다 기존 엔진의 범용 기능을 최대한 재사용한다.

## **6. Virtualized Radiance Representation**

동일한 빛을 여러 형태로 표현할 수 있어야 한다.

| Representation       | 주요 역할             |
| -------------------- | ----------------- |
| Analytic Radiance    | 정밀한 직접광 계산        |
| Surface Radiance     | 표면에 존재하는 발광 및 반사광 |
| Probe Radiance       | 공간 내 방향성 간접광      |
| Voxel Radiance       | 대규모 공간의 빛 분포      |
| Directional Radiance | 방향에 따른 빛의 분포      |
| Statistical Radiance | 광원의 집계 및 통계적 표현   |
| Volumetric Radiance  | 대기 및 매질 내부의 빛     |
| Texture Radiance     | 텍스처 기반 조명 결과 저장   |
| Impostor Radiance    | 복잡한 원거리 발광 구조 대체  |
| Hybrid Radiance      | 복수 표현의 선택적 합성     |

### **6.1 관측에 따른 표현 전환**

도시의 동일한 빛을 관측 조건에 따라 서로 다른 해상도와 표현으로 계산한다.

표현 선택은 단순한 거리 기반 LOD로 제한하지 않는다.

화면 점유율, 광원의 밝기, 주변 환경에 미치는 영향, 움직임, 반사 기여도, 예상 오차를 함께 고려한다.

멀리 있는 강력한 탐조등은 정밀한 표현이 필요할 수 있으며, 가까이 있는 미세한 발광 입자는 통계적 표현만으로 충분할 수 있다.

## **7. 대규모 광원 처리 기술**

### **7.1 Hierarchical Light Management**

도시 전체의 광원을 평면적인 배열로 관리하지 않고 공간적 계층으로 관리한다.

도시 → 구역 → 블록 → 건물 → 표면 단위로 광원 정보를 계층화한다.

각 계층은 광원의 개수뿐 아니라 다음 정보를 집계할 수 있어야 한다.

- 총 발광 에너지와 공간적 분포
- 방향별 광량
- 색상 및 색온도 분포
- 광원의 영향 범위
- 시간적 변화량
- 가시성과 차폐 정보
- 집계 과정에서 발생하는 근사 오차

이를 통해 전체 광원 목록을 매 프레임 순회하지 않고 필요한 공간의 광원 정보에 접근할 수 있도록 한다.

### **7.2 Clustered / Tiled Lighting**

화면 또는 카메라 공간을 클러스터로 분할하고 각 영역에 영향을 주는 광원만 선택한다.

GPU 기반 Light Culling과 결합하여 광원 목록 생성 및 평가를 병렬화한다.

### **7.3 Importance Sampling**

광원의 개수가 많더라도 최종 결과에 큰 영향을 미치는 광원을 우선적으로 선택한다.

ReSTIR DI, Hierarchical Light Sampling, Reservoir Sampling 등을 후보 기술로 검토한다.

### **7.4 Emissive Surface Aggregation**

모든 발광 표면을 독립적인 동적 광원으로 등록하는 구조를 지양한다.

건물 창문, 간판, LED 패널과 같은 표면의 발광 정보를 공간적으로 집계하여 간접광 계산에 활용한다.

단, 집계 과정에서 가까운 표면에 발생하는 국소적인 조명 효과가 손실되지 않도록 정밀한 표현과 병행할 수 있어야 한다.

### **7.5 Virtualized Shadows**

모든 광원에 고해상도 그림자 맵을 할당하지 않는다.

광원의 중요도, 화면 기여도, 가시성 변화에 따라 그림자 표현을 선택한다.

Virtual Shadow Maps, Cached Shadow Maps, SDF Visibility, Contact Shadows, Statistical Occlusion 등을 검토한다.

## **8. Radiance Field System**

공간에 존재하는 빛을 질의하고 합성할 수 있는 필드로 정의한다.

빛의 복사휘도는 개념적으로 다음과 같이 표현할 수 있다.

\\[ L(\mathbf{x},\boldsymbol{\omega},\lambda,t) \\]

| 변수                        | 의미     |
| ------------------------- | ------ |
| \\(\mathbf{x}\\)          | 공간적 위치 |
| \\(\boldsymbol{\omega}\\) | 빛의 방향  |
| \\(\lambda\\)             | 파장     |
| \\(t\\)                   | 시간     |

실제 구현에서는 모든 파장과 방향을 그대로 저장할 필요가 없다. RGB, Spherical Harmonics, 방향성 텍스처 등 적절한 근사 표현을 선택할 수 있다.

[Dark Sky Lighting Standards - Dark Sky Compliant LED Lights](https://images.openai.com/static-rsc-4/3-WNL4xJ3RUdxAeYOZQsT2Hmd3gbvnqPc0ImLQA4pSaj-q7hJdCJWUFVGPKmXXlFoI4QaxexEc8LZ31q9tv3JiWFMWpnvDScNnJ5iLrowZamQpAp8EIiYlyqATbVdp5puGjZp6E232ESFG39JDPYFXlLwMK0v4VY79-C-bp3D3U?purpose=inline)

**Spatial Radiance**

공간별 빛의 세기

[PPT - Pre-computed Radiance Transfer PowerPoint Presentation, free download - ID:4051364](https://images.openai.com/static-rsc-4/yVWfVAO3umTDelrqC0CRp6lh1f6JHoXv-uYp_KPUTPoQgkbvPf3_LyDKnegUZtiDo0hEzSCb2357t0-FA5jv9E2xV3cq1PVQz511j6kHRHPH0_PclN3rlsvYEPKF51fBTA8ULm3FO8Bz4pnIeWkWB5wv5943XKFx_qz-1cpFGNM?purpose=inline)

**Directional Radiance**

방향별 빛의 분포

[Interactive Indirect Illumination Using Voxel Cone Tracing | NVIDIA Real-Time Graphics Research](https://images.openai.com/static-rsc-4/0Azxs_58ZJdyuEJ2wws83J21XAsTRRojBoQE5G7YBa3h84UCS4-ikLyefCyGNxZ5Cic7lxqtinW65N_TSHIDMn1B19e_9BOPZCOPSWDuCCUwZAiTH-lj_D_6ryktBjJDsyMamlv72sFGjb404LHx5FgujOni3jYQNVFqRZICp7I?purpose=inline)

**Volumetric Radiance**

공간 내부의 빛 전달

[London night view as seen from an airplane](https://images.openai.com/static-rsc-4/I8XU78k5QDfFhmwzGgu5fthwoKH8-CgTq4q1TAbZew7KdZEqBo7Fmjk_7VUH9uUOaqA9HjXWcax2JXldV8fwzp8aV4rJhuoEwfhM6VKQDlfn0Rm9IMc3HnVkw-R1RN3q9gkq3M0jghq9hpPcL4D7u55fN3CvFMFG6q8Cd7ZYYGu2dYajmnk04hsBpAgPto7s?purpose=inline)

**Statistical Radiance**

광량과 밀도의 집계

### **8.1 Field Composition**

도시의 조명은 여러 필드의 상호작용으로 구성할 수 있다.

```plaintext
Urban Radiance
  ├─ Emission Field
  ├─ Visibility Field
  ├─ Material Field
  ├─ Reflection Field
  ├─ Transmission Field
  ├─ Atmospheric Field
  └─ Temporal Activity Field
```

각 필드는 독립적으로 생성, 합성, 질의, 캐싱할 수 있어야 한다.

단순한 필드의 덧셈만으로 모든 빛의 전달을 해결할 수는 없으므로 차폐, 반사, 산란 등의 상호작용은 별도의 Transport Operation으로 정의한다.

## **9. Statistical Radiance**

이번 시스템에서 중점적으로 연구할 기술이다.

원거리의 수많은 발광 표면을 개별적인 광원이 아닌 통계적인 빛의 분포로 표현한다.

개별 발광 표면에서 집계된 광량으로, 다시 관측 가능한 통계적 표현으로 전환한다.

통계적 표현에는 다음 정보가 포함될 수 있다.

| 정보                       | 목적                   |
| ------------------------ | -------------------- |
| Mean Radiance            | 평균 밝기 유지             |
| Radiance Variance        | 밝기의 다양성 유지           |
| Color Distribution       | 색상 분포 유지             |
| Spatial Density          | 광원의 밀도 유지            |
| Directional Distribution | 빛의 방향성 유지            |
| Visibility Probability   | 가려지는 빛의 비율           |
| Temporal Correlation     | 시간적 안정성 유지           |
| Spatial Correlation      | 실제 건축물과 도로의 발광 패턴 유지 |

### **9.1 후보 기술**

- Blue Noise Sampling
- Stochastic Radiance Reconstruction
- Directional Statistical Representation
- Radiance Mipmaps
- Energy-preserving Filtering
- Temporal Reprojection
- Stable Seed Sampling
- Subpixel Emission Filtering
- Statistical Occlusion
- Specular Glint Reconstruction

중요한 것은 원거리 도시를 무작위 노이즈로 대체하는 것이 아니다.

실제 세계의 광원 배치와 공간적 상관관계를 보존하면서, 관측 해상도에서 구분할 수 없는 세부 정보를 효율적으로 표현하는 것이다.

카메라가 접근하면 통계적 표현은 원본 광원과 일관된 형태로 점진적으로 복원되어야 한다.

## **10. Virtualized Light Transport**

빛의 전달을 해결하는 알고리즘을 교체하거나 합성할 수 있도록 한다.

| 기술                         | 주요 역할        | 특성           |
| -------------------------- | ------------ | ------------ |
| Rasterized Direct Lighting | 직접광          | 빠르고 안정적      |
| Screen Space Tracing       | 화면 내 빛 전달    | 기존 화면 정보 재사용 |
| Surface Cache              | 표면 조명 재사용    | 시간적·공간적 캐싱   |
| DDGI                       | 동적 간접광       | 공간 프로브 기반    |
| Radiance Cascades          | 다중 해상도 빛 전달  | 공간 및 방향 샘플링  |
| Voxel Cone Tracing         | 근사 간접광       | 복셀 계층 활용     |
| SDF Tracing                | 가시성 및 빛 전달   | 근사 공간 표현 활용  |
| ReSTIR DI                  | 대규모 직접광 샘플링  | 중요도 기반 재사용   |
| Lightmaps                  | 정적 조명        | 높은 재사용성      |
| Reflection Probes          | 환경 반사        | 공간별 반사 캐싱    |
| Ray Tracing                | 정밀한 가시성 및 전달 | 선택적 활용       |
| Path Tracing               | 고품질 빛 전달     | 참조 이미지 및 검증  |

### **10.1 하이브리드 실행**

특정 알고리즘이 전체 세계를 책임지지 않는다.

예를 들어 건물의 정적 간접광은 Surface Cache로 처리하고, 움직이는 자동차의 직접광은 Clustered Lighting으로 처리하며, 원거리 도시의 빛은 Statistical Radiance로 표현할 수 있다.

젖은 도로의 반사는 Screen Space Reflection과 Reflection Probe를 결합하고, 필요한 경우 추가적인 가시성 계산을 수행한다.

각 계산 전략은 동일한 빛의 의미를 공유해야 하며, 서로 다른 계산 결과를 합성할 때 광량이 중복 누적되지 않아야 한다.

## **11. Radiance Cache Architecture**

Virtualized Radiance의 핵심은 빛을 계산하는 능력뿐 아니라 **이미 계산한 빛을 다시 계산하지 않는 능력**이다.

### **11.1 캐시 유형**

| Cache             | 저장 대상            |
| ----------------- | ---------------- |
| Surface Cache     | 표면의 직접광 및 간접광    |
| Irradiance Cache  | 공간에 입사하는 조명 정보   |
| Directional Cache | 방향별 복사휘도         |
| Visibility Cache  | 광원과 표면 간 가시성     |
| Shadow Cache      | 그림자 계산 결과        |
| Reflection Cache  | 환경 반사 정보         |
| Volumetric Cache  | 대기 중 빛의 산란       |
| Statistical Cache | 광원의 집계 결과        |
| Temporal Cache    | 이전 프레임의 조명 정보    |
| Persistent Cache  | 재사용 가능한 정적 계산 결과 |

### **11.2 공간적 캐싱**

카메라 주변은 높은 공간 해상도로, 먼 영역은 낮은 해상도로 캐싱하는 방식의 예시

Sparse Grid, Octree, Clipmap, Virtual Texture, GPU Page Table 등의 기술을 검토한다.

카메라 종속적인 캐시와 월드 공간에 영속적으로 존재하는 캐시를 구분하여 카메라 이동에 따른 전체 캐시 재생성을 최소화한다.

### **11.3 의존성 기반 캐시 무효화**

캐시의 갱신은 고정된 TTL만으로 결정하지 않는다.

World ChangeDependency TrackingEmission ChangedGeometry ChangedMaterial ChangedAtmosphere ChangedAffected Radiance RegionsDirty Region QueuePriority SchedulingPartial Cache UpdateProgressive Refinement

건물의 창문 하나가 꺼졌다고 도시 전체의 간접광을 다시 계산하지 않는다.

변경된 광원이 영향을 미치는 공간을 식별하고, 허용 오차와 전파 범위에 따라 관련된 캐시만 갱신한다.

### **11.4 캐시 품질 관리**

캐시는 단순히 유효하거나 무효한 상태만 갖지 않는다.

계산 시점, 해상도, 신뢰도, 예상 오차, 누적 샘플 수, 변경 영향도 등을 함께 관리한다.

이를 기반으로 아직 사용할 수 있는 결과는 유지하고, 품질이 부족한 영역부터 점진적으로 개선한다.

## **12. Multi-rate Radiance Execution**

모든 조명 계산을 동일한 프레임에 실행하지 않는다.

### **Multi-rate 실행 예시**

30 FPS60 FPS120 FPS

직접광 및 차량 조명

60 Hz

근거리 그림자

60 Hz

동적 간접광

30 Hz

표면 조명 캐시

10 Hz

대기 산란

5 Hz

원거리 Radiance Field

2 Hz

도시 전체 통계적 집계

1 Hz

개념적인 실행 주기 예시. 실제 주기는 광원 변화량과 연산 예산에 따라 동적으로 결정한다.

정적인 건물의 간접광은 오랜 시간 유지될 수 있다.

반면 빠르게 움직이는 차량의 헤드라이트나 카메라 주변의 동적 그림자는 높은 빈도로 갱신되어야 한다.

기존 Multi-rate Execution을 활용하여 렌더링 프레임과 조명 시뮬레이션의 실행 주기를 분리한다.

## **13. Lazy Evaluation 및 Execution Planning**

선언된 조명 연산은 즉시 실행되지 않고 실행 계획으로 구성할 수 있어야 한다.

Execution Planner는 다음 조건을 평가한다.

| 판단 기준               | 역할             |
| ------------------- | -------------- |
| Camera Relevance    | 현재 관측과의 관련성    |
| Screen Contribution | 최종 화면에 미치는 영향  |
| Radiance Importance | 광량 및 에너지 기여도   |
| Temporal Change     | 시간적 변화량        |
| Cache Confidence    | 기존 결과의 신뢰도     |
| Estimated Error     | 근사 표현의 예상 오차   |
| GPU Budget          | 사용 가능한 GPU 연산량 |
| Memory Budget       | 사용 가능한 메모리     |
| Dependency State    | 관련 데이터의 변경 상태  |

실행 계획은 이를 기반으로 광원의 표현, 계산 알고리즘, 해상도, 샘플 수, 캐시 갱신 여부를 결정한다.

사용자가 모든 광원에 대해 개별적으로 최적화 전략을 설정해야 하는 구조를 지양한다.

## **14. 포토리얼리스틱 야경을 위한 핵심 기술**

야경의 품질은 광원의 개수뿐 아니라 실제 빛이 어떻게 보이는지에 의해 결정된다.

[JTBC — THE_SYSTEM LAB](https://images.openai.com/static-rsc-4/iVyBgb9GFNC6ovGRskrtWHUpK_gUyGOxP-T1ZVTSX90oJgJ4wQ825oGxDK22omRSyG2D8jKYksus0X2iKWSJ3wkQqta7oW0EwTStRPsMOoA2yn512tp637_TscANjFyMgp2CK-AX4OP90W3ETaDCudoYFvO5EWkJmt_jSyQnAys?purpose=inline)

**Window Emission & Interior Lighting**

창문마다 다른 밝기, 색온도, 실내 깊이, 점등 상태를 표현한다. 반복되는 텍스처 패턴이 드러나지 않아야 한다.

[From Anthracite to Tojeong-ro | Time Out Seoul](https://images.openai.com/static-rsc-4/5ZJXI3Ssr5zfT01XiAxt1fE5Z1b4iNZi97lPpAdrozWpS-A9hVxlOgj2zVw_-AHjFNOhon-jm1K-SfUJ4AylpItfJmqc0Ifc-4Klhim67v1ga7s2CmdPn5uH1d3KVP-PtaNZk85zO8Nep8c50XppiBEDtqHB7wmpr7E9CPib9uw?purpose=inline)

**Photometric Lighting & IES**

실제 광량 단위와 배광 분포를 활용하여 가로등, 실내등, 차량 조명의 고유한 형태를 표현한다.

[Uma rua movimentada da cidade à noite com luzes de néon foto – Imagem grátis sobre Povo na Unsplash](https://images.openai.com/static-rsc-4/hgwq3ocxsprDsUWnhFzxRkkbJZsSDp84qwKyAoH3_RJLVDiUv46JQbBZoAf70WBNlfiNxKZafGM4-vydv46OSmyI-biGk32uhuDM9XJdPq80NkfOBRKX4KiMAT1cF_8vedw1sG2xxf9BWSm2PKoK8L0ekHpB57sCAAJ9SSi5PmM?purpose=inline)

**Specular Reflection**

젖은 도로, 유리, 금속 표면에 나타나는 방향성 반사와 거칠기에 따른 빛의 확산을 표현한다.

[Güney Kore'de Yaşayan İnsanların Oradaki Günlük Hayata Dair Paylaştığı 20 İlgi Çekici Fotoğraf - Onedio](https://images.openai.com/static-rsc-4/t_-nXTmR0OXjnIdD6QbDnAdW7ELZQciBvfoAXTlT84H-7ALjC6zSKzQzWO-g2TUuAh6N20B1d08AjfE4qn4ilM0o-hoy6wbaxSOdYhCr8kXAEPKHCOU57Fxjodz2mDbq7pxGm1xKwd7lAuGWWNSeD2Tp8tEjflDMhMgwpzoydw4?purpose=inline)

**Atmospheric Radiance**

습도, 미세 입자, 안개, 도시의 광공해로 인해 발생하는 대기 산란과 거리별 대비 감소를 표현한다.

[A tall building is covered in colorful japanese signs. photo – Free Car Image on Unsplash](https://images.openai.com/static-rsc-4/8fg8Zf6lVczOgMk-azyhbQHy9MTExVHDFDB_6cwx8vdLcNnQEdmWsCvvnNSfx6RYh0N_XYQHivUSE9YFoRmn1_K7crhehBmr7RA_vQDVpU9OLNCVRdjAER7VUAtpJTGo9kC55JyXGTrZufRwTyJq_f-nGPIG4LI-n_j060ybeLc?purpose=inline)

**Optical Response**

HDR, 노출, 톤매핑, Bloom, Glare를 통해 밝은 광원과 어두운 공간이 자연스럽게 공존하도록 한다.

[Jun Young Oh Portfolio - 북악 스카이웨이 팔각정 Bugak Skyway Palgakjeong Pavilion](https://images.openai.com/static-rsc-4/ffpa3LBFlkMBH6_DDDNAu5JvTnVhqzF1I3eBQ-uDBk1WhPGfMEeBix6AIhISfbDiMZuGU9361VsIqFUbGfbXh_GNIIjM6X-v6NGOg4DY9-esAfEvm9e5W2lIVZ85DGojDrjeFNyr4jf4yEh8w7_liujU3vzYqvi10YzUK1f7_jM?purpose=inline)

**Subpixel Radiance**

화면에서 픽셀보다 작은 원거리 광원도 사라지지 않도록 광량을 보존하며 자연스러운 미세한 빛의 분포를 표현한다.

특히 과도한 Bloom, 지나치게 균일한 창문 조명, 인위적인 네온 색상, 모든 건물의 동일한 밝기, 원거리 광원의 깜빡임을 경계해야 한다.

## **15. 선언형 Radiance Operation**

다음 함수들은 고정된 API 명세가 아니라 기존 엔진의 함수 합성 체계와 통합하기 위한 기능 후보군이다.

실제 구현 전 기존 Operation과 중복되는 기능을 조사하고 재사용한다.

| 카테고리           | 함수 후보                                                               |
| -------------- | ------------------------------------------------------------------- |
| Emission       | `emit`, `emissive`, `intensity`, `luminance`, `radiantFlux`         |
| Spectrum       | `spectrum`, `temperature`, `wavelength`, `spectralMix`              |
| Distribution   | `isotropic`, `directional`, `cone`, `area`, `iesProfile`            |
| Transport      | `propagate`, `reflect`, `refract`, `transmit`, `scatter`, `absorb`  |
| Visibility     | `visibility`, `occlusion`, `shadow`, `transmittance`                |
| Sampling       | `sample`, `importanceSample`, `stratifiedSample`, `reservoirSample` |
| Aggregation    | `aggregate`, `integrate`, `moments`, `distribution`, `variance`     |
| Representation | `surface`, `probe`, `voxel`, `statistical`, `directional`           |
| Cache          | `cache`, `reuse`, `invalidate`, `reproject`, `accumulate`           |
| Refinement     | `refine`, `coarsen`, `resample`, `reconstruct`                      |
| Scheduling     | `budget`, `prioritize`, `defer`, `updateRate`                       |
| Query          | `radianceAt`, `irradianceAt`, `visibilityAt`, `contribution`        |
| Optical        | `exposure`, `toneMap`, `bloom`, `glare`, `adaptation`               |

### **15.1 선언형 표현 예시**

```typescript
compose(
  emission(
    luminance(1200),
    temperature(3200),
    distribution(iesProfile("street-lamp"))
  ),

  visibility(),
  transport(),
  reflection(),
  scattering()
)
```

위 예시는 실제 Everlight API를 의미하지 않는다. 빛의 특성을 합성하는 구조를 설명하기 위한 의사 코드다.

광원 정의에서 캐시 유형, GPU 커널, 그림자 맵의 해상도 등을 반드시 지정하도록 강제하지 않는다.

이러한 결정은 기본적으로 Execution Planner에 위임하되, 사용자가 필요에 따라 명시적으로 제어할 수 있도록 한다.

## **16. Semantic Radiance Simulation**

빛은 렌더링을 위한 독립적인 데이터일 뿐 아니라 세계에서 발생하는 사건의 결과물이 되어야 한다.

도시의 조명은 도시의 상태를 반영한다.

| 세계의 상태 | 조명에 미치는 영향          |
| ------ | ------------------- |
| 시간대    | 도시 전체의 점등 패턴        |
| 건물의 용도 | 실내 조명의 색상과 밝기       |
| 거주율    | 주거 지역의 창문 점등률       |
| 영업시간   | 상업 지역의 간판과 실내등      |
| 교통량    | 도로의 이동 광원 밀도        |
| 차량 상태  | 헤드라이트, 브레이크등, 방향지시등 |
| 신호 체계  | 교차로의 조명 변화          |
| 기상 상태  | 산란, 감쇠, 반사 변화       |
| 전력 공급  | 구역별 조명 활성 상태        |

### **16.1 도시 조명 필드의 개념**

### **Semantic Urban Radiance**

도시 시간

22:00

00시

12시

23시

교통 밀도

65%

대기 습도

30%

세계의 상태가 조명 표현에 영향을 미치는 개념적 시각화. 실제 물리 기반 렌더링 결과는 아니다.

사용자가 수많은 창문을 개별적으로 편집하는 것이 아니라 도시의 활동 패턴과 조명 규칙을 선언하면 자연스럽게 빛이 생성되는 환경을 목표로 한다.

## **17. Virtualized Geometry와의 통합**

Virtualized Radiance와 Virtualized Geometry는 서로 독립적인 최적화 시스템으로 끝나서는 안 된다.

빛의 가시성과 전달은 지오메트리의 표현에 의존하기 때문이다.

| Geometry Representation | Radiance 활용        |
| ----------------------- | ------------------ |
| Mesh                    | 정밀한 표면 조명 및 가시성    |
| Voxel                   | 대규모 공간의 간접광 전달     |
| SDF                     | 차폐 및 근사 광선 추적      |
| Point Cloud             | 복잡한 표면의 발광 정보      |
| Impostor                | 원거리 표면의 발광 및 반사    |
| Statistical             | 원거리 공간의 차폐 및 광량 분포 |

렌더링에 사용하는 지오메트리와 조명 계산에 사용하는 지오메트리가 반드시 동일할 필요는 없다.

예를 들어 화면에는 정밀한 건물 메시를 표현하면서 간접광 계산에서는 단순화된 복셀이나 SDF를 활용할 수 있다.

단, 표현 간의 불일치로 인한 Light Leaking, 잘못된 그림자, 반사 오차를 검증할 수 있어야 한다.

## **18. Multi-world와 Progressive IR 통합**

Virtualized Radiance는 기존 멀티월드 구조와 런타임 편집을 지원해야 한다.

다른 월드에서 도시의 조명 배치와 머티리얼을 수정하거나, 시간대를 변경하거나, 새로운 기상 환경을 실험할 수 있어야 한다.

정적인 지오메트리 정보, 머티리얼 데이터, 변경되지 않은 조명 캐시는 조건에 따라 월드 간 공유할 수 있다.

반면 각 월드에서 독립적으로 변화하는 조명 상태와 캐시 변경 사항은 격리한다.

이를 통해 AI 에이전트가 여러 월드에서 서로 다른 조명 구성을 실험하고 결과를 비교하는 작업도 가능하도록 한다.

## **19. 관측 및 디버깅 시스템**

조명 최적화 과정은 사용자와 AI 에이전트 모두에게 관측 가능해야 한다.

### **19.1 Debug View**

[Viewport Modes in Unreal Engine | Unreal Engine 5.7 Documentation | Epic Developer Community](https://images.openai.com/static-rsc-4/rc4_DzHvpKAOqFvkDqR0TBydEoj2wH1EKPbYumZAAYBVC02CC7NJCwji-2kKS9U2rQJusLgvaL9tD7BAnmtbbr5KXSpBIbWZE0rlZNqp2dU5qB44uEKtnV7nzYjYVo3LoeAJlHeeV9-b3vbNpaViMVXZ6zgdLjgghEPvpgL5CGk?purpose=inline)

**Light Complexity**

영역별 광원 연산 복잡도

[Lumen Technical Details in Unreal Engine | Unreal Engine 5.7 Documentation | Epic Developer Community](https://images.openai.com/static-rsc-4/f1ftLDgYrVRA8j_Yw9VIAT6DAIanqpv5y9xAehBz2boS9kMiSngUEgBWpr8ubZNcdmmgVML95s0G_22_MPQWAmPeDHM4jZ0wTb5ZVqKyO6thLRgJKZOm9Wh4dnd_DcSWjis-hG4q0KRINVAEr2ADW-NjMvLS8I3oZcF44b6gaeo?purpose=inline)

**Surface Cache**

표면 캐시의 커버리지와 누락 영역

[Realtime Global Illumination | Flax Documentation](https://images.openai.com/static-rsc-4/6VjwEy38hlu_kBaHSBLRByV7qZYYX-L4TE39TCz5fwajc3opYtOclzijxm9GHfG4rKLnsb7W7pGpu9CnU7LittpTVaIKuvV_Dnwhn6cBeHT3sevGNlODCbjnZbnZr7dR0J2ljid0YN7k8x6EOecI8jJvnherOumPTGSDIPuiOCo?purpose=inline)

**Radiance Probe**

공간별 조명 샘플 분포

[CRYENGINE | Documentation - Voxel-Based Global Illumination](https://images.openai.com/static-rsc-4/DFv9Au9eqjoQoAqKJc7dCAy0MqKDAFa-aMG5uDoEML4wV66qtmLRsYDZWEWlg_hQiDOY2ujIvAyxBDOIxRT9ZC40uASypp8dfwkj1IAaCF9bPB08KUzdvNKs0Uerlypz18Bc4Q9v3k46TlA7DfF9KQg2kd8s2SuuUd0G585TljM?purpose=inline)

**Radiance Volume**

공간 캐시의 해상도 및 분할

추가적으로 Cache Age, Cache Confidence, Dirty Region, Light Importance, Representation Level, Shadow Coverage, Radiance Error, Temporal Stability, GPU Cost 등을 시각화한다.

### **19.2 Metrics**

| 메트릭                                   | 측정 목적       |
| ------------------------------------- | ----------- |
| `radiance.sources.total`              | 전체 광원 수     |
| `radiance.sources.visible`            | 가시 광원 수     |
| `radiance.sources.evaluated`          | 실제 평가한 광원 수 |
| `radiance.sources.aggregated`         | 집계된 광원 수    |
| `radiance.cache.hit_ratio`            | 캐시 재사용률     |
| `radiance.cache.memory_bytes`         | 캐시 메모리 사용량  |
| `radiance.cache.dirty_regions`        | 갱신 대상 영역    |
| `radiance.cache.update_ms`            | 캐시 갱신 비용    |
| `radiance.transport.gpu_ms`           | 빛 전달 계산 비용  |
| `radiance.shadow.gpu_ms`              | 그림자 계산 비용   |
| `radiance.representation.transitions` | 표현 전환 횟수    |
| `radiance.temporal.error`             | 시간적 불안정성    |
| `radiance.energy.error`               | 광량 보존 오차    |

기존 엔진의 메트릭 시스템을 활용하여 AI가 조명 품질과 성능 문제를 직접 질의하고 분석할 수 있도록 한다.

# **Part II. 기술 데모**

# **SEOUL — AFTER DARK**

### **A living city, observed in real time.**

[(February) Namsan Mountain - Seoul Metropolitan Government](https://images.openai.com/static-rsc-4/G0F9obZd9gHPCg2TNCdeDnUe_J6VVD59YjjHigSyHhl8Fh5jryfC4feSuUzcMd8OWhw-ht1YdQKFGndAyeRTEV3BboONvqDkZEbPfP4oYB3dxnYwHV3GrZmJe1uY2vD3YbhSBsIOsKpPzhbpgNbQP4RoI5xVjZ3LZqj4b0Xa6uk?purpose=inline)

[File:Night view of Downtown Seoul along Jongno Street in 2020.jpg - Wikimedia Commons](https://images.openai.com/static-rsc-4/9ipzMnhmR-oFOGxTxBrJBOl_BBE8-q1k6zkvRqtbNVIyO6ifnCuxOffYo8Bw9aJKiSK7yZsRL9agy6TQFoeYr3VgTnMU-qPnB5EYKi18ZAKF832GLt5fNlPN5nE1ufxq6qI9i8tHf__jUlXBVas35Z3Ylc1EzWqDim-96ZtjIGI?purpose=inline)

[A journey through Seoul's best districts | ASMALLWORLD](https://images.openai.com/static-rsc-4/JyNmJJvigvZuLSbZpPZCuT-Dj5iBC_2IJa7H15H4cEMWBqt-ptr9rZ1cl_q_BAqRS0WCoQ0AfnU-i1g5h6nIbD0hbtvHk-ITsjR591devBVs-5PfhLZ0HV2JwzbCu-413_vPBmjMLJRlDqpaM1tZkZljlkrC58S2NaOg4zMxfHg?purpose=inline)

[용마산 야경 : 다나와 DPG는 내맘을 디피지](https://images.openai.com/static-rsc-4/3I81l0GBD3_4FDYX9pOiguMZxd_yPq5QgfExSHVrGOo0eNxzlSm1Bx9g2tUEfKE9Djm-sh1-gwoiWzeKagkc2TsSkNXnQK1IZSmvuezePgC8P0BJLF32Bske0BtzzVXdV_RgJ-zWzup5du1Y1sD102Iy0P0R5mI5LgkDyTLQCLM?purpose=inline)

16

## **20. 데모의 목적**

Virtualized Radiance를 활용하여 수많은 광원과 복잡한 빛의 상호작용이 존재하는 대규모 도시를 실시간으로 표현한다.

데모는 특정 게임플레이를 구현하기 위한 것이 아니다.

사용자가 처음에는 실제 서울의 야경을 촬영한 영상이라고 생각하지만, 카메라를 움직이는 순간 그것이 실시간으로 렌더링되고 시뮬레이션되는 세계임을 인지하도록 만드는 것이 목적이다.

**사진처럼 보이는 세계를 만들고, 그 세계 안으로 직접 들어갈 수 있도록 한다.**

## **21. 시각적 방향성**

사용자가 제공한 서울 야경 레퍼런스를 중심으로 현실적인 현대 도시를 표현한다.

미래 도시나 사이버펑크 스타일을 지양한다.

| 요소    | 표현 방향                    |
| ----- | ------------------------ |
| 건축물   | 현실적인 서울의 업무용 건물 및 주거 건축물 |
| 도시 구조 | 밀집된 도심과 불규칙한 건축물 높이      |
| 도로    | 주요 간선도로와 복잡한 이면도로        |
| 지형    | 도시 뒤편의 산과 능선             |
| 조명    | 백색, 온백색, 일부 상업 조명        |
| 대기    | 자연스러운 야간 습도와 거리감         |
| 하늘    | 어두운 밤하늘과 도시의 광공해         |
| 전체 색감 | 절제된 채도와 현실적인 명암 대비       |
| 카메라   | 실제 카메라로 촬영한 듯한 광학적 표현    |

건물의 형태보다 건물마다 존재하는 빛의 다양성과 도시 전체의 자연스러운 조명 분포를 우선적으로 고려한다.

## **22. 데모 경험 구성**

[Panorama of Seoul at Night](https://images.openai.com/static-rsc-4/kuxp6CBS14rkd1Rz6ugGlUytJJIR5fuMI_-uXxFNAK77WpsvFF8gq9Fl4v3oxCXiDR0G4c3HeVCRzBBLMdn6tWZ1OheAkvF_kgnPKj0rL4RoINi1P79m-RZgh1g1luI6NKl7h866v76PSIwKsejWPp-zki27BVIaZGXpEXWCFRwk28W9YWDq0ljtw59i4odP?purpose=inline)

### **Scene 01 — Observation**

높은 곳에서 서울의 야경을 바라본다. 카메라는 완전히 정지되어 있다.

도로 위의 차량이 이동하고, 건물의 조명이 변화하며, 도시의 시간은 계속 흐른다. 별도의 HUD나 기술 설명은 표시하지 않는다.

[“한국 시장 돈 되네”… 글로벌 IB, 잇따라 영업기금·차입 한도 대폭 확충 - 조선비즈](https://images.openai.com/static-rsc-4/jwS80DwFCPiWGriFUfnPeP2TiQpeYvGz4Ouss7VwDC17Qrg2qwbmEeTmOxq3c4c2Dm5-8wH-xNrd4Vct_N8_nju1Bhf0whDROayKftj3gewu1s4DHIKkD9NfIxnuswA5p5wN8oMJfam5l_WWBATWRPwmhLJfSv1Z2gxERHgeBmI?purpose=inline)

[biz.chosun.com](https://biz.chosun.com/stock/stock_general/2026/08/15/AOYBGQ5OMBE2RLURZSL2UE75LY/?utm_source=chatgpt.com)

### **Scene 02 — Descent**

카메라가 천천히 도시를 향해 이동한다.

원거리에서 빛의 분포로 보였던 건물과 창문이 점차 구체적인 구조로 드러난다. 표현 전환이나 로딩이 눈에 띄어서는 안 된다.

[Crashin - Transit Lounge](https://images.openai.com/static-rsc-4/YrsDis88XM7Zq7wVnaBvV4ZkrJM3fRcZXr6aLltiXpxD9PVSzyiz7TyzlOfjfdm-7dv7lWGjEvyFdx2Ctee4LpNh4qZde1XqV5eFeWw9joIzE7HMZGU9dHLYGnXgR-QU26esGHsCvu_1YHHLmxB8uPbucoVMN-7SCDfZpbc5bPs?purpose=inline)

[crashin-yongsan.com](https://crashin-yongsan.com/lounge/about?utm_source=chatgpt.com)

### **Scene 03 — Immersion**

카메라가 지상에 도달한다.

차량 헤드라이트, 가로등, 상점 내부의 빛, 건물 유리의 반사, 보도블록의 재질을 가까이에서 관찰한다.

[\[건축&디자인\]〔안정원의 디자인 칼럼〕 도시를 빛내는 오피스 건축물의 매력에 빠지다 3.  | YTN](https://images.openai.com/static-rsc-4/i59pVAu58lbejvzw9upgth3-TBj_5pUQiN9QUsOErucGAUXq8Vlepk4vYJyitqHVEJu1qGHAIA52G8ZHgr7iv3w2L2cIF3jYepUGG-zP3HNuZa9e0sehuMn5gXz-jVwpyjPeA9D27riYvaInBXi5RCAwP2y_zVvOmE905uBIpLM?purpose=inline)

[ytn.co.kr](https://www.ytn.co.kr/_ln/0128_201704050056490693?utm_source=chatgpt.com)

### **Scene 04 — Exploration**

사용자가 자유롭게 카메라를 조작한다.

처음 바라보았던 도시의 특정 건물이나 도로를 직접 찾아갈 수 있다. 모든 공간은 최초 관측 화면과 동일한 세계에 존재한다.

이 과정에서 미리 렌더링된 영상과 실시간 렌더링 화면을 교체하는 방식을 사용하지 않는다.

## **23. 살아 있는 도시 시뮬레이션**

정지된 카메라에서도 도시가 살아 있다는 것을 느낄 수 있어야 한다.

| 시뮬레이션 대상 | 표현                |
| -------- | ----------------- |
| 차량       | 도로 이동, 정차, 가속, 감속 |
| 교차로      | 신호에 따른 교통 흐름 변화   |
| 건물       | 실내 조명의 점등 및 소등    |
| 상업 시설    | 간판 및 전광판의 변화      |
| 항공 장애등   | 주기적인 점멸           |
| 대기       | 안개, 습도, 구름의 변화    |
| 식생       | 미세한 바람에 따른 움직임    |
| 시간       | 도시 활동 패턴의 점진적 변화  |

원거리 차량은 교통 흐름이나 집계된 이동 표현으로 처리할 수 있으며, 가까운 차량은 개별 시뮬레이션으로 전환할 수 있다.

다만 관측자가 접근했을 때 차량의 이동 방향과 밀도, 위치가 갑자기 달라지는 현상을 최소화해야 한다.

## **24. 절차적 도시 및 에셋 생성**

도시 제작에는 기존 Everlight의 Declarative Procedural Modeling과 Field 기반 생성 시스템을 적극적으로 활용한다.

건물, 창문, 도로, 가로등, 간판, 차량을 개별적으로 수작업 제작하는 방식을 최소화한다.

```plaintext
City
 ├─ Terrain Field
 ├─ Road Network
 ├─ Building Density Field
 ├─ Building Height Field
 ├─ District Semantic Field
 ├─ Architectural Composition
 ├─ Window Distribution Field
 ├─ Traffic Flow Field
 ├─ Emission Field
 └─ Atmospheric Field
```

건물의 용도, 높이, 외장재, 창문의 배치, 조명의 색온도 등이 서로 의미적으로 연결되도록 한다.

예를 들어 업무용 건물과 주거용 건물은 창문 구조뿐 아니라 시간대별 조명 패턴도 달라야 한다.

절차적 생성의 목적은 단순히 많은 건물을 만드는 것이 아니라 **실제 도시에서 나타나는 구조적·통계적 다양성을 확보하는 것**이다.

## **25. 대규모 조명 스트레스 테스트**

도시 데모와 별개로 Virtualized Radiance 자체의 확장성을 검증한다.

### **광원 집계 규모 시뮬레이터**

통계적 집계의 규모를 이해하기 위한 단순 계산 모델전체 발광 요소 수

10,000개

100,000개

1,000,000개

10,000,000개

집계 단위당 광원 수

**1,000개**

1

100

10,000

원본 발광 요소

# **1,000,000**

이론적 집계 단위 수

# **1,000**

원본 데이터 규모집계 단위 규모

이 수치는 실제 렌더링 연산량이나 성능 향상률을 의미하지 않는다. 가시성, 방향성, 집계 오차 및 근거리 개별 평가 비용은 별도로 측정해야 한다.

### **25.1 테스트 규모**

| 단계      | 발광 요소      | 목적        |
| ------- | ---------- | --------- |
| Level 1 | 1,000      | 기본 정확성 검증 |
| Level 2 | 10,000     | 다중 광원 처리  |
| Level 3 | 100,000    | 대규모 공간 집계 |
| Level 4 | 1,000,000  | 도시 규모 검증  |
| Level 5 | 10,000,000 | 극한 확장성 검증 |

정적 발광 표면, 동적 광원, 그림자를 생성하는 광원은 구분하여 측정한다.

100만 개의 발광 창문을 표현하는 것과 100만 개의 동적 그림자 광원을 처리하는 것은 서로 다른 문제이기 때문이다.

## **26. 성능 목표**

다음은 초기 연구 및 벤치마크 목표다.

| 항목        | 기본 목표    | 도전 목표       |
| --------- | -------- | ----------- |
| 도시 면적     | 10km²    | 100km² 이상   |
| 건물        | 5,000개   | 50,000개 이상  |
| 발광 요소     | 100,000개 | 10,000,000개 |
| 차량 시뮬레이션  | 10,000대  | 100,000대    |
| 출력 해상도    | 1440p    | 4K          |
| 프레임       | 60 FPS   | 120 FPS     |
| 카메라 이동    | 자유 이동    | 도시 전체 연속 이동 |
| 하드웨어 RT   | 필수 아님    | 선택적 가속      |
| 사전 렌더링 영상 | 사용하지 않음  | 사용하지 않음     |

### **26.1 GPU Frame Budget**

### **60 FPS 기준 GPU 예산 예시**

# **16.67 ms**

전체 프레임 예산

Geometry & Visibility

3.50 ms

Direct Radiance

2.00 ms

Indirect Radiance & Cache

2.50 ms

Shadow

1.50 ms

Reflection

1.50 ms

Atmosphere

1.50 ms

Post-processing

1.50 ms

여유 및 기타 비용

2.67 ms

실측 결과가 아닌 초기 예산 배분안. GPU 종류와 렌더링 해상도에 따라 조정한다.

평균 FPS만으로 성공 여부를 판단하지 않는다.

P95/P99 프레임 시간, 카메라 이동 시 프레임 스파이크, 초기 캐시 생성 비용, GPU 메모리 사용량, 캐시 갱신 비용까지 함께 평가한다.

## **27. 품질 벤치마킹**

포토리얼리즘은 주관적인 평가만으로 판단하지 않는다.

실제 야경 사진 및 고품질 오프라인 렌더링을 참조하여 정량적·정성적 평가를 병행한다.

| 평가 항목                  | 측정 대상                |
| ---------------------- | -------------------- |
| Photometric Accuracy   | 광량 및 조도 정확성          |
| Radiance Error         | 참조 빛 전달 결과와의 차이      |
| Energy Preservation    | 표현 전환 전후의 광량 보존      |
| Luminance Distribution | 화면 밝기 분포             |
| Color Distribution     | 광원 색상 및 색온도 분포       |
| Spatial Consistency    | 원경과 근경의 공간적 일관성      |
| Temporal Stability     | 깜빡임, 노이즈, 잔상         |
| Reflection Accuracy    | 반사 위치와 밝기            |
| Shadow Accuracy        | 차폐 및 그림자 정확성         |
| Perceptual Similarity  | SSIM, LPIPS 등의 보조 지표 |
| Human Evaluation       | 실제 사진과의 시각적 유사성      |

패스트레이싱은 실시간 렌더링의 필수 알고리즘이 아니라 품질 검증을 위한 참조 결과 생성에도 활용할 수 있다.

### **27.1 필수 검증 시나리오**

| 시나리오          | 검증 목적           |
| ------------- | --------------- |
| 고정 카메라 장시간 관측 | 캐시 안정성 및 시간적 품질 |
| 원경에서 지상까지 이동  | 표현 전환 일관성       |
| 빠른 카메라 이동     | 캐시 갱신 및 스트리밍    |
| 건물 조명 일괄 소등   | 의존성 기반 무효화      |
| 대규모 차량 이동     | 동적 광원 처리        |
| 기상 상태 변경      | 산란 및 반사 변화      |
| 구역별 정전        | 대규모 광원 변경 대응    |
| 월드 복제 및 조명 편집 | 캐시 공유와 격리       |
| 광원 수 단계별 증가   | 확장성 및 연산량 변화    |

## **28. 개발 우선순위**

### **P0 — Radiance Foundation**

시스템의 기반을 구축한다.

| 기술                         | 개발 목표          |
| -------------------------- | -------------- |
| Semantic Radiance          | 빛의 특성과 의미 정의   |
| Radiance Representation    | 표현 독립적인 데이터 모델 |
| Radiance Field             | 공간 및 방향 기반 질의  |
| Photometric Lighting       | 물리 기반 광량       |
| Emissive Surface           | 대규모 발광 표면      |
| Clustered Lighting         | 다중 광원 처리       |
| Hierarchical Light Culling | 공간적 광원 선택      |
| Radiance Cache             | 캐시 기반 재사용      |
| Dependency Tracking        | 선택적 무효화        |
| Execution Planner          | 실행 전략 결정       |
| Debug & Metrics            | 관측 및 검증        |

### **P1 — Large-scale Radiance**

수많은 빛이 존재하는 환경을 처리한다.

| 기술                       | 개발 목표            |
| ------------------------ | ---------------- |
| Statistical Radiance     | 원거리 광원 집계        |
| Sparse Radiance Volume   | 희소 공간 캐싱         |
| Radiance Clipmap         | 다중 해상도 공간 캐시     |
| Surface Cache            | 표면 조명 재사용        |
| Temporal Reuse           | 시간적 재사용          |
| Multi-rate Lighting      | 갱신 주기 분리         |
| Virtualized Shadows      | 선택적 그림자 처리       |
| Importance Sampling      | 광원 중요도 평가        |
| DDGI / Radiance Cascades | 간접광 후보 기술 비교     |
| ReSTIR DI                | 대규모 직접광 후보 기술 검증 |

### **P2 — Photorealistic Night Rendering**

실제 야경의 광학적·환경적 특성을 확보한다.

| 기술                      | 개발 목표       |
| ----------------------- | ----------- |
| IES Lighting            | 실제 배광 분포    |
| Interior Mapping        | 창문 내부 깊이    |
| Hybrid Reflection       | 도로 및 건물 반사  |
| Volumetric Lighting     | 대기 중 빛 전달   |
| Light Pollution         | 도시의 하늘 발광   |
| Subpixel Radiance       | 원거리 광원 보존   |
| Specular Glint          | 미세한 반사      |
| HDR & Exposure          | 자연스러운 명암    |
| Temporal Reconstruction | 안정적인 화면 재구성 |
| Optical Glare           | 현실적인 광학 효과  |

### **P3 — SEOUL — AFTER DARK**

| 작업                   | 개발 목표          |
| -------------------- | -------------- |
| Procedural City      | 대규모 도시 생성      |
| Semantic Buildings   | 건물 용도 및 조명 규칙  |
| Traffic Simulation   | 살아 있는 교통 흐름    |
| Urban Radiance Field | 도시 전체 조명 구성    |
| Observation Camera   | 고정 카메라 야경      |
| Seamless Exploration | 원경에서 지상까지 이동   |
| Stress Test          | 대규모 광원 성능 검증   |
| Quality Benchmark    | 사진 및 참조 렌더링 비교 |

### **P4 — Advanced Radiance Research**

| 기술                         | 개발 목표          |
| -------------------------- | -------------- |
| Adaptive Solver Selection  | 자동 계산 전략 선택    |
| Persistent Radiance Cache  | 영속적 조명 캐시      |
| Cross-world Cache Reuse    | 월드 간 캐시 공유     |
| Error-driven Refinement    | 오차 기반 자동 정밀화   |
| Learned Radiance Cache     | 학습 기반 캐시 후보 연구 |
| Hardware Ray Tracing       | 지원 환경의 선택적 가속  |
| Offline Reference Renderer | 고정밀 품질 검증      |

## **29. 주요 기술적 위험과 대응**

| 위험                | 대응 방향                |
| ----------------- | -------------------- |
| 간접광 누출            | 가시성 정보 및 정밀 표현 병행    |
| 캐시 갱신 지연          | 중요도 기반 갱신과 동적 직접광 분리 |
| 표현 전환 시 밝기 변화     | 에너지 보존 및 연속적 전환      |
| 원거리 광원 깜빡임        | 안정적인 샘플링 및 시간적 필터링   |
| GPU 메모리 과다 사용     | 희소 캐시, 압축, 페이지 관리    |
| 광원 집계에 따른 디테일 손실  | 오차 기반 정밀화            |
| 캐시 초기 생성 비용       | 점진적 생성 및 영속 캐시       |
| 빠른 카메라 이동 시 품질 저하 | 예측 갱신 및 저해상도 대체 표현   |
| 빛의 중복 계산          | 표현별 기여도 분리 및 정규화     |
| WebGPU 기능 제약      | Compute 기반 대체 알고리즘   |
| 절차적 도시의 인위적인 반복   | 의미 기반 필드 및 공간적 상관관계  |

특히 모든 후보 기술을 동시에 구현하는 것은 지양한다. 각 기술의 품질, 비용, 기존 시스템과의 통합 가능성을 독립적으로 검증하고 필요한 조합을 선택한다.

## **30. 완료 조건**

본 제안의 완료는 단순히 야경 데모가 제작되었다는 것으로 판단하지 않는다.

다음 조건을 만족해야 한다.

- 수많은 광원과 발광 표면을 선언형으로 구성할 수 있다.
- 광원의 의미와 계산 및 표현 방식이 분리되어 있다.
- 광원의 증가에 따른 연산 비용을 계층화, 집계, 샘플링, 캐싱을 통해 관리할 수 있다.
- 정적 조명과 동적 조명이 자연스럽게 공존한다.
- 빛의 표현을 공간적·시간적으로 전환할 수 있다.
- 조명 결과를 부분적으로 갱신하고 재사용할 수 있다.
- 원경과 근경이 동일한 세계 상태를 공유한다.
- 카메라가 도시 내부로 진입해도 시각적 일관성이 유지된다.
- 모든 주요 계산 비용과 캐시 상태를 관측할 수 있다.
- 야경 이외의 환경에서도 시스템을 재사용할 수 있다.

## **31. 최종 지향점**

## **Everlight Virtualized World**

실체와 표현, 계산과 관측의 분리

**Virtualized Geometry**

형태와 공간

**Virtualized Radiance**

빛과 에너지

**Composable Field System**

세계의 본질적인 특성과 분포

**Lazy & Multi-rate Execution**

필요한 계산을 필요한 시점에 수행

**Adaptive World Representation**

관측 가능한 세계의 효율적인 실시간 재구성

Virtualized Geometry가 수많은 물체와 복잡한 형태를 표현하기 위한 기술이라면, Virtualized Radiance는 수많은 빛과 복잡한 빛의 전달을 표현하기 위한 기술이다.

두 시스템은 동일한 설계 철학을 공유한다.

**세계에 존재하는 모든 것을 동일한 정밀도로 계산할 필요는 없다. 그러나 관측 가능한 세계의 일관성과 사실성은 유지되어야 한다.**

이번 야경 데모는 그 철학이 실제 포토리얼리스틱 렌더링에서도 유효한지를 증명하기 위한 첫 번째 대규모 실험이다.

### **제안서 작성 범위 및 검증 사항**

본 제안서는 기존 Everlight의 선언형 구조, 함수 합성, Field, Virtualized Geometry, Multi-world, Multi-rate Execution 설계 방향을 기반으로 작성했다.

현재 코드베이스를 직접 조사하지 않았으므로 기존 구현과 신규 개발 범위는 아직 확정되지 않았다. 제시한 함수명, 성능 목표, 개발 우선순위 및 캐시 구조 역시 초기 제안이며, 실제 구현에 앞서 기존 기능의 재사용 가능성과 WebGPU 환경에서의 기술별 성능을 검증해야 한다.

특히 Statistical Radiance와 Virtualized Radiance Execution Planner는 단순한 기존 기술 도입을 넘어 독립적인 연구 및 실험이 필요한 핵심 영역으로 판단한다.

<a id="field-review"></a>

## Virtualized Field 기반으로 빛을 관측하는 설계 · 2027-01-01

메인 544d7c20 병합 후 검토한 제안이다. [Field 공통 계약](../virtualized-field/contract.ko.md)을 공간·시간·관측 유효성의 기반으로 채택한다. [Radiance 설계](contract.ko.md)의 발광면과 가림, 방향별 입사광, 수광면 적분은 광학 규칙으로 유지한다. [단일 대역 CPU 기준 경로](../../../packages/rendering/src/radiance/band.ts)는 Field의 방향 응답 계산을 사용한다. 03에서 [Field 선언과 시간 고정](../../../packages/rendering/src/radiance/field-program.ts), [타일 부분 갱신](scale-03.ko.md), [GI 수신면](transport-03.ko.md), [두 장치의 합성](device-transport-03.ko.md)을 연결했다. 전체 화면의 대역별 GI와 대규모 동시 수송은 [검증 범위](progress-03.ko.md#acceptance) 밖이다.

### 결정 · Virtualized Field의 단위를 따른다

위 원문과 기존 설계의 단위 선택에 이 결정을 우선한다. 광원 작성부터 광수송·캐시·오차 비교까지 같은 물리량에는 [Field 단위표](../../../packages/engine/src/field/meaning.ts#L102)를 쓴다. 특정 외부 엔진과의 호환은 요구하지 않는다.

- **기준값**은 위치, 방향, 시각, 파장 대역을 정한 복사휘도 `Lᵦ(x,ω,t)`다. Field의 `radiance` 단위는 `W/(m^2*sr)`다. 분광 밀도를 입력하면 해당 대역에 대해 한 번 적분한다. 이미 대역 적분된 값에 대역폭을 다시 곱하지 않는다.
- **파생값**인 복사조도 `irradiance`는 표면의 앞쪽에서 `Eᵦ = ∫ Lᵢ,ᵦ max(0,n·ω) dω`로 얻는다. 단위는 `W/m^2`다. 표면에 들어온 총량으로 거울이 보는 방향을 복원할 수 없다. 열에 전달하려면 여기에 대역별 흡수율, 면적, 시간을 반영한다.
- **표현의 선택**은 해석식, 방향 구간별 표본, 저차 근사, 저작용 색이나 화면 표시에서 허용한다. 선택한 기저와 유효 범위, 손실을 명시한다. 관측이 요구하는 방향이나 대역을 잃은 표현은 원본으로 돌아가거나 미충족을 반환한다. 노출 변경은 월드의 복사휘도를 바꾸지 않는다.

### 기존 작업본에서 이전할 때의 경계

| 관측 | 통합 기준 | 현행 측광 표현 |
|---|---|---|
| 면에서 한 방향으로 나가는 빛 | 복사휘도 W/(m²·sr) | 휘도 cd/m² |
| 면에 들어오는 빛의 방향 적분 | 복사조도 W/m² | 조도 lx |
| 매질 | 소광계수 m⁻¹, 투과율 무차원 | 같은 대역·경로·거리·시각에서 공유 |

[Field 의미 검사](../../../packages/engine/src/field/meaning.ts)는 광학량에 대역과 기저를 요구한다. [현재 발광면](../../../packages/rendering/src/radiance/field.ts)은 선형 RGB에 휘도 단위를 붙인다. RGB 세 값에서 표준 휘도 하나를 얻으려면 색공간과 백색점, 절대 밝기 보정이 필요하다. 광속 lm과 광도 cd는 선택적인 저작 입력이다. 광원 면적·배광·방향을 모르면 이 값만으로 면의 복사휘도를 결정할 수 없다.

스펙트럼이 주어지면 파장별 방사량에 명소시 시감도를 곱해 적분하고 측광 척도를 적용한다. 대역 근사는 광원별 분광 가정과 오차를 기록한다. 분광 정보나 검증된 보정이 부족한 기존 측광 자료는 별도 미리보기에만 허용하고 Field 발행은 보류한다. 직접 입력한 대역 복사휘도에는 측광 변환을 요구하지 않는다. RGB나 lx에 고정 계수를 곱해 W로 복원하지 않는다.

<a id="review-gates"></a>

### 추가 검토 · 구현 전에 확인할 순서

**1. 가림 불일치를 재현하고 CPU 경로에서 수정했다.** [방향별 입사광](../../../packages/rendering/src/radiance/field.ts#L94)은 가장 가까운 패널을 고른다. 기존 면 적분은 별도 차폐 상자만 검사했다. [수정된 면 적분](../../../packages/rendering/src/radiance/solid-angle.ts)은 다른 패널이 가리는 영역도 제외한다. 표본 추출 시에도 전체 패널의 가림을 유지한다.

원점에서 +Z 방향을 보는 수광면 앞에 법선 −Z, 가로축 +X인 2×2 m 패널을 놓았다. z=2 m에 10 cd/m²인 무채색 패널만 있을 때 조도는 7.522747 lx였다. z=1 m에 같은 크기의 불투명한 소등 패널을 넣자 정면 입사값은 0이 됐지만 조도는 7.522747 lx로 남았다. 입력 순서를 바꿔도 재현했다. 수정 후에는 완전 가림에서 두 값이 모두 0이며, 좌우 대칭인 절반 가림에서는 조도가 3.761373 lx로 줄었다.

**2. 방향과 대역을 식별해야 한다.** [Field 값 선언](../../../packages/engine/src/field/meaning.ts#L17)의 대역·기저 이름만으로 각 방향 구간의 범위와 가중치를 알 수 없다. [방향 응답](../../../packages/engine/src/field/laws-coupling.ts#L240)은 주어진 가중치를 사용한다. Radiance가 좌표계, 방향 구간, 입체각, 대역 경계, 기저 버전을 선언하고 같은 분할을 가리킬 때만 재사용하는 방안을 제안한다. 동일 크기의 배열이라도 방향 순서가 바뀌면 재정렬 근거가 필요하다.

**3. 기존 공급자와 오차 기준을 함께 이전해야 한다.** [발광 및 적분 공급자](../../../packages/rendering/src/radiance/program.ts#L29), [경로 합성과 오차 키](../../../packages/rendering/src/radiance/response.ts#L13), [장면 광원 변환](../../../packages/rendering/src/radiance/renderer.ts#L14)은 측광 전제를 갖는다. 기존 선언의 의미는 보존하고 방사량 공급자를 버전으로 구분한다. 단위 문자열만 바꾼 자료와 기존 측광 오차 상한은 거부한다. GI도 물리량과 경로 지분이 일치하는 경우만 합산한다.

**4. 매질과 캐시의 유효 범위를 검증한다.** [현행 수광면 공급자](../../../packages/rendering/src/radiance/program.ts#L51)는 소광이 있으면 계산을 거부한다. 매질 지원 전까지 이 동작을 명시한다. 지원 후에는 무산란·무발광 매질의 단일 경로에서 광학 두께가 ln 2이면 투과율은 ½이어야 한다. 구간을 나눠도 같아야 한다. 갱신 도중 이전 대역·기저의 캐시가 다시 나타나지 않는지와 재진입 지연을 함께 측정한다.

[CPU 기준 시험 결과](acceptance.ko.md#band-results)와 [전체 통합 조건](acceptance.ko.md#field-checks)을 구분한다.

### 합성 순서와 검증

1. [관측 읽기](../../../packages/engine/src/field/reader.ts)에서 같은 범위·세대의 발광면, 차폐물, 매질을 묶는다. 갱신 중 세대가 달라지면 다시 읽는다. 누락과 소등을 구별한다.
2. [방향 손실 검사](../../../packages/engine/src/field/laws-coupling.ts)를 적용한다. 두 창의 점등 위치를 바꾸면 균등 가중 원경의 평균은 유지돼도 한 창만 반사하는 물웅덩이는 변해야 한다. 평균만 남았다면 방향별 자료를 다시 요청한다.
3. [매질 합성](../../../packages/rendering/src/radiance/optics.ts)은 가까운 구간의 빛에 그 투과율을 곱한 먼 구간의 빛을 더한다. 같은 구간의 감쇠는 한 번만 적용한다. [질량 수송](../../../packages/engine/src/field/transport.ts)은 연무 밀도 이동에 사용하고 광학 경로 적분은 별도로 수행한다.
4. [Virtualized GI](virtualized-gi.ko.md)는 간접 반사 기여를 담당한다. 직접광과 간접광을 분리해 합산하고 GI를 끄더라도 직접광이 유지되는지 확인한다.
5. 단위 불일치, 대역 누락, 방향 손실, 세대 혼합을 각각 거부하는 시험을 우선한다. 이후 기존 광학 해와 비교하고 페이지 재진입 시 지연과 관측 오차를 함께 측정한다. [Field 단독 검증](../virtualized-field/final.ko.md)의 성능 수치는 통합 성능을 보증하지 않는다.
