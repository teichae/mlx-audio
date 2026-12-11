# 개인용 TTS Studio

## 실행

저장소 루트에서 Python 백엔드를 실행합니다. 한국어 Forced Aligner가 사용하는
`soynlp`는 현재 upstream의 STT extra에 포함되지 않아 uv의 추가 의존성으로 설치합니다.

```bash
uv run --extra tts --extra server --extra stt --with soynlp mlx_audio.server --host 127.0.0.1 --port 8000
```

별도 터미널에서:

```bash
cd mlx_audio/ui
npm install
npm run build
npm run start
```

http://localhost:3000/text-to-speech

## 생성 이력 / 참조 음성

- 생성 성공 시 원본 WAV, 실제 API 요청, 생성 시간, 즐겨찾기 상태를 IndexedDB에 저장합니다.
- 생성 이력에서 재생, 다운로드, 설정 복원, 삭제, 즐겨찾기 및 참조 음성 재사용이 가능합니다.
- 마음에 드는 짧은 음성을 참조로 선택하면 0.6B Base 모델로 전환됩니다.
- 참조 음성의 실제 발화 대본을 확인한 뒤 새로운 대본을 입력합니다. 직접 WAV 업로드도 지원합니다.
- 참조 음성은 20MiB 이하이며, 복제할 권리가 있는 음성만 사용합니다.
- 음성 복제 결과에는 사용한 참조 WAV와 대본도 저장됩니다.
- 브라우저 데이터 삭제 시 이력도 삭제될 수 있습니다. 중요한 WAV는 별도로 다운로드하세요.
- Base 모델은 CustomVoice의 성우 지정 및 Instruct를 함께 사용할 수 없습니다.

## 자동 분할 / 자막

장면마다 대본을 한 줄씩 작성합니다. Qwen 모델은 기본적으로 최대 2장면씩
순차 생성하며, 1~4장면 또는 전체 일괄 생성을 선택할 수 있습니다.
빈 줄은 무시하고 한 줄인 경우 문장 종결 부호 뒤 공백을 기준으로 분할합니다.
장면 사이의 줄바꿈은 편집 정보로 보존하지만 실제 Qwen 입력은 공백으로
연결합니다. 최초 시도는 모든 분할에 동일한 참조 음성과 생성 설정, 시드를 사용합니다.

**생성 후 자동 정렬**을 선택하면 각 분할을 따로 정렬합니다. 기존 이력도
**현재 음성 정렬**로 정렬할 수 있습니다. 분할마다 최대 5분이며, PCM WAV를
샘플 프레임 기준으로 병합하고 타임스탬프를 누적합니다.
생성에 실패한 경우 완료된 분할은 부분 생성 이력으로 저장합니다.
Qwen의 비정상 종료 방지를 위해 분할당 기본 512 오디오 토큰(약 40.96초)을
적용합니다. EOS 없이 상한에 도달하면 디코딩을 생략하고 HTTP 422
`generation_limit_exceeded`를 반환합니다. 기본 재시도 횟수는 2회이며,
첫 재시도에는 시드 +1, 두 번째부터는 추가 시드 변경과 Temperature 및
Repetition Penalty의 하한(0.7, 1.05)을 적용합니다. 계속 실패한 여러 장면은
한 줄 단위로 순차 생성합니다. 재시도를 끄면 한 줄 fallback도 끕니다.
토큰 제한 실패만 재시도하고 HTTP 연결/설정 오류는 재시도하지 않습니다.
완료 또는 부분 완료 이력에 실제 요청과 시도 결과를 저장합니다.
모든 시도가 실패하면 생성 이력을 만들지 않으며 디버그 모드에서 로그를
다운로드할 수 있습니다. 시드와 샘플링 변경으로 억양이 달라질 수 있습니다.
ASR 기반 발화 내용 검증은 아직 지원하지 않습니다.

기존 API 호출은 `require_eos: true`를 명시하지 않으면 기존 동작을
유지합니다. 엄격한 모드는 비스트리밍 WAV와 Qwen CustomVoice/VoiceDesign/ICL
경로에 지원하며 `max_tokens` 생략 시 512개를 사용합니다. API가 성공을
반환하더라도 정확한 발화가 검증된 것은 아닙니다.

**장면 앞뒤의 긴 무음 줄이기**는 발화 타임스탬프 밖의 조용한 구간을
제거하고 시작 전 약 80ms, 종료 후 약 160ms 여유를 목표로 합니다.
원본은 유지되며 편집본을 미리 듣거나 다운로드할 수 있습니다.
ZIP의 편집본 WAV와 SRT/JSON은 같은 시간축을 사용합니다.

```
narration.wav
narration.srt
narration.json
original.wav
original.srt
segments/scene_001.wav
segments/scene_002.wav
...
```

Forced alignment는 입력 대본을 기준으로 정렬하므로 발화 누락이나 오발음을
자동으로 검증하지 않습니다. 길이가 0인 장면은 오류로 표시하고 임의의
시간을 생성하지 않습니다. 편집 전 실제 음성과 자막을 확인하세요.
모델은 최초 사용 시 다운로드되며 기존 서버의 모델 캐시 정책을 따릅니다.

분할 생성 및 병합은 현재 브라우저에서 기존 TTS/STT API를 순차 호출하는
방식입니다. 서버 측 통합 작업 API는 아직 구현하지 않았습니다.

## 디버그 모드

음성 생성 화면의 **디버그 모드 (TTS / 정렬)**를 활성화하면 기존 API의
`verbose` 옵션을 사용하며, 브라우저와 서버 양쪽에 진단 정보를 기록합니다.
디버그 옵션 자체는 생성 파라미터를 변경하지 않습니다.

- 서버 터미널: `[MLX-AUDIO-DEBUG]` 요청 ID, 모델, 실제 생성 설정,
  토큰 수, 샘플 수, 샘플레이트, 음성 길이, WAV 바이트 수, 정렬 요약.
- Qwen CustomVoice/VoiceDesign/ICL: `[QWEN-TTS-DEBUG]` 실제 최대 토큰 수,
  250토큰 단위 진행 상태, 종료 원인(`eos` 또는 `max_tokens`),
  디코딩된 음성의 실제 길이.
- `[QWEN-EOS-DEBUG]`: 25토큰마다 EOS의 샘플링 전 순위, 필터 후 logit 및
  확률, 선택한 토큰을 기록합니다. EOS를 강제 삽입하지 않습니다.
- `tts.attempt`: 재시도 및 fallback 결과와 실제 요청 설정.
- UI: 각 분할의 실제 요청, HTTP 응답과 요청 ID, 원본 WAV 헤더,
  병합 전후 프레임 수, 분할 범위 및 정렬 타임스탬프. 서버 요청 ID로
  터미널의 구조화 로그와 비교할 수 있습니다.
- **현재 음성 진단**은 생성 이력에 보존된 음성을 다시 생성하지 않고
  WAV 헤더 및 저장된 분할 범위를 확인합니다.
- **디버그 JSON 다운로드**는 최근 진단 이벤트(최대 500개)를 저장합니다.
  대본 및 생성 설정, 참조 대본이 포함될 수 있으므로 외부 공유 전 확인하세요.
  음성 바이너리는 디버그 보고서에 포함하지 않습니다.

분할 음성이 300초를 초과한다면 `tts.wav`에서 병합 전 실제 길이를,
`generation.merged`에서 프레임 합계와 범위를 확인합니다.
서버의 `stop reason=max_tokens`는 모델이 EOS를 내지 못하고 토큰 상한까지
생성했다는 뜻입니다. `eos`라도 정상 발화 자체를 보장하지는 않습니다.
길이 초과 제한을 해제하거나 타임스탬프를 강제로 생성하지 않습니다.

## API

- 기존 `POST /v1/audio/speech`: CustomVoice, 일반 TTS.
- 신규 `POST /v1/audio/speech/clone`: multipart `reference`(WAV)와
  `settings`(SpeechRequest JSON 문자열). 현재 0.6B Base만 지원하고
  `voice`, `instruct`, `ref_audio`는 전달하지 않습니다. `ref_text` 필수,
  `response_format: "wav"`, `stream: false`.
- 기존 `POST /v1/audio/transcriptions`: multipart `file`, `model`,
  `text`, `language`, `response_format=ndjson`으로 Forced Aligner 호출.

History는 현재 브라우저 로컬 기능입니다. 공유 서버 저장소, MCP 및 FCPXML
자동 생성은 아직 구현하지 않았습니다.
