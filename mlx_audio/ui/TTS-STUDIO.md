# 개인용 TTS Studio

## 관련 문서

- [내레이션 시스템 기획서 및 로드맵](../../docs/narration/PLAN.md)
- [Codex 내레이션 제작 실행 지침](../../docs/narration/CODEX.md)
- [REST API, CLI, Codex 활용 및 운영 가이드](../../docs/narration/USAGE.md)
- [음성 프로필 상세 카탈로그 (18개)](../../docs/narration/VOICE-PROFILES.md)

이 문서는 기존 웹 UI와 서버 API의 빠른 사용 안내입니다. 상세 API 계약,
운영 정책, 결과물 해석 및 실제 Instruct는 위 문서를 참조하세요.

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

http://localhost:3000/text-to-speech — 기존 TTS 및 참조 음성

http://localhost:3000/narration — 서버 기반 내레이션 스튜디오. 왼쪽 메뉴 또는 TTS 화면의 내레이션 스튜디오 링크로 이동합니다.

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

기존 UI는 브라우저에서 기존 TTS/STT API를 순차 호출하는 방식을 유지합니다.
Codex 등 외부 클라이언트는 아래 서버 통합 내레이션 API를 사용할 수 있습니다.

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

기존 TTS 화면 History는 브라우저 로컬 기능입니다. 신규 내레이션 스튜디오의 작업 이력은 Codex와 같은 서버 저장소를 조회합니다. 기존 IndexedDB 이력은 자동 이전하지 않습니다. MCP 및 FCPXML 자동 생성은 아직 구현하지 않았습니다.

## Codex / 서버 내레이션 API

기존 API와 동일한 추론 브로커를 통해 TTS와 Forced Aligner를 실행합니다.
서버가 대본 분할, EOS 검증, 재시도 및 fallback, WAV 병합, 단어 정렬,
무음 축소, SRT와 장면별 WAV, JSON/ZIP 내보내기를 수행합니다.

### 기본 프로필

`gaming-sohee`는 실제 20줄 대본을 2줄씩 분할하여 최초 시도 10회 모두
성공한 설정을 그대로 사용합니다.

| 항목 | 설정 |
|---|---|
| model | mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit |
| voice | sohee |
| lang_code | korean |
| seed | 42 |
| temperature | 0.95 |
| top_p | 0.95 |
| top_k | 40 |
| repetition_penalty | 1.0 |
| max_tokens | 512 |
| chunk_lines | 2 |

Instruct: Speak with bright, lively energy, expressive intonation and a brisk but clearly articulated pace. Sound excited without shouting.

### 기본 음성 프로필 목록 (18개)

모든 기본 프로필은 위 모델, 언어, 시드, 샘플링 및 분할 설정을 공유합니다.
화자와 Instruct만 달라집니다. 기존 `gaming-sohee`는 변경하지 않았습니다.
신규 프리셋의 발음, 실제 억양 및 생성 안정성은 별도 청취 테스트가 필요합니다.

| 프로필 | 화자 | 용도 |
|---|---|---|
| gaming-sohee | sohee | 기존 검증된 활기찬 게임 소개 |
| sohee-bright | sohee | 밝고 명료한 화자 기반 프로필 |
| sohee-natural | sohee | 자연스러운 대화체 기반 프로필 |
| sohee-professional | sohee | 차분하고 전문적인 화자 기반 프로필 |
| sohee-soft | sohee | 부드럽고 편안한 화자 기반 프로필 |
| ryan-natural | ryan | 친근한 남성 화자 기반 프로필 (한국어 실험적) |
| aiden-professional | aiden | 전문적인 남성 화자 기반 프로필 (한국어 실험적) |
| gaming-shorts | sohee | 짧고 빠른 숏폼, 초반 훅과 핵심 강조 |
| gaming-longform | sohee | 자연스럽고 친근한 장시간 게임 소개 |
| gaming-sale | sohee | 할인율, 가격, 날짜, 게임명 명료하게 전달 |
| gaming-review | sohee | 장단점을 균형 있게 설명하는 리뷰 |
| gaming-hype | sohee | 역동적인 트레일러 스타일 |
| camera-news | sohee | 차분하고 신뢰감 있는 카메라 뉴스 및 루머 |
| camera-review | sohee | 친근한 카메라·렌즈 사용기 및 비교 |
| tech-explainer | sohee | 기술 및 개발 개념 설명 |
| documentary | sohee | 차분하고 몰입감 있는 다큐멘터리 |
| gaming-ryan | ryan | 한국어 남성 게임 진행자 (실험적) |
| news-aiden | aiden | 한국어 남성 기술 뉴스 (실험적) |

Ryan과 Aiden은 영어 네이티브 화자이므로 한국어 발음이나 억양이
부자연스러울 수 있습니다. 한국어의 기본 선택은 Sohee를 권장합니다.
신규 기본 이름과 이미 저장한 사용자 프로필이 겹치면 기존 사용자
프로필을 우선합니다. 기존 기본 프로필 `gaming-sohee`는 예약 이름입니다.
기본 이름 또는 이미 존재하는 이름으로 POST하면 HTTP 409를 반환합니다.

```bash
curl -fsS http://127.0.0.1:8000/v1/audio/voice-profiles | python3 -m json.tool

python3 scripts/narration_client.py \
  --script-file script.txt \
  --profile gaming-shorts \
  --max-retries 0 \
  --output ./output/shorts-test.zip
```

같은 대본을 여러 프로필에서 테스트할 때는 서로 다른 ZIP 경로를 사용하세요.

### 장면별 음성 연출

서버 통합 API는 기존 `script` 대신 `scenes` 배열을 받을 수 있습니다.
각 장면은 `text`, 선택적 `id`, `instruct`, `instruct_mode`를 지원합니다.
기본 append 모드는 프로필 Instruct에 장면 지시를 추가하며 replace는
장면 지시만 사용합니다. 화자와 최초 시드·샘플링 설정은 유지됩니다.
인접 장면의 최종 지시가 같을 때만 chunk_lines 한도까지 묶습니다.
1.7B CustomVoice의 기능이며, 0.6B에 Instruct를 전달하면 거절합니다.

```bash
python3 scripts/narration_client.py \
  --request-file docs/narration/examples/directed-shorts.json \
  --output ./output/directed-shorts.zip
```

장면 ID와 실제 지시는 결과 JSON에 기록됩니다. 웹 내레이션 스튜디오는 프로필 조회/복제 저장, 일반 대본 및 장면별 편집, 순서 변경, JSON 가져오기/저장, 요청 미리보기, 미리 듣기, 서버 작업 이력과 진행 상태, WAV/SRT/ZIP 다운로드를 지원합니다. 완료·정렬된 작업의 장면 재생성은 다른 장면의 PCM을 재사용해 새 수정본으로 저장하며 원본을 덮어쓰지 않습니다. 세부 계약은 [활용 가이드](../../docs/narration/USAGE.md)를 확인하세요.

### 작업 실행

```bash
curl -fsS http://127.0.0.1:8000/v1/audio/voice-profiles/gaming-sohee

curl -fsS -X POST http://127.0.0.1:8000/v1/audio/narrations \
  -H 'Content-Type: application/json' \
  -d '{
    "project_name": "steam-indie-games",
    "voice_profile": "gaming-sohee",
    "script": "오늘 소개할 게임은 스팀에서 좋은 평가를 받은 인디 게임입니다.\n독특한 전투 시스템과 아름다운 그래픽이 매력적인데요.",
    "chunk_lines": 2,
    "max_tokens": 512,
    "max_retries": 2,
    "auto_align": true,
    "alignment_language": "korean",
    "trim_silence": true,
    "export_srt": true,
    "export_segments": true,
    "verbose": true
  }'
```

POST는 HTTP 202와 `job_id`, `status_url`, `result_url`, `download_url`을
반환합니다. 이후 `job_id`를 사용합니다.

| Method | Endpoint | 의미 |
|---|---|---|
| GET | /v1/audio/voice-profiles | 프로필 목록 |
| GET | /v1/audio/voice-profiles/{name} | 프로필 조회 |
| POST | /v1/audio/voice-profiles | 새 CustomVoice 프로필 저장 (기존 이름은 409) |
| POST | /v1/audio/narrations | 작업 등록 |
| GET | /v1/audio/narrations | 공통 서버 작업 목록 |
| GET | /v1/audio/narrations/{job_id} | 진행 상태 |
| GET | /v1/audio/narrations/{job_id}/request | 원본 요청과 프로필 스냅샷 |
| POST | /v1/audio/narrations/{job_id}/scenes/{scene_id}/regenerate | 개별 장면 수정본 Job |
| GET | /v1/audio/narrations/{job_id}/result | JSON 결과/파일 URL |
| GET | /v1/audio/narrations/{job_id}/download | ZIP |
| GET | /v1/audio/narrations/{job_id}/files/{name} | 결과 파일 개별 다운로드 |

```bash
JOB_ID='POST 응답의 job_id'
curl -fsS "http://127.0.0.1:8000/v1/audio/narrations/$JOB_ID"
curl -fsS "http://127.0.0.1:8000/v1/audio/narrations/$JOB_ID/result"
curl -fsS "http://127.0.0.1:8000/v1/audio/narrations/$JOB_ID/download" -o narration.zip
```

상태: `queued`, `running`, `completed`, `partial`, `failed`, `interrupted`.
진행 중에는 `phase`, `completed_groups`, `total_groups`, `generated_chunks`,
`aligned_chunks`, `attempts`를 확인합니다. `completed`와 결과 JSON의
`complete: true`를 모두 확인한 뒤 영상 타임라인을 구성하세요.
`partial`은 진단/복구용으로 다운로드할 수 있지만 전체 대본의 완성을
의미하지 않습니다. 정렬에 실패하면 원본 WAV를 보존하며 가짜 자막을
생성하지 않습니다. `auto_align: false`이면 WAV와 JSON만 생성합니다.

### Codex용 CLI

저장소 루트에서:

```bash
python3 scripts/narration_client.py \
  --script-file script.txt \
  --profile gaming-sohee \
  --project-name steam-indie-games \
  --max-retries 2 \
  --output ./output/narration.zip

unzip ./output/narration.zip -d ./output/narration
```

재현성 테스트에는 `--max-retries 0 --verbose`를 사용합니다.
CLI는 완료 시 0, 부분 결과 ZIP을 받은 경우 2, 실패 시 1을 반환합니다.
폴링 중 클라이언트를 종료해도 서버 작업은 계속 진행됩니다. 이전 job_id로
`--job-id JOB_ID --output ./output/narration.zip`을 실행하여 다시 조회/다운로드할
수 있습니다. 이미 존재하는 출력 ZIP은 덮어쓰지 않습니다.

### 저장소와 제약

- 기본 저장소: `~/.mlx-audio/narrations/voice_profiles/` 및
  `~/.mlx-audio/narrations/jobs/<job_id>/`.
  `MLX_AUDIO_NARRATION_DIR` 환경 변수로 변경할 수 있습니다.
- 작업별 request.json, job.json, attempts.json, 생성된 chunks/, 결과 WAV/JSON/SRT/ZIP을
  저장합니다. 프로필은 작업 등록 시 스냅샷으로 보존됩니다.
- 신규 엔드포인트는 로컬 루프백 클라이언트만 허용합니다. 기존 서버를
  인터넷에 직접 노출하지 마세요. 단일 서버 프로세스 전용이며 인증, 작업
  자동 삭제, 재시작 후 자동 재개는 아직 없습니다. 재시작 전 완료하지 못한
  작업은 interrupted 상태가 되며 기존 파일은 보존됩니다.
- 동시에 실행되는 내레이션 작업은 1개, 대기 포함 최대 4개입니다.
  대본은 최대 120장면 및 16,000자, 작업 음성은 최대 30분,
  분할 최대 3,750토큰(300초)으로 제한합니다.
- 통합 API는 지정된 Qwen 1.7B/0.6B CustomVoice 모델의 프로필만 지원합니다.
  0.6B는 Instruct를 지원하지 않습니다. 음성 복제는 기존 /speech/clone
  API에서 계속 사용할 수 있으며 통합 작업에는 아직 포함하지 않습니다.
- 생성 결과는 원본 샘플레이트를 유지합니다(현재 Qwen 24kHz).
  강제 정렬은 실제 발화 내용에 대한 ASR 검증이 아닙니다.

CPU-only 회귀 테스트 (모델 로드 없이 모의 TTS/STT 사용):

```bash
uv run --extra server --extra tts --extra stt --with soynlp \
  python -m unittest discover -s tests -p test_narration_service.py
```

