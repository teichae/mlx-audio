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

장면마다 대본을 한 줄씩 작성하고 **생성 후 자동 정렬**을 선택합니다.
또는 기존 생성 이력을 재생 대상으로 선택하고 **현재 음성 정렬**을 실행합니다.
한 줄인 경우 문장 종결 부호 뒤 공백을 기준으로 분할합니다.
정렬 언어는 실제 대본에 맞게 선택합니다. 현재 UI는 일본어 정렬을 노출하지 않습니다.

전체 음성(최대 5분)을 생성한 후 기존 NDJSON STT API를 이용해
Qwen3-ForcedAligner-0.6B-8bit의 단어 타임스탬프를 얻습니다.
대본과 토큰을 매칭하여 장면 경계를 계산하고, 장면 사이의 무음 중간에서
PCM WAV를 분할합니다. 원본의 샘플레이트와 오디오 샘플은 변경하지 않습니다.
자동 정렬에 실패하더라도 전체 WAV와 생성 이력은 유지됩니다.

ZIP 다운로드 구성:

```
narration.wav
narration.srt
narration.json
segments/scene_001.wav
segments/scene_002.wav
...
```

Forced alignment는 입력 대본을 기준으로 정렬하므로 발화 누락이나 오발음을
자동으로 검증하지 않습니다. 편집 전 음성과 자막을 확인하세요.
모델은 최초 사용 시 다운로드되며, 기존 서버의 모델 캐시 정책을 따릅니다.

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
