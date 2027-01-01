# **Everlight — Declarative Procedural Material System**

**선언형 함수 합성 기반 고품질 머티리얼 제작 및 실행 시스템 제안서**

| 항목         | 내용                                     |
| ---------- | -------------------------------------- |
| Feature    | Declarative Procedural Material System |
| 프로젝트       | Horizon / Everlight                    |
| 핵심 목표      | 사진 기반 PBR 재질에 준하는 절차적 재질 생성            |
| 품질 벤치마크    | Poly Haven                             |
| 제작 환경 벤치마크 | Adobe Substance 3D Designer            |
| 핵심 기술      | 함수 합성, IR, WebGPU, WGSL, 절차적 생성, 역최적화  |
| 제작 방식      | 선언형 코드, 노드 그래프, AI, 파라미터 편집            |
| 실행 방식      | 실시간 평가, GPU 베이킹, 하이브리드, 스트리밍           |
| 최종 목표      | 외부 텍스처 의존성을 최소화한 AAA급 재질 제작 환경         |

## **1. 제안 배경**

현재 고품질 게임 그래픽을 제작하는 과정에서 상당한 비용을 차지하는 요소는 3D 모델링뿐 아니라 재질과 텍스처 제작이다.

고품질 재질 하나를 구성하기 위해서도 Base Color, Normal, Roughness, Metallic, Displacement, Ambient Occlusion 등의 데이터가 필요하다.

이러한 데이터를 이미지 파일로 관리하는 방식은 다음과 같은 제약을 가진다.

- 해상도가 증가할수록 저장 용량과 메모리 사용량이 증가한다.
- 재질의 세부 특성을 변경하기 어렵다.
- 동일한 재질의 다양한 변형을 제작하려면 추가 에셋이 필요하다.
- AI가 이미지 내부의 의미와 생성 원리를 구조적으로 이해하기 어렵다.
- 환경 및 게임플레이에 따른 동적 재질 변화에 별도 구현이 필요하다.

Everlight는 이러한 문제를 해결하기 위해 **재질의 결과물이 아닌 재질을 생성하는 원리를 에셋으로 관리한다.**

기존의 선언형 함수 합성, Operation, IR, 절차적 모델링, Multi-rate Execution이라는 설계 방향을 재질 제작 영역까지 확장한다.

## **2. 목표 품질**

Poly Haven의 사진 기반 PBR 재질을 품질 기준으로 사용하고, Substance 3D Designer를 제작 역량의 기준으로 사용한다.

[Rough Concrete Texture • Poly Haven](https://images.openai.com/static-rsc-4/ewS870-IOZXZj-neRAaEzzA-0UXPzdsHj0FK-e1chKuW5clZd8K9zMECBHpAMX1Oa7Whs3252wpC22pBvusgrQL1akaPZazcw9ScNwWUbk6xDMliUzDQ638LzNRdl-n3ZAaJtld9mfODi8bEB8rM0ULQOBg0H0p4pqChlJztimM?purpose=inline)

**콘크리트**

[Quarry Wall 02 Texture • Poly Haven](https://images.openai.com/static-rsc-4/RKBY4rpr-GmsIsNMwaLXMCmoAeDWn4KOug-_VZ7wteeu9zmNsGMFpKDTr2gLxAFWBI3PJqinCRZ1K2y8GilRs3x1F8BYhx9MTWp-qoDvcmf2E9jsINKDboX9m0XQL4ASfnN0aezCA1oLx-_taLOalqHGbijpGa-t6jHkUYPhuzE?purpose=inline)

**암석**

[Worn Planks Texture • Poly Haven](https://images.openai.com/static-rsc-4/2_DmLGEArIKS9pppg0XfxCohrTubUlbC2fvoisp7-J0mviQY4BXjyGSU4qEDEDtNNzRFcegyp74btR0p0iXnlgHLQFbryGsvPkwT9t5aOzS4wqpzJbIRJ6KNheRLr3zqkvIlSscrHHRtrTFVJnYiyrfMrMK8DseJMNR0EGZfon8?purpose=inline)

**목재**

[Rusty Metal 04 Texture • Poly Haven](https://images.openai.com/static-rsc-4/Ca3ssH_lrXjgG_D-oob1k2uEGTIFn6uHuLYY2HJPK_mT9ZnqCtYagbPfutY5SUkesoNWZBN9NUmW0Q8ibxuofKnPqHWY-RTlxEgkdaAwMObniyR0tSOikcm0LPJj9uQdnevWINWACMRo4AgqZ1psCGp0xuf_qww364uv0RtnWjo?purpose=inline)

**금속**

[Customer - Poly Haven](https://images.openai.com/static-rsc-4/IvkCPs32JJQA44kUnAkHfNpKsrbA0m6U9n0U1QfCvXV6HIr2m7BSKkpB61N0-xOW376_DldgBjdOvMydsq0nRLEXmhGS0gM5DQOBsWizBHlmvi6zZh2Cn_v5qx3Iuw4LWxIlVNc1tyz9MmSj2P67eEZmp0vI6vQ8OYaT1FKcMBM?purpose=inline)

**직물**

[Ground 038 | ambientCG](https://images.openai.com/static-rsc-4/jpH-ZqBZsvZMx4qY6NQXFdG2U8tsslLHfWv8D9lbELC9u2CR0ORnH0dseflny5b7RI45PoCrjr3c_PE6bdqftOijVfVp9hM6MFgMOZL5SKOzfRDasdGvfUgZ8tTYxCCLFMJzkxBm-DBufLONPSasvZmhaam8FMIXzdQgLid_b6w?purpose=inline)

**자연 지표면**

최종적으로 위와 같은 재질을 외부 래스터 이미지 없이 선언형 코드와 수학적 함수만으로 제작할 수 있어야 한다.

다만 **90% 일치라는 목표는 픽셀 일치율이 아니라 재질의 시각적·물리적 특성에 대한 종합 유사도**로 정의한다.

예를 들어 콘크리트의 기공 위치가 원본과 정확히 같을 필요는 없다. 기공의 크기, 밀도, 깊이, 색상 분포, 표면의 거칠기, 조명에 대한 반응이 충분히 유사해야 한다.

## **3. 핵심 설계 원칙**

| 원칙                     | 설명                        |
| ---------------------- | ------------------------- |
| Declarative            | 재질을 실행 절차가 아닌 선언으로 표현     |
| Composable             | 모든 재질을 작은 연산의 합성으로 구성     |
| Resolution Independent | 출력 해상도와 재질 정의 분리          |
| Deterministic          | 동일한 선언과 Seed에서 재현 가능한 결과  |
| Physically Consistent  | PBR 채널 간 물리적 정합성 유지       |
| Execution Independent  | 선언과 실행 전략 분리              |
| Inspectable            | 모든 함수와 의존성을 IR로 조회 가능     |
| AI Native              | AI가 재질의 생성 원리를 분석하고 수정 가능 |
| Progressive            | 재질 전체를 재작성하지 않고 부분 수정 가능  |
| Extensible             | 사용자 정의 함수와 재질 라이브러리 확장 가능 |

핵심 철학은 기존 Everlight와 동일하다.

> 수천 개의 텍스처를 제공하는 엔진보다, 수천 개의 텍스처를 자연스럽게 만들어낼 수 있는 엔진을 구축한다.

## **4. 전체 시스템 아키텍처**

**선언형 코드**

**노드 에디터**

**AI / CLI**

**Material Definition**

함수 합성 · 파라미터 · 재질 계약

**Shared IR / Material Domain**

타입 · 의존성 · 공간 · 연산 의미 · 출력 채널

**Material Compiler**

검증 · 최적화 · 연산 분할 · WGSL 생성

**GPU Direct**

**Compute Baking**

**Hybrid / Virtual**

**PBR Material Outputs**

Color · Normal · Roughness · Metallic · Height · AO

**Everlight Renderer**

Render Graph · GPU Resource · Lighting · Geometry

**Poly Haven Benchmark & Optimization**

품질 평가 · 함수 탐색 · 파라미터 최적화 · 회귀 검증

새로운 독립 실행 엔진을 만드는 것이 아니라 기존 IR과 실행 모델에 Material이라는 도메인을 추가하는 방향을 우선한다.

## **5. 핵심 추상화: Field**

절차적 재질 시스템에서 가장 중요한 최소 추상화는 Texture가 아니라 **Field(장)** 이다.

Field는 특정 공간 좌표에서 값을 반환하는 함수다.

\\[ F:\mathbb{R}^{n}\rightarrow V \\]

여기서 공간은 2차원, 3차원 또는 시간을 포함하는 다차원 공간일 수 있으며, 반환값은 스칼라, 벡터, 색상 또는 구조화된 재질 데이터일 수 있다.

| Field 유형       | 반환값            | 활용                      |
| -------------- | -------------- | ----------------------- |
| Scalar Field   | Float          | Height, Roughness, Mask |
| Vector Field   | Vector         | Normal, Flow, Direction |
| Color Field    | Color          | Base Color, Emissive    |
| Distance Field | Float          | 도형, 균열, 경계              |
| Density Field  | Float          | 구름, 연기, 입자              |
| Material Field | MaterialSample | 완전한 PBR 재질              |
| Temporal Field | 시간에 따른 값       | 부식, 마모, 젖음              |

예를 들어 암석의 높이 정보는 이미지가 아닌 다음과 같은 함수로 표현할 수 있다.

\\[ H(x,y)=\sum\_{i=0}^{n-1}a^iN(2^ix,2^iy) \\]

동일한 Field를 기반으로 Normal, Roughness, Base Color를 파생할 수 있다.

**Surface Field**

공통 수학적 표면 정의

[Brown Rock with Holes PBR Texture](https://images.openai.com/static-rsc-4/Pn68h5TTUYJUh6d5YvgTFj5i1vS_dOA3L2xzOekiiTQ8x4UFZCjaRxwW-R8E8RDVTu5aOHzJgWUod1yNdRdvcoGRnuvFAdiPiAzJba_7iTHGJieCBdZAxb6yjjpRZxI2VtqAXDhCQxCs2es9fyaqfXWd9OAhCwZ97_McbhCJ98Y?purpose=inline)

Color

[Grey Rock Tiles PBR Texture](https://images.openai.com/static-rsc-4/r5SeIjpLe6is6k_7R4k8BN7pREkmAlwkqPN9kuCtFpRYVTDc0bZPk7bjE9ti_K-S982MDqizB1nQUT4_tQUFNDYvPRCdxC7XoWYlcxFTnLPYxKTnvN9vYPpy3sXayLyDgpgu5EakweP35x9lRLJhtY3q0Ov2XPQ1hjol2dey3VA?purpose=inline)

Normal

[Rock/Stone Surface (Texture) - Roughness Map](https://images.openai.com/static-rsc-4/Ei4WTSp3KDbtiz6YVfzL3IekQfXbqipQsX23zR16T8Ymim35VGVVGqaDsmwfxEDaJM_ZEJxgwY-RhnFE-5DKQeVP0FpP3RYyjjZOVUJ-IIDvP24aieVZkARiH1S8Ijv-xC1CypErJC21QAqAH3_gjko-KDmLSJ7ZU3fgNAIqxnI?purpose=inline)

Roughness

[текстура дисплейсмент 50 фото](https://images.openai.com/static-rsc-4/Q99GiDTTza66sXHR0BpugbQA3rvQTIuiQROKi3MX5uu64IKdBeZ4Et8LvhEEQRv5gGz2SM5bBJ8l3cLpAE34gaWJy173pQXIt9F0d3xxbstxW-0pwl36yL8ptZVWhegasx-nKmNJ57e_j9jMAkJMX_pYyF011xGWk8tn1YESKgk?purpose=inline)

Height

채널의 개념을 보여주는 참고 이미지. 실제 구현에서는 동일한 표면 정의로부터 연관된 채널을 생성한다.

Field 자체는 GPU 리소스를 소유하지 않는다. Field는 의미와 연산을 선언하며, 실제 메모리 할당 및 평가는 실행 계획에서 결정한다.

## **6. Field와 Texture의 분리**

```typescript
const surface = fractal.fbm(
  noise.simplex(),
  octaves(8),
  lacunarity(2),
  gain(0.5),
);
```

위 코드는 텍스처를 생성하지 않는다. 표면을 정의하는 연산 그래프만 구성한다.

```typescript
const plan = material.compile(surface);
```

컴파일된 계획은 다양한 방식으로 실행할 수 있다.

```typescript
field.sample(plan, position(1, 2, 3));

texture.bake(plan, resolution(4096));

texture.bake(plan, resolution(8192));

renderer.bind(plan);
```

이는 기존 Everlight의 Operation과 Collection에서 지향했던 Lazy Composition 및 Plan / Execution 분리 원칙과 동일하다.

| 개념        | 역할              |
| --------- | --------------- |
| Field     | 공간상에서 값을 정의     |
| Operation | Field를 변환하거나 합성 |
| Material  | 물리적 재질 의미 부여    |
| Plan      | 최적화된 실행 계획      |
| Texture   | 실행 결과를 저장하는 리소스 |
| Renderer  | 결과를 실제 화면에 표현   |

## **7. 최소 수학 연산 라이브러리**

Substance Designer 수준의 표현력을 확보하기 위해서는 고수준 재질 함수보다 먼저 충분한 최소 연산을 제공해야 한다.

| 분류            | 주요 연산                                   |
| ------------- | --------------------------------------- |
| Arithmetic    | add, subtract, multiply, divide, modulo |
| Exponential   | pow, sqrt, exp, log                     |
| Trigonometry  | sin, cos, tan, atan2                    |
| Range         | clamp, remap, saturate, normalize       |
| Interpolation | lerp, smoothstep, smootherstep          |
| Comparison    | min, max, step, threshold               |
| Vector        | dot, cross, length, distance, reflect   |
| Statistics    | mean, variance, histogram, percentile   |
| Probability   | uniform, gaussian, poisson, weighted    |
| Differential  | gradient, derivative, divergence, curl  |
| Morphology    | dilate, erode, open, close              |
| Convolution   | convolution, blur, sharpen              |
| Spectral      | frequency, spectrum, bandpass           |
| Coordinate    | transform, rotate, scale, translate     |

기존 수학 라이브러리와 중복되는 연산은 재사용한다.

Material 전용 패키지에서 `add`, `multiply`, `clamp` 등을 다시 구현하는 구조는 지양한다.

## **8. Noise System**

자연물의 불규칙성과 미세 디테일을 표현하는 핵심 기반이다.

[前端 - 可视化学习 | 如何使用噪声生成纹理 - LearnFE - SegmentFault 思否](https://images.openai.com/static-rsc-4/Z7Umu84w6NP2Xn3nrb4y7VmvLWl2PtsJ7mmMuzVa8_YIUSY7x10ryV4I6SossaSyGsZ9EM7RTiaR8vTXoI2N5K8hpL8V3edpyXfCe6Z1GPv_GakNkK3L_9kNah9aVM_W_QLKn5qw_yYN2mDgeU2KaC4iTKZ8sQteeTzAKxRswbY?purpose=inline)

Value Noise

[Create Stunning Textures with Perlin Noise](https://images.openai.com/static-rsc-4/-SaSnZ2cdOmKn3yLabwRS0bw_NAB5YdbdsLIopYQSnD3DyI16kk6x9s1SXCn4iEn4q3D3pT6mAcAQZk3kbuUB4V31N24V2BPoqDl6Z6fPHo8Fl-eHZ5aYmfKHl4s0PUQjstIOOXyfznxxwCyyO565EDh7dh1D5U0fjKngAA7dSA?purpose=inline)

Perlin Noise

[Oh noes!](https://images.openai.com/static-rsc-4/EA4ZqUS_BUP-vI1PMi23vLNSFGegb26SNeLbm9_teGYUUtHk7qJ6m-1DRVjIJ14ThVEiF0XSm4R_Mx6xWLExW-CAZG7EXpmmipqjl8vC6PycwOVAtC7YP8Ugyu70dc17M29tKtuG8AsXxzJyKKan7crTmt2p93kqCiiPXWscZr4?purpose=inline)

Simplex Noise

[Voronoi Is My Homeboy (Texture)](https://images.openai.com/static-rsc-4/N5At3xhspAOStlO3s3uV10RS-t_3mVHzM7jLxVlVeXPpqWQ_Nga_rU7nNmO3iCbfwDDnrnQFa9k4fWRGXpaLJXoR4dftXH2h2zIb9us6Zhop0Qq8YbEuG4z6YzoQjsPDGQAnhF8hlJo26gwKJBFnQX22n7I1ZCk7aUpKxuakq3w?purpose=inline)

Worley Noise

[Gabor Texture Node - Blender 4.5 LTS Manual](https://images.openai.com/static-rsc-4/B0E1wdOzD8W-hsvjUuOMzTv-GwJWZX-KMtiv-yfN3GU4LvomcgmIH_UIgqprazAijJjYPJXta_RyBviSrjAkzr_GjifWr2DsNMWUX3plhhdPLK6V7UaPYcsecG7pd92y3kfYyDjl749d1ZgQx_Clct1WLXCIbELLI3wWkVkyne4?purpose=inline)

Gabor Noise

[Starting pattern for the creation of the blue-noise mask. | Download Scientific Diagram](https://images.openai.com/static-rsc-4/LaSkPI8Bs6AVrhcIWsYSjXIJ5VQlBfoMHR0xEikozeOpSqGw1LwsIfUw73juA1OdLSMPJ9ZmMt5TD0y2u0P9Z7wt4P9X-xzEgp3SYP6PYbP8WjWDKmkmOBEZM7-Uo99RKaPolfqFysIB_o7ktvchAShh_OCzjXSWdGilfliz3mo?purpose=inline)

Blue Noise

[Fractal sum 1 | Substance 3D Designer](https://images.openai.com/static-rsc-4/nCVZ35LW33WBYdgibg_BvfTa_Tgz9PhWCAYwu8dvNyZJ8a_Kn61BvymCHNwrdZuFCPGGMEBuaRYQjq_okneZBkKjwI-LSBMCiq-S-kkc6rL_e2H8vL431sGuNzkQod5HYGyHWqLiB8ioOGbH3i-wHv-iwidP8htyucYOr251dSw?purpose=inline)

fBm

[3D Ridged Noise Fractal | Substance 3D Designer](https://images.openai.com/static-rsc-4/dza9KYKNqcEImnNQ0R8-tRtW24KnoidnlxOalnvJKmR5sK6vqNIkXjcS4kn0txjYZnYV1I5cfOxCSqb_1sRn48vZMxt8VSCOFBqMMorN6i2HU2AizDMlkrKHcA2rMWVBLy31nTUEpbjpJ_ZY_T1opIZpO8g0wdt_neTeM5tPsy0?purpose=inline)

Ridged Noise

[Curl Noise Explorations With IlluGen](https://images.openai.com/static-rsc-4/HxBv-WrrmxxzD3ZIUF-o-ph6GJIhbNsrVbNUvWq4R-S-rSEZiMlR-kmUU8xaskVfETSSzeyvLEn60PSHQXZ3AjVdkBafmKABKSPnqMr7JgcENU6qrP8FA57ytkrhv7OOTCi-7PAbmwZUTYF9H--H9ZkRLWX76fOZeWiaQp8iy44?purpose=inline)

Curl Noise

추가적으로 다음 특성을 지원해야 한다.

- 2D / 3D / 4D Noise
- Seed 기반 결정론적 생성
- Seamless / Periodic Noise
- Analytic Derivative
- Anisotropic Noise
- Multi-channel Noise
- Band-limited Noise
- 사용자 정의 Noise Function

특히 Analytic Derivative를 지원하면 표면 기울기와 Normal을 계산할 때 불필요한 반복 샘플링을 줄일 수 있다.

## **9. Multi-scale Detail System**

사진 기반 재질과 단순한 절차적 재질의 가장 큰 차이는 디테일의 계층이다.

고품질 재질은 하나의 노이즈를 반복하는 방식으로 만들기 어렵다. 서로 다른 물리적 원인과 공간 규모를 가진 디테일이 중첩되어야 한다.

[Παλιά υφή τοίχου από πάνελ σκυροδέματος - Poliigon](https://images.openai.com/static-rsc-4/vHPeGS83diLUFA5S9Ok8ErmdDsz9JsfG4noxoi98J7sdCbaQpOvtek9wED-n6nlxixwTwJIjgEO7f1Ewg7QfSDGBXrh-shx5epXFiIi0mVR9-PwRuY1vKEzTCjs03hvmzoo0_lOKk10lagLvvPHRhh6KMxj4COUsB_W5nGXmx_s?purpose=inline)

**Macro Detail**

수십 cm\~수 m 단위의 색상 변화, 얼룩, 큰 균열, 구조적 패턴.

[This image reveals a weathered, fractured concrete surface embedded with diverse colorful pebbles.](https://images.openai.com/static-rsc-4/eexPl4NLJ_mj8pvQaAoq8Gwb1So4-uD_8nFqdxvGjP3_wMTB6f4zhET0YcNMEt86plFR0JjjRknYo_3Ky3kfXIOR9O9xbmnaLW-M5wW3dG-bFIgrGePP74m4zH1-uCdepr6xnqFAp_tlHmv2AIXXCEUgRXmI-bG_etVtNZ9th76RVrm1P5pBliJNpGuo7dts?purpose=inline)

**Meso Detail**

mm\~cm 단위의 골재, 표면 파손, 작은 균열.

[dark gray porous concrete close-up, texture, background](https://images.openai.com/static-rsc-4/waxJs9CB5J9BnY6vXzoQEBkEFZBrWRDN6Lp6V-nd7OdO-bwh_eLRdHekn6UXieDQv2yNi5o4X7UHctWVIKrYYN095hnydpxWmM6it1XK-mg6tIUQU4cFMYHuMHBNWjuF3LF9YcVgXpbMDWBDiuRW84hIe--Nd4hw_N4jPe35pVZWBuYRZyKCoyP6xe6AGA-U?purpose=inline)

**Micro Detail**

미세 기공, 입자, 작은 표면 요철.

[Wasserkristallisation in der Mauer- NCT-Technologie | NCT Mauertrockenlegung - 30 Jahre Garantie, dauerhaft / wirksam / chemiefrei](https://images.openai.com/static-rsc-4/t4dpg-bwyNj1Gg3RopwfcmJ5W0UoP8moIkP6Rg4s6rfV2NMlM8DFMnk5UIdSFBfBmGoMhCcS-uGATYuUjKdD0msqSFUNlhP8E_kKYFMjsU4-5rd3kqnKY6b_CPwsl467xM7ufXUQOW-BsscqQYmGuy3KLbIWshMEct245KtyC64?purpose=inline)

**Sub-pixel Detail**

직접적인 지오메트리 표현 대신 Roughness와 BRDF 통계에 반영되는 미세 구조.

선언 시 물리적 크기를 지정할 수 있도록 한다.

```typescript
const concrete = field.combine(
  detail.macro(
    surface.stains(),
    scale(meters(1.5)),
  ),

  detail.meso(
    surface.aggregate(),
    scale(millimeters(8)),
  ),

  detail.micro(
    surface.pores(),
    scale(millimeters(0.2)),
  ),
);
```

카메라와의 거리에 따라 유효한 주파수 대역만 평가하고, 픽셀보다 작은 디테일은 필터링하거나 표면 반사 특성에 반영한다.

## **10. Spatial Domain System**

재질을 생성하는 좌표 공간을 선언할 수 있어야 한다.

| 공간                | 활용               |
| ----------------- | ---------------- |
| UV Space          | 기존 UV 기반 모델      |
| Object Space      | 물체에 고정되는 재질      |
| World Space       | 지형, 환경, 건축물      |
| Local Space       | 개별 부품 단위 패턴      |
| Triplanar Space   | UV 없이 표면 투영      |
| Cylindrical Space | 기둥, 배관, 원통       |
| Spherical Space   | 행성, 구체           |
| Surface Space     | 표면 방향 기반 재질      |
| Curvature Space   | 모서리 마모, 곡률 기반 효과 |

```typescript
const marble = material.define(
  "marble",

  domain.objectSpace(),

  domain.scale(meters(0.5)),

  material.surface(
    pattern.marble(),
  ),
);
```

동일한 재질을 크기와 형태가 다른 모델에 적용하더라도 실제 물리적 크기를 유지할 수 있어야 한다.

## **11. Domain Transformation**

좌표 공간 자체를 변환하여 복잡한 패턴을 생성한다.

| 연산              | 역할         |
| --------------- | ---------- |
| translate       | 좌표 이동      |
| rotate          | 방향 변경      |
| scale           | 공간 크기 변경   |
| repeat          | 반복 패턴      |
| mirror          | 대칭         |
| warp            | 비선형 좌표 왜곡  |
| directionalWarp | 특정 방향 왜곡   |
| swirl           | 회전 왜곡      |
| twist           | 비틀림        |
| bend            | 굽힘         |
| flow            | 벡터장을 따라 이동 |
| project         | 다른 공간으로 투영 |

[Striped seamless pattern](https://images.openai.com/static-rsc-4/15rYO5JamkNioO71StY9oHTdLasKcx9bX9v2OPUFKH7ox9MmbLw8x3pL-u6EHgPc0MoBmpvnmyuTq50Zxlu1UYnMQ0oMIh-kyoQj3YaZai2D8Y4BpI2VLe-5rwbgiSF5KfWOXHAhLDm_q6HqKLkk3hoMAV-nImrM-e8g4mCJeWK7MRpYdMPuCTCeWiF_AhG9?purpose=inline)

기본 패턴

[Try our API - Shutterstock](https://images.openai.com/static-rsc-4/USMSZtVVEsj513qQtFG_mmhnp3dTprm02Px3OyaSY5jyUDlvM2KABGtdf6cZfsXx6zAvgu_LTC5xuwe0Gev1TzLp8rOFkotcn0_jSVNztrsmBUEO68q0x3-18UADJCgRXv2pbrsvHTrLyYQv9hCWZ-R8OK-o87NsCXA19-2i9-I?purpose=inline)

좌표 왜곡

[marble natural pattern for background, abstract natural marble for design](https://images.openai.com/static-rsc-4/6L3TcVm2CoRTe9gHvhyA9FKMKjdWV8J-9nHNTGuAkGvzh7IVKom01-R6ARpF3-2wU28XtSGt7buHRwc1LKreZmvib7pkvl92ymb2EBZOyXHK2wmo7qt6U8cCOcdfMBjAzmf8li3MQoYBuzXwUU2812CEw6tkrPwaWcGTcwd27S8yN3WVAQaQsWaiGknxuwVI?purpose=inline)

다중 왜곡 합성

Domain Warping은 대리석, 나뭇결, 암석 층리, 유체 패턴 등에서 특히 중요한 연산이다.

## **12. Pattern & Distribution System**

인공적인 재질과 자연적인 요소 배치를 모두 지원한다.

| 분류    | 주요 함수                               |
| ----- | ----------------------------------- |
| 기하학   | circle, rectangle, polygon, ellipse |
| 반복    | grid, checker, brick, hexagonal     |
| 방향성   | stripes, waves, rings               |
| 배치    | scatter, tile, distribute           |
| 확률 분포 | poissonDisk, jitteredGrid, random   |
| 자연 패턴 | branching, crack, vein, cellular    |
| 직조    | weave, knit, braid                  |
| 구조    | panel, seam, rivet, perforation     |

```typescript
const panels = pattern.grid(
  columns(8),
  rows(12),

  pattern.scatter(
    shape.rectangle(),
    rotation.random(0, 90),
    seed(42),
  ),
);
```

기존 Collection의 `map`, `filter`, `reduce`, `group`, `sample` 등의 연산을 패턴 배치 및 요소 합성에 활용할 수 있다.

단, GPU에서 실행되는 Collection 연산은 정적 타입, 제한된 반복 범위, 메모리 접근 규칙을 만족해야 한다.

## **13. Signed Distance Field System**

SDF는 기하학적으로 정밀한 재질 패턴을 생성하는 기반이다.

[Sci-Fi Panel (material) - Finished Projects - Blender Artists Community](https://images.openai.com/static-rsc-4/2UsVpyXYqw5Lg9C8PdOeJPeg_TKDqP2xYH1IlJ1QuIWU6zKICn2Euc7c2G3s0HlRF80_uAe1D2jeVvFmckpL1Gr9FY0HSEWHD9ml0e5JvEiJeI0K1MgWcRzn5KvF8M4kJZmnD08qU2KkIBGbvSl-ZjwFdO6H1pe-mZGeVJ86kfo?purpose=inline)

SF 패널

[Metal Perforated Dots on Substance 3D Assets](https://images.openai.com/static-rsc-4/rW1TRr1YN3WinG7eJtpTO2090DH0MEnhttJ0lOJGXdNd7T-p7FQ14nfN2XiAwRU02U7ptoKg0-XrK9T3IrGWI0L3hVYO3ROic24pUM5W_pXY3InDUi3yxtom2jnDlloHVpJyms8gaQ3DUwEhGm9oJ-4lRW4u-ELCTwyn_oNjmaQ?purpose=inline)

정밀 타공

[Procedural Diamond Corner Tiles Material for Blender 3D](https://images.openai.com/static-rsc-4/k9f1DvQKs49Sq-42OYQbhkDT5LJxzoXVK-Y0j3OJG1w1WxcdYfdqLx0OTY8kP_Pb9mGBDFJTztH4RTA77WZY1ZQc_nWDRO8Czqy8adyEphJQaWhfH5BHLyWerTUAP33yMCZrU9CudCtKjuonqGrukeABce3CBVgFTMJEvZWnisk?purpose=inline)

타일과 베벨

필수 연산은 다음과 같다.

| 유형             | 함수                            |
| -------------- | ----------------------------- |
| Primitive      | circle, box, capsule, polygon |
| Boolean        | union, intersection, subtract |
| Smooth Boolean | smoothUnion, smoothSubtract   |
| Distance       | offset, dilate, erode         |
| Edge           | outline, bevel, round         |
| Repetition     | repeat, mirror, tile          |
| Conversion     | toMask, toHeight, toNormal    |

앞서 제안한 Declarative Procedural Modeling System에서도 SDF를 활용할 수 있으므로, 모델링과 재질 시스템이 동일한 수학적 기반을 공유하도록 한다.

## **14. Image Processing System**

Substance Designer 수준의 제작 환경을 제공하려면 좌표 함수뿐 아니라 공간 필터 연산도 지원해야 한다.

| 분류         | 주요 연산                                    |
| ---------- | ---------------------------------------- |
| Blur       | Gaussian, Directional, Motion, Bilateral |
| Sharpen    | Unsharp Mask, High-pass                  |
| Edge       | Sobel, Laplacian, Canny                  |
| Morphology | Dilate, Erode, Opening, Closing          |
| Distance   | Distance Transform                       |
| Levels     | Histogram, Auto Levels, Contrast         |
| Color      | HSV, HSL, RGB, Color Ramp                |
| Blend      | Multiply, Screen, Overlay, Soft Light    |
| Distortion | Slope Blur, Directional Warp             |
| Normal     | Normal Blend, Height to Normal           |

특히 Substance에서 자주 활용되는 다음 연산에 높은 우선순위를 부여한다.

- Slope Blur
- Multi-directional Warp
- Flood Fill
- Distance Transform
- Tile Sampler
- Histogram Scan
- Histogram Range
- Non-uniform Blur

이러한 연산은 주변 영역의 값에 의존할 수 있으므로 단순 Fragment Shader 함수 합성과 별도로 Compute Pass 및 중간 리소스가 필요하다.

## **15. Physical Surface System**

실제 재질의 물리적 생성 원인을 추상화한다.

| 표면 특성     | 의미         |
| --------- | ---------- |
| Pores     | 표면 기공      |
| Aggregate | 내부 골재 및 입자 |
| Grain     | 재질의 결      |
| Crystal   | 결정 구조      |
| Fiber     | 섬유         |
| Layer     | 퇴적 및 적층    |
| Crack     | 균열         |
| Scratch   | 긁힘         |
| Dent      | 눌림         |
| Chip      | 모서리 파손     |
| Polish    | 연마         |
| Oxidation | 산화         |
| Corrosion | 부식         |
| Deposit   | 퇴적         |
| Stain     | 오염         |

이러한 함수는 새로운 실행 원시 연산이 아니라 기존 Noise, Field, SDF, Distribution, Filter의 합성으로 제공한다.

```typescript
const pores = surface.pores(
  radius.range(
    millimeters(0.05),
    millimeters(0.8),
  ),

  depth.range(
    millimeters(0.01),
    millimeters(0.3),
  ),

  density(0.45),
);
```

사용자는 수학적 세부 구현을 몰라도 물리적 특성을 선언할 수 있다.

## **16. Simulation-based Material System**

일부 자연현상은 단순한 노이즈 합성만으로 충분히 재현하기 어렵다.

[InstaMAT 2025 has officially launched](https://images.openai.com/static-rsc-4/dxMncBQgFCKqBHb6gzNv34KDILcZ0UZA_F-Pu_PdvPa2TZma8rfuAfiV7uQYIeFCqLTv4NL8uhuPMfvjcS5ocjeV28gCHa9ezSBBV-1w0_xv1qZwY4xJS5pDWwiMtjPkjAQgWog1QDWLqFIRaUr_WedF7YbkJPU1n95qsnPudbI?purpose=inline)

**침식과 퇴적**

[Reaction diffusion - test - Works in Progress - Blender Artists Community](https://images.openai.com/static-rsc-4/6UN59ig5QoVW_bJCBZaOVOMpmRAH_dC2uD2EMGDJKBWdkesehKdB02hYregj5p9J7ChNqVZ_Eng7Sk2ykMREn3m8hvo6h2X3A3n_7xvC2FS4WpYYzSC763tQ2jJ_93VA3GsNZ2BEozGlYbUv8W4uxjWYwnck-_bKbAtj1okrcMg?purpose=inline)

**Reaction-Diffusion**

[Rust Textures – Seamless Corroded Metal Surfaces for 3D, PBR & CGI](https://images.openai.com/static-rsc-4/Tx_SsO1VZXSMecZ52ZKzd2nYSqVvtKc3w-L3r6zFQPyfQiONJpMbmNZoAnf9jgRAyEKWjfKij7p-2-PYvi-wGIQL0ZHrP8W_gkV4Z2AFgRecqaceU4BGInd4TCoSSosoUpM85ZVuSA9dpg3r-Nm60ryAcqITqxYnOy9gDhQAQnU?purpose=inline)

**부식 확산**

[Mud Cracked Dry 03 Texture • Poly Haven](https://images.openai.com/static-rsc-4/2zoa02qTLvE8Wuz7myS4VuVnjpq4C9ZfrVxh7XbSKB1UDBoPzVWL09s63UkXbdclqwUbj2B0bSC6df_3NZJUjZtD01DrXzr2Yo_id4OYRZkCpiIfZ1lCBH9uO6378q8pvpOZS-Pkg0Hbmg4fkQ6moMPkc5ItcmFAAlN9PfMHU4k?purpose=inline)

**수축과 균열**

지원할 시뮬레이션은 다음과 같다.

| 시뮬레이션               | 활용            |
| ------------------- | ------------- |
| Hydraulic Erosion   | 물에 의한 침식      |
| Thermal Erosion     | 경사 및 붕괴       |
| Reaction-Diffusion  | 유기적 패턴        |
| Diffusion           | 오염, 수분, 부식 확산 |
| Sedimentation       | 퇴적물 형성        |
| Cellular Automata   | 성장 및 공간 변화    |
| Crack Propagation   | 균열 성장         |
| Fluid Flow          | 흐름 흔적         |
| Particle Deposition | 먼지, 모래, 눈     |

이러한 시뮬레이션은 초기 상태, 반복 연산, 종료 조건을 선언하고 GPU Compute에서 실행한다.

```typescript
const weathered = simulation.define(
  initial(surface),

  simulation.diffusion(
    rate(0.02),
  ),

  simulation.erosion(
    strength(0.15),
  ),

  simulation.iterations(128),
);
```

매 프레임 실행하는 것이 아니라 제작 시 베이킹하거나 필요한 시점에 갱신할 수 있어야 한다.

## **17. PBR Material Contract**

모든 재질은 공통된 물리 기반 출력 계약을 만족해야 한다.

```typescript
type MaterialSample = {
  baseColor: Vec3;
  normal: Vec3;

  roughness: number;
  metallic: number;

  height: number;
  ambientOcclusion: number;

  emissive: Vec3;
  opacity: number;

  transmission: number;
  thickness: number;

  anisotropy: number;
  anisotropyDirection: Vec2;

  clearcoat: number;
  clearcoatRoughness: number;
};
```

| 채널                      | 우선순위 |
| ----------------------- | ---- |
| Base Color              | P0   |
| Normal                  | P0   |
| Roughness               | P0   |
| Metallic                | P0   |
| Height / Displacement   | P0   |
| Ambient Occlusion       | P1   |
| Emissive                | P1   |
| Opacity                 | P1   |
| Clearcoat               | P2   |
| Anisotropy              | P2   |
| Transmission            | P2   |
| Subsurface Scattering   | P3   |
| Sheen                   | P3   |
| Thin Film / Iridescence | P3   |

색상 공간, Normal의 좌표계, Height의 물리 단위, Roughness의 표현 규칙 등을 명확히 정의해야 한다.

Base Color에 조명이나 그림자가 포함되는 문제도 방지해야 한다.

## **18. PBR 채널 간 정합성**

각 채널을 독립적으로 생성하는 구조는 지양한다.

예를 들어 녹슨 금속에서는 동일한 부식 마스크가 여러 채널에 영향을 미쳐야 한다.

**Corrosion Field**

부식 정도 및 공간 분포

Color

산화물 색상

Metallic

금속성 감소

Roughness

거칠기 변화

Height

표면 요철

```typescript
const rust = surface.corrosion(
  amount(0.4),
  seed(42),
);

const material = material.define(
  "rusted-steel",

  material.baseColor(
    color.mix(steelColor, rustColor, rust),
  ),

  material.metallic(
    math.subtract(1, rust),
  ),

  material.roughness(
    math.lerp(0.25, 0.9, rust),
  ),

  material.height(
    math.multiply(rust, 0.0002),
  ),
);
```

실제 산화물의 물리적 특성은 금속 종류와 부식 상태에 따라 다르므로 위 코드는 개념을 표현하는 단순화된 예시다.

## **19. Material Layering**

복수의 재질을 공간적·물리적 조건에 따라 합성할 수 있어야 한다.

[Cross Brushed Metal on Substance 3D Assets](https://images.openai.com/static-rsc-4/BzrJbwSfBTDVJvOYfCjxei8MWReocoScaicEgwjjanSHMDrTW-cpBVifmkUy9FjGe62fSfByMHF-BfVu2kmafEid2uBfitqVDUrn8A_4Xl9J2bt4pEam34KUjosEhMFUNn1-Kq365XoomFmENAo5irlFP2w75Vvv_K_n13jDCAU?purpose=inline)

기반 금속

[White Painted Metal PBR Texture](https://images.openai.com/static-rsc-4/ipa301GM5rdMMQjHW4fkDUtoUxss740fyo9Ths0ocbhDJuHXi7jz4jArOSntH7-WJfOrL5SPrfdXka1ZXS9vEFce05dnRBa1pGygPxp5LUenXq1473Amc3l9LyRI4IhEbNv89sXi1nz6FD8C1vzgEuq9i_sT6ylrnAcsWAYQsg8?purpose=inline)

도장 레이어

[12 Texture Metal Chipped Paint Bundle by things](https://images.openai.com/static-rsc-4/ExquvU57BjJZdc6kn0HaYGoZKN9vLNeNs36LPyutF4DWsAc4nQOndftRnXZZAZU29qUq2KZLCakAEtS21FNAEhe5Nc_sR_T5A5Ai7OxUE9c4Soacy9BOQIP6OpBV2admhK6soFZaPxnU-vPQZGwu7XEfK7k1LNVJ-UIc40Ig2MU?purpose=inline)

마모 합성

```typescript
const paintedSteel = material.layer(
  materials.steel(),

  layer.coating(
    materials.whitePaint(),
    thickness(millimeters(0.2)),
  ),

  layer.remove(
    mask.edgeWear(),
  ),

  layer.deposit(
    materials.dust(),
    mask.cavity(),
  ),
);
```

지원해야 하는 합성 유형은 다음과 같다.

| 연산      | 의미        |
| ------- | --------- |
| mix     | 두 재질의 혼합  |
| mask    | 조건부 재질 적용 |
| coat    | 표면 코팅     |
| deposit | 물질 퇴적     |
| remove  | 표면층 제거    |
| erode   | 마모        |
| replace | 재질 교체     |
| stack   | 다중 재질 적층  |

물리적인 코팅과 단순한 채널 보간은 구분한다. 예를 들어 투명 코팅은 기반 재질의 색상을 단순히 덮어쓰는 것과 다른 BRDF 처리가 필요하다.

## **20. Geometry-aware Material**

재질은 지오메트리의 특성을 조회할 수 있어야 한다.

| 입력                 | 활용         |
| ------------------ | ---------- |
| Position           | 공간 패턴      |
| Normal             | 방향에 따른 재질  |
| Tangent            | 방향성 반사     |
| Curvature          | 모서리 마모     |
| Concavity          | 먼지 및 오염    |
| Ambient Occlusion  | 틈새 퇴적      |
| Height             | 고도별 재질     |
| Slope              | 경사면 재질     |
| Thickness          | 투과 및 내부 표현 |
| Material ID        | 부품별 재질     |
| Geometry Attribute | 사용자 정의 데이터 |

```typescript
const dust = material.layer(
  materials.concrete(),

  layer.deposit(
    materials.dust(),

    mask.combine(
      geometry.upwardFacing(),
      geometry.concavity(),
      environment.dryness(),
    ),
  ),
);
```

이 구조를 사용하면 절차적으로 생성한 건축물, 메카닉, 함선 등에 모델별 텍스처를 제작하지 않고도 일관된 재질을 적용할 수 있다.

## **21. Dynamic Material System**

재질의 생성 원리가 코드로 존재하기 때문에 환경이나 게임 상태에 따라 재질을 동적으로 변화시킬 수 있다.

### **Dynamic Material Preview**

수분, 노후화, 마모를 수학적 함수로 표현하는 간단한 표면 예제

iframe

수분 (Wetness)0%

노후화 (Weathering)15%

마모 (Wear)10%

초기화개념 검증용 2D 함수 평가 예제이며, 실제 PBR 렌더링이나 Poly Haven 품질을 달성한 구현은 아니다.

```typescript
const concrete = material.define(
  "dynamic-concrete",

  parameter.float("wetness", 0),
  parameter.float("weathering", 0),
  parameter.float("wear", 0),

  surface.concrete(),

  surface.wetness(
    parameter.ref("wetness"),
  ),

  surface.weathering(
    parameter.ref("weathering"),
  ),
);
```

외부 환경과도 연결할 수 있다.

```typescript
binding.define(
  material.parameter("wetness"),
  environment.rainIntensity(),
);
```

재질의 반응형 파라미터는 기존 Reactive Context와 통합할 수 있도록 설계한다.

## **22. Material IR**

Material 전용 실행 체계를 별도로 구축하기보다 기존 공통 IR에 필요한 의미와 타입을 확장한다.

IR은 최소한 다음 정보를 표현해야 한다.

| 정보                   | 설명          |
| -------------------- | ----------- |
| Operation ID         | 연산 식별자      |
| Input / Output Type  | 입출력 타입      |
| Domain               | 좌표 공간       |
| Unit                 | 물리적 단위      |
| Dependencies         | 의존 관계       |
| Parameters           | 조절 가능한 값    |
| Frequency            | 공간 주파수 특성   |
| Execution Capability | 지원 실행 환경    |
| Sampling Footprint   | 주변 영역 참조 범위 |
| Differentiability    | 미분 가능 여부    |
| Determinism          | 결정론적 실행 여부  |
| Cost Estimate        | 예상 연산 비용    |
| Resource Requirement | 중간 리소스 요구사항 |

예시 IR:

```json
{
  "id": "concrete.surface",
  "type": "field.scalar",
  "operation": "fractal.fbm",
  "domain": {
    "space": "object",
    "dimension": 3,
    "unit": "meter"
  },
  "inputs": [
    {
      "operation": "noise.simplex",
      "parameters": {
        "seed": 42
      }
    }
  ],
  "parameters": {
    "octaves": 8,
    "gain": 0.5,
    "lacunarity": 2
  }
}
```

코드, 노드 그래프, JSON 편집, CLI, AI는 모두 동일한 의미 구조를 조작해야 한다.

## **23. Operation 실행 분류**

모든 Operation이 동일한 방식으로 실행되는 것은 아니다.

| 분류                 | 예시                       | 실행 특성       |
| ------------------ | ------------------------ | ----------- |
| Pointwise          | add, multiply, colorRamp | 좌표별 독립 평가   |
| Coordinate         | scale, rotate, warp      | 입력 좌표 변환    |
| Neighborhood       | blur, edgeDetect         | 주변 샘플 필요    |
| Global             | histogram, floodFill     | 전체 영역 분석    |
| Iterative          | erosion, diffusion       | 반복 실행       |
| Stateful           | wetnessAccumulation      | 이전 상태 참조    |
| Geometry-dependent | curvature, thickness     | 지오메트리 입력 필요 |

이 분류를 IR에서 파악할 수 있다면 엔진이 자동으로 셰이더를 합성하고, 필요한 경우 중간 Compute Pass를 구성할 수 있다.

## **24. Material Compiler**

Material Compiler는 선언된 재질을 실행 가능한 계획으로 변환한다.

**1. Validation**

타입, 공간, 단위, 출력 계약 검증

**2. Dependency Analysis**

연산 의존성 및 공유 표현식 분석

**3. Optimization**

상수 폴딩, 중복 제거, 불필요한 연산 제거

**4. Execution Partitioning**

직접 평가, 필터, 시뮬레이션 패스 분리

**5. Shader Generation**

WGSL 및 Compute Kernel 생성

**6. Resource Planning**

텍스처, 버퍼, 캐시, 중간 리소스 계획

**7. Execution Plan**

Renderer 및 Runtime에서 실행 가능한 계획

중요한 최적화 항목은 다음과 같다.

- Common Subexpression Elimination
- Constant Folding
- Dead Code Elimination
- Operation Fusion
- Loop Unrolling
- Channel Packing
- Adaptive Octave Reduction
- Shader Specialization
- Resource Lifetime Analysis
- Intermediate Texture Reuse

동일한 Surface Field를 여러 PBR 채널에서 참조하더라도 불필요하게 중복 평가하지 않도록 한다.

## **25. GPU Execution Backend**

WebGPU를 기반으로 다양한 실행 방식을 지원한다.

| 실행 방식               | 대상             |
| ------------------- | -------------- |
| CPU Evaluation      | 테스트, 분석, 참조 구현 |
| Fragment Evaluation | 실시간 표면 평가      |
| Compute Baking      | 고해상도 텍스처 생성    |
| Compute Simulation  | 침식, 확산, 반복 연산  |
| Hybrid Evaluation   | 정적·동적 연산 혼합    |
| Tile Evaluation     | 부분 영역 생성       |
| Virtual Texture     | 대규모 공간 재질 스트리밍 |

사용자는 실행 방식을 직접 지정할 수도 있고 엔진에 위임할 수도 있어야 한다.

```typescript
const plan = material.compile(
  concrete,

  execution.auto(),

  budget.gpuTime(milliseconds(1)),
  budget.memory(megabytes(64)),
);
```

여기서 GPU 시간과 메모리 예산은 목표 제약이다. 실제 하드웨어에서 측정하고 실행 전략을 조절해야 하며, 선언만으로 성능이 보장되는 것은 아니다.

### 반복 베이크의 실행 정책

[용암암 성능 검산](../composable-learning/texture-analysis/lava-rock/performance.ko.md)에 따라 고정 베이크에는 `once`, 명시한 입력이 있는 베이크에는 `onChange`를 사용한다. 노이즈와 셀의 공통 시드 및 선언된 스칼라 입력은 uniform으로 전달한다. 같은 뷰에서 값만 바꾸면 기존 셰이더와 계획을 재사용한다. 그래프, 시드별 상대 간격, 격자, 정밀도, 출력 분할이 달라지면 새 계획을 준비한다.

`planMaterial`은 Compute를 선호하거나 필수로 지정할 수 있다. 저장 텍스처 한도로 출력 분할을 결정하며 지원하지 않는 장치에서는 선호 정책만 기존 이미지 경로로 돌아간다. 물리 채널이 필요 없는 상관 평가에는 생성과 통계 집계를 합성한다. CPU 베이크는 원본 없는 기준 재생과 극단값 검산에 유지한다.

## **26. Multi-rate Material Execution**

모든 재질 연산을 동일한 주기로 실행할 필요가 없다.

| 연산           | 실행 주기 예시    |
| ------------ | ----------- |
| 암석의 기본 구조    | 최초 1회       |
| 콘크리트 기공      | 최초 1회 또는 캐시 |
| 먼지 축적        | 1\~10초      |
| 수분 변화        | 100\~500ms  |
| 부식           | 이벤트 또는 장주기  |
| 흐르는 물        | 매 프레임       |
| 반사 및 조명      | 매 프레임       |
| Micro Detail | 관측 조건에 따라   |

### **재질 실행 타임라인**

각 연산의 변경 빈도에 따라 독립적으로 갱신하는 개념도

기존 Multi-rate Execution을 재질 도메인에도 적용하면 높은 품질을 유지하면서 매 프레임 발생하는 비용을 줄일 수 있다.

## **27. Resolution-independent Texture Generation**

동일한 선언으로 다양한 해상도의 결과물을 생성할 수 있어야 한다.

```typescript
texture.bake(material, resolution(512));

texture.bake(material, resolution(2048));

texture.bake(material, resolution(8192));

texture.bake(material, resolution(16384));
```

단, 해상도 독립성이 무한한 디테일을 의미하지는 않는다.

재질에 실제로 고주파 디테일을 생성하는 함수가 포함되어 있어야 하며, 샘플링 해상도에 맞는 필터링이 필요하다.

필수 지원 사항은 다음과 같다.

| 기능                        | 역할                       |
| ------------------------- | ------------------------ |
| Supersampling             | 앨리어싱 감소                  |
| Mipmap Generation         | 거리별 샘플링                  |
| Frequency Filtering       | 고주파 제거                   |
| Derivative-aware Sampling | 픽셀 크기 기반 평가              |
| Tile Baking               | 대용량 텍스처 분할 생성            |
| Seamless Boundary         | 타일 경계 연속성                |
| Channel-aware Filtering   | Normal 및 Roughness 특성 유지 |

16K 이상의 출력은 장치별 최대 텍스처 크기와 메모리 제한에 따라 타일 방식으로 생성할 수 있도록 한다.

## **28. Procedural Virtual Texture**

대규모 월드에서는 전체 텍스처를 미리 생성할 필요가 없다.

고해상도

저해상도

미생성

카메라 위치와 관측 영역에 따라 필요한 타일만 생성한다.

생성된 결과는 GPU 캐시에 저장하고, 사용하지 않는 영역은 제거한다. 이후 필요해지면 동일한 함수와 Seed를 이용해 재생성한다.

이 방식은 광활한 행성, 지형, 도시, 메가스트럭처 등에서 특히 유용하다.

다만 전역 침식이나 Flood Fill처럼 전체 영역에 의존하는 연산은 타일 독립 생성이 어려우므로 별도의 전처리 및 경계 데이터 관리가 필요하다.

## **29. Material Cache System**

캐시 식별자는 단순한 파일 경로가 아니라 재질의 의미와 실행 조건을 기반으로 구성한다.

```typescript
type MaterialCacheKey = {
  definitionHash: string;
  parameterHash: string;
  seed: number;
  resolution: number;
  domainHash: string;
  tile: TileCoordinate;
  compilerVersion: string;
  outputFormat: string;
};
```

| 캐시 계층              | 대상             |
| ------------------ | -------------- |
| IR Cache           | 분석된 재질 정의      |
| Compiler Cache     | 최적화된 실행 계획     |
| Shader Cache       | 컴파일된 셰이더       |
| Intermediate Cache | 중간 연산 결과       |
| Texture Cache      | 완성된 재질 채널      |
| Tile Cache         | 가상 텍스처 타일      |
| Persistent Cache   | 디스크에 저장된 생성 결과 |

파라미터가 변경되었을 때 재질 전체를 무효화하지 않고 의존성 분석을 통해 영향받는 연산만 재평가한다.

## **30. 저장 용량 목표**

재질 정의를 저장하는 비용과 실제 실행 리소스 비용을 구분한다.

### **재질 라이브러리 저장 비용 비교**

재질 개수

500개

텍스처 해상도

1K2K4K8K

텍스처 저장 방식

GPU 블록 압축 가정 (합계 3 bytes/texel)

비압축 RGBA8 텍스처 5장

재질당 선언 크기

20 KiB

기존 텍스처

# **23.44 GiB**

절차적 선언

# **9.77 MiB**

정의 데이터 기준 용량 비율

# **2,458 : 1**

가정 기반 계산이며 밉맵, 공통 라이브러리, 이미지 파일 압축, 런타임 캐시 및 생성 비용은 제외한다.

배포 시에는 작은 선언 데이터만 전달하고, 사용자 장치에서 필요한 품질의 재질을 생성하는 구조를 지원할 수 있다.

# **Part II. Substance급 머티리얼 제작 환경**

## **31. Material Authoring Environment**

Substance Designer의 경쟁력은 단순히 많은 노드가 있다는 것이 아니다.

복잡한 재질을 작은 연산으로 분해하고, 각 연산의 결과를 확인하며, 자유롭게 합성하고 재사용할 수 있다는 점에 있다.

[Version 12.3 | Substance 3D Designer](https://images.openai.com/static-rsc-4/RvNBK6FZsrolkYXUF_Woi62JbrA2t54bcMsiC0grd-kgcNYgvYG2eU_PxucxudBZgdlXykzIJ8kDucRqUSsbsVqVtVLS6cUcInOywRdXAqdeZePju6H2cfCD920uCzGkugrNktyUNdOOsP-AXRAUUoSg09V1oRs6NkZQARlUUV0?purpose=inline)

[helpx.adobe.com](https://helpx.adobe.com/substance-3d-designer/release-notes/version-12-3.html?utm_source=chatgpt.com)

Everlight에서는 이러한 제작 역량을 제공하되, 노드 그래프에 종속되지 않도록 한다.

| 제작 방식              | 역할             |
| ------------------ | -------------- |
| Declarative Code   | 개발자 및 AI 중심 제작 |
| Node Graph         | 시각적 함수 합성      |
| Material Inspector | 파라미터 조절        |
| 2D Preview         | 채널별 결과 확인      |
| 3D Preview         | 실제 조명 환경 검증    |
| Comparison View    | 레퍼런스 비교        |
| CLI                | 자동화 및 배치 실행    |
| AI Interface       | 재질 생성, 분석, 최적화 |

## **32. Semantic Projection 기반 에디터**

앞서 Everlight 에디터에서 구상한 Projection 개념을 활용한다.

하나의 재질 정의를 여러 표현 방식으로 동시에 편집할 수 있어야 한다.

**Material Workspace**

Concrete / Variant 01

3D Preview

[Rough Concrete | Fab](https://images.openai.com/static-rsc-4/ZapxJRGBWDK0B71BM1KkXaP9pzo0xcMjWB8Ujum2QaHhQI5o0Rpl6w9LzbJ4toZcnMmf5z2xBCSGkzEM1-bJ9UF9U9kCw1BKKjZZ9QzcOLMVB_M9av82PAzBtryWmqZOwGML3OVMo2EofCFbBEEq_4MPYMgLRlh2MZ4JeTAEvRs?purpose=inline)

Reference

[Concrete Floor Worn 02 Texture • Poly Haven](https://images.openai.com/static-rsc-4/PHzhbIOqy89vte7xER5HJlRkhO9rDn8Ko0PXCtU7vdSroFYCMooxBeyCg79vFPVKZbx9UTZ-aRcnYpdA5CMPSp-oEXoTK6Gq46u_3wdbdh8KRc0I3CNomnLUalIWw78Ohxz3KZZVql8CpXz0kzEo9De_AC6KCY75-1zdOCvap5I?purpose=inline)

Node Projection

Code Projection

material.define(\
&#x20; "concrete",\
&#x20; surface.pores(),\
&#x20; surface.aggregate(),\
&#x20; surface.weathering(),\
);

Parameter Inspector

Pore Density

45%

Aggregate Size

65%

Roughness

85%

Everlight의 화이트보드 기반 에디터에 적용할 수 있는 화면 구성 개념도

Code, Graph, Inspector가 별도의 데이터 모델을 소유하지 않는다.

동일한 IR을 각기 다른 방식으로 투영하며, 한 표현에서 변경한 결과가 다른 표현에 반영된다.

## **33. Shared Selection & Reactive Context**

노드 하나를 선택하면 다음 정보가 동시에 표시되어야 한다.

| 표현              | 반응               |
| --------------- | ---------------- |
| Node Graph      | 선택된 노드 강조        |
| Code            | 대응하는 선언 강조       |
| Inspector       | 해당 연산의 파라미터 표시   |
| 2D Preview      | 중간 출력 표시         |
| 3D Preview      | 해당 연산의 영향 확인     |
| Dependency View | 선행·후행 연산 표시      |
| Profiler        | 연산 비용 표시         |
| Benchmark       | 해당 연산의 품질 기여도 분석 |

이를 통해 복잡한 재질을 제작하더라도 AI와 사람이 동일한 의미 단위에서 작업할 수 있다.

## **34. Progressive Material Editing**

전체 재질을 다시 생성하지 않고 부분적인 수정이 가능해야 한다.

```typescript
material.patch(
  "concrete",

  parameter.set("poreDensity", 0.65),

  operation.replace(
    "surface.stains",
    surface.weathering(),
  ),
);
```

변경된 연산의 후행 의존성만 무효화하고 다시 평가한다.

이를 통해 수백 개의 노드가 포함된 복잡한 재질도 빠르게 수정할 수 있어야 한다.

## **35. Reusable Material Function**

Substance의 커스텀 노드 및 서브그래프와 유사한 기능을 선언형 함수 합성으로 제공한다.

```typescript
const brushedMetal = material.function(
  "brushed-metal",

  input.float("grainDensity"),
  input.float("roughness"),

  material.compose(
    surface.directionalGrain(),
    surface.microScratch(),
    material.metallic(1),
  ),
);
```

사용자 정의 재질 함수도 기본 엔진 함수와 동일한 방식으로 조회, 합성, 분석할 수 있어야 한다.

패키지나 라이브러리 단위로 배포할 수도 있다.

## **36. Material Variant System**

하나의 재질에서 무수한 변형을 생성한다.

[Light Gray Concrete Surface Free PBR Texture | Boracity](https://images.openai.com/static-rsc-4/5Tzjmude64M1_EAy66U5G1XWpLwb7pvt8FQrbXqqN1-3fargcfNiUPtvK2Dr54O_GWpWn7wpJLf0RKeRuF0SjaPHQx2c5SZYqkwD-yNSZXVK4ySsMxprR-z2jPl4a7au3oNLv3KyFdaPcpRPG31BeWTuUMS2CaWbNNBxwd6l_IE?purpose=inline)

Clean

[Black Old Concrete Background](https://images.openai.com/static-rsc-4/NSBqHjPwVALkrVeIm7EmkkjJ7odQ0Mfu7530ImwyTfhUMJR7Hvl7FtAGCMkFfnbc2-KA7m49uLrB3crt_txW6Ro0OVN_VOTnpx3XbpzvPbJDzv14BdkW0B3E-8v_x5-6h3GOBwa1UbJwUxpsPNAntTeIc_iahzi31fI5vOiQ7aILGW_Z-BQ9FpGija3wHFcz?purpose=inline)

Weathered

[Cracked Concrete Wall. Seamless Tileable Texture.](https://images.openai.com/static-rsc-4/WIinbrcIav8Gl6s2j6Xul4tF5TFxks-OmiLMbFwR4Y10ee8lJv57ceAS8NS2mychghTO_Nc4az0i-F4OlzPjNnbDcMwNJ06DOogFIF94C_JXwlpOrOS2mYTNT2JVszFAyxFTjroJyQ1tPBa34TCTO_HCc4I7h7B_PN9xiAhy0PkXdDq1T_dcncUAHryHeORB?purpose=inline)

Damaged

[Wet Concrete 8K PBR Texture - 3D Material or Shader by CGHawk](https://images.openai.com/static-rsc-4/qj9opT0Kl3eVn0eVrZTIJZzI8GNV-NpMKT6m3c9IExHkNuU3vJRDopvHGl8igkva2FJBeNQ3UIgV49tJL5Wpo8OZpWKcOC7xRzzdZZS7x_QdeH2skSZlN3WYB3ZxODjAvKoauUn4_5B2Sg5pUcahF4CZ6NYeKZLKHlClw6P88c8?purpose=inline)

Wet

[текстура бежевого бетона 50 фото](https://images.openai.com/static-rsc-4/Z6MOrkE2lcKt45F_hkewDnrRIR-Lio7204wZlde_5MDY3gFYtAEc7J6KFLsEFbwZx-3G1-6NNSktv1W5i-Z63Hi0U9GPM1kSpd-IbNY8ttloEPcE9oaezqkPs1RTSOrZjKjuaMHnvAyH1RyZOYMmzEsaubvDA1yOZzU0XJcO0do?purpose=inline)

Dusty

[CC0 Public Domain Textures / 22](https://images.openai.com/static-rsc-4/NKDXC3pPy6OcSLIBbsstOpEG9d9GP_zesbiQG0nMjxR2gaEUAaPDJnMe0hAZpwd8Yy-KXJzrxH99rXRjmCyLOB0bWg4djrmAd43a-qfmghmuKsYrQMxUvKcchlk1V0rXSej4IpweVE-DxUllUaQaNjN6bbnkbfQE9zG4TXuIiUo?purpose=inline)

Mossy

```typescript
const variants = material.variants(
  concrete,

  variant.define("clean",
    parameter.set("weathering", 0),
  ),

  variant.define("old",
    parameter.set("weathering", 0.8),
  ),

  variant.define("wet",
    parameter.set("wetness", 1),
  ),
);
```

각 변형을 별도의 텍스처 에셋으로 보관하지 않고 파라미터 차이만 저장할 수 있다.

## **37. Material Asset Library**

Everlight는 생성 원리를 보관하는 재질 라이브러리를 제공한다.

| 카테고리          | 목표 재질             |
| ------------- | ----------------- |
| Concrete      | 콘크리트, 시멘트, 모르타르   |
| Stone         | 화강암, 현무암, 대리석, 사암 |
| Metal         | 철, 강철, 알루미늄, 구리   |
| Wood          | 원목, 합판, 나무껍질      |
| Ground        | 모래, 흙, 자갈, 진흙     |
| Fabric        | 면, 리넨, 울, 나일론     |
| Ceramic       | 타일, 도자기, 벽돌       |
| Plastic       | ABS, PVC, 고무      |
| Organic       | 가죽, 피부, 식물        |
| Sci-fi        | 패널, 복합장갑, 카본      |
| Liquid        | 물, 기름, 용암         |
| Environmental | 눈, 얼음, 이끼         |

재질 라이브러리의 수량보다 중요한 것은 생성 함수의 재사용성이다.

100개의 콘크리트 재질을 개별적으로 구현하기보다 하나의 충분히 표현력 있는 Concrete Generator를 구축하고 다양한 변형을 제공한다.

# **Part III. Poly Haven 90% 품질 달성 전략**

## **38. Reference Dataset System**

[Poly Haven Textures](https://polyhaven.com/textures?utm_source=chatgpt.com)를 기반으로 재질 참조 데이터셋을 구축한다.

Poly Haven의 CC0 에셋을 활용하되 데이터셋의 출처, 버전, 다운로드 해상도, 채널 구성 등을 기록한다.

```typescript
benchmark.reference(
  "concrete-reference-001",

  reference.source("polyhaven"),

  reference.baseColor(...),
  reference.normal(...),
  reference.roughness(...),
  reference.displacement(...),

  reference.physicalScale(...),
);
```

참조 이미지가 존재하는 제작 및 평가 환경과, 순수 함수만 배포하는 런타임 환경을 분리한다.

즉, Poly Haven 이미지 자체를 런타임에서 샘플링하여 품질 목표를 달성하는 방식은 순수 절차적 재질 벤치마크에서 제외한다.

## **39. Material Feature Extraction**

원본 이미지를 단순히 픽셀 배열로 비교하지 않고 다양한 특성으로 분석한다.

| 분석 항목                     | 측정 대상         |
| ------------------------- | ------------- |
| Color Histogram           | 색상 분포         |
| Color Palette             | 주요 색상 및 비율    |
| Spatial Frequency         | 디테일의 공간 규모    |
| Power Spectrum            | 주파수별 에너지      |
| Orientation               | 방향성           |
| Autocorrelation           | 반복 및 공간 상관성   |
| Local Contrast            | 국소 대비         |
| Edge Density              | 경계 및 균열       |
| Surface Gradient          | 표면 기울기        |
| Height Distribution       | 높이 분포         |
| Normal Distribution       | 표면 방향 분포      |
| Roughness Distribution    | 거칠기 분포        |
| Feature Size              | 기공, 입자, 패턴 크기 |
| Cross-channel Correlation | PBR 채널 간 상관성  |

예를 들어 목재를 분석하면 단순한 갈색 이미지가 아니라 다음과 같은 특성으로 분해할 수 있다.

[Moose Winooski's | Home](https://images.openai.com/static-rsc-4/r0EOd3U_cP57A87hDpxtaGQ9IFskqLB1i3jHh6WrmYy3NTwHZjzwo0e_oAY-TeKpMuB-rZKPPPEjtWdVRAXejrTWVIGyESnoNsWB6LJM2ms7bngkOvlTfNPhAdEdvZ3E--POupk3_xuGCdQHcqN97LhkDlfR1DqdiAv73thOSnc?purpose=inline)

[moosewinooskis.com](https://moosewinooskis.com/?utm_source=chatgpt.com)

나이테의 간격, 방향성, 섬유의 길이, 옹이의 분포, 색상 변화, 표면 기울기 및 거칠기 등이 각각 수학적으로 재현해야 할 목표가 된다.

## **40. Material Similarity Score**

90% 품질 목표를 측정하기 위해 Everlight Material Similarity Score를 정의한다.

\\[ EMSS=\sum\_{i=1}^{n}w_iS_i \\]

각 평가 항목은 0\~100점으로 정규화하며, 가중치의 합은 1이다.

| 평가 항목                   | 가중치 제안 |
| ----------------------- | ------ |
| 지각적 렌더링 유사도             | 25%    |
| 공간 주파수 유사도              | 15%    |
| 색상 분포 유사도               | 10%    |
| 구조 및 패턴 특성              | 15%    |
| Height / Normal 유사도     | 15%    |
| Roughness / Metallic 특성 | 10%    |
| 다중 조명 환경 일관성            | 10%    |
| 합계                      | 100%   |

EMSS 평가 시뮬레이터 — 가상의 측정값

# **91.2 / 100**

목표 점수 90 이상

통과

지각적 렌더링 (25%)

94

공간 주파수 (15%)

91

색상 분포 (10%)

96

구조 및 패턴 (15%)

87

Height / Normal (15%)

88

표면 반사 특성 (10%)

92

조명 일관성 (10%)

90

종합 점수 90 이상, 개별 항목 80 이상을 초기 통과 기준으로 가정한다.

평가 알고리즘에는 LPIPS, SSIM, Histogram Distance, Spectral Distance, Feature Distribution Distance 등의 지표를 활용할 수 있다.

단, SSIM이나 LPIPS는 공간 배치가 달라지면 불이익을 줄 수 있으므로 확률적으로 생성되는 재질에는 패치 기반 비교와 통계적 특성 비교를 병행해야 한다.

**EMSS 90점이 실제 인간의 시각적 판단에서 90% 유사함을 의미하도록 하려면 별도의 인간 평가를 통해 점수와 가중치를 보정해야 한다.** 위 가중치는 초기 설계안이다.

## **41. Multi-condition Rendering Benchmark**

재질의 품질은 텍스처 자체뿐 아니라 실제 렌더링 결과에서 평가한다.

[Raw Grey Concrete PBR Texture](https://images.openai.com/static-rsc-4/DDhiCb1UjQHTVajyHN_U7fOb5DN1EX2gD-SDBXuVKnPfz92KiP6Y0GxJCxx_6U7nHTSrO3z88_DLW9JFAsqVN_zfky_S0U9Q5WsJGV68uqYimHJT-jMVaNX2VF2ujmCNBngFV6KBhz5n8bARhxFcXjSkumfFUpbcy7qGjfylSTg?purpose=inline)

확산광

[CC0 Public Domain Textures / 11](https://images.openai.com/static-rsc-4/oAOJl_PfWw6_lljHkaUxhMKBVNUg4PSPLS_W7aC_5LTNfnCqlYDV2bpywRCMT7qhQq-TNI-qqfSjYzgzvcdVdMLj7hTKBKZ2q4xziqty8IOUFQEE7NzWY9uQUjZZZvtzDUMlqbZm6u2PLkNlxLvvT6yF22wYSO6AZDai4oVhe3M?purpose=inline)

방향광

[Stone (concrete) sphere against a sky background](https://images.openai.com/static-rsc-4/MAa_lzeQTxnceGkybJk1GikkDaeRjEjyDW6tkgckYMDVz7uTDcu3Blbsqa5_Fw_4gzS9Xb6nnLXMoGtUYqcUZJmENyJL5qe_fD79F1ezHr2Pg3AgbMAZFgNgVZPux8_6Yzx8JAefgoN-vOFPkycgnTdmUpmQY8wynohdTlTJEi2rY9gNN-eIy9rfbSAXKVm8?purpose=inline)

HDRI

[Concrete Note in Perfumery | Première Peau](https://images.openai.com/static-rsc-4/TzarhPP39UAz6QTN_H_dggd5Qk2Qd_luiiouTqRe2u4bVh8iXkYG2lydrjTsINl83aGQyWIIx1caiig_237rtc6NC04n4sxHTLI3HnG6EqXs5RiPltFBXmj5BI_jpau2zWioKB-RV5svzkTohsV8H25qDA5C8W4YTNBEHW4FNLc?purpose=inline)

근접 관측

[Yıpranmış Mat Panel Beton Doku - Poliigon](https://images.openai.com/static-rsc-4/j0ERvLxJQGXFrZcCwF8C8O1vPU09VawLT4rqtIJiq3fGHYtSQDnXgSnDhAsE_J4ef8il4Jqn0H0VxbKz9AMBU42UswuYUvKk0H_fosvitVD1H6hDF5LZFeZXYWONYxuJ0mU3mjSU67QtXxPji8-6f0UQaPHlZcBErnZyH8uGiBg?purpose=inline)

평면

[Concrete 01 - 8K Scan 3D Texture by abowen3d](https://images.openai.com/static-rsc-4/LIY3Sac6N94pfL4reox5R8Af6sEUqTqJEo2yjFvl2XAkvgy1J5dRWQFsZCcZqhiPmICXGcOdVvmlyId0uJw8gGHDbXd8e0uOk9sJ6kwc6PuAv5cU8daNgfNNI4PdbUZrFiHjvQNPOG7Usrn_6TDOWdjABYrnpO4CdXjcIhzzjD0?purpose=inline)

곡면

동일한 Renderer, 조명, 카메라, 노출, Tone Mapping, 지오메트리 조건에서 참조 재질과 절차적 재질을 비교한다.

| 평가 변인 | 조건                         |
| ----- | -------------------------- |
| 해상도   | 512, 1K, 2K, 4K, 8K        |
| 조명    | Diffuse, Directional, HDRI |
| 관측 거리 | Macro, Near, Medium, Far   |
| 지오메트리 | Plane, Sphere, Cube, Torus |
| 각도    | 정면, 측면, Grazing            |
| Seed  | 최소 5개 변형                   |
| 실행 방식 | Direct, Baked, Hybrid      |

특정 조명에서만 유사한 재질이 아니라 다양한 조건에서 일관되게 유사한 재질을 목표로 한다.

## **42. Inverse Procedural Material Generation**

참조 재질을 분석하고 이를 생성할 수 있는 수학적 함수와 파라미터를 역으로 탐색한다.

[Granite Stone Block Wall Texture, Gray - Poliigon](https://images.openai.com/static-rsc-4/jTtPbuJnZFjnxu4bmrCRijYzeBwm2LmQRZp2EKreM7BAiIXOvTWSRFbZ0KnRJsd_EoYibFMfXLl1dJ1vdVsa6GEUfbhLb6RN2_RiJiJGNG37D42HCOHu48HMta8ixBh9sBHXEvO4a5Ro03OvTUic8jvyjdxSENsv12OUXPq7gs8?purpose=inline)

Reference

[Raw Granite Substance Material on Substance 3D Community Assets](https://images.openai.com/static-rsc-4/-14ern-rOs2VlxOLFMWETNaUEzoPXRHnPEWTtKL3C8kVbQWcjOiN6MM2KgflRMtSv3bGg0CviP5J_XinU9KJ6HCa-Wm7g5xPuPiWtHr6T_8hmWfs_7FFlBL1WTUSFQ-OgnYiqNjSTaa5bHFzpjGT9CkNImgAgwnbj5sbQTbvDak?purpose=inline)

Generated Candidate

**Feature Difference / Loss**

색상 · 구조 · 주파수 · 표면 · 렌더링 오차

**Structure Search**

함수 선택 및 합성 변경

**Parameter Search**

수치 및 분포 최적화

**Updated Declarative Material**

새로운 함수 그래프 및 파라미터

목표 품질까지 반복

최적화는 두 가지 문제로 분리한다.

### **42.1. Structure Optimization**

어떤 함수를 어떤 방식으로 합성할지 결정한다.

- Noise 유형 변경
- Detail 계층 추가
- Domain Warp 적용
- Mask 구조 변경
- 재질 레이어 추가
- 새로운 사용자 정의 함수 합성

### **42.2. Parameter Optimization**

정해진 함수 구조에서 최적의 파라미터를 탐색한다.

- Noise Frequency
- Octave
- Gain
- Lacunarity
- Color Ramp
- Pore Density
- Roughness
- Warp Strength
- Layer Thickness

미분 가능한 연산에는 Gradient-based Optimization을 활용하고, 그렇지 않은 연산에는 CMA-ES, Bayesian Optimization, Evolutionary Search 등의 방법을 활용할 수 있다.

## **43. Multi-objective Optimization**

품질만을 목표로 하면 지나치게 복잡한 재질 코드가 생성될 수 있다.

따라서 품질, 실행 비용, 선언 크기를 동시에 고려한다.

\\[ L=\alpha L\_{quality} +\beta L\_{gpu} +\gamma L\_{size} +\delta L\_{complexity} \\]

| 최적화 항목           | 목적                   |
| ---------------- | -------------------- |
| Quality Loss     | 참조 재질과의 차이 감소        |
| GPU Cost         | 실행 시간 감소             |
| Definition Size  | 선언 데이터 크기 감소         |
| Graph Complexity | 연산 복잡도 감소            |
| Memory Cost      | 중간 리소스 감소            |
| Generalization   | 다양한 Seed와 형태에서 품질 유지 |

64점72점80점88점96점00.61.11.72.2

가상의 품질·비용 탐색 결과. 실제 구현에서는 하드웨어별 측정값으로 Pareto Frontier를 구성한다.

품질이 90점을 넘는 후보 중 실행 비용과 선언 크기가 작은 재질을 선택할 수 있어야 한다.

## **44. AI Autonomous Material Research**

Everlight의 AI Native 역량을 재질 연구에 활용한다.

AI는 단순히 머티리얼 코드를 한 번 작성하는 것이 아니라 실험하고 개선할 수 있어야 한다.

```typescript
research.define(
  reference("polyhaven/concrete"),

  objective.quality(
    score.atLeast(90),
  ),

  objective.minimize(
    metrics.gpuTime(),
    metrics.definitionSize(),
  ),

  constraints(
    texture.externalAssets(false),
  ),

  search.structure(),
  search.parameters(),

  termination.budget(
    iterations(1000),
  ),
);
```

AI의 연구 과정은 다음과 같다.

1. 참조 재질의 특성을 분석한다.
2. 사용 가능한 Operation과 함수 계약을 조회한다.
3. 초기 재질 후보를 선언한다.
4. GPU에서 재질을 생성하고 렌더링한다.
5. 참조 재질과 비교하여 점수를 측정한다.
6. 품질에 영향을 미치는 연산을 분석한다.
7. 함수 구조와 파라미터를 수정한다.
8. 목표 품질 또는 실험 예산에 도달할 때까지 반복한다.
9. 최적의 후보와 실험 이력을 저장한다.

이것은 Everlight 자체가 재질 제작 도구인 동시에 **절차적 재질 연구를 위한 실험 플랫폼**이 되는 구조다.

## **45. Benchmark Dataset 분리**

특정 참조 이미지에만 과도하게 최적화되는 것을 방지해야 한다.

| 데이터셋            | 역할                |
| --------------- | ----------------- |
| Development Set | 생성 함수 개발          |
| Validation Set  | 파라미터 및 평가 기준 조정   |
| Holdout Set     | 새로운 재질에 대한 표현력 검증 |
| Regression Set  | 기존 재질의 품질 저하 방지   |
| Stress Set      | 극단적 해상도 및 공간 조건   |

Holdout 재질에서는 기존 연산 라이브러리만 사용하여 새로운 재질 정의를 제작하도록 한다.

새로운 참조 이미지마다 엔진 내부에 전용 알고리즘을 추가해야 한다면 범용 재질 제작 환경으로서의 성공이라고 보기 어렵다.

# **Part IV. 선언형 제작 API**

## **46. 콘크리트 재질 전체 선언 예시**

다음은 최종적으로 제공하고자 하는 사용 경험을 표현한 예시다.

```typescript
import {
  material,
  field,
  noise,
  fractal,
  surface,
  domain,
  detail,
  color,
  math,
  parameter,
  normal,
  unit,
} from "everlight-engine";

const macro = detail.macro(
  fractal.fbm(
    noise.simplex(),
    {
      octaves: 5,
      gain: 0.5,
    },
  ),
  domain.scale(unit.meters(1.2)),
);

const aggregate = surface.aggregate(
  parameter.float("aggregateDensity", 0.65),

  surface.particleSize(
    unit.millimeters(0.5),
    unit.millimeters(8),
  ),
);

const pores = surface.pores(
  parameter.float("poreDensity", 0.4),

  surface.poreSize(
    unit.millimeters(0.05),
    unit.millimeters(1.5),
  ),
);

const cracks = surface.cracks(
  parameter.float("crackDensity", 0.12),
  surface.width(unit.millimeters(0.4)),
);

const height = field.combine(
  math.multiply(macro, 0.001),
  math.multiply(aggregate, 0.002),
  math.multiply(pores, -0.0004),
  math.multiply(cracks, -0.003),
);

export const concrete = material.define(
  "weathered-concrete",

  domain.objectSpace(),

  material.baseColor(
    color.ramp(
      macro,
      [
        [0.0, "#77736E"],
        [0.5, "#A29F98"],
        [1.0, "#C1BEB5"],
      ],
    ),
  ),

  material.height(height),

  material.normal(
    normal.fromHeight(height),
  ),

  material.roughness(
    math.remap(aggregate, 0.65, 0.95),
  ),

  material.metallic(0),
);
```

이 코드는 실제 Everlight API를 확인한 구현 코드가 아니라 목표 API를 설명하는 설계 예시다.

## **47. 고수준 재질 제작 API**

모든 사용자가 Noise, SDF, Field 수준에서 재질을 제작할 필요는 없다.

```typescript
const concrete = material.define(
  "concrete",

  materials.concrete(
    aggregate.density(0.65),
    pores.density(0.4),
    weathering.age(15),
    cracks.density(0.12),
  ),
);
```

동일한 시스템에서 저수준 함수 합성과 고수준 재질 선언을 모두 제공한다.

Level 4 — Material Preset

concrete, marble, steel, fabric

Level 3 — Surface Features

pores, scratches, corrosion, grain

Level 2 — Procedural Composition

fractal, warp, pattern, simulation

Level 1 — Mathematical Primitives

noise, field, distance, math, sampling

상위 레벨의 함수는 하위 레벨의 합성으로 구성한다.

AI 역시 필요에 따라 높은 추상화 수준에서 시작하고, 품질이 부족한 부분만 하위 함수 수준으로 내려가 수정할 수 있어야 한다.

## **48. CLI 및 API Discovery**

AI가 재질을 제작하기 위해 전체 코드베이스를 읽을 필요가 없어야 한다.

기존 Everlight의 API Discovery 설계에 재질 도메인을 포함한다.

```bash
everlight api search noise
everlight api describe noise.simplex

everlight material list
everlight material inspect concrete

everlight material compile concrete

everlight material render concrete \
  --resolution 2048

everlight material bake concrete \
  --resolution 8192

everlight material benchmark concrete \
  --reference polyhaven/concrete

everlight material optimize concrete \
  --target-score 90

everlight material profile concrete
```

각 함수에 대해 입출력 타입, 의미, 사용 예시, 실행 비용, 지원 백엔드, 합성 제약 등을 조회할 수 있어야 한다.

CLI 명령 역시 목표 인터페이스이며 기존 명령 체계에 맞추어 조정해야 한다.

## **49. Material Observability**

재질 제작 과정에서도 관측성이 기본 제공되어야 한다.

| 메트릭                       | 목적         |
| ------------------------- | ---------- |
| material_compile_duration | 컴파일 비용     |
| material_shader_duration  | GPU 실행 시간  |
| material_bake_duration    | 텍스처 생성 시간  |
| material_operation_count  | 연산 복잡도     |
| material_cache_hit_ratio  | 캐시 효율      |
| material_memory_bytes     | 메모리 사용량    |
| material_tile_generation  | 타일 생성 비용   |
| material_similarity_score | 품질 평가      |
| material_definition_bytes | 선언 크기      |
| material_parameter_count  | 조절 가능한 복잡도 |

별도의 Grafana 서버 없이도 에디터와 CLI에서 확인할 수 있어야 한다.

GPU 타이밍 기능을 지원하지 않는 장치에서는 측정 가능 범위를 명확하게 표시하고 CPU 측정값을 GPU 실행 시간으로 오인하지 않도록 한다.

## **50. Export & Interoperability**

절차적 재질은 Everlight 내부에서만 사용할 필요가 없다.

| 출력 형식         | 목적            |
| ------------- | ------------- |
| PNG           | 일반 텍스처        |
| EXR           | 고정밀 및 HDR 데이터 |
| KTX2          | 압축 텍스처 배포     |
| glTF Material | 다른 엔진과 호환     |
| MaterialX     | 재질 그래프 교환     |
| WGSL          | WebGPU 셰이더    |
| JSON IR       | 구조화된 재질 정의    |
| TypeScript    | 선언형 소스 코드     |

MaterialX 등 외부 재질 포맷과의 호환은 공통 의미를 가진 연산부터 지원하며, 모든 Everlight 연산을 손실 없이 변환할 수 있다고 가정하지 않는다.

# **Part V. 구현 우선순위 및 성공 판단**

## **51. 개발 로드맵**

P0

**Mathematical Foundation**

Field, Noise, SDF, Domain, Math, 공통 IR 통합

산출물: 기본적인 절차적 표면 생성

P0

**Material Compiler & Execution**

WGSL 생성, GPU Compute, PBR 출력, 베이킹

산출물: 실제 게임에서 사용 가능한 재질

P1

**Authoring Environment**

노드 그래프, 코드 투영, 채널 미리보기, Inspector

산출물: 반복적인 재질 제작 환경

P1

**Poly Haven Benchmark**

참조 데이터셋, 특성 분석, EMSS, 비교 렌더링

산출물: 품질의 정량적 검증

P2

**Substance-class Operations**

Slope Blur, Flood Fill, Tile Sampler, 고급 필터

산출물: 복잡한 자연물 및 인공물 제작

P2

**Inverse Material Research**

함수 탐색, 파라미터 최적화, AI 연구 루프

산출물: 90점 이상의 재질 후보 자동 탐색

P3

**Adaptive Runtime**

Hybrid Evaluation, Multi-rate, Virtual Texture

산출물: 대규모 게임 월드 적용

P4

**Advanced Physical Materials**

침식, 확산, SSS, Anisotropy, 복잡한 표면 물리

산출물: 고급 AAA 재질 제작 역량

## **52. 초기 벤치마크 대상**

처음부터 모든 Poly Haven 재질을 재현하는 것을 목표로 하지 않는다.

수학적으로 서로 다른 특성을 가진 대표 재질을 선정하여 표현력을 검증한다.

| 순서 | 재질      | 검증 역량                      | 난이도   |
| -- | ------- | -------------------------- | ----- |
| 1  | 콘크리트    | Noise, Pore, Multi-scale   | 중     |
| 2  | 벽돌      | Pattern, SDF, Layer        | 중     |
| 3  | 대리석     | Domain Warp, Vein          | 중     |
| 4  | 모래      | Distribution, Micro Detail | 중     |
| 5  | 브러시드 메탈 | Directionality, Anisotropy | 중     |
| 6  | 녹슨 금속   | Mask, Layer, Corrosion     | 중상    |
| 7  | 직물      | Weave, Fiber, Micro Normal | 상     |
| 8  | 목재      | Grain, Ring, Knot          | 상     |
| 9  | 암석      | Fracture, Erosion, Layer   | 상     |
| 10 | 숲 바닥    | 복합 요소 배치, 형태 다양성           | 매우 높음 |

숲 바닥처럼 고유한 나뭇잎과 나뭇가지의 형태가 중요한 재질은 Procedural Geometry System과 함께 해결해야 할 수 있다.

## **53. 품질 성숙도 모델**

Level 1 — Mathematical Texture

40+

기본 노이즈와 기하학 패턴 생성

Level 2 — Procedural PBR

60+

물리 기반 채널과 다중 디테일 합성

Level 3 — Production Material

75+

실제 게임 제작에 활용 가능한 재질

Level 4 — Reference-grade Material

90+

Poly Haven 참조 품질에 근접

Level 5 — Autonomous Material Research

95+

AI가 새로운 재질을 연구하고 품질과 성능을 최적화

EMSS 기반으로 제안한 성숙도 목표이며 실제 측정 결과는 아니다.

Level 5는 단순히 품질 점수가 높다는 의미가 아니다. 새로운 참조 재질에 대해서도 AI가 독립적으로 제작하고 개선할 수 있어야 한다.

## **54. 최종 성공 기준**

| 평가 영역     | 목표                            |
| --------- | ----------------------------- |
| 참조 품질     | 선정된 벤치마크에서 EMSS 90 이상         |
| 개별 품질 지표  | 각 항목 80 이상                    |
| 인간 평가     | 블라인드 비교에서 사진 기반 재질과 경쟁 가능한 품질 |
| 순수 절차적 생성 | 외부 래스터 이미지 의존성 없음             |
| 재질 선언 크기  | 일반적인 재질당 100 KiB 이하 목표        |
| 해상도       | 512\~8K 이상 재평가                |
| 재현성       | 동일 실행 조건과 Seed에서 허용 오차 내 재현   |
| 형태 독립성    | 복수 지오메트리에서 사용 가능              |
| 재사용성      | 재질 변형 및 함수 합성 가능              |
| 제작 환경     | Code, Graph, Inspector 동기화    |
| 실시간 성능    | 지정된 하드웨어와 장면에서 GPU 예산 충족      |
| AI 제작     | 함수 조회부터 제작·평가·개선까지 자동화        |
| 확장성       | 사용자 정의 연산과 재질 함수 지원           |
| 일반화       | Holdout 재질에서도 목표 품질 검증        |

초기 연구 목표는 대표 재질 10종을 대상으로 하고, 이후 재질 유형별 참조 데이터셋을 확대한다.

모든 재질 유형에서 90점을 달성할 수 있는지는 연구를 통해 검증해야 한다.

## **55. 기존 Everlight 시스템과의 통합**

| 기존 설계 영역             | 재사용 및 확장 방향     |
| -------------------- | --------------- |
| IR                   | 재질 연산의 공통 의미 표현 |
| Operation            | 수학 및 재질 연산 합성   |
| Collection           | 패턴 배치 및 요소 분포   |
| Math                 | 공통 수학 함수        |
| Runtime              | 실행 계획 및 리소스 관리  |
| Multi-rate Execution | 재질별 갱신 주기       |
| Reactive Context     | 동적 재질 파라미터      |
| Render Graph         | 재질 생성 및 렌더링 패스  |
| GPU Resource         | 텍스처 및 버퍼 관리     |
| Asset System         | 재질 선언과 생성 결과 관리 |
| Procedural Modeling  | 지오메트리와 재질 통합    |
| Projection           | 코드와 노드 그래프 동기화  |
| Shared Selection     | 표현 간 선택 공유      |
| Observability        | 품질 및 실행 비용 분석   |
| API Discovery        | AI의 함수 탐색       |
| CLI                  | 제작, 베이킹, 연구 자동화 |

별도의 Substance 복제 시스템을 만드는 것보다 기존 Everlight의 범용 기능을 재사용하고 부족한 재질 연산을 확장하는 방향을 우선한다.

## **56. 주요 기술적 위험**

| 위험               | 대응 방향                      |
| ---------------- | -------------------------- |
| 사진 기반 품질 미달      | 참조 특성 분석 및 반복 최적화          |
| 과도한 GPU 연산       | 베이킹, 하이브리드, 캐시             |
| 셰이더 코드 폭증        | 연산 분할 및 컴파일러 최적화           |
| 반복 패턴 노출         | 확률적 배치 및 공간 변형             |
| 고주파 앨리어싱         | 주파수 제한 및 적응형 필터링           |
| PBR 채널 불일치       | 공통 Surface Field 기반 생성     |
| AI의 과도한 함수 합성    | 복잡도 및 실행 비용 제약             |
| 특정 이미지 과적합       | Holdout 및 다중 Seed 검증       |
| 하드웨어별 결과 차이      | 참조 구현 및 허용 오차 검증           |
| 전역 연산의 타일 경계     | 전처리, 경계 데이터, Halo Sampling |
| 평가 점수와 인간 판단 불일치 | 블라인드 평가 기반 점수 보정           |

특히 사진에 포함된 고유한 정보를 작은 수학적 선언으로 완벽하게 복원할 수 있다는 가정은 하지 않는다.

Everlight의 목표는 동일한 사진을 압축하여 복원하는 것이 아니라, 동일한 종류의 재질을 충분히 사실적으로 생성할 수 있는 범용 제작 역량을 확보하는 것이다.

## **57. 가장 먼저 구현해야 할 One Thing**

**Poly Haven 참조 재질 하나를 선언형 코드만으로 재현하고, 품질을 측정하며, 반복적으로 개선할 수 있는 완전한 수직 실행 경로를 구축한다.**

[Concrete Wall 005 Texture • Poly Haven](https://images.openai.com/static-rsc-4/4dvQMgnIWrdAhDkMZ7tqlS21bjtKld3c57L6Gx6z8e2n-tqbuCdPXxywzZbdNtPu6T9WaDPoie0aYkQGR_532vI-bpJcVum8wxiu3F9xDxt4qFPM3RWiwZGBDA9AbJCDYECPbSRUGQNZzjvSstKkSp1s0p3hIaap2mnquayzY68?purpose=inline)

참조 콘크리트

[Concrete Bare Substance Material on Substance 3D Community Assets](https://images.openai.com/static-rsc-4/j0H8ATgu47QVDg_-2XoZ8BlY3Na5V5DPMA0j7iOO_jGVEHtq-g0ap2oWYCSIddA8fdK-nU5pOxEoksF9I7QHXtljtycGg3QlBIuzC-6RXhLzD7Oddhd1LnS23GFTzR3ggrPGsB6QQhvpwNCK_zBiJzPj0yW-3FtJ4MOEIRjWJVs?purpose=inline)

절차적 생성 목표

1. Poly Haven 콘크리트 재질 선정
2. Field 및 기본 수학 연산 정의
3. 선언형 코드에서 Material IR 생성
4. WebGPU 기반 PBR 채널 생성
5. 동일한 환경에서 참조 재질과 비교 렌더링
6. 품질 및 GPU 비용 측정
7. AI 기반 함수 및 파라미터 반복 개선
8. EMSS 90 이상 달성 여부 검증

처음부터 수백 개의 노드와 완성된 에디터를 구현하기보다 이 경로를 먼저 완성하는 것이 중요하다.

콘크리트 하나에서 성공하면 부족한 연산을 실제 필요에 따라 발견할 수 있고, 이후 대리석, 금속, 목재, 직물로 확장하면서 자연스럽게 Substance급 연산 라이브러리를 구축할 수 있다.

## **58. 최종 비전**

Everlight에서 재질은 더 이상 고정된 이미지 파일이 아니다.

재질은 공간, 시간, 물리적 특성, 환경 및 게임 상태에 반응하는 실행 가능한 선언이다.

| 기존 에셋 중심 제작 | Everlight 생성 원리 중심 제작 |
| ----------- | --------------------- |
| 모델 파일       | Procedural Geometry   |
| 텍스처 파일      | Procedural Material   |
| 애니메이션 파일    | Procedural Animation  |
| 환경 에셋 배치    | Procedural World      |
| 이펙트 이미지     | Procedural VFX        |
| 수동 에셋 제작    | AI 기반 선언 및 최적화        |

이 시스템이 충분히 성숙하면 AI는 다음과 같은 요구사항을 받았을 때 외부 텍스처를 검색하고 다운로드하는 대신 직접 재질의 생성 원리를 작성할 수 있다.

> 300년 동안 모래바람에 노출된 백색 콘크리트 메가스트럭처. 멀리서 보면 매끈하고 미니멀하지만, 가까이 접근하면 미세한 기공과 광물 입자, 침식 흔적이 드러난다.

[Alien Brutalist Architecture](https://images.openai.com/static-rsc-4/AZaPT_6v4i6PhL8ZYhu3FfbHYvr5DFj7o5GY_dC-FQDKIggdc4hgqrQcy_weZHmKf7D99WL9iTdWwRAwMbekL4M7a_aBR3KWIkoORgMsMn8yZhQ9DNe-zJwF9H7DHmmWsGkoxv1B478smcogSCCIyiYIGJ5jlQ3CMDbJE9ggxLQ?purpose=inline)

[Background](https://images.openai.com/static-rsc-4/OR97dwxbB5b1la2SvIH0amIofP64zDkQbEqPjCqYArAC2ANcPXMwstQD-NktkrMkSTp6tn1QDayHAINqQzpVvdr-Sae7VdwJYQgH5nbNN0gE7yZjUxaLWx9nbKqylMW1WxTuFBlPPKa7YNgedIT1uVSZ0ZUn-5nXZgCP8mxygv0OPBx42JqRJohG9aYQEYIL?purpose=inline)

[Pin su entrance](https://images.openai.com/static-rsc-4/jkRlr3iqHtS-K6cYirDqLZ4U8KF_ZPS7_lwT4eBFPFKQXjfMINoM1WSCAKJfRj3AEhKR4w40_IxvgaCCukCAzymNQe1BRBLeV0BrG4bKZHtEhs_SJu5eVXpzTdc6_2F2AtpcPsBMWSCB8H5dxtDffu909LIre4pBlEUDBLHZ4gU?purpose=inline)

11

AI가 이러한 요구사항을 Noise, Field, Surface, Layer, Simulation 등의 선언형 함수로 분해하고, 실제 렌더링 결과를 평가하며 품질을 개선할 수 있는 환경을 제공하는 것이다.

**Everlight의 최종 목표는 Substance Designer와 유사한 노드 에디터를 만드는 것이 아니라, Substance Designer 수준의 재질 표현력을 선언형 코드와 AI가 직접 활용할 수 있도록 만드는 것이다.**

이번 제안서는 총 58개 장으로 구성했으며, 기존 Everlight의 설계 방향을 기반으로 작성했다. 실제 코드베이스 조사 및 Poly Haven 비교 실험은 아직 수행하지 않았으므로 API, 품질 점수, 성능 목표는 신규 설계 제안으로 구분한다.

&#x20;Horizon feature 폴더에 제안서 저장