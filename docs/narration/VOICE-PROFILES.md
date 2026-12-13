# 음성 프로필 카탈로그

[기획서](PLAN.md) · [활용 및 운영 가이드](USAGE.md) · [Codex 실행 지침](CODEX.md)

기본 제공 18개 프로필의 선택 기준과 실제 Instruct를 정리한다. 이 문서의 Instruct는 [narration_api.py](../../mlx_audio/narration_api.py)의 BUILTIN_PROFILES 정의를 그대로 옮겼다. 한국어 스타일 설명은 의도한 표현이며 실제 합성 음성을 청취한 평가가 아니다. gaming-sohee 외 신규 프로필은 실제 청취 및 생성 안정성 테스트가 필요하다.

## 1. 프로필 선택 원칙

프로필은 모델, 화자, 언어, 스타일 지시, 시드, 샘플링 및 분할 기준을 묶어 관리하는 재사용 가능한 설정이다. 하나의 영상에서는 동일 프로필 사용을 기본으로 한다. 같은 sohee 화자라도 Instruct, 대본, 시드 및 샘플링에 따라 목소리와 억양이 달라질 수 있다. 고정 Seed는 음색 보존이나 비트 단위 재현을 보장하지 않는다.

기존 콘텐츠별 프로필 12개는 그대로 유지한다. 장면별 연출에는 신규 화자 중심 프로필 6개를 우선 사용한다. Voice Profile은 모델·화자·기본 발화 성격·시드·샘플링을 유지하고 Voice Direction은 scenes[].instruct에서 개별 장면의 감정·강약·속도 등을 지정한다. 기본 append 모드는 프로필 Instruct에 장면 지시를 결합하고, replace 모드는 장면 지시만 사용한다. [장면별 API 사용법](USAGE.md#411-장면별-instruct-voice-direction)을 참고한다.

현재는 한국어 발음에 적합한 Sohee를 중심으로 구성했다. Ryan과 Aiden은 영어 네이티브 화자로 한국어 발화는 실험적이다. 같은 모델에서 다양한 Instruct를 시험하는 것이 초기 운영 목표이며 음색을 더 강하게 고정해야 할 때 참조 음성 복제를 별도 검토한다. 현재 통합 Job API는 CustomVoice만 지원하고 기존 UI/clone API의 참조 음성 복제는 통합되지 않았다.

## 2. 공통 설정과 의미

| 필드 | 기본값 | 의미 |
|---|---|---|
| model | mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit | Instruct 지원 1.7B 모델 |
| voice | sohee (Ryan/Aiden 예외) | 모델의 사전 정의된 화자 |
| lang_code | korean | 한국어 발화 힌트 |
| instruct | 프로필별 상이 | 분위기, 속도, 감정 및 억양에 대한 자연어 지시 |
| seed | 42 | 최초 생성 RNG 시드 |
| temperature | 0.95 | 오디오 토큰 샘플링 다양성 |
| top_p | 0.95 | 누적 확률 기반 후보 필터 |
| top_k | 40 | 상위 토큰 후보 제한 |
| repetition_penalty | 1.0 | 반복 페널티 미적용 |
| max_tokens | 512 | 분할당 최대 생성 토큰 |
| chunk_lines | 2 | 분할당 장면 수 |

통합 Job은 require_eos=true, stream=false, response_format=wav를 자동으로 적용한다. 이 세 필드는 VoiceProfile 스키마에 직접 등록하지 않는다. max_retries, auto_align, trim_silence 등은 Job 단위 옵션이다.

512 오디오 토큰은 12.5토큰/초 기준 약 40.96초다. 이 제한은 품질 설정이 아니라 비정상 생성 방어다. 기존 20줄 사용자 테스트에서 temperature 0.95의 gaming-sohee로 10/10 분할을 최초 시도에 생성했다. Temperature 0.5에서는 특정 토큰 반복과 EOS 미발생이 관찰됐다. 따라서 특별한 근거 없이 온도를 낮추거나 다른 샘플링 값을 한꺼번에 수정하지 않는다.

## 3. 기본 프로필 요약

| 프로필 | 화자 | 핵심 용도 | 상태 |
|---|---|---|---|
| `gaming-sohee` | sohee | 검증 기준 프로필 | 기존 UI 생성 확인 |
| `gaming-shorts` | sohee | 게임 숏폼 | 청취 검증 필요 |
| `gaming-longform` | sohee | 게임 롱폼 | 청취 검증 필요 |
| `gaming-sale` | sohee | 할인 정보 | 청취 검증 필요 |
| `gaming-review` | sohee | 게임 리뷰 | 청취 검증 필요 |
| `gaming-hype` | sohee | 트레일러 | 청취 검증 필요 |
| `camera-news` | sohee | 카메라 뉴스 | 청취 검증 필요 |
| `camera-review` | sohee | 카메라 리뷰 | 청취 검증 필요 |
| `tech-explainer` | sohee | 기술 설명 | 청취 검증 필요 |
| `documentary` | sohee | 다큐멘터리 | 청취 검증 필요 |
| `gaming-ryan` | ryan | 남성 게임 진행 (실험) | 한국어 실험적 |
| `news-aiden` | aiden | 남성 뉴스 진행 (실험) | 한국어 실험적 |
| `sohee-bright` | sohee | 밝고 선명한 기본 여성 화자 | 청취 검증 필요 |
| `sohee-natural` | sohee | 친근한 자연스러운 기본 여성 화자 | 청취 검증 필요 |
| `sohee-professional` | sohee | 차분하고 전문적인 기본 여성 화자 | 청취 검증 필요 |
| `sohee-soft` | sohee | 부드럽고 따뜻한 기본 여성 화자 | 청취 검증 필요 |
| `ryan-natural` | ryan | 친근한 기본 남성 화자 (실험) | 한국어 실험적 |
| `aiden-professional` | aiden | 전문적인 기본 남성 화자 (실험) | 한국어 실험적 |

## 4. 상세 프로필 및 원문 Instruct

### gaming-sohee

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 밝은 에너지, 표현력 있는 억양, 빠르지만 명확한 발화
- 추천 용도: 범용 게임 소개 및 첫 POC
- 검수 포인트: 실제 UI에서 20줄/10분할 최초 성공. 신규 API 경로는 검증 필요

```text
Speak with bright, lively energy, expressive intonation and a brisk but clearly articulated pace. Sound excited without shouting.
```

### gaming-shorts

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 빠른 리듬, 초반 훅, 놀라운 특징 강조, 명확한 마무리
- 추천 용도: 인디 게임 발굴, 짧은 신작 소개
- 검수 포인트: 과장된 감탄 대신 짧고 명료한 문장

```text
Speak like a lively Korean short-form gaming presenter. Open with a compelling hook, maintain a brisk rhythm, emphasize surprising features and important words, and finish with a clear punch. Keep articulation crisp and avoid shouting or exaggerated reactions.
```

### gaming-longform

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 친근한 대화체, 중간 속도, 자연스러운 억양과 문장 사이 호흡
- 추천 용도: 게임별 상세 소개, 장시간 게임 정보 영상
- 검수 포인트: 장시간 청취 피로 및 장면 연결 확인

```text
Speak like a friendly Korean gaming channel host. Use a natural conversational rhythm, moderate pace, warm engaging tone, and subtle changes in intonation. Pause briefly at sentence boundaries. Explain details clearly without sounding like an advertisement.
```

### gaming-sale

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 밝고 신뢰감 있는 정보 전달, 가격·할인율·날짜 강조
- 추천 용도: 스팀 할인 모음 및 특가 안내
- 검수 포인트: 실제 숫자와 게임명 발음 확인

```text
Present game sale information in a bright, confident, informative tone. Clearly articulate game names, prices, discount percentages and dates. Give important numbers natural emphasis, maintain a brisk but understandable pace, and avoid exaggerated sales hype.
```

### gaming-review

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 여유 있는 대화체, 장점과 단점에 맞는 절제된 억양
- 추천 용도: 장단점 비교, 플레이 후기
- 검수 포인트: 비판적인 내용에서도 과장되지 않는지 확인

```text
Speak like a thoughtful Korean game reviewer. Use a relaxed, expressive conversational tone, balanced pacing and nuanced emphasis. Sound genuinely interested when discussing strengths and measured when discussing drawbacks. Avoid overacting.
```

### gaming-hype

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 역동적인 강약, 높아지는 기대감, 액션과 탐험 강조
- 추천 용도: 신작, 기대작, 액션 게임 소개
- 검수 포인트: 고함, 속삭임, 과도한 극적 표현 방지

```text
Deliver an energetic gaming trailer-style narration with rising excitement, dynamic intonation and confident emphasis on action and discovery. Keep the speech intelligible, controlled and natural. Do not scream, whisper, sing or add sound effects.
```

### camera-news

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 차분한 뉴스 앵커, 중립적 어조, 일정한 속도와 정확한 기술 용어
- 추천 용도: 카메라 루머스, 신제품 발표, 펌웨어 정보
- 검수 포인트: 확정 사실/루머 구분은 대본에 명시. 억양만으로 사실 확인 불가

```text
Speak like a professional Korean camera and technology news presenter. Use a calm, neutral and credible tone with steady pacing, clean pronunciation and restrained emphasis. Articulate camera names, lens specifications, numbers and dates precisely. Distinguish confirmed facts from rumors through measured delivery, without dramatization.
```

### camera-review

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 친근한 전문가, 중간 속도, 실용적 차이와 촬영 경험 강조
- 추천 용도: 바디·렌즈 비교, 촬영 장비 사용기
- 검수 포인트: 모델명, 초점거리, 조리개, 스펙 발음 확인

```text
Speak like a knowledgeable and approachable Korean photography equipment reviewer. Use warm, natural conversation, moderate pacing and clear technical pronunciation. Emphasize practical differences, shooting experience and important specifications without sounding promotional.
```

### tech-explainer

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 차분한 설명자, 명확한 발음, 인과관계 강조
- 추천 용도: DevOps, 클라우드, AI 및 개발 교육
- 검수 포인트: 영문 약어 및 기술 고유명사의 발음 확인

```text
Speak like a patient Korean technology educator. Use a clear, confident and friendly tone, steady moderate pacing and brief natural pauses between ideas. Pronounce technical terms and numbers carefully, and emphasize cause and effect without sounding robotic.
```

### documentary

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 절제된 감정, 여유 있는 속도, 따뜻하고 몰입감 있는 톤
- 추천 용도: 사진 이야기, 게임 세계관, 기술 역사
- 검수 포인트: 호흡과 느린 페이스로 토큰 예산을 넘기지 않는지 확인

```text
Narrate in a composed, immersive documentary style. Use a warm, understated and reflective tone with deliberate pacing, natural breathing and gentle emphasis. Maintain clarity and emotional restraint, avoiding whispers or theatrical exaggeration.
```

### gaming-ryan

- 화자: `ryan` / 언어: `korean`
- 의도한 톤: 자신감 있는 남성 진행, 통제된 활기와 대화 리듬
- 추천 용도: 남성 화자가 필요한 게임 소개
- 검수 포인트: 영어 네이티브 화자, 한국어 발음·억양 별도 검수

```text
Speak in clear natural Korean as an engaging male gaming presenter. Maintain a confident conversational rhythm, lively but controlled energy and precise articulation. Avoid exaggerated accents, shouting and added sound effects.
```

### news-aiden

- 화자: `aiden` / 언어: `korean`
- 의도한 톤: 중립적이고 전문적인 남성 앵커, 이름과 숫자 정확한 전달
- 추천 용도: 남성 기술 뉴스 및 카메라 뉴스
- 검수 포인트: 영어 네이티브 화자, 한국어 발음·억양 별도 검수

```text
Speak in clear natural Korean as a male technology news presenter. Use a composed, neutral and professional tone, moderate pacing and precise pronunciation of names, technical terms and numbers. Avoid exaggerated emotions.
```

### sohee-bright

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 밝고 선명한 기본 여성 화자
- 추천 용도: 게임 숏폼, 활기 있는 소개
- 검수 포인트: 기본 화자의 밝기와 명료함 유지, 장면별 감정·속도는 별도 Instruct

```text
Use a bright, clear, approachable Korean female speaking voice with natural articulation and a consistent speaker identity.
```

### sohee-natural

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 친근한 자연스러운 기본 여성 화자
- 추천 용도: 게임 롱폼, 리뷰, 인터뷰 형식
- 검수 포인트: 대화체의 자연스러움과 장면 연결

```text
Use a natural, friendly Korean female conversational voice with clear articulation and a consistent speaker identity.
```

### sohee-professional

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 차분하고 전문적인 기본 여성 화자
- 추천 용도: 카메라 뉴스, 기술 뉴스, 정보 전달
- 검수 포인트: 숫자 및 고유명사의 명료함

```text
Use a composed, credible Korean female speaking voice with clear pronunciation and a consistent speaker identity.
```

### sohee-soft

- 화자: `sohee` / 언어: `korean`
- 의도한 톤: 부드럽고 따뜻한 기본 여성 화자
- 추천 용도: 다큐멘터리, 차분한 리뷰, 이야기 콘텐츠
- 검수 포인트: 속삭임이나 과도하게 느린 발화 없이 자연스러운지 확인

```text
Use a warm, gentle Korean female speaking voice with natural articulation and a consistent speaker identity.
```

### ryan-natural

- 화자: `ryan` / 언어: `korean`
- 의도한 톤: 친근한 기본 남성 화자 (실험)
- 추천 용도: 남성 진행의 게임·설명 콘텐츠
- 검수 포인트: 영어 네이티브 화자의 한국어 발음 및 억양 검수

```text
Speak in clear natural Korean with a friendly male conversational voice and a consistent speaker identity.
```

### aiden-professional

- 화자: `aiden` / 언어: `korean`
- 의도한 톤: 전문적인 기본 남성 화자 (실험)
- 추천 용도: 남성 진행의 기술 뉴스 및 정보 콘텐츠
- 검수 포인트: 영어 네이티브 화자의 한국어 발음 및 억양 검수

```text
Speak in clear natural Korean with a composed, professional male speaking voice and a consistent speaker identity.
```

## 5. 같은 대본으로 음성 비교하기

실제 음성은 아래처럼 동일 대본과 동일 모델로 비교한다. 먼저 프로필을 조회하고, 새 파일 이름으로 실행한다. 아래는 예시이며 실제 생성 시간이나 음색을 보장하지 않는다.

```bash
curl -fsS http://127.0.0.1:8000/v1/audio/voice-profiles \
  | python3 -m json.tool

for profile in gaming-sohee gaming-shorts gaming-longform gaming-sale; do
  python3 ~/mlx-audio/scripts/narration_client.py \
    --script-file script.txt \
    --profile "$profile" \
    --max-retries 0 \
    --verbose \
    --output "./output/${profile}.zip" || break
  unzip -n "./output/${profile}.zip" -d "./output/${profile}"
done
```

같은 입력을 사용하고 재시도를 끄면 최초 시도 성공률과 프로필 차이를 비교하기 쉽다. 위 명령은 오류가 생기면 중단한다. 실패한 작업의 Job ID와 로그를 기록한 뒤 별도로 다음 프로필을 시험한다. 기존 ZIP 파일을 덮어쓰지 않는다.

### 권장 청취 평가

| 평가 항목 | 확인 내용 |
|---|---|
| 발음 | 게임명, 영문 약어, 가격, 퍼센트, 날짜 및 스펙 |
| 억양 | 콘텐츠 목적에 적합한 강약과 자연스러움 |
| 속도 | 숏폼의 빠른 전개 또는 롱폼의 청취 편안함 |
| 일관성 | 인접한 분할 간 음색·볼륨·억양 차이 |
| 안정성 | 최초 성공한 그룹 수 / 전체 그룹 수, 실제 재시도 횟수 |
| 타임라인 | 전체 발화 누락 여부, SRT 싱크, 장면 간 무음 |
| 재현성 | 커밋, 모델, 대본, 프로필 및 실제 요청 저장 |

Forced Alignment는 독립적인 ASR 검증이 아니다. 정렬 성공만으로 발화 내용이 정확하다고 결론 내리지 않는다.

장면별 연출 비교에는 [directed-shorts.json](examples/directed-shorts.json)을 사용한다. 장면별 지시를 고정한 채 voice_profile만 변경하여 화자 기본 성격의 차이를 비교하고, 반대로 같은 프로필에서 장면 지시만 변경해 모델의 표현력을 검수한다. JSON 요청은 --request-file로 전달한다. 기존 프로필의 설정 자체를 변경하지 않는다.

## 6. 사용자 정의 프로필 등록

기존 프로필을 복사해서 새 이름으로 등록하면 공통 설정을 유지하면서 Instruct를 변경할 수 있다.

```bash
BASE=http://127.0.0.1:8000
curl -fsS "$BASE/v1/audio/voice-profiles/gaming-sohee" > base-profile.json

python3 - <<'PY' > new-profile.json
import json
with open("base-profile.json", encoding="utf-8") as f:
    profile = json.load(f)
profile["name"] = "gaming-sohee-soft-v1"
profile["instruct"] = (
    "Speak in natural Korean with a warm, friendly, conversational tone. "
    "Use clear articulation and restrained excitement, with gentle emphasis."
)
print(json.dumps(profile, ensure_ascii=False))
PY

curl -fsS -X POST "$BASE/v1/audio/voice-profiles" \
  -H 'Content-Type: application/json' \
  --data-binary @new-profile.json
```

등록한 프로필을 `--profile gaming-sohee-soft-v1`로 사용한다.

### 프로필 스키마 및 정책

| 항목 | 허용 범위 |
|---|---|
| name | 소문자 영문/숫자로 시작, 소문자 영문·숫자·하이픈·밑줄, 1~64자 |
| model | 지원되는 1.7B 또는 0.6B CustomVoice 8bit 모델 ID |
| voice | 1~80자 (실제 화자 지원은 모델에서 검증) |
| lang_code | 1~30자 (실제 언어 지원은 모델에서 검증) |
| instruct | 최대 2,000자, 0.6B에서는 비어 있어야 함 |
| seed | 0~4,294,967,295 정수 |
| temperature | 0~2 |
| top_p | 0 초과, 1 이하 |
| top_k | 0~4,096 |
| repetition_penalty | 1~2 |
| max_tokens | 1~3,750 |
| chunk_lines | 1~4 |

기본 프로필은 코드에 정의되며 별도 파일을 생성할 필요가 없다. 사용자 프로필은 기본적으로 ~/.mlx-audio/narrations/voice_profiles/에 JSON으로 저장된다. 같은 이름 등록은 HTTP 409이며 기존 프로필을 변경하거나 삭제하는 API는 아직 없다. 과거에 등록한 사용자 이름이 신규 기본 이름과 겹칠 경우 기존 사용자 프로필이 우선하되 gaming-sohee는 기존 내장 예약 이름으로 유지된다. 프로필 수정 대신 -v2 등 새 이름을 등록하면 과거 결과의 재현성을 유지하기 편하다.

프로필의 모델, 화자, 언어 및 Instruct를 바꾸면 생성 안정성과 발음이 달라질 수 있다. 요청 스키마가 허용하는 수치 범위가 곧 추천 설정 범위는 아니다. 신규 프로필은 동일 대본 비교와 청취 검수 후 채널에 적용한다.

## 7. 관리 및 향후 확장

작업 등록 시 프로필 스냅샷이 request.json에 저장된다. 결과의 voiceProfile과 generation.attempts에서 실제 생성 조건을 확인할 수 있다. 재시도 시 시드와 일부 샘플링 값이 변경될 수 있으므로 최초 프로필 값만으로 모든 분할을 재현할 수 있다고 단정하지 않는다.

웹 내레이션 스튜디오(/narration)는 서버의 모든 프로필 조회·선택, 기존 프로필 복제 후 새 이름으로 저장, 장면별 미리 듣기를 지원한다. 기존 프리셋을 덮어쓰지 않는다. 실제 청취 평가, 참조 음성 기반 프로필, 다국어 프로필, 프로필별 품질 회귀 테스트는 후속 검토 대상이다.
