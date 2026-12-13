"use client"

import type React from "react"
import Link from "next/link"

import { useState, useRef, useEffect } from "react"
import { ChevronDown, Download, ThumbsUp, ThumbsDown, Play, Pause, RefreshCw } from "lucide-react"
import { LayoutWrapper } from "@/components/layout-wrapper"
import {
  alignScenes, compactNarration, deleteHistory, downloadBlob, exportNarration, listHistory, makeSrt, narrationCuts,
  describeChunks, describeWav, generateWithRecovery, joinGeneratedWavs, planScript, readWav, requestAlignment, saveHistory, sliceWav, speechText, splitScript, SpeechLimitError,
  type DebugEvent, type HistoryEntry, type SpeechRequestPayload, type Scene,
} from "./tts-studio"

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
const QWEN_BASE = "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-bf16"

function isQwenModel(model: string): boolean {
  return model === QWEN_CUSTOM_VOICE || model === QWEN_STYLE_VOICE || model === QWEN_BASE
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
  if (isQwenModel(model)) return QWEN_NATIVE_DEFAULTS[language] || "sohee"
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
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [historyLoading, setHistoryLoading] = useState(true)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [currentEntry, setCurrentEntry] = useState<HistoryEntry | null>(null)
  const [reference, setReference] = useState<HistoryEntry["reference"]>()
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [autoAlign, setAutoAlign] = useState(false)
  const [generationMode, setGenerationMode] = useState<"full" | "chunk">("chunk")
  const [chunkLines, setChunkLines] = useState(2)
  const [maxAudioTokens, setMaxAudioTokens] = useState(512)
  const [retryLimit, setRetryLimit] = useState(2)
  const [generationProgress, setGenerationProgress] = useState("")
  const [debugEnabled, setDebugEnabled] = useState(false)
  const [debugEvents, setDebugEvents] = useState<DebugEvent[]>([])
  const [trimSilence, setTrimSilence] = useState(true)
  const [previewTrimmed, setPreviewTrimmed] = useState(false)
  const [alignmentLanguage, setAlignmentLanguage] = useState("korean")
  const [isAligning, setIsAligning] = useState(false)
  const [alignmentError, setAlignmentError] = useState<string | null>(null)
  const [isExporting, setIsExporting] = useState(false)
  const busy = isGenerating || isAligning || isExporting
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

  const isQwen = isQwenModel(baseModel)
  const isCloning = baseModel === QWEN_BASE
  const invalidReference = isCloning && (!reference || !reference.text.trim() || reference.audio.size > 20 * 1024 * 1024)
  const supportsInstruct = baseModel === QWEN_STYLE_VOICE
  const isKokoro = model.toLowerCase().includes("kokoro")
  const languages = isQwen ? QWEN_LANGUAGES : KOKORO_LANGUAGES
  const kokoroVoices: Record<string, { code: string; label: string }[]> = {
    a: AM_VOICES, b: GB_VOICES, z: ZH_VOICES,
  }
  const voices = isQwen ? QWEN_VOICES : (kokoroVoices[langCode] || AM_VOICES)
  const invalidSeed = isQwen && !advanced.randomSeed && parseSeed(advanced.seed) === null
  const lastSeed = lastRequest?.seed
  const apiBase = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1") + ":" + (process.env.NEXT_PUBLIC_API_PORT || "8000")

  useEffect(() => {
    let active = true
    listHistory().then((entries) => {
      if (active) setHistory(entries)
    }).catch((error: unknown) => {
      if (active) setHistoryError(error instanceof Error ? error.message : "생성 이력을 불러오지 못했습니다.")
    }).finally(() => {
      if (active) setHistoryLoading(false)
    })
    return () => { active = false }
  }, [])

  const persistEntry = async (entry: HistoryEntry) => {
    try {
      await saveHistory(entry)
      setHistory((items) => [entry, ...items.filter((item) => item.id !== entry.id)].sort((a, b) => b.createdAt - a.createdAt))
      setHistoryError(null)
    } catch (error) {
      setHistoryError("생성 이력을 저장하지 못했습니다. 브라우저 저장 공간을 확인하세요. " + (error instanceof Error ? error.message : ""))
    }
  }

  const restoreRequest = (entry: HistoryEntry) => {
    const request = entry.request
    const quantized = request.model.match(/^(.*)-MLX-(\d+bit)$/)
    setBaseModel(quantized ? quantized[1] : request.model)
    setQuantization(quantized ? quantized[2] : "none")
    setText(request.input)
    setLangCode(request.lang_code ?? "a")
    setSelectedVoice(request.voice ?? defaultVoice(request.model, request.lang_code ?? "a"))
    setSpeed(request.speed ?? 1)
    setInstruct(request.instruct ?? "")
    setReference(entry.reference)
    setGenerationMode(entry.generation?.mode ?? "full")
    setChunkLines(entry.generation?.maxLines ?? 2)
    setMaxAudioTokens(request.max_tokens ?? 512)
    setRetryLimit(entry.generation?.retryLimit ?? 2)
    setAdvanced({
      randomSeed: request.seed === undefined,
      seed: String(request.seed ?? 42),
      useModelDefaults: request.temperature === undefined && request.top_p === undefined && request.top_k === undefined && request.repetition_penalty === undefined,
      temperature: request.temperature ?? 0.7,
      topP: request.top_p ?? 0.95,
      topK: request.top_k ?? 40,
      repetitionPenalty: request.repetition_penalty ?? 1,
    })
    setActiveTab("settings")
  }

  const handleUseAsReference = (entry: HistoryEntry) => {
    if (entry.audio.size > 20 * 1024 * 1024) {
      setGenerationError("참조 WAV는 20MiB 이하여야 합니다. 짧은 음성을 선택하세요.")
      return
    }
    setReference({ audio: entry.audio, text: entry.generation?.chunks.flatMap((chunk) => chunk.sceneTexts).join(" ") ?? entry.request.input, name: "생성 음성 " + new Date(entry.createdAt).toLocaleString("ko-KR") })
    setBaseModel(QWEN_BASE)
    const language = entry.request.lang_code
    setLangCode(language === "a" || language === "b" ? "english" : language === "z" ? "chinese" : language ?? "korean")
    setInstruct("")
    setGenerationError(null)
    setActiveTab("settings")
  }

  const openEntry = (entry: HistoryEntry, autoplay = false, playbackAudio?: Blob) => {
    const audio = audioRef.current
    if (!audio) return
    audio.pause()
    const previousUrl = audioUrlRef.current
    const url = URL.createObjectURL(playbackAudio ?? entry.audio)
    setPreviewTrimmed(playbackAudio !== undefined)
    audioUrlRef.current = url
    setCurrentEntry(entry)
    setLastRequest(entry.request)
    setHasAudio(true)
    setLiked(null)
    setIsPlaying(false)
    setDuration("00:00")
    setCurrentTime("00:00")
    setAlignmentError(null)
    audio.onloadedmetadata = () => {
      setDuration(formatTime(Math.floor(audio.duration || 0)))
      if (autoplay) void audio.play().catch(() => setIsPlaying(false))
    }
    audio.onplay = () => setIsPlaying(true)
    audio.onpause = () => setIsPlaying(false)
    audio.ontimeupdate = () => setCurrentTime(formatTime(Math.floor(audio.currentTime || 0)))
    audio.onended = () => setIsPlaying(false)
    audio.onerror = () => {
      setIsPlaying(false)
      setGenerationError("저장된 음성 파일을 읽을 수 없습니다.")
    }
    audio.src = url
    if (previousUrl) URL.revokeObjectURL(previousUrl)
  }

  const recordDebug = (event: string, data: Record<string, unknown>) => {
    if (!debugEnabled) return
    setDebugEvents((events) => [...events.slice(-499), { time: new Date().toISOString(), event, data }])
  }

  const inspectAudio = async (entry: HistoryEntry) => {
    try {
      const wav = await readWav(entry.audio)
      recordDebug("history.inspect", {
        entryId: entry.id,
        wav: describeWav(wav),
        chunks: describeChunks(wav, entry.generation?.chunks ?? []),
        complete: entry.generation?.complete,
      })
    } catch (error) {
      recordDebug("history.inspect_error", { error: error instanceof Error ? error.message : String(error) })
    }
  }

  const downloadDebug = () => {
    const report = { version: 1, exportedAt: new Date().toISOString(), events: debugEvents }
    downloadBlob(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }), "tts-debug-" + Date.now() + ".json")
  }

  const alignEntry = async (entry: HistoryEntry) => {
    setIsAligning(true)
    setAlignmentError(null)
    try {
      const wav = await readWav(entry.audio)
      const scenes: Scene[] = []
      const chunks = entry.generation?.chunks
      recordDebug("alignment.start", { entryId: entry.id, language: alignmentLanguage, wav: describeWav(wav), chunks: describeChunks(wav, chunks ?? []) })
      if (chunks?.length) {
        for (let i = 0; i < chunks.length; i++) {
          const chunk = chunks[i]
          const start = chunk.startFrame / wav.sampleRate
          const end = chunk.endFrame / wav.sampleRate
          const duration = end - start
          recordDebug("alignment.chunk", { chunk: i + 1, startFrame: chunk.startFrame, endFrame: chunk.endFrame, sampleRate: wav.sampleRate, start, end, durationSeconds: duration })
          if (duration > 300) throw new Error("분할 " + (i + 1) + "의 음성이 5분을 초과합니다 (" + duration.toFixed(3) + "초, " + (chunk.endFrame - chunk.startFrame) + "프레임 / " + wav.sampleRate + "Hz). 생성된 원본 음성과 디버그 로그를 확인하세요.")
          setGenerationProgress("정렬 " + (i + 1) + "/" + chunks.length)
          try {
            const audio = sliceWav(wav, start, end)
            if (debugEnabled) recordDebug("alignment.sliced_wav", { chunk: i + 1, wav: describeWav(await readWav(audio)) })
            const words = await requestAlignment(apiBase, audio, speechText(chunk.sceneTexts), alignmentLanguage, debugEnabled ? recordDebug : undefined)
            const aligned = alignScenes(chunk.sceneTexts, words, duration)
            recordDebug("alignment.scenes", { chunk: i + 1, scenes: aligned })
            scenes.push(...aligned.map((scene) => ({
              ...scene, start: scene.start + start, end: scene.end + start,
              cutStart: scene.cutStart + start, cutEnd: scene.cutEnd + start,
            })))
          } catch (error) {
            throw new Error("분할 " + (i + 1) + "/" + chunks.length + " 정렬 실패: " + (error instanceof Error ? error.message : String(error)))
          }
        }
      } else {
        if (wav.duration > 300) throw new Error("5분을 초과하는 음성은 나누어 생성해 주세요.")
        const parts = splitScript(entry.request.input)
        const words = await requestAlignment(apiBase, entry.audio, speechText(parts), alignmentLanguage, debugEnabled ? recordDebug : undefined)
        scenes.push(...alignScenes(parts, words, wav.duration))
      }
      const updated = { ...entry, scenes, alignmentLanguage }
      recordDebug("alignment.complete", { entryId: entry.id, scenes })
      setCurrentEntry(updated)
      await persistEntry(updated)
    } catch (error) {
      recordDebug("alignment.error", { error: error instanceof Error ? error.message : String(error) })
      setAlignmentError(error instanceof Error ? error.message : "음성 정렬에 실패했습니다.")
    } finally {
      setIsAligning(false)
      setGenerationProgress("")
    }
  }

  const exportAll = async (entry: HistoryEntry) => {
    setIsExporting(true)
    setAlignmentError(null)
    try {
      downloadBlob(await exportNarration(entry, trimSilence), "narration_" + entry.id + ".zip")
    } catch (error) {
      setAlignmentError(error instanceof Error ? error.message : "ZIP 내보내기에 실패했습니다.")
    } finally {
      setIsExporting(false)
    }
  }

  const exportScene = async (entry: HistoryEntry, index: number) => {
    try {
      if (!entry.scenes?.[index]) return
      const wav = await readWav(entry.audio)
      const scene = narrationCuts(wav, entry.scenes, trimSilence)[index]
      downloadBlob(sliceWav(wav, scene.cutStart, scene.cutEnd), "scene_" + String(index + 1).padStart(3, "0") + ".wav")
    } catch (error) {
      setAlignmentError(error instanceof Error ? error.message : "장면 음성을 내보내지 못했습니다.")
    }
  }

  const previewNarration = async (entry: HistoryEntry) => {
    if (!entry.scenes?.length) return
    setIsExporting(true)
    try {
      const wav = await readWav(entry.audio)
      const compact = compactNarration(wav, narrationCuts(wav, entry.scenes, trimSilence))
      openEntry(entry, true, compact.audio)
    } catch (error) {
      setAlignmentError(error instanceof Error ? error.message : "내레이션 미리보기에 실패했습니다.")
    } finally {
      setIsExporting(false)
    }
  }

  const toggleFavorite = async (entry: HistoryEntry) => {
    const updated = { ...entry, favorite: !entry.favorite }
    await persistEntry(updated)
    setCurrentEntry((current) => current?.id === entry.id ? updated : current)
  }

  const removeEntry = async (entry: HistoryEntry) => {
    if (!window.confirm("이 생성 이력을 삭제할까요?")) return
    try {
      await deleteHistory(entry.id)
      setHistory((items) => items.filter((item) => item.id !== entry.id))
      if (currentEntry?.id === entry.id) {
        const audio = audioRef.current
        audio?.pause()
        if (audio) { audio.removeAttribute("src"); audio.load() }
        if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
        audioUrlRef.current = null
        setCurrentEntry(null)
        setLastRequest(null)
        setHasAudio(false)
        setIsPlaying(false)
        setDuration("00:00")
        setCurrentTime("00:00")
      }
      setHistoryError(null)
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : "생성 이력을 삭제하지 못했습니다.")
    }
  }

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
    if (isQwenModel(baseModel) && isQwenModel(newModel)) return
    const language = isQwenModel(newModel) ? "korean" : "a"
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
    if (busy) return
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
    if (!audioRef.current || busy || !text.trim()) return
    if (invalidReference) {
      setGenerationError("20MiB 이하의 참조 WAV와 실제 발화 대본을 입력하세요.")
      return
    }
    const fixedSeed = parseSeed(advanced.seed)
    if (isQwen && !advanced.randomSeed && fixedSeed === null) {
      setGenerationError("시드는 0~4,294,967,295 사이의 정수여야 합니다.")
      return
    }
    setIsGenerating(true)
    setGenerationError(null)
    audioRef.current.pause()

    const endpoint = apiBase + (isCloning ? "/v1/audio/speech/clone" : "/v1/audio/speech")
    const startedAt = performance.now()
    if (debugEnabled) setDebugEvents([])

    try {
      // Random mode generates a concrete seed on the client so the exact
      // value is known and can be reused. Model defaults are not overridden
      // unless custom sampling is enabled.
      const payload: SpeechRequestPayload = {
        model,
        input: text,
        ...(!isCloning ? { voice: selectedVoice } : { ref_text: reference?.text.trim() }),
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
        ...(isQwen ? { require_eos: true, max_tokens: maxAudioTokens } : {}),
        ...(debugEnabled ? { verbose: true } : {}),
        response_format: "wav",
      }
      // A scene newline is an editing marker, not a TTS instruction.
      // Keep the original script in history and each actual request separately.
      const mode = isQwen ? generationMode : "full"
      const groups = planScript(text, mode, chunkLines)
      recordDebug("generation.plan", {
        mode, maxLines: chunkLines, groups, request: payload, endpoint,
        reference: isCloning && reference ? { name: reference.name, bytes: reference.audio.size, textChars: reference.text.length } : null,
      })
      const { generated, attempts, completedGroups, failure } = await generateWithRecovery(
        groups, payload, isQwen ? retryLimit : 0, isQwen && retryLimit > 0,
        async (chunkRequest, group, attempt, fallback) => {
          setGenerationProgress("음성 생성 " + group + "/" + groups.length + (fallback ? " · 한 줄 생성" : "") + (attempt > 1 ? " · 재시도 " + (attempt - 1) : ""))
          const chunkStartedAt = performance.now()
          recordDebug("tts.request", { chunk: group, total: groups.length, attempt, fallback, request: chunkRequest })
          let response: Response
          if (isCloning && reference) {
            const body = new FormData()
            body.append("reference", reference.audio, "reference.wav")
            body.append("settings", JSON.stringify(chunkRequest))
            response = await fetch(endpoint, { method: "POST", body })
          } else {
            response = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(chunkRequest),
            })
          }
          const requestId = response.headers.get("X-MLX-Request-ID")
          recordDebug("tts.response", { chunk: group, attempt, fallback, status: response.status, requestId, contentType: response.headers.get("content-type"), headersMs: Math.round(performance.now() - chunkStartedAt) })
          if (!response.ok) {
            const detail = await response.text()
            let errorCode: string | undefined
            try { errorCode = JSON.parse(detail)?.detail?.code } catch { /* Non-JSON HTTP error. */ }
            if (response.status === 422 && errorCode === "generation_limit_exceeded") {
              throw new SpeechLimitError("EOS 미발생 · 최대 " + chunkRequest.max_tokens + " 토큰 도달", requestId)
            }
            throw new Error("API 요청 실패 (HTTP " + response.status + "): " + detail.slice(0, 500))
          }
          const blob = await response.blob()
          if (!blob.size) throw new Error("서버에서 빈 음성 파일을 반환했습니다.")
          const wav = await readWav(blob)
          recordDebug("tts.wav", { chunk: group, attempt, fallback, requestId, elapsedMs: Math.round(performance.now() - chunkStartedAt), wav: describeWav(wav), exceedsAlignmentLimit: wav.duration > 300 })
          // Defensive check for an older backend ignoring require_eos.
          // The strict backend normally rejects before decoding.
          if (chunkRequest.require_eos && chunkRequest.max_tokens && wav.duration >= chunkRequest.max_tokens / 12.5 - 0.001) {
            throw new SpeechLimitError("생성 음성이 토큰 상한에 도달했습니다. 백엔드 업데이트 여부를 확인하세요.", requestId)
          }
          if (chunkRequest.require_eos && wav.duration > 300) throw new SpeechLimitError("생성 음성이 5분을 초과합니다.", requestId)
          return { wav, requestId }
        },
        (attempt) => recordDebug("tts.attempt", attempt),
      )
      if (!generated.length) throw new Error(failure ?? "음성 생성에 실패했습니다.")
      const { audio, chunks } = joinGeneratedWavs(generated)
      if (debugEnabled) {
        const merged = await readWav(audio)
        recordDebug("generation.merged", {
          wav: describeWav(merged),
          chunks: describeChunks(merged, chunks),
          expectedFrames: generated.reduce((sum, item) => sum + item.wav.dataLength / item.wav.blockAlign, 0),
          actualFrames: merged.dataLength / merged.blockAlign,
          elapsedMs: Math.round(performance.now() - startedAt),
        })
      }
      const entry: HistoryEntry = {
        id: crypto.randomUUID(),
        createdAt: Date.now(),
        elapsedMs: Math.round(performance.now() - startedAt),
        request: payload,
        audio,
        favorite: false,
        generation: { mode, maxLines: chunkLines, complete: failure === null, totalChunks: groups.length, completedGroups, retryLimit: isQwen ? retryLimit : 0, attempts, chunks },
        ...(isCloning && reference ? { reference: { ...reference, text: reference.text.trim() } } : {}),
      }
      openEntry(entry, !autoAlign && !failure)
      await persistEntry(entry)
      recordDebug("generation.saved", { entryId: entry.id, complete: failure === null, elapsedMs: entry.elapsedMs })
      if (failure) {
        setGenerationError(failure + " — 완료된 " + chunks.length + "개 분할은 생성 이력에 저장했습니다. 전체 대본이 완성된 것은 아닙니다.")
      }
      if (autoAlign) await alignEntry(entry)
    } catch (error) {
      recordDebug("generation.error", { error: error instanceof Error ? error.message : String(error) })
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
      setGenerationProgress("")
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
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-bold">음성 합성 (TTS)</h1><Link href="/narration" className="rounded-md border border-gray-300 px-3 py-2 text-sm hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800">내레이션 스튜디오 · 장면별 연출</Link></div>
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
              {(isKokoro || (isQwen && !isCloning)) && (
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
                disabled={busy || !text.trim() || invalidSeed || invalidReference}
              >
                {busy ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-1 animate-spin" />
                    {isExporting ? "내보내는 중..." : generationProgress || (isAligning ? "음성 정렬 중..." : "생성 중...")}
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
          <div className="mt-5 rounded-md border border-gray-200 dark:border-gray-700 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">자동 음성 분할 및 자막</h2>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={autoAlign} disabled={busy} onChange={(e) => setAutoAlign(e.target.checked)} />
                생성 후 자동 정렬
              </label>
            </div>
            {isQwen && (
              <div className="space-y-2 rounded border border-gray-200 dark:border-gray-700 p-2">
                <label htmlFor="generation-mode" className="block text-xs font-medium">음성 생성 방식</label>
                <select id="generation-mode" value={generationMode} disabled={busy} onChange={(e) => setGenerationMode(e.target.value === "full" ? "full" : "chunk")} className="w-full rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1 text-xs">
                  <option value="chunk">자동 분할 생성 (권장)</option>
                  <option value="full">전체 대본 일괄 생성</option>
                </select>
                {generationMode === "chunk" && (
                  <div className="flex items-center gap-2">
                    <label htmlFor="chunk-lines" className="text-xs">분할당 최대 장면 수</label>
                    <select id="chunk-lines" value={chunkLines} disabled={busy} onChange={(e) => setChunkLines(Number(e.target.value))} className="rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1 text-xs">
                      {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}줄</option>)}
                    </select>
                    <span className="text-xs text-gray-500">예상 {Math.ceil(splitScript(text).length / chunkLines)}회</span>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="audio-token-limit" className="text-xs">분할당 최대 오디오 토큰</label>
                  <select id="audio-token-limit" value={maxAudioTokens} disabled={busy} onChange={(e) => setMaxAudioTokens(Number(e.target.value))} className="rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1 text-xs">
                    {[128, 256, 512, 1024, 2048, 4096, 8192].map((n) => <option key={n} value={n}>{n} · 약 {(n / 12.5).toFixed(2)}초</option>)}
                  </select>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor="speech-retries" className="text-xs">EOS 실패 자동 재시도</label>
                  <select id="speech-retries" value={retryLimit} disabled={busy} onChange={(e) => setRetryLimit(Number(e.target.value))} className="rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1 text-xs">
                    <option value={0}>사용 안 함</option>
                    {[1, 2, 3].map((n) => <option key={n} value={n}>{n}회</option>)}
                  </select>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">EOS 없이 토큰 상한에 도달하면 디코딩하지 않고 실패 처리합니다. 재시도 시 시드가 변경되고, 두 번째 재시도부터 샘플링을 조정할 수 있습니다. 계속 실패하면 한 줄씩 생성합니다. 참조 음성과 스타일은 유지하되 음색·억양이 달라질 수 있습니다.</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">줄바꿈은 장면 구분에만 사용하고 Qwen에는 공백으로 연결한 대본을 전달합니다.</p>
              </div>
            )}
            <p className="text-xs text-gray-500 dark:text-gray-400">장면별 대본을 한 줄씩 입력하세요. 빈 줄은 무시하고, 한 줄이면 문장 부호와 공백을 기준으로 나눕니다. 한국어 정렬에는 soynlp가 필요합니다. 분할 음성당 최대 5분.</p>
            {generationProgress && <p role="status" className="text-xs text-sky-600 dark:text-sky-400">{generationProgress}</p>}
            {currentEntry?.generation?.attempts && <p className="text-xs text-gray-500 dark:text-gray-400">추론 요청 {currentEntry.generation.attempts.length}회 · EOS 실패 {currentEntry.generation.attempts.filter((attempt) => attempt.outcome === "limit").length}회 · 한 줄 Fallback {currentEntry.generation.attempts.filter((attempt) => attempt.fallback && attempt.outcome === "success").length}개</p>}
            {currentEntry?.generation && !currentEntry.generation.complete && <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">부분 생성된 음성: 원래 분할 {currentEntry.generation.completedGroups ?? currentEntry.generation.chunks.length}/{currentEntry.generation.totalChunks}개 완료 · 저장된 WAV {currentEntry.generation.chunks.length}개.</p>}
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="alignment-language" className="text-xs">정렬 언어</label>
              <select id="alignment-language" value={alignmentLanguage} disabled={busy} onChange={(e) => setAlignmentLanguage(e.target.value)} className="rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-2 py-1 text-xs">
                {QWEN_LANGUAGES.filter((lang) => lang.code !== "auto" && lang.code !== "japanese").map((lang) => <option key={lang.code} value={lang.code}>{lang.label}</option>)}
              </select>
              <button type="button" disabled={busy || !currentEntry} className="rounded bg-sky-600 px-2 py-1 text-xs text-white disabled:opacity-50" onClick={() => { if (currentEntry) void alignEntry(currentEntry) }}>
                {isAligning ? "정렬 중..." : "현재 음성 정렬"}
              </button>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={trimSilence} disabled={busy} onChange={(e) => setTrimSilence(e.target.checked)} />
              장면 앞뒤의 긴 무음 줄이기 (내레이션용)
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400">발화 타임스탬프 밖의 조용한 구간만 제거합니다. 문장 앞 약 80ms, 뒤 약 160ms의 여유를 목표로 하며 소리가 감지되면 보존합니다. 원본은 변경되지 않습니다.</p>
            <div className="space-y-2 rounded border border-gray-200 dark:border-gray-700 p-2">
              <label className="flex items-center gap-2 text-xs font-medium">
                <input type="checkbox" checked={debugEnabled} disabled={busy} onChange={(e) => setDebugEnabled(e.target.checked)} />
                디버그 모드 (TTS / 정렬)
              </label>
              {debugEnabled && (
                <>
                  <p className="text-xs text-gray-500 dark:text-gray-400">서버 터미널에 추론 로그를 출력하고, 이곳에 요청 ID·실제 대본·WAV 헤더·분할 프레임·정렬 결과를 기록합니다. 보고서에 대본과 생성 설정이 포함됩니다. 참조 WAV 자체는 포함하지 않습니다.</p>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy || !currentEntry} className="rounded border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs disabled:opacity-50" onClick={() => { if (currentEntry) void inspectAudio(currentEntry) }}>현재 음성 진단</button>
                    <button type="button" disabled={!debugEvents.length} className="rounded border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs disabled:opacity-50" onClick={downloadDebug}>디버그 JSON 다운로드</button>
                    <button type="button" disabled={busy} className="rounded border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs disabled:opacity-50" onClick={() => setDebugEvents([])}>로그 지우기</button>
                  </div>
                  <div className="max-h-72 overflow-auto rounded bg-gray-100 dark:bg-gray-800 p-2 font-mono text-xs">
                    {debugEvents.length === 0 ? <p className="text-gray-500">아직 기록된 로그가 없습니다.</p> : debugEvents.map((event, i) => (
                      <details key={event.time + "-" + i} className="border-b border-gray-200 dark:border-gray-700 py-1">
                        <summary className="cursor-pointer break-all">{event.time.slice(11, 23)} {event.event}</summary>
                        <pre className="mt-1 whitespace-pre-wrap break-all">{JSON.stringify(event.data, null, 2)}</pre>
                      </details>
                    ))}
                  </div>
                </>
              )}
            </div>
            {alignmentError && <p role="alert" className="break-words text-xs text-red-600 dark:text-red-400">{alignmentError}</p>}
            {currentEntry?.scenes && (
              <>
                <p className="text-xs text-gray-500 dark:text-gray-400">정렬된 장면 {currentEntry.scenes.length}개 · 발화 누락이나 오발음은 직접 확인해 주세요.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className="rounded border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs disabled:opacity-50" onClick={() => void previewNarration(currentEntry)}>편집본 미리듣기</button>
                  <button type="button" disabled={busy} className="rounded border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs disabled:opacity-50" onClick={() => openEntry(currentEntry, true)}>원본 미리듣기</button>
                  <button type="button" disabled={busy} className="rounded bg-sky-600 px-2 py-1 text-xs text-white disabled:opacity-50" onClick={() => void exportAll(currentEntry)}>{isExporting ? "ZIP 생성 중..." : "전체 ZIP 다운로드"}</button>
                  <button type="button" className="rounded border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs" onClick={() => downloadBlob(new Blob([makeSrt(currentEntry.scenes ?? [])], { type: "text/plain;charset=utf-8" }), "narration.srt")}>원본 SRT</button>
                  <button type="button" className="rounded border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs" onClick={() => downloadBlob(new Blob([JSON.stringify({ request: currentEntry.request, language: currentEntry.alignmentLanguage, scenes: currentEntry.scenes }, null, 2)], { type: "application/json" }), "narration.json")}>원본 타임스탬프 JSON</button>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">편집본 WAV와 시간 보정된 SRT/JSON은 전체 ZIP에 포함됩니다. 아래 표시 시간은 원본 음성 기준입니다.</p>
                <div className="space-y-2">
                  {currentEntry.scenes.map((scene, index) => (
                    <div key={index} className="flex items-start gap-2 border-t border-gray-200 dark:border-gray-700 pt-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-mono text-gray-500">장면 {index + 1} · {scene.start.toFixed(2)} ~ {scene.end.toFixed(2)}초</p>
                        <p className="break-words text-sm">{scene.text}</p>
                      </div>
                      <button type="button" className="shrink-0 rounded border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs" onClick={() => void exportScene(currentEntry, index)}>WAV</button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
          {historyError && <p role="alert" className="mt-3 break-words text-xs text-red-600 dark:text-red-400">{historyError}</p>}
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
                      <option value={QWEN_BASE}>Qwen3-TTS 0.6B Base (음성 복제)</option>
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
                  {isCloning ? (
                    <div className="space-y-2">
                      <h2 className="text-sm font-medium">참조 음성 (Voice Cloning)</h2>
                      <label htmlFor="reference-upload" className="block text-xs">참조 WAV 파일</label>
                      <input
                        id="reference-upload"
                        type="file"
                        accept=".wav,audio/wav"
                        disabled={busy}
                        className="w-full text-xs"
                        onChange={(event) => {
                          const file = event.target.files?.[0]
                          if (file) setReference({ audio: file, text: "", name: file.name })
                          event.target.value = ""
                        }}
                      />
                      {reference && (
                        <div className="space-y-2">
                          <p className="break-all text-xs text-gray-500">{reference.name} · {(reference.audio.size / 1024 / 1024).toFixed(2)}MiB</p>
                          <label htmlFor="reference-text" className="block text-xs">참조 음성의 실제 발화 대본</label>
                          <textarea
                            id="reference-text"
                            rows={4}
                            disabled={busy}
                            value={reference.text}
                            onChange={(e) => setReference({ ...reference, text: e.target.value })}
                            className="w-full rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-2 text-sm"
                            placeholder="참조 음성에서 실제로 읽은 문장을 정확히 입력하세요."
                          />
                          <div className="flex gap-2">
                            <button type="button" className="rounded border px-2 py-1 text-xs" onClick={() => downloadBlob(reference.audio, "reference.wav")}>참조 WAV 다운로드</button>
                            <button type="button" disabled={busy} className="rounded border px-2 py-1 text-xs" onClick={() => setReference(undefined)}>참조 해제</button>
                          </div>
                        </div>
                      )}
                      <p className="text-xs text-gray-500">생성 이력에서 참조 음성으로 사용하거나 직접 WAV를 등록하세요. 20MiB 이하의 짧고 깨끗한 녹음과 정확한 대본을 사용하고, 복제 권한이 있는 음성만 선택하세요. Base 모델은 말투 지시문 대신 참조 음성을 사용합니다.</p>
                      {invalidReference && <p className="text-xs text-red-600 dark:text-red-400">유효한 참조 음성과 대본이 필요합니다.</p>}
                    </div>
                  ) : supportsInstruct ? (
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
                    {isCloning ? "Qwen3-TTS Base는 참조 음성을 사용합니다." : "Qwen3-TTS는 지정된 성우를 사용합니다."} 속도, 음높이, 음량을 수치로 직접 조절할 수 없습니다.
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
            <div className="space-y-3">
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={favoritesOnly} onChange={(e) => setFavoritesOnly(e.target.checked)} />
                즐겨찾기만 보기
              </label>
              {historyLoading && <p className="text-xs text-gray-500">생성 이력을 불러오는 중...</p>}
              {!historyLoading && !history.filter((entry) => !favoritesOnly || entry.favorite).length && (
                <p className="py-4 text-center text-sm text-gray-500">저장된 생성 이력이 없습니다.</p>
              )}
              {history.filter((entry) => !favoritesOnly || entry.favorite).map((entry) => (
                <div key={entry.id} className="space-y-2 rounded-md border border-gray-200 dark:border-gray-700 p-2">
                  <p className="text-xs text-gray-500">{new Date(entry.createdAt).toLocaleString("ko-KR")} · {(entry.elapsedMs / 1000).toFixed(1)}초 소요</p>
                  <p className="break-words text-sm">{entry.request.input.slice(0, 120)}{entry.request.input.length > 120 ? "..." : ""}</p>
                  <p className="break-all text-xs text-gray-500">{entry.request.model.split("/").pop()} · {entry.request.voice ?? "참조 음성"} · 시드 {entry.request.seed ?? "미지정"}</p>
                  {entry.generation && <p className="text-xs text-gray-500">원래 분할 {entry.generation.completedGroups ?? entry.generation.chunks.length}/{entry.generation.totalChunks} · WAV {entry.generation.chunks.length}개 · {entry.generation.complete ? "생성 완료" : "부분 생성"}</p>}
                  {entry.scenes && <p className="text-xs text-sky-600 dark:text-sky-400">정렬 완료 · 장면 {entry.scenes.length}개</p>}
                  <div className="flex flex-wrap gap-1 text-xs">
                    <button type="button" disabled={busy} className="rounded border px-2 py-1 disabled:opacity-50" onClick={() => openEntry(entry, true)}>재생</button>
                    <button type="button" disabled={busy} className="rounded border px-2 py-1 disabled:opacity-50" onClick={() => restoreRequest(entry)}>설정 복원</button>
                    <button type="button" disabled={busy} className="rounded border px-2 py-1 disabled:opacity-50" onClick={() => handleUseAsReference(entry)}>참조 음성으로 사용</button>
                    <button type="button" className="rounded border px-2 py-1" onClick={() => downloadBlob(entry.audio, "speech_" + entry.id + ".wav")}>WAV</button>
                    <button type="button" disabled={busy} className="rounded border px-2 py-1 disabled:opacity-50" onClick={() => void toggleFavorite(entry)}>{entry.favorite ? "★ 즐겨찾기" : "☆ 즐겨찾기"}</button>
                    <button type="button" disabled={busy} className="rounded border px-2 py-1 text-red-600 disabled:opacity-50" onClick={() => void removeEntry(entry)}>삭제</button>
                  </div>
                  <details className="text-xs">
                    <summary className="cursor-pointer text-gray-500">생성 요청 상세</summary>
                    <pre className="mt-1 whitespace-pre-wrap break-all">{JSON.stringify(entry.generation ? { script: entry.request.input, generation: entry.generation } : entry.request, null, 2)}</pre>
                  </details>
                </div>
              ))}
              <p className="text-xs text-gray-500">현재 브라우저에 저장됩니다. 브라우저 데이터 삭제 시 이력도 삭제될 수 있습니다.</p>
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
            disabled={busy}
            aria-label={isPlaying ? "일시 정지" : "음성 재생"}
          >
            {isPlaying ? <Pause className="h-6 w-6" /> : <Play className="h-6 w-6" />}
          </button>

          <div className="flex flex-col justify-between h-full flex-1 px-4 py-2">
            <div className="flex items-center justify-between w-full">
              <div className="text-sm">
                {previewTrimmed && <span className="mr-2 text-xs text-sky-600 dark:text-sky-400">편집본</span>}
                {lastRequest ? (lastRequest.voice ?? "참조 음성") : selectedVoice}: {(lastRequest?.input ?? text).length > 20 ? (lastRequest?.input ?? text).substring(0, 20) + "..." : (lastRequest?.input ?? text)}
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
