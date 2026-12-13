export type VoiceProfile = {
  name: string
  model: string
  voice: string
  lang_code: string
  instruct: string
  seed: number
  temperature: number
  top_p: number
  top_k: number
  repetition_penalty: number
  max_tokens: number
  chunk_lines: number
}

export type SceneInput = {
  id: string
  text: string
  instruct: string
  instruct_mode: "append" | "replace"
}

export type RequestOptions = {
  project_name: string
  voice_profile: string
  chunk_lines: number | null
  max_tokens: number | null
  max_retries: number
  auto_align: boolean
  alignment_language: string
  trim_silence: boolean
  export_srt: boolean
  export_segments: boolean
  verbose: boolean
}

export type Draft = RequestOptions & {
  mode: "scenes" | "script"
  script: string
  scenes: SceneInput[]
}

export type NarrationRequest = RequestOptions & ({ script: string } | { scenes: SceneInput[] })

export type Job = {
  job_id: string
  project_name: string
  status: "queued" | "running" | "completed" | "partial" | "failed" | "interrupted"
  phase: string
  created_at: number
  total_groups: number
  completed_groups: number
  generated_chunks: number
  total_scenes: number
  aligned_chunks: number
  attempts: number
  error?: string | null
  result_available?: boolean
  duration?: number | null
  parent_job_id?: string
  regenerated_scene_id?: string
  reused_scenes?: number
  current_attempt?: number
  current_group?: number
}

export type SceneResult = {
  id?: string
  text: string
  instruct?: string | null
  instructMode?: "append" | "replace"
  effectiveInstruct?: string
  start: number
  end: number
  cutStart: number
  cutEnd: number
  segmentFile?: string
}

export type Result = {
  job_id: string
  complete: boolean
  alignmentComplete?: boolean
  duration?: number
  sampleRate?: number
  voiceProfile?: VoiceProfile
  plannedScenes?: { id: string; text: string; instruct?: string | null; instructMode?: "append" | "replace"; effectiveInstruct?: string }[]
  generatedSceneIds?: string[]
  scenes?: SceneResult[]
  files: string[]
  error?: string | null
  revision?: { parentJobId: string; sceneId: string; reusedSceneIds: string[] }
}

export type Snapshot = { request: unknown; profile: VoiceProfile }
export type JobList = { data: Job[]; total: number; limit: number; offset: number }

export const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL || "http://127.0.0.1") + ":" + (process.env.NEXT_PUBLIC_API_PORT || "8000")
export const ALIGN_LANGUAGES = ["korean", "english", "chinese", "german", "french", "spanish", "italian", "portuguese", "russian"]
const NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

export const DEFAULT_OPTIONS: RequestOptions = {
  project_name: "narration",
  voice_profile: "sohee-bright",
  chunk_lines: null,
  max_tokens: null,
  max_retries: 2,
  auto_align: true,
  alignment_language: "korean",
  trim_silence: true,
  export_srt: true,
  export_segments: true,
  verbose: false,
}

export function nextSceneId(scenes: SceneInput[]): string {
  const used = new Set(scenes.map(scene => scene.id))
  for (let i = 1; i <= 121; i++) {
    const id = "scene_" + String(i).padStart(3, "0")
    if (!used.has(id)) return id
  }
  throw new Error("장면 ID를 할당할 수 없습니다.")
}

export function blankScene(scenes: SceneInput[] = []): SceneInput {
  return { id: nextSceneId(scenes), text: "", instruct: "", instruct_mode: "append" }
}

export function initialDraft(): Draft {
  return { ...DEFAULT_OPTIONS, mode: "scenes", script: "", scenes: [blankScene()] }
}

function objectValue(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(label + "은 JSON 객체여야 합니다.")
  return value as Record<string, unknown>
}

function rejectExtra(value: Record<string, unknown>, keys: string[], label: string) {
  const unknown = Object.keys(value).filter(key => !keys.includes(key))
  if (unknown.length) throw new Error(label + "의 지원하지 않는 필드: " + unknown.join(", "))
}

function stringValue(value: unknown, label: string, max: number, allowEmpty = false): string {
  if (typeof value !== "string" || value.length > max || (!allowEmpty && !value.trim())) throw new Error(label + "의 문자열을 확인하세요.")
  return value
}

function integer(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw new Error(label + ": " + min + "~" + max + " 정수 필요")
  return value
}

function bool(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(label + "은 boolean이어야 합니다.")
  return value
}

function parseScene(value: unknown, index: number): SceneInput {
  const scene = objectValue(value, "장면")
  rejectExtra(scene, ["id", "text", "instruct", "instruct_mode"], "장면")
  const id = scene.id == null ? "scene_" + String(index + 1).padStart(3, "0") : stringValue(scene.id, "장면 ID", 64)
  if (!ID_PATTERN.test(id)) throw new Error("장면 ID 형식이 올바르지 않습니다: " + id)
  const instruct = scene.instruct == null ? "" : stringValue(scene.instruct, "Instruct", 2000, true)
  const mode = scene.instruct_mode === undefined ? "append" : scene.instruct_mode
  if (mode !== "append" && mode !== "replace") throw new Error("instruct_mode는 append 또는 replace만 가능합니다.")
  if (mode === "replace" && !instruct.trim()) throw new Error(id + ": 대체 지시를 입력하세요.")
  const text = stringValue(scene.text, "장면 대본", 16000)
  if (!/[\p{L}\p{N}]/u.test(text)) throw new Error(id + ": 문자 또는 숫자가 필요합니다.")
  return { id, text, instruct, instruct_mode: mode }
}

/** Accept only the supported API fields, and preserve all generation options. */
export function parseRequest(value: unknown, defaults: RequestOptions = DEFAULT_OPTIONS): Draft {
  const arrayInput = Array.isArray(value)
  const input = objectValue(arrayInput ? { scenes: value } : value, "요청")
  rejectExtra(input, [...Object.keys(DEFAULT_OPTIONS), "scenes", "script"], "요청")
  const hasScript = input.script != null
  const hasScenes = input.scenes != null
  if (hasScript === hasScenes) throw new Error("script 또는 scenes 중 하나만 입력하세요.")
  // Full requests follow server defaults; array imports retain the editor options.
  const options = arrayInput ? { ...defaults } : { ...DEFAULT_OPTIONS, voice_profile: "gaming-sohee" }
  if (input.project_name !== undefined) options.project_name = stringValue(input.project_name, "프로젝트", 120)
  if (input.voice_profile !== undefined) options.voice_profile = stringValue(input.voice_profile, "프로필", 64)
  if (!NAME_PATTERN.test(options.voice_profile)) throw new Error("프로필 이름 형식이 올바르지 않습니다.")
  if (input.chunk_lines !== undefined) options.chunk_lines = input.chunk_lines === null ? null : integer(input.chunk_lines, "분할 장면 수", 1, 4)
  if (input.max_tokens !== undefined) options.max_tokens = input.max_tokens === null ? null : integer(input.max_tokens, "최대 토큰", 1, 3750)
  if (input.max_retries !== undefined) options.max_retries = integer(input.max_retries, "재시도", 0, 3)
  if (input.alignment_language !== undefined) options.alignment_language = stringValue(input.alignment_language, "정렬 언어", 30)
  if (!ALIGN_LANGUAGES.includes(options.alignment_language)) throw new Error("지원하지 않는 정렬 언어입니다.")
  for (const key of ["auto_align", "trim_silence", "export_srt", "export_segments", "verbose"] as const) {
    if (input[key] !== undefined) options[key] = bool(input[key], key)
  }
  if (hasScript) {
    const script = stringValue(input.script, "대본", 16000)
    if (!/[\p{L}\p{N}]/u.test(script)) throw new Error("대본에 문자 또는 숫자가 필요합니다.")
    return { ...options, mode: "script", script, scenes: [blankScene()] }
  }
  if (!Array.isArray(input.scenes) || !input.scenes.length || input.scenes.length > 120) throw new Error("장면은 1~120개여야 합니다.")
  const scenes = input.scenes.map(parseScene)
  if (new Set(scenes.map(scene => scene.id)).size !== scenes.length) throw new Error("장면 ID가 중복됩니다.")
  if (scenes.reduce((sum, scene) => sum + scene.text.length, scenes.length - 1) > 16000) throw new Error("전체 장면 대본은 최대 16,000자입니다.")
  return { ...options, mode: "scenes", script: "", scenes }
}

export function optionsFromDraft(draft: Draft): RequestOptions {
  const { mode, script, scenes, ...options } = draft
  void mode; void script; void scenes
  return options
}

export function requestFromDraft(draft: Draft): NarrationRequest {
  const { mode, script, scenes, ...options } = draft
  const body = mode === "script" ? { ...options, script } : { ...options, scenes }
  parseRequest(body)
  return body
}

export function effectiveInstruct(profile: VoiceProfile, scene: SceneInput): string {
  const direction = scene.instruct.trim()
  if (direction && scene.instruct_mode === "replace") return direction
  if (direction && profile.instruct.trim()) {
    return profile.instruct.trimEnd() + "\nFor this scene, prioritize the following delivery direction while maintaining the same speaker identity: " + direction
  }
  return direction || profile.instruct
}

export function validateProfileDirections(request: NarrationRequest, profile: VoiceProfile) {
  const directions = "scenes" in request ? request.scenes.map(scene => effectiveInstruct(profile, scene)) : [profile.instruct]
  if (directions.some(direction => direction.length > 2000)) throw new Error("결합된 Instruct는 장면당 2,000자 이하로 작성하세요.")
  if (profile.model.includes("0.6B") && directions.some(direction => direction.trim())) throw new Error("0.6B 모델은 Instruct를 지원하지 않습니다.")
}

export function terminal(job: Job): boolean {
  return ["completed", "partial", "failed", "interrupted"].includes(job.status)
}

export function jobPath(id: string): string {
  return "/v1/audio/narrations/" + encodeURIComponent(id)
}

export function artifactUrl(id: string, name: string): string {
  return API_BASE + jobPath(id) + "/files/" + name.split("/").map(encodeURIComponent).join("/")
}

export async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(API_BASE + path, {
    method: body === undefined ? "GET" : "POST",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    signal,
    cache: "no-store",
  })
  if (!response.ok) {
    const raw = await response.text()
    let message = raw
    try {
      const detail = JSON.parse(raw).detail
      message = typeof detail === "string" ? detail : JSON.stringify(detail ?? raw)
    } catch { /* retain original text */ }
    throw new Error("HTTP " + response.status + ": " + message)
  }
  return await response.json() as T
}

export function saveJson(value: unknown, name: string) {
  saveBlob(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }), name)
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = name
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
