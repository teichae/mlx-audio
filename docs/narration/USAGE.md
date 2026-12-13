# 내레이션 API 및 Codex 활용 가이드

[기획서](PLAN.md) · [음성 프로필 카탈로그](VOICE-PROFILES.md) · [웹 UI 사용법](../../mlx_audio/ui/TTS-STUDIO.md)

이 문서는 개인용 MLX-Audio 포크의 서버 내레이션 기능을 기준으로 한다. 신규 웹 내레이션 스튜디오(/narration)는 Codex와 동일한 서버 API와 작업 이력을 사용한다. 기존 텍스트 음성 변환(/text-to-speech)의 IndexedDB 이력은 별도 유지한다. Codex는 같은 Mac에서 실행하고 루프백 네트워크 접근 권한이 있어야 한다. 별도 MCP 서버는 필요하지 않다.

## 1. 설치 및 시작

기존 저장소에서:

```bash
cd ~/mlx-audio
git pull origin main
uv run --extra tts --extra server --extra stt --with soynlp \
  mlx_audio.server --host 127.0.0.1 --port 8000 \
  2>&1 | tee tts-debug.log
```

첫 모델 사용 시 다운로드가 발생할 수 있다. 한국어 Forced Aligner에는 soynlp가 필요하다. 포트 8000을 이미 사용 중이라면 기존 백엔드를 정상 종료한 뒤 재시작한다. CLI/API만 사용한다면 프론트엔드 빌드는 필요하지 않다. 신규 웹 화면은 아래 빌드가 필요하다.

별도 터미널에서 연결 확인:

```bash
curl -fsS http://127.0.0.1:8000/v1/audio/voice-profiles \
  | python3 -m json.tool
curl -fsS http://127.0.0.1:8000/v1/audio/voice-profiles/gaming-sohee \
  | python3 -m json.tool
```

Swagger: [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs).

### 웹 내레이션 스튜디오

별도 터미널에서 프론트엔드를 시작한다.

```bash
cd ~/mlx-audio/mlx_audio/ui
npm install
npm run build
npm run start
```

[http://localhost:3000/narration](http://localhost:3000/narration) 또는 왼쪽 내레이션 스튜디오 메뉴에서 사용한다.

1. 서버 음성 프로필을 선택한다. 기존 프로필을 복제해 JSON 설정을 수정하고 새 이름으로 저장할 수 있다.
2. 일반 대본 또는 장면별 연출을 선택한다. 장면 ID, 대본, Instruct, append/replace를 편집하고 드래그 또는 위/아래 버튼으로 순서를 변경한다.
3. Codex의 전체 요청 JSON 또는 scenes 배열을 가져온다. JSON 저장은 API에 전달할 요청 형식이다. 전체 요청 JSON은 서버 기본값을 따르고 배열만 가져오면 현재 편집기의 작업 옵션을 유지한다.
4. 장면 미리 듣기는 해당 장면만 별도 오디오 Job으로 등록한다(자동 정렬/자막/무음 축소 없음). 전체 대본을 변경하지 않는다.
5. 내레이션 생성 후 상태 및 이력을 확인한다. 이력은 5초마다 갱신하며 선택한 실행 중 작업은 1.5초 간격으로 조회한다. Codex에서 실행한 작업도 같은 목록에 표시된다.
6. 완료 결과의 전체 음성·장면 WAV를 청취하고 ZIP/SRT/JSON을 다운로드한다. 기존 요청을 편집기로 불러와 새 작업을 만들 수 있다. 이 경우 현재 서버의 이름 기반 프로필이 적용된다.
7. 완료 및 정렬된 결과에서 특정 장면 재생성을 선택하면 원본 프로필 스냅샷과 다른 장면의 PCM/정렬 시간을 유지하면서 해당 장면만 다시 추론하여 새로운 수정본을 만든다. 원본은 그대로 남는다.

기존 /text-to-speech에서는 기존 참조 음성, 모델별 옵션, 브라우저 이력을 계속 사용한다. 서버 내레이션 스튜디오의 이력은 브라우저 IndexedDB 이력과 별개다.

## 2. 대본 작성 규칙

- UTF-8 일반 텍스트, 한 줄에 한 장면. 빈 줄은 무시된다.
- 장면마다 실제 발화할 텍스트만 작성한다. 장면 번호, 영상 연출 지시, 타임코드, Markdown 목록 기호 등을 낭독시키려는 것이 아니라면 넣지 않는다.
- 여러 줄이면 줄을 기준으로 분할한다. 한 줄만 있으면 종결 부호 뒤의 공백을 기준으로 문장을 나눈다.
- 두 장면씩 생성할 때 각 장면을 공백으로 이어 TTS에 전달하므로 줄바꿈은 발화 지시가 아닌 편집 정보다.
- 가격, 할인율, 날짜, 외국어 게임명 등은 실제 발음과 의미가 유지되도록 대본을 준비하고 검수한다. 예: '50%'를 '오십 퍼센트'로 작성할 수 있다. 수치 자체의 사실 확인은 콘텐츠 제작 단계의 책임이다.
- 1~120장면, 최대 16,000자. 매우 긴 문장은 의미 단위로 짧게 나눈다. 각 장면에 글자 또는 숫자가 있어야 한다.

테스트용 대본(가상 예시, 실제 판매 정보가 아님):

```text
이번 주말에 즐길 만한 인디 게임을 찾고 계신가요?
독특한 전투 시스템과 아름다운 그래픽이 매력적인 게임입니다.
다양한 무기와 스킬을 조합해 자신만의 플레이 스타일을 만들 수 있습니다.
평소 액션 로그라이크를 좋아하신다면 눈여겨볼 만한 작품입니다.
```

위 내용을 script.txt로 저장한다.

## 3. 가장 간단한 방법: CLI

영상 제작 프로젝트의 작업 디렉터리에서:

```bash
python3 ~/mlx-audio/scripts/narration_client.py \
  --script-file script.txt \
  --profile gaming-sohee \
  --project-name indie-poc \
  --max-retries 0 \
  --verbose \
  --output ./output/indie-poc.zip
```

먼저 검증된 프로필과 재시도 0회로 PoC를 진행한다. 운영 시에는 --max-retries 2로 바꿀 수 있다. 프로필별 기본 chunk_lines 및 max_tokens는 별도로 덮어쓰지 않으면 그대로 사용된다.

완료 시 새 디렉터리로 압축을 푼다. 기존 파일을 덮어쓰지 않는다.

```bash
mkdir -p output
unzip -n ./output/indie-poc.zip -d ./output/indie-poc
python3 -m json.tool ./output/indie-poc/narration.json
open ./output/indie-poc/narration.wav
```

CLI는 작업 ID 출력, 2초 간격 폴링, 상태 표시, ZIP 다운로드를 처리한다. 로컬 출력 ZIP이 이미 존재하면 실패한다.

| CLI 옵션 | 기본값 | 설명 |
|---|---|---|
| --base-url | http://127.0.0.1:8000 | 서버 주소 |
| --script-file | 신규 작업 입력 중 하나 | UTF-8 대본 경로 |
| --scenes-file | 신규 작업 입력 중 하나 | 장면 객체의 JSON 배열 |
| --request-file | 신규 작업 입력 중 하나 | 전체 JSON 요청 객체 (생성 옵션 CLI 덮어쓰기 금지) |
| --job-id | 필수 (기존 작업 조회 시) | 이전 Job ID로 폴링/다운로드 재개 |
| --profile | gaming-sohee | 등록된 음성 프로필 |
| --project-name | narration | 작업 표시 이름 |
| --chunk-lines | 프로필 값 | 1~4장면 |
| --max-tokens | 프로필 값 | 1~3750 |
| --max-retries | 2 | 0~3회, 최초 시도 제외 |
| --alignment-language | korean | Forced Aligner 언어 |
| --no-align | 꺼짐 | WAV/JSON만 생성, SRT/장면 WAV 생략 |
| --no-trim | 꺼짐 | 무음 축소 비활성화 |
| --verbose | 꺼짐 | 진단 로그 활성화 |
| --wait-seconds | 3600 | CLI 폴링 제한 시간(서버 Job 취소 아님) |
| --output | 필수 | 새 ZIP 파일 경로 |

종료 코드: 0 = 완전 성공, 1 = 실패/HTTP 오류, 2 = 부분 결과 ZIP 다운로드. 인자 검증 오류도 argparse에 의해 2가 반환될 수 있으므로 종료 코드 2만으로 ZIP이 있다고 가정하지 말고 실제 파일과 상태를 확인한다.

기존 작업을 다시 조회할 때는 새로운 작업을 등록할 필요가 없다.

```bash
python3 ~/mlx-audio/scripts/narration_client.py \
  --job-id "$JOB_ID" \
  --output ./output/recovered.zip
```

여기서 JOB_ID는 처음 실행 시 출력된 실제 작업 ID다. CLI 종료/폴링 시간 초과는 서버 작업 취소가 아니다. 단, 서버 재시작으로 중단된 추론을 자동 재개하는 것은 지원하지 않는다.

## 4. REST API 계약

| 메서드 | 경로 | 정상 응답 |
|---|---|---|
| GET | /v1/audio/voice-profiles | 200, data 배열 |
| GET | /v1/audio/voice-profiles/{name} | 200, 프로필 |
| POST | /v1/audio/voice-profiles | 201, 신규 프로필 |
| POST | /v1/audio/narrations | 202, Job ID 및 URL |
| GET | /v1/audio/narrations?limit=30&offset=0 | 200, 최신순 작업 목록 및 전체 수 |
| GET | /v1/audio/narrations/{job_id} | 200, 진행 상태 |
| GET | /v1/audio/narrations/{job_id}/request | 200, 요청 및 프로필 스냅샷 |
| POST | /v1/audio/narrations/{job_id}/scenes/{scene_id}/regenerate | 202, 새 수정본 Job |
| GET | /v1/audio/narrations/{job_id}/result | 200, 결과 JSON |
| GET | /v1/audio/narrations/{job_id}/download | 200, ZIP |
| GET | /v1/audio/narrations/{job_id}/files/{name} | 200, 개별 파일 |

서버에 존재하지 않는 프로필/작업/파일은 404. 프로필 중복 또는 결과 미공개는 409. 입력 검증 실패는 422. 활성 작업이 4개에 도달하면 429. 종료 중에는 503, 루프백 및 허용 Origin 정책 위반은 403을 반환한다.

### 4.1 요청

```json
{
  "project_name": "steam-sale",
  "voice_profile": "gaming-sale",
  "script": "첫 번째 장면입니다.\n두 번째 장면입니다.",
  "chunk_lines": 2,
  "max_tokens": 512,
  "max_retries": 2,
  "auto_align": true,
  "alignment_language": "korean",
  "trim_silence": true,
  "export_srt": true,
  "export_segments": true,
  "verbose": false
}
```

script와 scenes 중 정확히 하나가 필수이며 나머지는 기본값이 있다. voice_profile 기본은 gaming-sohee, project_name 기본은 narration이다. chunk_lines와 max_tokens를 생략하거나 null로 보내면 프로필 값을 사용한다. 알 수 없는 필드는 422로 거절된다. Seed, temperature, voice 및 기본 Instruct는 프로필에 정의하며 Job 최상위 요청에 직접 전달하지 않는다. 장면별 Instruct는 scenes 배열에서 지정한다. 정렬 언어 기본값은 korean으로 프로필의 lang_code와 자동 동기화되지는 않는다.

### 4.1.1 장면별 Instruct (Voice Direction)

기존 텍스트 대본과 호환된다. 장면별 연출이 필요하면 `script` 대신
`scenes`를 사용한다. 예시 대본은 [directed-shorts.json](examples/directed-shorts.json)이다.
할인율과 게임 내용은 실제 판매 정보가 아닌 테스트용이다.

```json
{
  "project_name": "indie-game-shorts",
  "voice_profile": "sohee-bright",
  "scenes": [
    {"id": "intro", "text": "여러분, 이런 게임을 보신 적 있나요?", "instruct": "Curious and energetic, with a rising intonation."},
    {"id": "gameplay", "text": "독특한 전투 시스템이 특징입니다.", "instruct": "Natural, friendly and informative."},
    {"id": "discount", "text": "현재 팔십 퍼센트 할인 중입니다.", "instruct": "Emphasize the discount percentage with excitement.", "instruct_mode": "append"}
  ],
  "max_retries": 0,
  "auto_align": true
}
```

| 장면 필드 | 의미 |
|---|---|
| text | 필수 발화 텍스트. 연출 지시는 넣지 않는다. 공백과 줄바꿈을 단일 공백으로 정리한다. |
| id | 선택. 생략 시 scene_001 등 요청 순서에 따라 자동 할당. 영문/숫자로 시작하는 영문·숫자·하이픈·밑줄 1~64자, 작업 내 중복 금지 |
| instruct | 선택. 장면별 연출 지시, 최대 2,000자. 생략/빈 값은 기본 프로필 지시 유지 |
| instruct_mode | append(기본): 프로필과 장면 지시 결합. replace: 비어 있지 않은 장면 지시로 기본 Instruct 대체 |

결합 후 Instruct는 최대 2,000자다. 다른 지시는 별도 추론하고 동일한
최종 지시를 가진 인접 장면만 chunk_lines(기본 2)까지 묶는다. 순서를
재배열하지 않는다. 각 장면을 독립적으로 생성하고 싶으면 chunk_lines=1을
사용한다. 음색·감정·강조의 실제 구현 정도는 모델에 따라 달라지며 정확한
시간/피치 제어 또는 동일 음색을 보장하지 않는다. 0.6B CustomVoice의
Instruct는 미지원이므로 연출 지시가 있으면 작업 등록 시 422를 반환한다.
전체 장면 수와 텍스트 길이는 기존 제한(120장면, 16,000자)을 적용한다.

전체 JSON 요청을 CLI에 그대로 전달한다.

```bash
cd ~/mlx-audio
python3 scripts/narration_client.py \
  --request-file docs/narration/examples/directed-shorts.json \
  --output ./output/directed-shorts.zip
```

--request-file과 --profile, --max-retries 등의 생성 옵션을 함께 지정하지 않는다.
변경할 때는 JSON 파일에서 수정한다. --scenes-file은 장면 배열 자체를 읽고
나머지 작업 옵션은 기존 CLI 플래그로 전달한다.

```bash
python3 -c 'import json; print(json.dumps(json.load(open("docs/narration/examples/directed-shorts.json"))["scenes"], ensure_ascii=False))' > scenes.json
python3 scripts/narration_client.py --scenes-file scenes.json \
  --profile sohee-bright --max-retries 0 --output ./output/scenes-test.zip
```

REST API에서는 같은 JSON을 POST한다.

```bash
curl -fsS -X POST http://127.0.0.1:8000/v1/audio/narrations \
  -H 'Content-Type: application/json' \
  --data-binary @docs/narration/examples/directed-shorts.json
```

### 4.2 실제 대본 파일로 등록 및 조회

JSON을 셸에서 직접 조립하지 않고 Python으로 안전하게 인코딩한다.

```bash
BASE=http://127.0.0.1:8000

python3 - <<'PY' > request.json
import json
from pathlib import Path
print(json.dumps({
    "project_name": "steam-sale",
    "voice_profile": "gaming-sale",
    "script": Path("script.txt").read_text(encoding="utf-8"),
    "max_retries": 2,
    "auto_align": True,
    "trim_silence": True,
}, ensure_ascii=False))
PY

curl -fsS -X POST "$BASE/v1/audio/narrations" \
  -H 'Content-Type: application/json' \
  --data-binary @request.json > job-response.json

JOB_ID=$(python3 -c 'import json; print(json.load(open("job-response.json"))["job_id"])')
curl -fsS "$BASE/v1/audio/narrations/$JOB_ID" | python3 -m json.tool
```

진행 중이면 상태를 반복 조회한다. 결과를 공개하기 전에는 result/download에 409가 반환될 수 있다. 예시 Job 상태:

```json
{
  "job_id": "실제 응답에서 반환된 32자리 ID",
  "status": "running",
  "phase": "generating",
  "total_groups": 10,
  "completed_groups": 4,
  "generated_chunks": 4,
  "total_scenes": 20,
  "aligned_chunks": 0,
  "attempts": 4,
  "current_group": 5,
  "current_attempt": 1,
  "fallback": false,
  "error": null,
  "result_available": false
}
```

위는 일부 필드의 예시이며 실제 서버 응답에는 생성 및 수정 시각과 결과 URL도 포함된다. 완료된 경우 상태가 completed인지 확인한 뒤 다음 명령을 실행한다.

```bash
curl -fsS "$BASE/v1/audio/narrations/$JOB_ID/result" > result.json
python3 -c 'import json; r=json.load(open("result.json")); assert r["complete"] is True and r["alignmentComplete"] is True'
curl -fsS "$BASE/v1/audio/narrations/$JOB_ID/download" -o narration.zip
curl -fsS "$BASE/v1/audio/narrations/$JOB_ID/files/narration.wav" -o narration.wav
```

위 파일명은 예시이며 이미 존재하는 파일에 curl -o를 사용하면 덮어쓸 수 있다. 자동화에서는 작업별 새 출력 경로를 사용한다. auto_align=false인 작업에는 alignmentComplete가 false이므로 위 정렬 검증을 적용하지 않는다.

### 4.3 작업 상태와 오류 처리

| 상태 | 처리 |
|---|---|
| queued | 대기 중, 재등록하지 않고 폴링 |
| running | generating / aligning / exporting 단계 조회 |
| completed | complete=true 및 필요한 결과 파일 검증 |
| partial | 일부 생성 또는 정렬 실패. 진단/복구용으로만 사용 |
| failed | 작업 실패. error 및 서버 로그 확인 |
| interrupted | 서버 중단 또는 재시작으로 미완료. 기존 파일 확인, 필요시 새 작업 등록 |

재시도는 토큰 상한 실패에 한정된다. 첫 재시도는 시드를 +1, 두 번째 이후는 추가 시드 변경과 temperature 최소 0.7, repetition_penalty 최소 1.05를 적용한다. 프로필 temperature가 0.95라면 하향하지 않는다. 여러 장면 그룹이 계속 실패하면 각 장면을 한 줄씩 생성한다(재시도 0회면 fallback도 비활성화). 실제 파라미터는 attempts.json과 narration.json에 기록된다. EOS를 강제 삽입하지 않는다.

### 4.4 개별 장면 재생성 및 수정본

원본 Job이 completed 상태이고 완전한 장면 ID, Forced Alignment, original.wav를 가지고 있어야 한다. 미완료·정렬 없는 작업, 장면 ID가 없는 구형 결과는 HTTP 409, 존재하지 않는 장면은 404다. 원본 요청 및 프로필 스냅샷을 재사용하고 전체 Job을 단일 장면 그룹으로 재구성한다. 수정할 장면 ID를 경로에 넣고 새 대본과 Instruct를 전달한다.

```bash
curl -fsS -X POST "http://127.0.0.1:8000/v1/audio/narrations/$JOB_ID/scenes/discount/regenerate" \
  -H 'Content-Type: application/json' \
  --data-binary '{"id":"discount","text":"현재 팔십 퍼센트 할인 중입니다.","instruct":"Clear and confident, emphasizing the percentage.","instruct_mode":"append"}'
```

id는 생략할 수 있지만 입력하면 경로의 ID와 같아야 한다. 반환된 새 job_id로 기존 조회/다운로드 API 또는 CLI --job-id를 사용한다. 다른 장면의 원본 PCM과 기존 정렬을 재사용하고 수정 장면만 추론/정렬한다. 원본 청크의 장면 경계는 정렬된 발화 간 중간점을 PCM 프레임으로 환산한다. 기존 장면의 발화는 재추론하지 않지만 경계와 무음 축소는 다시 계산되므로 최종 장면 WAV 길이/바이트가 반드시 동일하다고 보장하지 않는다.

수정본의 status에는 parent_job_id, regenerated_scene_id, 재사용 진행 수 reused_scenes가 기록된다. 결과 revision에는 parentJobId, sceneId, reusedSceneIds가 기록되며 재사용한 chunk에는 reusedFrom이 포함된다. attempts는 실제 새 추론 시도만 기록하고 generatedSceneIds에는 재사용 성공 장면도 포함된다. 원본 Job 및 결과 ZIP은 덮어쓰지 않는다. 원본 옵션의 자막/장면 WAV 내보내기 설정을 유지한다.

## 5. 결과물 및 Final Cut Pro 활용

| 파일 | 사용 목적 |
|---|---|
| narration.wav | 편집용 연속 내레이션 |
| narration.srt | 편집용 WAV 시간축의 자막 |
| narration.json | 실제 요청, 프로필, 분할 및 장면 시간 |
| original.wav | 무음 제거 전 PCM 원본 |
| original.srt | 원본 음성 시간축의 자막 |
| segments/scene_001.wav ... | 장면 단위 편집용 WAV |

정렬 성공 및 해당 export 옵션 활성화 시 위 파일들이 제공된다. 정렬 없이 생성하면 원본/최종 WAV와 JSON을 제공하고, 정렬 실패 시 원본 WAV와 오류 JSON만 제공한다. 성공한 일부 장면만 내보내는 partial 결과도 있으므로 파일 존재 자체는 전체 성공의 근거가 아니다.

narration.json의 주요 필드:

| 필드 | 의미 |
|---|---|
| complete | 전체 요청의 생성 및 요청된 정렬 성공 |
| alignmentComplete | 정렬 결과 존재 여부 (부분 생성에서는 성공한 일부 장면만 의미할 수 있음) |
| voiceProfile | 작업 등록 시의 프로필 스냅샷 |
| request | 전체 대본과 기본 생성 요청 |
| generation.attempts | 재시도 및 실제 요청 결과 |
| generation.chunks | 실제 생성된 분할, 원본 PCM의 startFrame/endFrame |
| sampleRate | 샘플레이트(Hz) |
| duration / originalDuration | 편집용/원본 음성 길이(초) |
| plannedScenes | 요청된 전체 장면 ID, 텍스트, 개별/최종 Instruct (정렬 전에도 존재) |
| generatedSceneIds | 생성에 성공한 장면 ID 목록 (정렬 성공과는 별개) |
| scenes | 최종 편집본 시간축의 장면 목록, id/instruct/instructMode/effectiveInstruct, 장면 WAV가 공개된 경우 segmentFile |
| generation.chunks[].sceneIds / sceneDirections | 분할별 장면 ID 및 연출 정보 |
| generation.attempts[].sceneIds | 실제 시도에 포함된 장면 ID |
| originalScenes | 원본 시간축에서 무음 축소에 사용한 컷 범위 |
| files | 공개된 결과 파일 목록 |

scenes의 start/end는 발화 시작/종료(초), cutStart/cutEnd는 장면 오디오 범위(초)다. 다음은 형식 예시이며 실제 측정값이 아니다.

```json
{
  "text": "첫 번째 장면입니다.",
  "start": 0.08,
  "end": 2.40,
  "cutStart": 0.0,
  "cutEnd": 2.56
}
```

Final Cut Pro에서는 narration.wav와 narration.srt를 함께 사용하거나 segments WAV를 장면 순서대로 배치한다. 두 가지 음성 경로를 동시에 재생해 중복시키지 않는다. 영상 컷은 cutStart/cutEnd를, 자막은 start/end를 기준으로 한다. 원본 시간축과 편집본 시간축을 혼용하지 않는다.

현재는 원본 24kHz를 유지한다. 향후 영상 프로젝트에서 48kHz가 필요하면 별도의 리샘플링 단계를 설계한다. FCPXML 생성, 프레임레이트에 따른 영상 컷 양자화, 영상 소스 매핑은 아직 구현하지 않았다. 자동 정렬은 발화 내용을 독립적으로 인식하는 ASR 검증이 아니므로 게시 전 반드시 듣고 확인한다.

## 6. Codex 제작 지침

실제 영상 제작에 사용할 Codex의 작업 기획서와 AGENTS.md 최소 지침은 [CODEX.md](CODEX.md)에 정리했다. 신규 제작의 기본 방식은 고정 톤 script가 아니라 장면별 연출 scenes JSON이다.

- 영상 단위로 기본 화자 프로필을 유지하고 장면별 Instruct를 작성한다.
- 전체 요청 JSON을 --request-file로 전달한다. 이 모드에서 생성 옵션 CLI 플래그를 중복 지정하지 않는다.
- Job ID, 완료 상태, 정렬 상태, 장면 ID와 결과 파일을 확인하고 청취 검수한다.
- 실제 음성 시간축에 맞춰 영상 소스를 배치하며 부분 결과 및 임의 타임스탬프를 사용하지 않는다.
- 웹 내레이션 스튜디오에서 Codex 작업을 청취 검수하고 필요한 장면만 새 수정본으로 재생성할 수 있다. 편집 시에는 승인된 최신 수정본 Job의 전체 타임라인을 사용한다.

해당 영상 프로젝트의 AGENTS.md에 CODEX.md 참조 규칙을 추가한다. MLX-Audio 저장소의 기존 사용법이나 다른 프로젝트의 운영 규칙을 덮어쓰지 않는다.

## 7. 운영 및 장애 진단

기본 디스크 경로:

```text
~/.mlx-audio/narrations/
├── voice_profiles/        # 직접 등록한 프로필
└── jobs/<job_id>/
    ├── request.json       # 원래 요청과 프로필 스냅샷
    ├── job.json           # 상태
    ├── attempts.json      # 실제 추론 시도 및 분할
    ├── chunks/            # 성공한 분할 WAV
    ├── original.wav
    ├── narration.json
    ├── narration.wav
    ├── original.srt
    ├── narration.srt
    ├── segments/
    └── result.zip
```

파일 생성 여부는 진행 상태와 export 옵션에 따라 달라진다. 저장 위치를 바꾸려면 서버 시작 전 다음 환경 변수를 설정한다.

```bash
export MLX_AUDIO_NARRATION_DIR="$HOME/Movies/AI-Narrations"
```

서버는 단일 프로세스, 실행 중 Job 1개 및 대기 포함 최대 4개를 전제로 한다. 자동 보존 기간, 삭제 API, Job 취소 API, 서버 재시작 후 자동 재개, 사용자 인증은 아직 없다. 완료된 결과와 사용 중이지 않은 작업의 보관/삭제는 운영자가 판단한다. localhost에 바인딩하고 인터넷에 직접 노출하지 않는다.

| 증상 | 점검 |
|---|---|
| 연결 거부 | 백엔드 실행 여부, 127.0.0.1:8000, Codex 로컬 접근 권한 |
| 404 | git pull 및 서버 재시작, 프로필 이름, Job ID |
| 409 | 기존 이름의 프로필 생성 또는 미완료 결과 조회 여부 |
| 422 | JSON 요청 스키마, 대본 길이, 토큰 제한 및 모델 지원 여부 |
| 429 | 이미 실행/대기 중인 작업을 조회하여 완료 후 등록 |
| EOS 미발생 | 실제 생성 설정과 QWEN-EOS-DEBUG 확인; 온도를 무작정 낮추지 않음 |
| 정렬 실패 | soynlp, 대본 및 실제 발화 비교, 원본 WAV/attempts 확인 |
| 메모리 또는 스토리지 부족 | 다른 모델 작업과 중복 여부, 여유 용량, 분할 길이 확인 |

```bash
grep -E 'QWEN-EOS-DEBUG|QWEN-TTS-DEBUG|MLX-AUDIO-DEBUG' ~/mlx-audio/tts-debug.log
```

verbose 모드는 대본 일부와 실제 생성 설정을 로그에 남긴다. 로그를 공유할 때 미공개 정보가 포함되어 있는지 확인한다.

## 8. 검증 체크리스트

CPU-only 회귀 테스트(모의 추론):

```bash
cd ~/mlx-audio
uv run --extra server --extra tts --extra stt --with soynlp \
  python -m unittest discover -s tests -p test_narration_service.py
```

실기 테스트는 별도다. 우선 4줄 대본, 다음으로 기존 20줄 대본을 gaming-sohee 및 --max-retries 0 조건으로 실행한다. 20장면이 생성되고 WAV 길이와 JSON/SRT 타임스탬프가 일치하는지 확인한다. 기존 UI 테스트 결과가 116.8초였지만 실제 새 API 결과를 확인하기 전 동일 길이를 단정하지 않는다. 동일 환경·모델·시드에서도 바이트 단위 동일성은 보장하지 않는다.

그 뒤 [프로필 카탈로그](VOICE-PROFILES.md)의 동일 대본 비교 절차를 따라 사용할 프로필을 결정한다.
