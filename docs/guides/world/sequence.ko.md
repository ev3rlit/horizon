# 같은 월드를 한 프레임씩 촬영하기

`examples/studio/scripts/sequence.mjs`는 하나의 월드 JSON에서 PNG 시퀀스를 만든다. 출력 폴더를 보존하면 나중에 이어서 그릴 수 있다. FFmpeg를 설치하면 같은 프레임으로 무음 H.264 영상도 만든다. 월드 전환과 실시간 재생, 자유 카메라 조작은 Studio와 Player에서 한다.

## 첫 4초

저장소 루트에서 Node.js 24와 npm을 사용한다. Chromium이 이미 설치돼 있다면 `CHROMIUM_PATH`에 그 실행 파일 경로를 지정할 수 있다. 실제 GPU에서는 창이 열린다. 물리 GPU가 없는 Linux에서만 X 서버를 켜고 `export SOFTWARE_GPU=1 GL=1`을 먼저 실행한다.

```sh
npm ci
npx playwright install chromium
npm run build:core
node examples/studio/scripts/sequence.mjs examples/studio/worlds/03-krossa.json artifacts/river --end=96 --limit=12
```

위 명령은 0번부터 95번까지의 작업을 만들고 **12장을 촬영한 뒤 정지**한다. `artifacts/river/frames/000000.png`에서 구도를 확인한다. 같은 명령에 `--resume`을 붙이고 `--limit`을 빼면 12번부터 이어진다. 다음은 FFmpeg의 libx264와 ffprobe가 있을 때의 명령이다.

```sh
node examples/studio/scripts/sequence.mjs examples/studio/worlds/03-krossa.json artifacts/river --end=96 --resume --mp4
```

`artifacts/river/sequence.mp4`와 `results.json`에서 1,920×800, 24 Hz, 96장, 4초를 확인한다. 인코더 없이 PNG만 만들려면 `--mp4`를 뺀다. 나중에 인코더를 설치한 후 `--resume --mp4`를 주면 이미 완성된 프레임의 해시를 확인하고 렌더링을 생략한다.

## 한 장을 촬영하거나 구도부터 확인하기

```sh
node examples/studio/scripts/sequence.mjs docs/references/worlds/rainline.json artifacts/still --end=1 --reference
node examples/studio/scripts/sequence.mjs examples/studio/worlds/04-stokksnes.json artifacts/sea --start=288 --end=313 --stride=12 --width=1152 --height=480
```

첫 명령은 외부 월드의 0프레임을 기준 크기로 그린다. 두 번째는 해안의 288, 300, 312프레임을 출력한다. 시퀀스는 시간에 따른 카메라 키를 따라간다. 자유 시점 북마크를 구간의 시작으로 삼으려면 Studio에서 북마크를 고른 뒤 **카메라 → 키 저장**을 누르고 새 월드로 저장한다.

| 인자 | 기준 |
|---|---|
| 첫 번째와 두 번째 위치 인자 | 1 MiB 이하의 UTF-8 월드 JSON, 작업마다 다른 로컬 폴더 |
| `--start=N`, `--end=M` | N 이상 M 미만의 정수 프레임. 기본은 0에서 마지막 키의 가장 가까운 프레임 직전까지다. 최소 한 장을 그린다. 마지막 키 자체도 넣으려면 그 프레임에 1을 더해 M으로 준다. |
| `--width=W --height=H` | 최종 픽셀 수. 기본은 1,920×800. 저장된 월드의 미리보기 해상도 배율은 촬영 중 1로 고정한다. |
| `--reference` | 런타임의 기준 출력 경로를 사용한다. 2,592×1,080 고정. 크기 인자와 함께 쓸 수 없다. |
| `--stride=K` | K프레임마다 한 장씩 찍는다. 빠르게 구도를 검토할 때 쓴다. |
| `--limit=K` | 이번 실행에서 누락된 프레임을 최대 K개만 그린다. 이미 그림이 있는 프레임은 세지 않는다. |
| `--resume` | 기존 작업 정보와 PNG를 대조하고 빠진 프레임을 촬영한다. |
| `--resume --repair` | 손상된 프레임을 별도 폴더에 보존한 후 해당 프레임을 다시 그린다. |
| `--mp4` | 전체 출력이 끝나면 `sequence.mp4`를 만든다. 가로와 세로는 짝수, 간격은 1이어야 한다. |
| `GL=1` | WebGL 2를 명시한다. 생략하면 WebGPU를 먼저 요청하고 지원 여부에 따라 백엔드를 선택한다. |

## 렌더링과 재개

[시퀀스 호스트](../../../examples/studio/scripts/sequence/stage.mjs)는 127.0.0.1의 로컬 Vite 서버로 렌더러를 연다. 출력 문서를 직접 파싱해 생성 워커에 넘긴다. Studio를 띄우거나 화면을 녹화하지 않는다. 카메라는 `Runtime.seekFrame(i)`로 선택하고 `Runtime.capture({frame:i})`에서 그린다. 첫 호출은 표시 중인 시각을 캡처할 시각에 맞춘다. 두 번째 호출이 끝날 때 방금 그린 미리보기를 그대로 유지할 수 있다. 이전 시각으로 되돌려 그리는 비용을 줄이는 이유다. 기준 출력은 별도로 미리보기를 복원한다.

`i / 24`초에서 위치, 렌즈, 바람과 구름을 다시 평가하므로 한 장에 몇 초가 걸려도 월드의 다음 시각은 1/24초 뒤다. 지금 쓰는 셰이더는 이전 화면의 누적 결과를 읽지 않는다. 시간적 재투영이나 적분 상태가 생기면 재개용 이력을 함께 보존하거나 워밍업 구간을 다시 그려야 한다.

[저장 코드](../../../examples/studio/scripts/sequence/store.mjs)는 다음 순서로 작업을 확인한다.

1. `world.json`에 입력 문서를 복사한다. `job.json`에는 월드 본문, 엔진과 호스트 소스, 렌더링 자료, 의존성 잠금 파일과 출력 조건에 대한 정보가 들어간다. `device.json`에 Chromium과 실제 장치, API, 깊이 방식과 기능을 기록한다.
2. 한 로컬 작업에는 한 프로세스만 쓴다. 새 폴더나 빈 폴더에서 시작한다. `--resume`은 입력, 소스와 출력 조건이 달라지면 정지한다. 새 프레임을 그려야 할 때만 실제 장치도 다시 확인한다. 다른 GPU로 옮기려면 새 폴더를 사용한다. 장치 이름이 같아도 드라이버, OS, 라이브러리의 모든 차이를 검출하지는 못한다.
3. PNG를 디코딩해 크기와 CRC를 확인한다. 임시 파일에 쓰고 플러시한 뒤 이름을 바꾼다. 마지막에 `checks/000000.json`처럼 프레임별 기록을 같은 방식으로 쓴다. 파일의 인덱스는 월드의 절대 프레임이다. 폴더 사용 중에는 파일을 직접 편집하지 않는다.
4. 중단된 작업에 PNG만 남았다면 기록이 없으므로 다음 실행에서 `recovered-…`에 옮기고 다시 그린다. 기록이 있는데 PNG가 누락되거나 해시가 달라진 경우에는 `--resume --repair`로 해당 프레임을 복구한다. 다른 작업의 기록과 섞인 경우에는 멈춘다. 이 방식은 일반적인 작업 중단에 대비한다. 전원 손실과 파일시스템 손상까지 보장하지는 않는다.
5. 마지막에 전체 PNG 해시를 검증하고 `SHA256SUMS.txt`를 쓴다. `results.json`의 고유 이미지 수는 해시가 다른 프레임의 수다. 정적인 장면에서 같은 이미지가 반복되는 것은 허용한다. 같은 장치에서 다시 그려도 결과 해시가 달라질 수 있다.

[인코딩](../../../examples/studio/scripts/sequence/encode.mjs)에서는 연속한 PNG의 전체 범위 RGB를 BT.709 계수로 제한 범위 Y′CbCr 4:2:0으로 변환한다. 전달 함수는 sRGB, 원색은 BT.709로 표시한다. libx264의 medium 설정과 CRF 14를 쓴다. ffprobe로 디코딩한 프레임 수와 크기, 길이를 확인한 뒤 임시 파일을 최종 경로에 둔다. 이후 같은 명령에 `--resume --mp4`를 주면 같은 출력 폴더의 영상이 다시 생성된다. 색과 얇은 윤곽을 직접 비교할 때는 원본 PNG를 쓴다.

## 검증 순서

```sh
node examples/studio/tests/sequence-files.mjs
npm --prefix examples/studio run test:capture
npm --prefix examples/studio run reel -- --terrain
node examples/studio/tests/sequence.mjs
```

- [저장 검사](../../../examples/studio/tests/sequence-files.mjs)는 GPU가 필요 없다. 37번부터 시작하는 8장의 명암 순서를 디코딩해 확인한다. PNG만 쓴 상태에서 중단, 잘린 메타데이터, 중복 실행, 다른 입력과 다른 장치도 검사한다.
- [실제 월드 검사](../../../examples/studio/tests/sequence.mjs)는 위의 지형 릴과 기준 출력이 필요하다. 22~25프레임 중 두 장을 그린 뒤 23번 파일의 마지막 7바이트를 제거한다. 복구 전 오류와 이전 파일 보존, 22번의 수정 시각, 복구 후 PNG와 별도로 촬영한 릴의 원본 네 장을 비교한다.

Linux x64의 SwiftShader WebGL 2에서 [복구 결과](../../measurements/v0.2.0/sequence-test.json)를 기록했다. 잘린 23번을 격리하고 22번은 원래 파일의 수정 시각까지 유지한 채 23번부터 이어 갔다. 22~25번 네 파일의 SHA-256은 [별도 릴](motion.ko.md)의 PNG와 각각 같았다. 재실행하면 이미 네 파일이 검증됐다고 응답한다. 9개의 잘못된 인자나 상태는 중단됐다. 별도 폴더에 `--reference --end=1`로 그린 0번도 기준 캡처와 일치했다. 이 동작은 같은 엔진 입력과 환경을 유지하는 조건으로 검증했다.

오프라인 검토본을 만들 때는 작은 해상도에서도 임의 시각을 빨리 찾을 수 있게 [공통 인코더](../../../examples/studio/scripts/sequence/encode.mjs)에 `proxy: [1152, 480]`과 별도 출력 경로를 전달한다. 이 경우에만 원본 RGB 프레임을 Lanczos 필터로 줄이고 CRF 20과 최대 1초의 키 프레임 간격을 적용한다. 기본 명령의 1,920×800 결과는 유지된다.

### 색이 다른 모니터에서 같은 파일을 볼 때

1,920×800의 [16초 지형 검사 영상](../../measurements/v0.2.0/terrain-reel.json)은 모두 다른 384장의 PNG를 썼다. 강둑 24번, 강 가운데 480번, 해안 240번, 유문암 능선 156번을 별도로 캡처한 PNG와 비교했다. 네 쌍 모두 8비트 RGB 채널의 최대 차이가 0이었다.

첫 출력에서 FFmpeg 7.1.5의 인코더 인자에 원색과 전달 함수를 적었지만, 실제 H.264 스트림을 읽어 보니 `color_primaries`와 `color_transfer`가 `unknown`이었다. 색 행렬만으로는 표시 장치에 어떤 광량을 내야 하는지 알 수 없다. 같은 값에 다른 감마를 적용하는 플레이어가 있으면 어두운 현무암과 풀의 대비가 달라진다.

[공통 인코더](../../../examples/studio/scripts/sequence/encode.mjs)는 `scale`에서 범위와 색 행렬을 변환하고 `format` 뒤에 `setparams`로 프레임의 색 태그도 지정한다. 이 단계에서 감마를 한 번 더 적용하지 않는다. 인코딩 후 색 행렬과 원색 `bt709`, 전달 함수 `iec61966-2-1`, 범위 `tv`, 표본 형식 `yuv420p`를 모두 검사한다.

`npm --prefix examples/studio run reel -- --terrain --encode-only`로 384장 모두의 순서와 해시를 확인한 뒤 다시 인코딩했다. 두 파일을 `ffmpeg -v error -i 파일.mp4 -map 0:v -f hash -hash sha256 -`로 **표시용 RGB 변환 전에** 비교했다. 수정 전후 4:2:0 표본 전체의 SHA-256은 모두 `3d6908f8364063a49674475a9feb74f319bdbc0d15bea086a5fd05200ff906a4`였다. 메타데이터를 포함하는 MP4 파일 자체의 해시는 달라졌다. H.264의 손실 압축과 디스플레이의 색 관리는 별도 문제다.
