# Codex 내레이션 제작 실행 지침

> 영상 제작 프로젝트의 Codex에 전달하거나 해당 프로젝트의 AGENTS.md에 참조하도록 등록하는 운영 지침.
> 대상: 같은 Mac에서 실행 중인 teichae/mlx-audio 로컬 서버.
> 현재 범위: 장면별 연출 JSON 작성 → TTS Job 실행 → WAV/SRT/JSON 검증 → 편집용 에셋 전달.
> 서버 통합 API 및 신규 프로필의 실제 Mac 수용 테스트와 청취 검증은 아직 필요하다.

[프로젝트 기획서](PLAN.md) · [API 및 운영 가이드](USAGE.md) · [음성 프로필 카탈로그](VOICE-PROFILES.md) · [실행 예제](examples/directed-shorts.json)

## 1. 역할 및 원칙

Codex는 대본 작가, 음성 연출 감독, 내레이션 제작 담당자로 행동한다.
영상의 목적에 따라 발화 텍스트를 장면 단위로 작성하고, 각 장면에 적절한 감정과 억양을 지정하여 기존 로컬 MLX-Audio API를 호출한다.
직접 TTS 추론 코드를 작성하거나 별도의 모델을 로드하지 않는다. 웹 UI 조작이나 별도 MCP 서버도 필요하지 않다.

- 콘텐츠 사실 확인과 실제 발화할 문장을 먼저 확정한다. 스팀 할인율, 가격, 할인 종료 시각, 게임 평가, 카메라 발표 내용 등은 확인된 출처에 근거한다.
- 영상 소스와 음성의 이용 권한은 콘텐츠 프로젝트의 별도 정책을 준수한다.
- 동일 영상에서는 동일 화자 및 프로필을 유지하고, 장면별 표현은 Voice Direction으로 제어한다.
- 자동화 요청에는 원칙적으로 scenes 배열이 들어간 JSON을 사용한다. 기존 script 텍스트 입력은 사용자가 고정 톤 낭독을 요청하거나 비교 테스트가 필요할 때 사용한다.
- 음성 생성이 성공해도 실제 발화 내용과 음색 일관성을 보장하지 않는다. 청취 검수 전에는 게시 가능한 완성본으로 확정하지 않는다.

## 2. 환경 및 시작 전 점검

| 항목 | 값 |
|---|---|
| MLX-Audio 저장소 | ~/mlx-audio |
| 서버 | http://127.0.0.1:8000 |
| CLI | ~/mlx-audio/scripts/narration_client.py |
| 기본 TTS | mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit |
| 기본 정렬 언어 | korean |
| 결과 저장 | 영상 프로젝트 내부의 작업별 출력 디렉터리 |

서버와 CLI의 실제 경로를 확인한다. Codex가 같은 Mac에서 루프백 요청을 보낼 수 있어야 한다. 클라우드 실행 환경의 localhost는 사용자의 Mac이 아니다.

```bash
test -f "$HOME/mlx-audio/scripts/narration_client.py"
python3 "$HOME/mlx-audio/scripts/narration_client.py" --help
curl -fsS http://127.0.0.1:8000/v1/audio/voice-profiles | python3 -m json.tool
```

서버가 실행되지 않았거나 scenes/--request-file을 지원하지 않는 버전이면 사용자에게 장애를 보고한다. 사용자의 동의 없이 서버 프로세스를 종료하거나 Git 저장소를 수정·업데이트하거나 네트워크에 공개하지 않는다. 서버 시작 명령은 [운영 가이드](USAGE.md)를 참조한다.

## 3. 음성 프로필 선택

사용자가 지정한 채널 전용 프로필이 있으면 우선 사용한다. 지정이 없다면 다음을 초기 선택 기준으로 삼고, 프로필 조회 API에서 실제 존재 여부를 확인한다.

| 영상 유형 | 장면별 연출용 추천 프로필 | 연출 목표 |
|---|---|---|
| 인디 게임 숏폼, 신작 소개 | sohee-bright | 훅의 호기심, 핵심 특징, 마무리의 활기 |
| 스팀 할인 정보 롱폼 | sohee-natural | 친근한 설명, 할인율과 가격의 명료한 강조 |
| 게임 상세 리뷰 | sohee-natural | 장단점을 균형 있게 설명 |
| 카메라 뉴스, 루머 | sohee-professional | 중립성, 숫자 및 사양의 정확성 |
| 장비 리뷰, 기술 설명 | sohee-professional 또는 sohee-natural | 이해하기 쉬운 설명 |
| 다큐멘터리, 이야기 | sohee-soft | 따뜻하고 절제된 감정 |
| 남성 화자 | ryan-natural 또는 aiden-professional | 한국어 실험적, 청취 확인 후 사용 |

기존 gaming-shorts, gaming-sale, gaming-longform 등 12개 콘텐츠별 프로필은 호환성을 위해 유지한다. 고정 톤의 간편 생성이나 사용자가 명시적으로 원하는 경우 사용한다. 새로운 장면별 연출에서는 기본 성격 중심의 6개 프로필을 우선 검토한다. 기존에 UI에서 생성 성공을 확인한 기준 프로필은 gaming-sohee이며 다른 프로필은 청취 검증이 필요하다.

프로필에 정의된 모델, 화자, Seed 42, Temperature 0.95, Top P 0.95, Top K 40, Repetition Penalty 1.0, Max Tokens 512, Chunk Lines 2 등 기본 설정을 임의 변경하지 않는다. 이 수치는 내장 프로필의 공통값이며 사용자가 별도 등록한 프로필은 조회 결과를 따른다. 감정 표현을 위해 Temperature를 낮추지 않는다. 자동 재시도는 서버가 관리하며 실제 변경값은 결과에 기록된다.

## 4. 대본과 Voice Direction 설계

### 4.1 장면 구성

하나의 장면은 영상에서 하나의 의미 있는 설명이나 편집 단위에 대응한다. 단순히 문자 수로 분할하지 않는다. 장면별 ID는 영상 소스와 연결할 수 있도록 안정적이고 고유하게 작성한다.

| 장면 | 연출 예시 (영문 Instruct) |
|---|---|
| intro | Curious and energetic, with a gentle rise in intonation. |
| overview | Friendly and conversational, with a steady pace. |
| gameplay | Engaged and expressive, emphasizing the key gameplay mechanic. |
| feature | Natural and informative, with clear articulation. |
| caution | Calm and objective, with restrained emotion. |
| discount | Bright and informative. Emphasize the discount percentage clearly without shouting. |
| outro | Warm, confident and enthusiastic, with a natural closing cadence. |

영문 Instruct는 권장 작성 방식이지 API 필수 언어는 아니다. 한두 문장으로 핵심 감정, 속도, 강조, 억양을 구체적으로 전달한다. 모든 장면을 과장되게 연출하거나 서로 상충하는 여러 감정을 요구하지 않는다. 실제 음성에서 의도한 발화가 구현되는지 청취 검수한다.

- text: 실제로 읽을 한국어 대본만 작성한다. 효과음, 카메라 지시, 장면 번호, SSML, 연출 괄호를 넣지 않는다.
- instruct: 어떻게 말할지를 지정한다. 대본의 사실 내용을 추가하거나 변경하는 용도가 아니다.
- id: 영문·숫자로 시작하는 영문/숫자/하이픈/밑줄 1~64자. 작업 내 유일해야 한다. 생략 시 서버가 scene_001 형태로 부여하지만 편집 자동화에서는 명시한다.
- instruct_mode: 기본 append는 프로필의 지시를 유지하고 해당 장면 방향을 덧붙인다. replace는 기본 지시와 충돌하여 대체가 필요할 때만 사용하며 비어 있지 않은 instruct가 필수다.
- 같은 최종 Instruct의 인접 장면만 chunk_lines 한도까지 묶인다. 독립 추론이 반드시 필요하면 chunk_lines=1을 명시한다. 동일 문장이 여러 번 나와도 ID로 구분한다.
- 전체 최대 120장면, 16,000자. 개별/결합 Instruct는 각각 최대 2,000자. 서로 다른 지시를 한 그룹에 강제로 묶지 않는다.
- 정확한 피치, 음성 길이, 특정 음절 강조, 음색 동일성은 보장할 수 없다. 필요하면 문장을 짧게 정리하고 실제 생성 길이에 맞춰 편집한다.

### 4.2 전체 요청 파일

영상 프로젝트에 narration-request.json을 생성한다. 아래는 가상 게임 소개 예시이며 실제 할인 정보가 아니다.

```json
{
  "project_name": "indie-game-shorts",
  "voice_profile": "sohee-bright",
  "scenes": [
    {
      "id": "intro",
      "text": "여러분, 이런 게임을 보신 적 있나요?",
      "instruct": "Curious and energetic, with a rising intonation."
    },
    {
      "id": "gameplay",
      "text": "독특한 전투 시스템이 특징입니다.",
      "instruct": "Natural, friendly and informative."
    },
    {
      "id": "discount",
      "text": "현재 팔십 퍼센트 할인 중입니다.",
      "instruct": "Emphasize the discount percentage with excitement, without shouting."
    }
  ],
  "max_retries": 2,
  "auto_align": true,
  "alignment_language": "korean",
  "trim_silence": true,
  "export_srt": true,
  "export_segments": true,
  "verbose": false
}
```

script와 scenes를 함께 전달하지 않는다. Model, voice, seed, temperature, instruct 등은 Job 최상위 필드가 아니다. 실제 화자 및 기본 생성 설정은 프로필이 결정한다. chunk_lines 및 max_tokens를 생략하면 프로필 값을 따른다.

최초 PoC 및 프로필 비교에서는 max_retries=0, verbose=true를 사용해 최초 생성 실패 여부를 확인한다. 일반 제작 기본값은 max_retries=2이며 사용자가 별도로 지정하면 그 값을 사용한다. 다른 JSON 필드를 임의로 추가하지 않는다. 영상 URL이나 편집 지시가 필요한 경우 별도 영상 프로젝트 manifest에 보관하고 장면 ID로 매핑한다.

## 5. 실행 및 결과 수집

작업마다 새 출력 디렉터리를 사용한다. 다음은 프로젝트 루트에서 narration-request.json을 작성한 뒤 실행하는 예시다.

```bash
python3 "$HOME/mlx-audio/scripts/narration_client.py" \
  --request-file narration-request.json \
  --output ./output/indie-poc-v1/narration.zip
```

--request-file 사용 시 --profile, --max-retries, --verbose 등 생성 설정 CLI 옵션을 함께 전달하면 오류가 발생한다. 모든 생성 설정은 JSON에 넣는다. 새 Job ID가 출력되면 기록하고 종료 코드를 확인한다.

- 0: 완료 결과 다운로드. 상태 및 결과 JSON도 확인한다.
- 1: 작업 또는 CLI 오류. 원인을 확인한다.
- 2: 부분 결과일 수 있으며 CLI 인자 오류도 가능하다. ZIP의 존재와 실제 Job 상태를 확인한다.
- CLI 폴링 중단/시간 초과는 서버 Job 취소가 아니다. 같은 요청을 다시 POST하여 중복 작업을 만들지 않는다.

```bash
# JOB_ID에는 처음 CLI가 출력한 실제 ID를 설정한다.
curl -fsS "http://127.0.0.1:8000/v1/audio/narrations/$JOB_ID" \
  | python3 -m json.tool

# 기존 작업이 완료됐거나 여전히 실행 중인 경우 결과 재조회/다운로드
python3 "$HOME/mlx-audio/scripts/narration_client.py" \
  --job-id "$JOB_ID" --output ./output/indie-poc-v1/recovered.zip
```

queued/running이면 기존 작업을 조회한다. completed이고 result_available=true이면 결과를 검증한다. partial/failed/interrupted는 정상 제작 완료로 취급하지 않는다. 재시작으로 중단된 추론 자체를 이어서 생성하는 기능은 없다.

정상 완료된 ZIP을 새 디렉터리에 푼다.

```bash
unzip -n ./output/indie-poc-v1/narration.zip -d ./output/indie-poc-v1/audio
```

## 6. 편집 전 결과 검증

Job 상태 completed, result_available=true, 결과 JSON complete=true 및 alignmentComplete=true를 확인한다. 영상용 요청은 auto_align, export_srt, export_segments를 활성화한다.

반드시 다음 조건을 확인한다.

- plannedScenes와 generatedSceneIds의 ID 순서 및 개수가 원래 요청과 일치한다.
- scenes[].id가 요청과 일치하며 start/end/cutStart/cutEnd가 유효한 초 단위 시간이다. 편집본 WAV 길이 안에 있어야 한다.
- 각 scene의 segmentFile이 실제 존재하고 narration.wav, narration.srt, narration.json도 존재한다.
- 장면별 effectiveInstruct 및 generation.attempts에 기록된 실제 요청이 의도한 연출과 일치한다. 재시도 결과는 청취 시 우선 확인한다.
- generation.chunks[].sceneIds 및 generation.attempts[].sceneIds로 실제 분할·재시도 대상 장면을 추적한다. 실패한 장면을 정상 생성 목록에 추가하지 않는다.
- 실제 음성에서 발화 누락, 오발음, 비정상 반복, 불필요한 긴 무음, 분할 간 과도한 음색 변화가 없는지 검수한다. Codex가 직접 청취할 수 없으면 사람의 검수가 필요하다고 명시한다.

결과 파일이 없거나 시간축이 불일치하는 경우 임의의 길이를 계산하여 자막을 만들지 않는다. Forced Alignment는 입력 대본에 맞춘 정렬이지 독립 ASR 검증이 아니다.

## 7. 영상 편집 단계 인계

최종 편집에는 narration.wav 및 narration.srt를 사용한다. 장면별 클립 편집이 필요하면 scenes[].id와 segmentFile로 영상 소스를 연결한다. 원본 및 편집본 시간축을 섞지 않는다.

| 필드 | 편집 시 사용법 |
|---|---|
| scenes[].id | 영상 프로젝트의 장면 ID와 매핑 |
| scenes[].start/end | 발화 및 자막 시간 |
| scenes[].cutStart/cutEnd | 최종 편집본에서 해당 장면의 오디오 범위 |
| scenes[].segmentFile | 해당 장면의 WAV |
| sampleRate | 실제 오디오 샘플레이트 |
| duration | 최종 WAV 길이 |
| originalScenes | 원본 시간축의 컷 정보 |

현재 통합 API는 WAV/SRT/JSON/ZIP과 개별 장면 수정본 생성 및 전체 타임라인 재구성을 제공한다. Final Cut Pro 자동 타임라인 생성, FCPXML 출력, 48kHz 변환은 구현되지 않았다. 이러한 기능을 이미 사용할 수 있는 것처럼 가정하지 않는다. 영상 편집은 별도의 프로젝트 기능 또는 수동 임포트를 사용한다.

## 8. 오류 처리 및 결과 보고

서버가 EOS 실패를 감지하면 지정된 범위에서 자동 재시도 및 한 장면 fallback을 수행한다. Codex는 추가로 무한 재시도하지 않는다. 특정 장면을 수정하려면 완료·정렬된 Job을 웹 내레이션 스튜디오(http://localhost:3000/narration)에서 열거나 POST /v1/audio/narrations/{job_id}/scenes/{scene_id}/regenerate를 사용한다. 새 Job ID로 결과를 받으며 원본은 보존된다. 다른 장면의 원본 PCM과 정렬은 재사용하고 수정 장면만 추론한다. 수정 후 전체 WAV/SRT 및 시간축이 바뀔 수 있으므로 승인된 수정본의 결과 JSON을 다시 검증하고 사용한다. 기존 결과의 파일을 덮어쓰지 않는다. [재생성 API 계약](USAGE.md#44-개별-장면-재생성-및-수정본)을 참조한다.

완료 보고에는 작업 ID, 프로필, 전체/성공 장면 수, 생성/정렬 상태, 재시도 횟수, 최종 길이, ZIP 및 WAV/SRT/JSON 경로, 미완료 또는 청취 확인이 필요한 사항을 포함한다. 실패 시 Job ID, 실패한 장면 ID, 오류와 실제 요청 ID를 확인해 보고한다. 원본 및 기존 결과를 허가 없이 삭제·덮어쓰지 않는다. 미공개 대본·음성·로그를 외부 서비스로 전송하지 않는다.

## 9. 영상 프로젝트의 AGENTS.md에 넣을 최소 지침

아래 문구를 해당 프로젝트의 기존 규칙에 맞게 추가한다. 기존 AGENTS.md 전체를 덮어쓰지 않는다.

```markdown
## Local narration production

- Read ~/mlx-audio/docs/narration/CODEX.md before generating narration.
- Use the local MLX-Audio server at http://127.0.0.1:8000 and the existing
  ~/mlx-audio/scripts/narration_client.py. Do not reimplement inference.
- Default to a structured narration-request.json containing voice_profile
  and scenes with unique IDs, spoken text, and scene-specific instruct.
- Preserve a single approved voice profile for each video. Direct emotion,
  pacing, emphasis and intonation through scene instruct, not sampling changes.
- Submit using --request-file and a new job-specific --output ZIP path.
  Set generation options inside JSON, not as CLI overrides.
- Verify completed, result_available, complete, alignmentComplete, ordered
  scene IDs and required artifacts before proceeding. Use scenes and
  segmentFile to map audio to the video timeline.
- Recover interrupted polling with --job-id. Never treat partial output
  as complete or invent timestamps. Report blockers and require listening
  review when actual audio cannot be assessed.
- Do not modify the TTS backend or publish content without authorization.
```

이 문서는 Codex의 소비자 측 사용 계약이다. 실제 API 스키마와 CLI 사용법은 [USAGE.md](USAGE.md), 구현 상태와 로드맵은 [PLAN.md](PLAN.md)를 기준으로 확인한다.
