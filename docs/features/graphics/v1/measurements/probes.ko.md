# 소형 입력과 타이머 신뢰도

[측정 조건](../measurement.ko.md) · [입력과 마스크 지문](input.json) · [실행별 수치](probes.json.gz) · [추출기](../../../../../examples/rendering/graphics/probes.ts)

Apple M1 Max 32 GiB, Darwin 25.2.0, Chrome 159.0.8154.113, Node 22.16.0에서 실행했다. WebGPU는 Apple Metal, WebGL 2는 ANGLE Metal이며 두 장치 모두 `fallback:false`다. 아래 값은 주행 비용과 별개인 `physical/wide` 낮 장면이다.

| 경로 | 출력 | 유효 1회차 | 유효 2회차 | GPU p95 (ms) |
| --- | --- | ---: | ---: | --- |
| WebGPU | 160×90 | 120/120 | 120/120 | 27.460, 27.697 |
| WebGPU | 320×180 | 120/120 | 120/120 | 30.807, 30.854 |
| WebGL 2 제출 종료 | 160×90 | 8/120 | 미진행 | 보류 |
| WebGL 2 flush 직전 종료 | 160×90 | 13/120 | 13/120 | 보류 |
| WebGL 2 flush 직전 종료 | 320×180 | 5/120 | 1/120 | 보류 |

두 API에서 필드 16픽셀의 0.2→0.8 전환 오차는 최대 1.20×10⁻⁸ 미만이었다. 소형 하늘, 셀 16개, 평면과 배경 AO 1, 모서리 AO 0.92549를 확인했다. 구름을 가리기 전후의 표면과 공중 직접광은 (40, 50)에서 (10, 12.5)로 바뀌었다. 두 장치에서 낮 장면 1회와 연속 5회도 정상 종료했다.

### WebGL 2의 결측 원인

결측은 모두 `range`다. 한 제출을 감싸는 `TIME_ELAPSED_EXT`가 CPU 인코딩 시작부터 GPU 울타리 완료까지 걸린 시간보다 0.35 ms 넘게 길었다. 엔진 내부 교대 타이머를 끄고, [한 번의 flush를 확인하고 그 직전에 쿼리를 닫아도](../../../../../examples/rendering/graphics/webgl.ts) 쿼리/벽시계 비의 중앙값은 각각 1.828, 1.818, 2.003, 1.982였다. 별도 OpenGL 백엔드는 이 Chrome에서 컨텍스트를 만들지 못했다.

상위 ANGLE 소스에서는 [Metal 명령 버퍼별 시작과 끝](https://github.com/google/angle/blob/main/src/libANGLE/renderer/metal/mtl_command_buffer.mm#L667-L670)의 차를 [경과 쿼리에 누적](https://github.com/google/angle/blob/main/src/libANGLE/renderer/metal/mtl_command_buffer.mm#L777-L789)한다. [패스 수 제한](https://github.com/google/angle/blob/main/src/libANGLE/renderer/metal/mtl_common.h#L120-L123)에 따라 [중간 제출](https://github.com/google/angle/blob/main/src/libANGLE/renderer/metal/ContextMtl.mm#L1716-L1725)도 가능하다. 같은 쿼리 안에 중첩된 버퍼 시간이 더해졌을 가능성이 있다. 설치된 바이너리의 정확한 소스와 개별 버퍼 구간은 확인하지 못했으므로 가설로 남긴다.

유효 시간 기준은 각 회차 114/120 이상이다. 쿼리를 임의로 반감하거나 CPU 시간으로 대체하지 않는다. `--commands --diagnostic`은 장치 이상 없이 입력을 완주한 경우에만 720p까지 화면과 결측을 조사한다. 이 경로에서 얻은 시간은 채택 근거로 쓸 수 없다.

### 재현과 원자료

새 작업 사본에서 [실행 순서와 중단 조건](../measurement.ko.md#stop)을 먼저 확인한다. `node --import tsx examples/rendering/graphics/run.ts` 뒤에 `freeze`, `gates webgpu`, `gates webgl2`를 각각 붙인다. 별도 진단은 `gates webgl2 --commands`와 `gates webgl2 --commands --diagnostic`을 사용했다. 실패한 원래 회차는 그대로 두고 별도 디렉터리에 기록한다.

`node --import tsx examples/rendering/graphics/probes.ts`가 잠금 충돌·생성 실패를 포함한 보고서와 입력 명세를 추출한다. 압축을 풀면 `columns` 순서로 회차별 4×30개 표본이 있다. 첫 열 `seq`는 뷰마다 1부터 다시 시작한다. `gpuMs`가 비어 있으면 `missing`을 확인한다. 구형 제출 종료 경로는 원시 쿼리 수집을 추가하기 전이라 `rawQueryMs`가 없다. 위 송신 번호와 실행 식별자는 원본에서 가져왔다.
