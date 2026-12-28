# Graphics v3 원경을 같은 장면에서 비교하기

저장소 루트에서 `npm run demo:graphics`를 실행하고 [D01 비교판](http://127.0.0.1:5198/rendering/demos/?d=D01&far=1&h=1080&profile=1)을 연다. 원래 HUD에서 장면을 바꾸면 D01·D07·D08·D20에서만 원경 비교가 활성화된다. 다른 장면에서는 비교용 호스트를 만들지 않는다.

| 바꿀 값 | 효과 |
| --- | --- |
| `far=1` | [비교 원본](../valley/comparison.ts)의 암석·절벽·지면을 첫 카메라에 맞춰 월드에 고정한다. 네 가지 형상과 지형을 기존 깊이와 G-buffer에 그린다. |
| `far=0` 또는 생략 | 기존 경로를 쓴다. 이전과 동일한 시점으로 비교하려면 원본 화면의 가로세로비도 16∶9로 고정한다. |
| `h=1080` · `h=2160` | 비교판을 각각 1920×1080 · 3840×2160 원본 격자로 그린다. 다른 크기의 브라우저에서는 CSS 표시 영역만 맞춘다. |
| `api=webgpu` · `api=webgl2` | API를 선택한다. |
| `profile=1` | 기존 프로파일러를 열어 제출 비용과 패스 구성을 확인한다. |

D07에서 복원 방식을 두 번 전환해 같은 계획으로 돌아오는지 확인한다. 해상도 변경 동작 중에도 비교판은 원본 격자를 유지한다. 입력 기록의 `events[].far.owners`는 제출에 등록된 토큰 수다. 가림을 통과한 개별 물체 수와 구별한다. 이 장면은 새 형상과 기존 장면의 결합을 확인하는 비교 입력이다. 64km 월드 전체의 품질과 성능은 [별도 판정](../../../docs/features/graphics/v3/acceptance.ko.md)을 따른다.

[기록 장치 시험](far.test.ts)은 기본 계획의 보존·원복, 원경 패스 실행, 토큰 등록, 해상도와 자원 해제를 확인한다. 실제 GPU의 픽셀과 속도 판정은 포함하지 않는다.

```sh
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --test examples/rendering/demos/far.test.ts
```
