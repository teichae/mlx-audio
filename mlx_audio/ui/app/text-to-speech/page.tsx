"use client"

import type React from "react"

import { useState, useRef, useEffect } from "react"
import { ChevronDown, Download, ThumbsUp, ThumbsDown, Play, Pause, RefreshCw } from "lucide-react"
import { LayoutWrapper } from "@/components/layout-wrapper"

// Custom range input component with colored progress
function RangeInput({
  min,
  max,
  step,
  value,
  onChange,
  className = "",
  ariaLabel,
}: {
  min: number
  max: number
  step: number
  value: number
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  className?: string
  ariaLabel?: string
}) {
  const percentage = ((value - Number(min)) / (Number(max) - Number(min))) * 100

  return (
    <div className={`relative flex-1 ${className}`}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={onChange}
        className="w-full appearance-none bg-transparent cursor-pointer"
        aria-label={ariaLabel}
        style={{
          background: `linear-gradient(to right, #0ea5e9 0%, #0ea5e9 ${percentage}%, #e5e7eb ${percentage}%, #e5e7eb 100%)`,
          height: "2px",
          borderRadius: "2px",
        }}
      />
    </div>
  )
}

// The language and speaker IDs below match the published Qwen3-TTS
// CustomVoice configuration. Other TTS families use their own IDs.
const QWEN_CUSTOM_VOICE = "mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit"
const QWEN_STYLE_VOICE = "mlx-community/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit"

function isQwenCustomVoice(model: string): boolean {
  return model === QWEN_CUSTOM_VOICE || model === QWEN_STYLE_VOICE
}

const STYLE_PRESETS = [
  { label: "자연스러운 말투 (기본)", value: "" },
  { label: "친근한 게임 리뷰", value: "Speak in a friendly conversational tone, with clear pronunciation, natural intonation and a slightly brisk pace. Sound like a gaming YouTuber talking directly to viewers, without exaggerated advertising." },
  { label: "활기찬 숏폼", value: "Speak with bright, lively energy, expressive intonation and a brisk but clearly articulated pace. Sound excited without shouting." },
  { label: "차분한 전문 리뷰", value: "Speak calmly and confidently, with clear pronunciation, measured pacing and natural pauses. Sound like a knowledgeable game reviewer." },
  { label: "따뜻하고 밝은 말투", value: "Speak in a warm, cheerful, approachable tone with gentle enthusiasm and natural conversational rhythm." },
  { label: "극적인 트레일러", value: "Use a dramatic, suspenseful delivery with deliberate pauses and expressive emphasis on important words, without shouting." },
]
// Match SpeechRequest's unsigned 32-bit seed range.
const MAX_SEED = 0xffffffff
const ADVANCED_SETTINGS_KEY = "mlx-audio-tts-advanced-v1"

type AdvancedSettings = {
  randomSeed: boolean
  seed: string
  useModelDefaults: boolean
  temperature: number
  topP: number
  topK: number
  repetitionPenalty: number
}

const DEFAULT_ADVANCED_SETTINGS: AdvancedSettings = {
  randomSeed: true,
  seed: "42",
  useModelDefaults: true,
  temperature: 0.7,
  topP: 0.95,
  topK: 40,
  repetitionPenalty: 1,
}

function parseSeed(value: string): number | null {
  if (!/^\d+$/.test(value)) return null
  const seed = Number(value)
  return Number.isSafeInteger(seed) && seed >= 0 && seed <= MAX_SEED ? seed : null
}

function randomSeed(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]
}

function restoreAdvancedSettings(raw: string | null): AdvancedSettings {
  if (!raw) return DEFAULT_ADVANCED_SETTINGS
  const value: unknown = JSON.parse(raw)
  if (!value || typeof value !== "object") return DEFAULT_ADVANCED_SETTINGS
  const saved = value as Record<string, unknown>
  const numberInRange = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max ? value : fallback
  return {
    randomSeed: typeof saved.randomSeed === "boolean" ? saved.randomSeed : true,
    seed: typeof saved.seed === "string" && parseSeed(saved.seed) !== null ? saved.seed : "42",
    useModelDefaults: typeof saved.useModelDefaults === "boolean" ? saved.useModelDefaults : true,
    temperature: numberInRange(saved.temperature, 0, 1.5, 0.7),
    topP: numberInRange(saved.topP, 0.05, 1, 0.95),
    topK: Math.round(numberInRange(saved.topK, 0, 100, 40)),
    repetitionPenalty: numberInRange(saved.repetitionPenalty, 1, 1.5, 1),
  }
}

type SpeechRequestPayload = {
  model: string
  input: string
  voice: string
  speed?: number
  lang_code?: string
  instruct?: string
  seed?: number
  temperature?: number
  top_p?: number
  top_k?: number
  repetition_penalty?: number
  response_format: "wav"
}

const QWEN_LANGUAGES = [
  { code: "korean", label: "한국어" },
  { code: "english", label: "영어" },
  { code: "chinese", label: "중국어 (표준어)" },
  { code: "japanese", label: "일본어" },
  { code: "german", label: "독일어" },
  { code: "french", label: "프랑스어" },
  { code: "spanish", label: "스페인어" },
  { code: "italian", label: "이탈리아어" },
  { code: "portuguese", label: "포르투갈어" },
  { code: "russian", label: "러시아어" },
  { code: "auto", label: "자동 감지" },
]
const QWEN_VOICES = [
  { code: "sohee", label: "소희 (한국어 · 여성)" },
  { code: "ryan", label: "Ryan (영어 · 남성)" },
  { code: "aiden", label: "Aiden (영어 · 남성)" },
  { code: "vivian", label: "Vivian (중국어 · 여성)" },
  { code: "serena", label: "Serena (중국어 · 여성)" },
  { code: "uncle_fu", label: "Uncle Fu (중국어 · 남성)" },
  { code: "dylan", label: "Dylan (베이징 방언 · 남성)" },
  { code: "eric", label: "Eric (쓰촨 방언 · 남성)" },
  { code: "ono_anna", label: "Ono Anna (일본어 · 여성)" },
]
const QWEN_NATIVE_DEFAULTS: Record<string, string> = {
  korean: "sohee",
  english: "ryan",
  chinese: "vivian",
  japanese: "ono_anna",
}

function defaultVoice(model: string, language: string): string {
  if (isQwenCustomVoice(model)) return QWEN_NATIVE_DEFAULTS[language] || "sohee"
  if (model.toLowerCase().includes("kokoro")) {
    return language === "z" ? "zf_xiaobei" : language === "b" ? "bf_emma" : "af_heart"
  }
  return "conversational_a"
}

export default function SpeechSynthesis() {
  const [text, setText] = useState("But I also have other interests, such as playing tic-tac-toe.")
  const [isPlaying, setIsPlaying] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [instruct, setInstruct] = useState("")
  const [advanced, setAdvanced] = useState<AdvancedSettings>(DEFAULT_ADVANCED_SETTINGS)
  const [advancedLoaded, setAdvancedLoaded] = useState(false)
  // Snapshot the actual successful request, not the currently edited form.
  // This is also the metadata that a future history entry can retain.
  const [lastRequest, setLastRequest] = useState<SpeechRequestPayload | null>(null)
  const [pitch, setPitch] = useState(0)
  const [volume, setVolume] = useState(1)
  const [currentTime, setCurrentTime] = useState("00:00")
  const [duration, setDuration] = useState("00:00")
  const [hasAudio, setHasAudio] = useState(false)
  const [generationError, setGenerationError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<"settings" | "history">("settings")
  const [baseModel, setBaseModel] = useState("Marvis-AI/marvis-tts-100m-v0.2")
  const [quantization, setQuantization] = useState("6bit")
  const KOKORO_LANGUAGES = [
    { code: "a", label: "영어 (미국)" },
    { code: "b", label: "영어 (영국)" },
    { code: "z", label: "중국어 (표준어)" },
  ]
  const [langCode, setLangCode] = useState("a")
  const ZH_VOICES = [
    { code: "zf_xiaobei", label: "小贝 (여성)" },
    { code: "zf_xiaoni", label: "小妮 (여성)" },
    { code: "zf_xiaoxiao", label: "小肖 (여성)" },
    { code: "zf_xiaoyi", label: "小依 (여성)" },
    { code: "zm_yunjian", label: "云健 (남성)" },
    { code: "zm_yunxi", label: "云希 (남성)" },
    { code: "zm_yunxia", label: "云夏 (남성)" },
    { code: "zm_yunyang", label: "云阳 (남성)" },
  ]
  const AM_VOICES = [
    { code: "af_heart", label: "af_heart (여성)" },
    { code: "af_bella", label: "af_bella (여성)" },
    { code: "am_adam", label: "am_adam (남성)" },
    { code: "am_michael", label: "am_michael (남성)" },
  ]
  const GB_VOICES = [
    { code: "bf_emma", label: "bf_emma (여성)" },
    { code: "bf_isabella", label: "bf_isabella (여성)" },
    { code: "bm_george", label: "bm_george (남성)" },
    { code: "bm_lewis", label: "bm_lewis (남성)" },
  ]
  const [liked, setLiked] = useState<boolean | null>(null)
  const [selectedVoice, setSelectedVoice] = useState("conversational_a")

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)

  // Helper function to check if the model is a Marvis model
  const isMarvisModel = (modelName: string) => {
    return modelName.toLowerCase().includes("marvis")
  }

  // Helper function to get available quantizations for a model
  const getAvailableQuantizations = (modelName: string) => {
    if (modelName === "Marvis-AI/marvis-tts-100m-v0.2") {
      return ["none", "6bit", "8bit"]
    } else if (modelName === "Marvis-AI/marvis-tts-250m-v0.2") {
      return ["none", "4bit", "6bit", "8bit"]
    } else if (modelName === "Marvis-AI/marvis-tts-250m-v0.1") {
      return ["none", "4bit", "8bit"]
    }
    return []
  }

  // Helper function to construct the full model name
  const getFullModelName = () => {
    if (isMarvisModel(baseModel) && quantization !== "none") {
      return `${baseModel}-MLX-${quantization}`
    }
    return baseModel
  }

  // Get the current full model name
  const model = getFullModelName()

  const isQwen = isQwenCustomVoice(baseModel)
  const supportsInstruct = baseModel === QWEN_STYLE_VOICE
  const isKokoro = model.toLowerCase().includes("kokoro")
  const languages = isQwen ? QWEN_LANGUAGES : KOKORO_LANGUAGES
  const kokoroVoices: Record<string, { code: string; label: string }[]> = {
    a: AM_VOICES, b: GB_VOICES, z: ZH_VOICES,
  }
  const voices = isQwen ? QWEN_VOICES : (kokoroVoices[langCode] || AM_VOICES)
  const invalidSeed = isQwen && !advanced.randomSeed && parseSeed(advanced.seed) === null
  const lastSeed = lastRequest?.seed

  useEffect(() => {
    try {
      setAdvanced(restoreAdvancedSettings(localStorage.getItem(ADVANCED_SETTINGS_KEY)))
    } catch {
      // Storage may be disabled or contain invalid JSON.
    }
    setAdvancedLoaded(true)
  }, [])

  useEffect(() => {
    if (!advancedLoaded) return
    try {
      localStorage.setItem(ADVANCED_SETTINGS_KEY, JSON.stringify(advanced))
    } catch {
      // The current session still works if persistent storage is unavailable.
    }
  }, [advanced, advancedLoaded])

  const updateAdvanced = (changes: Partial<AdvancedSettings>) => {
    setAdvanced((current) => ({ ...current, ...changes }))
  }

  const reuseLastSeed = () => {
    if (lastSeed !== undefined) updateAdvanced({ randomSeed: false, seed: String(lastSeed) })
  }

  useEffect(() => {
    return () => {
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
    }
  }, [])

  const handleLanguageChange = (language: string) => {
    setLangCode(language)
    setSelectedVoice(defaultVoice(baseModel, language))
  }

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value)
  }

  const handleModelChange = (newModel: string) => {
    setBaseModel(newModel)
    // Preserve the selected language and speaker when switching between Qwen sizes.
    if (isQwenCustomVoice(baseModel) && isQwenCustomVoice(newModel)) return
    const language = isQwenCustomVoice(newModel) ? "korean" : "a"
    setLangCode(language)
    setSelectedVoice(defaultVoice(newModel, language))
    // Set default quantization based on available options
    if (isMarvisModel(newModel)) {
      const availableQuants = getAvailableQuantizations(newModel)
      if (availableQuants.includes("6bit")) {
        setQuantization("6bit")
      } else if (availableQuants.length > 0) {
        setQuantization(availableQuants[0])
      }
    }
  }

  const handlePlayPause = () => {
    if (isGenerating) return
    const audio = audioRef.current
    if (!audio || !audioUrlRef.current) {
      void handleGenerate()
      return
    }
    if (audio.paused) {
      void audio.play().catch(() => setGenerationError("음성을 재생할 수 없습니다."))
    } else {
      audio.pause()
    }
  }

  const handleGenerate = async () => {
    if (!audioRef.current || isGenerating || !text.trim()) return
    const fixedSeed = parseSeed(advanced.seed)
    if (isQwen && !advanced.randomSeed && fixedSeed === null) {
      setGenerationError("시드는 0~4,294,967,295 사이의 정수여야 합니다.")
      return
    }
    setIsGenerating(true)
    setGenerationError(null)
    audioRef.current.pause()

    // Match the documented IPv4 loopback bind address. localhost can resolve
    // to ::1 even when Uvicorn listens only on 127.0.0.1.
    const apiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1"
    const apiPort = process.env.NEXT_PUBLIC_API_PORT || "8000"
    const endpoint = `${apiBaseUrl}:${apiPort}/v1/audio/speech`

    try {
      // Random mode generates a concrete seed on the client so the exact
      // value is known and can be reused. Model defaults are not overridden
      // unless custom sampling is enabled.
      const payload: SpeechRequestPayload = {
        model,
        input: text,
        voice: selectedVoice,
        ...(isQwen ? {} : { speed }),
        ...(isKokoro || isQwen ? { lang_code: langCode } : {}),
        ...(supportsInstruct && instruct.trim() ? { instruct: instruct.trim() } : {}),
        ...(isQwen ? { seed: advanced.randomSeed ? randomSeed() : fixedSeed! } : {}),
        ...(isQwen && !advanced.useModelDefaults ? {
          temperature: advanced.temperature,
          top_p: advanced.topP,
          top_k: advanced.topK,
          repetition_penalty: advanced.repetitionPenalty,
        } : {}),
        response_format: "wav",
      }
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      })

      if (!response.ok) {
        const detail = await response.text()
        throw new Error(`API 요청 실패 (HTTP ${response.status}): ${detail.slice(0, 500)}`)
      }

      const blob = await response.blob()
      if (!blob.size) throw new Error("서버에서 빈 음성 파일을 반환했습니다.")
      const audio = audioRef.current
      if (!audio) return
      const audioUrl = URL.createObjectURL(blob)
      const previousUrl = audioUrlRef.current
      audioUrlRef.current = audioUrl
      setHasAudio(true)
      setLastRequest(payload)
      setLiked(null)
      setDuration("00:00")
      setCurrentTime("00:00")

      audio.onloadedmetadata = () => {
        setDuration(formatTime(Math.floor(audio.duration || 0)))
        setCurrentTime("00:00")
        void audio.play().catch(() => {
          // Autoplay may be blocked; the generated file remains available.
          setIsPlaying(false)
        })
      }
      audio.onplay = () => setIsPlaying(true)
      audio.onpause = () => setIsPlaying(false)
      audio.ontimeupdate = () => {
        setCurrentTime(formatTime(Math.floor(audio.currentTime || 0)))
      }
      audio.onended = () => setIsPlaying(false)
      audio.onerror = () => {
        setIsPlaying(false)
        setGenerationError("생성된 음성 파일을 읽을 수 없습니다.")
      }
      audio.src = audioUrl
      if (previousUrl) URL.revokeObjectURL(previousUrl)
    } catch (error) {
      // A rejected fetch has no HTTP status (server unreachable, CORS, etc.).
      // Render the actionable error in the page rather than triggering the
      // Next.js development error overlay via console.error.
      if (error instanceof TypeError) {
        setGenerationError(
          `TTS API(${endpoint})에 연결할 수 없습니다. MLX-Audio 백엔드가 설정된 주소와 포트에서 실행 중인지, CORS에서 현재 UI 주소를 허용하는지 확인해 주세요.`
        )
      } else {
        setGenerationError(error instanceof Error ? error.message : "음성 생성에 실패했습니다.")
      }
    } finally {
      setIsGenerating(false)
    }
  }

  const handleDownload = () => {
    if (!audioUrlRef.current) return
    const link = document.createElement("a")
    link.href = audioUrlRef.current
    link.download = "speech.wav"
    document.body.appendChild(link)
    link.click()
    link.remove()
  }

  const handleFeedback = (isPositive: boolean) => {
    setLiked(isPositive)
  }

  const getCharacterCount = () => {
    return text.length
  }

  const formatTime = (seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 0) return "00:00"
    const minutes = Math.floor(seconds / 60)
    return `${minutes.toString().padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`
  }

  return (
    <LayoutWrapper activeTab="audio" activePage="text-to-speech">
      <div className="flex flex-1 overflow-hidden">
        {/* Text Input Area */}
        <div className="flex-1 overflow-auto border-r border-gray-200 dark:border-gray-700 p-6">
          <h1 className="mb-6 text-2xl font-bold">음성 합성 (TTS)</h1>
          <textarea
            className="min-h-[200px] w-full resize-none rounded-md border border-gray-200 dark:border-gray-700 p-4 text-gray-700 dark:text-gray-200 bg-white dark:bg-gray-800 focus:border-blue-500 focus:outline-none"
            value={text}
            onChange={handleTextChange}
            placeholder="음성으로 변환할 텍스트를 입력하세요."
          />
          <div className="mt-auto flex items-center justify-between pt-4 text-xs text-gray-500 dark:text-gray-400">
            <div className="flex items-center space-x-2">
              <span>긴 텍스트</span>
              <div className="h-2 w-2 rounded-full bg-gray-400 dark:bg-gray-500"></div>
            </div>
            <div className="flex items-center space-x-2">
              <span>{getCharacterCount()} / 5,000자</span>
              <div className="h-2 w-2 rounded-full bg-gray-200 dark:bg-gray-600"></div>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between">
            <div className="flex items-center space-x-2">
              {(isKokoro || isQwen) && (
                <div className="relative">
                  <select
                    aria-label="언어"
                    className="flex appearance-none items-center rounded-md border border-gray-200 dark:border-gray-700 px-2 py-1 pr-6 text-xs bg-white dark:bg-gray-800"
                    value={langCode}
                    onChange={(e) => handleLanguageChange(e.target.value)}
                  >
                    {languages.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-1.5 top-1.5 h-3 w-3 pointer-events-none" />
                </div>
              )}
              {(isKokoro || isQwen) && (
                <div className="relative">
                  <select
                    className="flex appearance-none items-center rounded-md border border-gray-200 dark:border-gray-700 px-2 py-1 pr-6 text-xs bg-white dark:bg-gray-800"
                    aria-label="성우"
                    value={selectedVoice}
                    onChange={(e) => setSelectedVoice(e.target.value)}
                  >
                    {voices.map((v) => (
                      <option key={v.code} value={v.code}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-1.5 top-1.5 h-3 w-3 pointer-events-none" />
                </div>
              )}
              <button
                className="rounded-md border border-gray-200 dark:border-gray-700 p-1 hover:bg-gray-50 dark:hover:bg-gray-800"
                onClick={handleDownload}
                  disabled={!hasAudio}
                  aria-label="WAV 다운로드"
              >
                <Download className="h-4 w-4 text-gray-500 dark:text-gray-400" />
              </button>
            </div>
            <div className="flex items-center space-x-2">
              <button
                className={`rounded-md bg-sky-500 dark:bg-sky-600 px-3 py-1 text-sm text-white flex items-center hover:bg-sky-600 dark:hover:bg-sky-700 ${isGenerating ? "animate-pulse" : ""}`}
                onClick={handleGenerate}
                disabled={isGenerating || !text.trim() || invalidSeed}
              >
                {isGenerating ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-1 animate-spin" />
                    생성 중...
                  </>
                ) : (
                  <>
                    <RefreshCw className="h-4 w-4 mr-1" />
                    음성 생성
                  </>
                )}
              </button>
            </div>
          </div>
          {generationError && (
            <p role="alert" className="mt-3 break-words text-sm text-red-600 dark:text-red-400">
              {generationError}
            </p>
          )}
        </div>

        {/* Settings Panel */}
        <div className="w-80 overflow-auto p-4 bg-white dark:bg-gray-900">
          <div className="mb-4 flex space-x-4 border-b border-gray-200 dark:border-gray-700 pb-2">
            <button
              className={`pb-2 text-sm ${activeTab === "settings" ? "border-b-2 border-black dark:border-white font-medium" : "text-gray-500 dark:text-gray-400"}`}
              onClick={() => setActiveTab("settings")}
            >
              설정
            </button>
            <button
              className={`pb-2 text-sm ${activeTab === "history" ? "border-b-2 border-black dark:border-white font-medium" : "text-gray-500 dark:text-gray-400"}`}
              onClick={() => setActiveTab("history")}
            >
              생성 이력
            </button>
          </div>

          {activeTab === "settings" ? (
            <>
              <div className="mb-6">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm">모델</span>
                  <div className="relative">
                    <select
                      className="flex w-40 appearance-none items-center justify-between rounded-md border border-gray-200 dark:border-gray-700 px-2 py-1 text-sm pr-8 bg-white dark:bg-gray-800"
                      value={baseModel}
                      onChange={(e) => handleModelChange(e.target.value)}
                    >
                      <option value="Marvis-AI/marvis-tts-100m-v0.2">Marvis-TTS-100m-v0.2</option>
                      <option value="Marvis-AI/marvis-tts-250m-v0.2">Marvis-TTS-250m-v0.2</option>
                      <option value="Marvis-AI/marvis-tts-250m-v0.1">Marvis-TTS-250m-v0.1</option>
                      <option value="mlx-community/Kokoro-82M-bf16">Kokoro</option>
                      <option value="mlx-community/Spark-TTS-0.5B-bf16">SparkTTS</option>
                      <option value={QWEN_CUSTOM_VOICE}>Qwen3-TTS 0.6B (8비트)</option>
                      <option value={QWEN_STYLE_VOICE}>Qwen3-TTS 1.7B (8비트, 말투 제어)</option>
                    </select>
                    <ChevronDown className="absolute right-2 top-2 h-4 w-4 pointer-events-none" />
                  </div>
                </div>
              </div>

              {isMarvisModel(baseModel) && (
                <div className="mb-6">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm">양자화</span>
                    <div className="relative">
                      <select
                        className="flex w-40 appearance-none items-center justify-between rounded-md border border-gray-200 dark:border-gray-700 px-2 py-1 text-sm pr-8 bg-white dark:bg-gray-800"
                        value={quantization}
                        onChange={(e) => setQuantization(e.target.value)}
                      >
                        {getAvailableQuantizations(baseModel).map((quant) => (
                          <option key={quant} value={quant}>
                            {quant === "none" ? "없음 (bf16)" : quant.replace("bit", "비트")}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-2 top-2 h-4 w-4 pointer-events-none" />
                    </div>
                  </div>
                </div>
              )}

              <div className="mb-6">
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  <span className="font-medium">선택한 모델:</span> <span className="font-mono">{model}</span>
                </div>
              </div>



              {isQwen ? (
                <div className="space-y-4">
                  {supportsInstruct ? (
                    <div className="space-y-2">
                      <label htmlFor="style-preset" className="block text-sm font-medium">말투 프리셋</label>
                      <select
                        id="style-preset"
                        className="w-full rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-2 text-sm"
                        value={STYLE_PRESETS.some((preset) => preset.value === instruct) ? instruct : "__custom__"}
                        onChange={(e) => {
                          if (e.target.value === "__custom__") return
                          setInstruct(e.target.value)
                        }}
                      >
                        {STYLE_PRESETS.map((preset) => (
                          <option key={preset.label} value={preset.value}>{preset.label}</option>
                        ))}
                        {!STYLE_PRESETS.some((preset) => preset.value === instruct) && (
                          <option value="__custom__">사용자 지정 말투</option>
                        )}
                      </select>
                      <label htmlFor="speech-instruct" className="block text-sm font-medium">말투 지시문 (Instruct, 선택)</label>
                      <textarea
                        id="speech-instruct"
                        rows={5}
                        className="w-full rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-2 text-sm focus:border-blue-500 focus:outline-none"
                        value={instruct}
                        onChange={(e) => setInstruct(e.target.value)}
                        placeholder="예: 밝은 분위기로, 발음은 명확하게, 말하는 속도는 조금 빠르게."
                      />
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        감정, 어조, 말하는 속도, 강조할 표현을 자연어로 지정하세요. 선택한 성우는 유지되지만 표현 방식은 달라질 수 있습니다. 비워 두면 모델의 기본 말투를 사용합니다.
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      0.6B 모델은 말투 지시문을 지원하지 않습니다. 말투를 조절하려면 Qwen3-TTS 1.7B (8비트, 말투 제어)를 선택하세요.
                    </p>
                  )}
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Qwen3-TTS는 지정된 성우를 사용합니다. 이 모델에서는 속도, 음높이, 음량을 수치로 직접 조절할 수 없습니다.
                  </p>
                  <fieldset disabled={isGenerating} className="space-y-3 border-t border-gray-200 dark:border-gray-700 pt-4 disabled:opacity-60">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-medium">고급 생성 설정</h2>
                      <button
                        type="button"
                        className="rounded border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs"
                        onClick={() => setAdvanced(DEFAULT_ADVANCED_SETTINGS)}
                      >
                        초기화
                      </button>
                    </div>
                    <label className="flex items-center justify-between text-sm">
                      랜덤 시드
                      <input type="checkbox" checked={advanced.randomSeed} onChange={(e) => updateAdvanced({ randomSeed: e.target.checked })} />
                    </label>
                    <div className="space-y-1">
                      <label htmlFor="tts-seed" className="block text-xs text-gray-500 dark:text-gray-400">고정 시드</label>
                      <div className="flex gap-2">
                        <input
                          id="tts-seed"
                          type="text"
                          inputMode="numeric"
                          value={advanced.seed}
                          disabled={advanced.randomSeed}
                          aria-invalid={invalidSeed}
                          onChange={(e) => updateAdvanced({ seed: e.target.value })}
                          className="min-w-0 flex-1 rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1 text-sm disabled:opacity-50"
                        />
                        <button
                          type="button"
                          className="rounded border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs"
                          onClick={() => updateAdvanced({ randomSeed: false, seed: String(randomSeed()) })}
                        >
                          무작위 선택
                        </button>
                      </div>
                      {invalidSeed && (
                        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                          0~4,294,967,295 사이의 정수를 입력하세요.
                        </p>
                      )}
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        랜덤 모드는 요청마다 새 시드를 사용합니다. 시드를 고정하면 동일한 대본과 설정에서 재현성이 높아지지만, 다른 대본에서도 동일한 말투를 보장하지는 않습니다.
                      </p>
                      {lastSeed !== undefined && (
                        <div className="flex items-center justify-between gap-2 rounded bg-gray-100 dark:bg-gray-800 p-2 text-xs">
                          <span>마지막 시드: <span className="font-mono">{lastSeed}</span></span>
                          <button type="button" className="text-sky-600 dark:text-sky-400 underline" onClick={reuseLastSeed}>재사용</button>
                        </div>
                      )}
                    </div>
                    <label className="flex items-center justify-between gap-2 text-sm">
                      모델 기본 샘플링 설정 사용
                      <input type="checkbox" checked={advanced.useModelDefaults} onChange={(e) => updateAdvanced({ useModelDefaults: e.target.checked })} />
                    </label>
                    {!advanced.useModelDefaults && (
                      <div className="space-y-3">
                        {([
                          { key: "temperature", label: "온도 (Temperature)", min: 0, max: 1.5, step: 0.05 },
                          { key: "topP", label: "Top P", min: 0.05, max: 1, step: 0.05 },
                          { key: "topK", label: "Top K", min: 0, max: 100, step: 1 },
                          { key: "repetitionPenalty", label: "반복 억제 (Penalty)", min: 1, max: 1.5, step: 0.05 },
                        ] as const).map(({ key, label, min, max, step }) => (
                          <div key={key} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span>{label}</span>
                              <span className="font-mono">{key === "topK" ? advanced[key] : advanced[key].toFixed(2)}</span>
                            </div>
                            <RangeInput
                              min={min}
                              max={max}
                              step={step}
                              value={advanced[key]}
                              ariaLabel={label}
                              onChange={(e) => updateAdvanced({ [key]: Number(e.target.value) })}
                            />
                          </div>
                        ))}
                        <p className="text-xs text-gray-500 dark:text-gray-400">온도 0은 그리디 디코딩을 사용합니다. Top K 0은 Top K 필터링을 해제합니다.</p>
                      </div>
                    )}
                    <p className="text-xs text-gray-500 dark:text-gray-400">이 설정은 현재 브라우저에 저장됩니다. 시드를 지정한 요청은 배치 처리량이 감소할 수 있습니다.</p>
                  </fieldset>
                </div>
              ) : (
              <>
              <div className="mb-6">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm">말하기 속도</span>
                  <div className="flex items-center">
                    <div className="flex space-x-2 mr-2">
                      <button
                        onClick={() => setSpeed(0.5)}
                        className={`px-2 py-0.5 text-xs rounded-md ${speed === 0.5 ? "bg-sky-100 dark:bg-sky-900 text-sky-600 dark:text-sky-300" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"}`}
                      >
                        0.5x
                      </button>
                      <button
                        onClick={() => setSpeed(1)}
                        className={`px-2 py-0.5 text-xs rounded-md ${speed === 1 ? "bg-sky-100 dark:bg-sky-900 text-sky-600 dark:text-sky-300" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"}`}
                      >
                        1x
                      </button>
                      <button
                        onClick={() => setSpeed(1.5)}
                        className={`px-2 py-0.5 text-xs rounded-md ${speed === 1.5 ? "bg-sky-100 dark:bg-sky-900 text-sky-600 dark:text-sky-300" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"}`}
                      >
                        1.5x
                      </button>
                    </div>
                    <span className="text-sm font-medium">{speed}x</span>
                  </div>
                </div>
                <div className="flex items-center">
                  <span className="text-xs text-gray-500 mr-2">느리게</span>
                  <RangeInput
                    min={0.5}
                    max={2}
                    step={0.1}
                    value={speed}
                    onChange={(e) => setSpeed(Number.parseFloat(e.target.value))}
                    ariaLabel="말하기 속도 조절"
                  />
                  <span className="text-xs text-gray-500 ml-2">빠르게</span>
                </div>
              </div>

              <div className="mb-6">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm">음높이</span>
                  <div className="flex items-center">
                    <div className="flex space-x-2 mr-2">
                      <button
                        onClick={() => setPitch(-5)}
                        className={`px-2 py-0.5 text-xs rounded-md ${pitch === -5 ? "bg-sky-100 dark:bg-sky-900 text-sky-600 dark:text-sky-300" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"}`}
                      >
                        낮게
                      </button>
                      <button
                        onClick={() => setPitch(0)}
                        className={`px-2 py-0.5 text-xs rounded-md ${pitch === 0 ? "bg-sky-100 dark:bg-sky-900 text-sky-600 dark:text-sky-300" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"}`}
                      >
                        보통
                      </button>
                      <button
                        onClick={() => setPitch(5)}
                        className={`px-2 py-0.5 text-xs rounded-md ${pitch === 5 ? "bg-sky-100 dark:bg-sky-900 text-sky-600 dark:text-sky-300" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"}`}
                      >
                        높게
                      </button>
                    </div>
                    <span className="text-sm font-medium">{pitch}</span>
                  </div>
                </div>
                <div className="flex items-center">
                  <span className="text-xs text-gray-500 mr-2">-10</span>
                  <RangeInput
                    min={-10}
                    max={10}
                    step={1}
                    value={pitch}
                    onChange={(e) => setPitch(Number.parseInt(e.target.value))}
                    ariaLabel="음높이 조절"
                  />
                  <span className="text-xs text-gray-500 ml-2">+10</span>
                </div>
              </div>

              <div className="mb-4">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-sm">음량</span>
                  <div className="flex items-center">
                    <div className="flex space-x-2 mr-2">
                      <button
                        onClick={() => setVolume(0.5)}
                        className={`px-2 py-0.5 text-xs rounded-md ${volume === 0.5 ? "bg-sky-100 dark:bg-sky-900 text-sky-600 dark:text-sky-300" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"}`}
                      >
                        작게
                      </button>
                      <button
                        onClick={() => setVolume(1)}
                        className={`px-2 py-0.5 text-xs rounded-md ${volume === 1 ? "bg-sky-100 dark:bg-sky-900 text-sky-600 dark:text-sky-300" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"}`}
                      >
                        보통
                      </button>
                      <button
                        onClick={() => setVolume(1.5)}
                        className={`px-2 py-0.5 text-xs rounded-md ${volume === 1.5 ? "bg-sky-100 dark:bg-sky-900 text-sky-600 dark:text-sky-300" : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"}`}
                      >
                        크게
                      </button>
                    </div>
                    <span className="text-sm font-medium">{volume}x</span>
                  </div>
                </div>
                <div className="flex items-center">
                  <span className="text-xs text-gray-500 mr-2">0</span>
                  <RangeInput
                    min={0}
                    max={2}
                    step={0.1}
                    value={volume}
                    onChange={(e) => setVolume(Number.parseFloat(e.target.value))}
                    ariaLabel="음량 조절"
                  />
                  <span className="text-xs text-gray-500 ml-2">2</span>
                </div>
              </div>
              </>
              )}
            </>
          ) : (
            <div className="py-4 text-center text-sm text-gray-500 dark:text-gray-400">
              <p>생성 이력 기능은 아직 구현되지 않았습니다.</p>
            </div>
          )}
        </div>
      </div>

      {/* Audio Player */}
      <div className="border-t border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 w-full">
        <div className="flex items-center w-full px-0">
          <button
            className="flex h-14 w-14 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 ml-4"
            onClick={handlePlayPause}
            disabled={isGenerating}
            aria-label={isPlaying ? "일시 정지" : "음성 재생"}
          >
            {isPlaying ? <Pause className="h-6 w-6" /> : <Play className="h-6 w-6" />}
          </button>

          <div className="flex flex-col justify-between h-full flex-1 px-4 py-2">
            <div className="flex items-center justify-between w-full">
              <div className="text-sm">
                {lastRequest?.voice ?? selectedVoice}: {(lastRequest?.input ?? text).length > 20 ? (lastRequest?.input ?? text).substring(0, 20) + "..." : (lastRequest?.input ?? text)}
                {lastSeed !== undefined && <span className="ml-2 text-xs text-gray-500 dark:text-gray-400">시드: {lastSeed}</span>}
              </div>
              <div className="flex items-center space-x-2">
                <div className="text-xs text-gray-500 dark:text-gray-400 mr-2">생성된 음성은 어떠셨나요?</div>
                <button
                  className="rounded-md border border-gray-200 dark:border-gray-700 p-1 hover:bg-gray-50 dark:hover:bg-gray-800"
                  aria-label="좋아요"
                  onClick={() => handleFeedback(true)}
                >
                  <ThumbsUp
                    className={`h-4 w-4 ${liked === true ? "text-sky-500" : "text-gray-500 dark:text-gray-400"}`}
                  />
                </button>
                <button
                  className="rounded-md border border-gray-200 dark:border-gray-700 p-1 hover:bg-gray-50 dark:hover:bg-gray-800"
                  aria-label="별로예요"
                  onClick={() => handleFeedback(false)}
                >
                  <ThumbsDown
                    className={`h-4 w-4 ${liked === false ? "text-sky-500" : "text-gray-500 dark:text-gray-400"}`}
                  />
                </button>
                <button
                  className="rounded-md border border-gray-200 dark:border-gray-700 p-1 hover:bg-gray-50 dark:hover:bg-gray-800"
                  onClick={handleDownload}
                  disabled={!hasAudio}
                  aria-label="WAV 다운로드"
                >
                  <Download className="h-4 w-4 text-gray-500 dark:text-gray-400" />
                </button>
              </div>
            </div>

            <div className="flex items-center mt-2">
              <div
                className="flex-1 bg-gray-200 dark:bg-gray-700 h-1 rounded-full cursor-pointer relative"
                onClick={(e) => {
                  if (!audioRef.current || !audioRef.current.duration) return
                  const bar = e.currentTarget
                  const rect = bar.getBoundingClientRect()
                  const position = (e.clientX - rect.left) / rect.width
                  audioRef.current.currentTime = position * audioRef.current.duration
                  setCurrentTime(formatTime(Math.floor(audioRef.current.currentTime)))
                }}
              >
                <div
                  className="bg-black dark:bg-white h-1 rounded-full absolute top-0 left-0"
                  style={{
                    width: audioRef.current?.duration
                      ? `${(audioRef.current.currentTime / audioRef.current.duration) * 100}%`
                      : "0%",
                  }}
                ></div>
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400 ml-4 whitespace-nowrap mr-4">
                {currentTime} / {duration}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Hidden audio element for actual implementation */}
      <audio ref={audioRef} className="hidden" />
    </LayoutWrapper>
  )
}
