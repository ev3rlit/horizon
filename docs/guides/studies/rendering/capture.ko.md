# 소프트웨어 렌더러에서 고해상도 PNG를 저장할 때

[비구름 아래 이끼밭](../../../references/worlds/rainline.json)과 [구름 사이의 빛](../../../references/worlds/cloudbreak.json)을 독립 앱에서 시험했다. Linux x64 VM의 vCPU는 네 개이고 물리 GPU가 없다. Electron 45.7.0을 Xvfb에서 실행하고 `--software --webgl`로 ANGLE SwiftShader WebGL 2를 사용했다. 이 실험의 질문은 **그림과 화질 설정을 그대로 둔 채 독립 앱의 기준 캡처를 끝낼 수 있는가**다.

## 어디서 실패했나

1. 1,152×480의 **P** 미리보기는 정상이다. Studio에서 색을 바꾸거나 태양을 돌린 뒤 월드 파일을 저장할 수 있다. 재실행한 Player에서도 미리보기와 같은 그림을 얻는다.
2. 같은 시점에서 **Shift+P**로 2,592×1,080을 요청하면 간헐적으로 `WebGL Device Lost`가 발생했다. 편집 뒤 처음 발견했지만 아무 편집 없이 앱을 시작하고 기준 캡처만 요청해도 재현됐다. Linux에서 GPU 자식 프로세스의 비정상 종료 코드가 512였다. 같은 시간에 cgroup의 OOM과 OOM kill 기록은 증가하지 않았다.
3. 수면 반사를 생략하면 첫 구도의 화면이 바뀌지 않으면서 삼각형을 적게 제출할 수 있었다. 그래도 고해상도 실패는 재현됐다. 같은 월드를 별도 Chromium에서 `Runtime.capture`로 그리면 원래 크기로 출력할 수 있었다. 하드웨어 고장이나 특정 셰이더의 오류로 단정할 근거가 없다.

## 캡처를 나눠 본 실험

[수정 전 빌드](https://github.com/ev3rlit/horizon/commit/8c60aa5081c807006142b7195aaddbc7581fb271)의 복사본에서 Player를 실행하고, 캔버스와 WebGL 호출을 관찰했다. 0프레임 `field`에서 P로 미리보기를 읽은 뒤 Shift+P를 요청했다. `cloudbreak-side`는 [조명 실습](../../world/photo-worlds.ko.md)의 방위각 12°와 고도 23°로 저장한 파일이다. 모두 첫 드로우부터 렌더러 프로세스의 `performance.now()`로 잰 경과 시간이다. GPU 타임스탬프와 구분해야 한다.

| 월드 | 작업을 나눈 방법 | 관찰 결과 |
|---|---|---|
| 측면광 | 기존 `canvas.toBlob` | 약 18초 뒤 장치 손실 |
| 측면광 | `PIXEL_PACK_BUFFER`에 읽고 펜스로 완료 확인 | 1 ms 이내에 읽기를 예약했지만 약 19초에 장치 손실 |
| 측면광 | 여러 드로우 사이에 `flush`와 `finish` 호출 | 개별 대기가 10 ms를 넘지 않았고 약 18초에 장치 손실 |
| 측면광 | 여덟 곳에서 한 픽셀씩 동기로 읽기 | 21.705초에 인코딩 콜백. 비교 PNG와 동일 |
| 측면광 | 지형 직전에 한 픽셀만 읽기 | 20.847초에 인코딩 콜백. 비교 PNG와 동일 |
| 이끼밭 | 지형 직전에 한 픽셀만 읽기 | 30.129초에 인코딩 콜백. 비교 PNG와 동일 |

[여섯 시도의 기록](../../../measurements/v0.2.0/software-readback.json)에 각 파일의 해시와 사건 순서를 남겼다. `toBlob queued`는 동기 호출이 돌아온 시각이고 `done`은 콜백이 실행된 시각이다. 콜백이 뒤늦게 실행돼도 장치가 끊겼다면 실패로 분류했다. 별도 Chromium에서 만든 [기준 PNG의 해시](../../../measurements/v0.2.0/field-reference.json)를 비교에 사용했다.

이 구도의 주 카메라에서는 인스턴스 드로우 뒤에 지표가 그려진다. 여덟 번에 나누어 읽었을 때 지표 전까지 네 차례의 대기가 총 9.700초, 그다음 지형 드로우를 포함한 대기가 8.587초였다. **한 번만 읽었을 때** 지형 직전의 동기 호출은 9.346초, 뒤따르는 `toBlob`의 동기 구간은 10.307초였다. 이끼밭에서는 각각 13.474초와 9.678초였다. 기다릴 위치를 바꾸면 한 번에 오래 쌓이는 렌더링 작업을 나눌 수 있었다. 작업당 GPU 비용을 줄인 최적화로 해석하지 않는다. 프로세스 종료의 내부 원인은 확정하지 못했다.

## 미리보기 저장에도 앞선 그리기가 남을 수 있다

첫 수정은 기준 출력의 지형 앞에서만 한 번 대기했다. [해당 버전](https://github.com/ev3rlit/horizon/commit/0088f7ce4bb9de949cd72d3bc395a2fd45bf5f46)의 여섯 내장 월드와 외부 월드에서 고해상도 출력이 성공했다. 그러나 [지도에서 가져온 시점 검사](../../../../examples/studio/tests/locations-player.mjs)를 하던 중 Stokksnes의 **일반 해상도**에서도 연결이 한 번 끊겼다. 1,440×960 창에서 사진 패널을 켜고 다른 사진과 연결한 `vista-1`을 선택한 직후 **P**를 눌렀을 때다. 같은 구체적인 순서를 따로 실행해 다시 재현했다.

시점이 바뀌면 다음 뷰포트가 그려진다. 사진에 새로 연결한 JPEG가 보인 시각과 GPU가 지형을 다 그린 시각은 다르다. PNG에 사용할 장면도 선택한 시각에 맞춰 한 번 더 그린다. 연속해서 보낸 두 프레임의 작업이 `toBlob`에서 한꺼번에 기다리게 되는지 비교했다. 두 프레임 모두 같은 카메라, 같은 1,440×600 설정을 사용한다.

| 실험 | 대기 위치와 관찰 결과 |
|---|---|
| 첫 수정 버전에서 P | `toBlob`이 돌아오는 데 15.915초가 걸렸다. 장치 손실과 GPU 자식 프로세스 비정상 종료 512를 관측했다. 파일 저장에 실패했다. |
| P 입력 직후 앞선 프레임을 완료 | 한 픽셀 읽기 9.471초, 이후 `toBlob` 동기 구간 8.884초. 기준 PNG와 일치했다. |
| P 입력 후 처음 만나는 큰 지형 드로우 직전까지 진행 | 읽기 9.842초, `toBlob` 동기 구간 8.995초. 같은 PNG였다. 첫 번째 큰 드로우는 주 카메라라는 보장이 없다. |

화면이 작아도 앞선 작업을 기다리지 않은 상태일 수 있다. 그래서 [두 번째 수정](https://github.com/ev3rlit/horizon/commit/74ed18fe181e157a9efb7ae3088cff7f21d262ce)은 명시적으로 저장을 요청하면 크기를 바꾸거나 캡처용 장면을 그리기 전에 대기한다. 앱 창을 다시 열어 같은 입력을 세 차례 실행했다. 세 파일의 SHA-256은 `a715b9b258dd…`로 지도에서 렌더한 원래 구도와 같았다. [실험 기록](../../../measurements/v0.2.0/software-viewport.json)에 사용한 앱과 월드의 해시, 두 렌더의 큰 드로우, 파일 저장과 종료 사건이 있다. 행 첫 숫자는 검사 프로세스의 시작 이후 ms, `PROBE` 뒤 시각은 렌더러의 `performance.now()`를 반올림한 ms다. `drained`와 `split` 뒤에는 해당 동기 호출의 소요 ms를 기록했다.

또한 같은 배포 앱으로 [독립 Player의 31개 구도](../../../measurements/v0.2.0/release/visits.json)를 모두 거치고 [세 번의 사진 연결](../../../measurements/v0.2.0/release/bindings.json)을 검사했다. 해안 월드는 MIST-01을 `vista-1`에 연결했다. 이때도 P를 누르기 전에 화면 캡처로 앞선 작업을 강제로 마치지 않았다. Studio에서 나온 결과는 지도에 담은 렌더와 같았다. [원래 검사](../../../../examples/studio/tests/locations-player.mjs)에서도 호스트마다 실제로 읽은 `app.asar`의 해시를 남긴다.

## 처음 연 카메라에서 바로 저장할 때

1,920×800에서 Krossá의 95프레임을 북마크로 불러와 **I**로 진단을 켜고 바로 **P**를 눌렀다. [두 번째 수정](https://github.com/ev3rlit/horizon/commit/74ed18fe181e157a9efb7ae3088cff7f21d262ce)에서도 이 순서로 장치 손실이 재현됐다. 오류 직전의 시각을 확인하려고 지형과 픽셀 읽기 호출을 계측했다.

저장 전 주 카메라가 넓은 지표를 세 번 그렸다. 먼저 `Runtime.load`가 월드를 검증하면서 0프레임으로 그렸다. 다음에 Player가 북마크를 적용했다. 마지막으로 진단 표시를 켜면 GPU 표본을 얻기 위해 같은 구도를 다시 그렸다. 세 번 모두 물에 비친 풍경도 따로 그렸다.

| 방법 | 저장 전 주 지표 제출 | 앞선 작업을 기다린 시간 (초) | 결과 |
|---|---:|---|---|
| 수정 전, 호출 관찰만 | 3 | 26.098 / 36.916 | 첫 시도 실패, 두 번째 일치 |
| 수정 전, 캡처용 지표 앞에서 한 번 더 읽기 | 3 | 35.920 / 26.119 | 첫 시도 일치, 두 번째 실패 |
| 첫 화면을 북마크로, 진단 표본은 다음 드로우에서 수집 | 1 | 13.048 / 13.250 / 12.852 | 세 번 모두 일치 |

**시작 시각과 카메라를 월드 로드 요청에 포함했다.** 두 호스트에서 `--frame`과 `--bookmark`를 쓸 때 첫 시점부터 해당 구도로 평가한다. 소프트웨어 장치는 진단을 켜도 정지 장면을 다시 그리지 않는다. GPU 표본이 필요하면 카메라를 이동하거나 재생한다. 장치 손실을 일으킨 드라이버 내부 조건까지 규명한 것은 아니다. 움직이거나 여러 설정을 연달아 바꿨을 때 대기 중인 드로우가 여전히 있을 수 있다.

[일곱 번의 기록](../../../measurements/v0.2.0/software-start.json)에서 `PROBE` 왼쪽 숫자는 검사 시작 이후 ms, 오른쪽 숫자는 렌더러의 `performance.now()`다. `read` 뒤 첫 숫자는 호출 순서, 두 번째가 동기 호출의 소요 ms다. `ground`에서 현재 뷰포트 폭 2,048은 그림자, 960은 반사, 1,920은 주 카메라다. 버퍼가 큰 `drawElements`만 센다. 실패한 두 경우 모두 GPU 프로세스의 종료 코드 512를 관찰했다. 성공한 다섯 번 모두 원본 95프레임 PNG와 파일 해시가 같았고, 수정 후에는 검사 시작부터 저장까지 28.25~28.59초가 걸렸다. 클라우드 VM의 실행 부하와 관찰 순서를 고정하지 않았으므로 시간의 비율을 일반적인 성능 향상으로 쓰지 않는다.

## 적용 범위와 비용

- [ThreeRenderer.capture](../../../../src/three/renderer.ts)는 기준 해상도로 바꾼 동안만 표시를 둔다. 미리보기를 복원하기 전에 `finally`에서 지운다. 지형을 새로 생성해도 [지표 메시](../../../../src/three/geometry.ts)에 같은 콜백이 붙는다.
- 소프트웨어 WebGL 2에서 **P**와 **Shift+P** 모두 캡처 시작 시 한 번 대기한다. **Shift+P**에서는 주 카메라로 지표를 그리기 직전에 한 번 더 대기한다. 그림자용 카메라와 평면 반사 카메라에는 적용하지 않는다. 일반적인 뷰포트 그리기와 재생 중에는 이 읽기가 없다. WebGPU와 하드웨어로 감지된 WebGL 2에는 대기 함수를 연결하지 않는다. 기기 분류는 브라우저가 제공한 장치 이름에 의존한다.
- [finishSoftwareBatch](../../../../src/three/diagnostics.ts)는 읽기 프레임버퍼와 픽셀 팩 버퍼를 보관한다. 다중 표본 HDR 타깃에 직접 `readPixels`를 쓰지 않도록 기본 읽기 프레임버퍼로 전환하고 RGBA 한 픽셀을 읽은 뒤 복구한다. 네 바이트는 사용하지 않는다. 저장할 이미지는 원래의 블룸, 색 변환과 4× MSAA를 거친 캔버스에서 얻는다.
- 동기 읽기 동안 앱의 렌더러 스레드가 기다린다. 소프트웨어만 있는 컴퓨터에서는 한 장을 저장하는 동안 입력이 수십 초 지연될 수 있다. 더 무거운 월드나 다른 드라이버에서도 연결이 유지된다는 보장은 없다. 앱의 보안 옵션과 GPU 안전 정책은 변경하지 않았다. 편집을 먼저 저장하고, 연결이 끊기면 마지막 정상 월드를 저장한 뒤 앱을 다시 연다.
- [캡처 검사](../../../../examples/studio/tests/capture.mjs)는 별도의 읽기 프레임버퍼와 픽셀 팩 버퍼를 바인딩한 상태에서 복구를 점검한다. 여섯 월드 각각에서 미리보기, 기준 출력, 원래 화면 복원과 240프레임 재생 중에 들어간 1×1 읽기 요청을 기록한다.

## 배포한 앱과 두 번째 렌더링 환경에서 같은 장면 얻기

Linux x64용 압축 파일을 별도 경로에 풀고 그 안의 앱을 실행했다. Studio와 독립 Player가 읽은 `app.asar`의 SHA-256은 모두 `85999fbba955…`였다. Studio에서 [사진으로 고른 지표색](../../../measurements/v0.2.0/reference-photo.json)과 [조명 방향](../../../measurements/v0.2.0/reference-light.json)을 저장하고 앱을 닫았다. 같은 JSON을 새 Player에서 열었다. 다시 별도 Chromium에서 `Runtime.capture`를 호출해 비교했다. 모두 `field` 시점의 0프레임이다.

| 월드 | JSON | 1,152×480 미리보기 | 2,592×1,080 기준 출력 |
|---|---|---|---|
| 비구름 아래 이끼밭 | `ba6bba27bb5e` | `1308679df900` | `fa78a9a79d46` |
| 황새풀 습지 | `c5748948f862` | `9dac2320f524` | `f2fa7bb08a23` |
| 구름 사이의 빛 | `6daf38a131db` | `49081ef2113d` | `2371d5029790` |
| 같은 계곡의 측면광 | `bfc7d23048c1` | `5434d1fce2ae` | `1a5f31b0b568` |

표의 값은 파일별 SHA-256 앞 12자리다. 각 행에서 [미리보기끼리](../../../measurements/v0.2.0/field-reference.json), [기준 출력끼리](../../../measurements/v0.2.0/reference-compare.json) 세 환경의 PNG가 바이트 단위로 일치했다. 기준 출력 직후 Chromium에서 복원한 미리보기의 채널별 최대 차이도 0이었다. [사진 실습](../../../measurements/v0.2.0/photo-worlds.json)의 두 월드에서는 288, 576프레임까지 Studio와 Player에서 미리보기를 다시 얻었다. [빛을 바꾼 두 장](../../../measurements/v0.2.0/light-desktop.json)을 합한 미리보기 8쌍의 차이도 모두 0이었다.

[이전 패키지와 대조](../../../measurements/v0.2.0/compared-field.json)할 때 황새풀 습지의 1,152×480 미리보기에서만 채널 차이가 최대 1이었다. 두 패키지의 기준 출력 네 장은 각각 똑같았다. 색 적용 전후의 최대 채널 차이로 만든 두 변화 지도도 다시 계산해 비교했다. 이끼밭과 습지 모두 지도 PNG의 해시와 4 이상 달라진 픽셀 수가 이전과 같았다.

세 환경 모두 같은 Linux 가상 머신의 ANGLE SwiftShader WebGL 2를 사용했다. 이 실험은 창의 크기, 사진 패널과 저장 및 재개방이 결과에 영향을 주는지 확인한다. 다른 GPU와 운영체제에서 PNG 파일의 압축 방식과 색상 반올림까지 일치할 필요는 없다.

## 재현 순서

실제 GPU가 없는 Linux의 예다. X 디스플레이와 Chromium, Node.js 24 및 npm이 필요하다. 첫 두 실습은 1,152×480에서 저장과 재실행을 검사한다. 세 번째 실습은 같은 외부 월드를 Chromium에서 렌더링한다. `--reference`를 추가해 독립 실행 파일에서 **Shift+P**까지 확인한다. `OUT` 경로를 나눠 미리보기와 기준 출력을 별도로 남긴다. [마지막 검사](../../../../examples/studio/tests/field-pairs.mjs)에서는 실제로 연 앱과 월드의 해시를 대조한 후 세 환경의 픽셀을 비교한다.

```sh
npm ci
npx playwright install chromium
npm run package:desktop
export SOFTWARE_GPU=1 GL=1
node examples/studio/tests/photo-worlds.mjs
node examples/studio/tests/light-desktop.mjs
node examples/studio/tests/field-reference.mjs
OUT=artifacts/reference-photo node examples/studio/tests/photo-worlds.mjs --reference
OUT=artifacts/reference-light node examples/studio/tests/light-desktop.mjs --reference
node examples/studio/tests/field-pairs.mjs
```

사진을 연결한 해안의 검사에는 [촬영 지도](../../world/scouting.ko.md)가 필요하다. 위의 같은 터미널에서 다음 세 명령을 순서대로 실행한다. 첫 단계에서 지점마다 렌더하고, 지도에서 월드와 사진을 연결한 문서를 내려받은 뒤, 실제 앱에서 불러온다.

```sh
npm --prefix examples/studio run locations -- --scout --detail --ceiling=820
npm --prefix examples/studio run test:locations
npm --prefix examples/studio run test:visits
```

실제 장치에서는 소프트웨어 강제 환경 변수를 제거한다. [실기 검증](../../../records/terrain-verification.ko.md#apple-silicon에서-확인할-것)에 이어 위의 외부 월드 실습을 수행할 수 있다. API, 드라이버와 장치가 바뀌면 새로 측정한다.
