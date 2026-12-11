export type SpeechRequestPayload = {
  model: string
  input: string
  voice?: string
  speed?: number
  lang_code?: string
  instruct?: string
  seed?: number
  temperature?: number
  top_p?: number
  top_k?: number
  repetition_penalty?: number
  ref_text?: string
  verbose?: boolean
  max_tokens?: number
  require_eos?: boolean
  response_format: "wav"
}

export type GenerationChunk = {
  request: SpeechRequestPayload
  sceneTexts: string[]
  startFrame: number
  endFrame: number
}

export type GenerationAttempt = {
  group: number
  fallback: boolean
  attempt: number
  request: SpeechRequestPayload
  outcome: "success" | "limit" | "error"
  requestId?: string | null
  error?: string
}

export class SpeechLimitError extends Error {
  constructor(message: string, public requestId?: string | null) {
    super(message)
    this.name = "SpeechLimitError"
  }
}

export type GeneratedSpeech = {
  wav: WavInfo
  request: SpeechRequestPayload
  sceneTexts: string[]
  requestId?: string | null
}

export type GenerationPlan = {
  mode: "full" | "chunk"
  maxLines: number
  complete: boolean
  totalChunks: number
  completedGroups?: number
  retryLimit?: number
  attempts?: GenerationAttempt[]
  chunks: GenerationChunk[]
}

export type HistoryEntry = {
  id: string
  createdAt: number
  elapsedMs: number
  request: SpeechRequestPayload
  audio: Blob
  favorite: boolean
  scenes?: Scene[]
  generation?: GenerationPlan
  alignmentLanguage?: string
  reference?: { audio: Blob; text: string; name: string }
}

const DB_NAME = "mlx-audio-tts-history"
const STORE = "generations"

function openHistory(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE, { keyPath: "id" })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error("다른 탭에서 생성 이력 DB를 사용 중입니다."))
  })
}

async function transaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openHistory()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const request = operation(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = () => reject(tx.error ?? request.error)
      tx.onabort = () => reject(tx.error ?? new Error("생성 이력 저장이 중단되었습니다."))
    })
  } finally {
    db.close()
  }
}

export async function listHistory(): Promise<HistoryEntry[]> {
  const entries = await transaction<HistoryEntry[]>("readonly", (store) => store.getAll())
  return entries.sort((a, b) => b.createdAt - a.createdAt)
}

export async function saveHistory(entry: HistoryEntry): Promise<void> {
  await transaction("readwrite", (store) => store.put(entry))
}

export async function deleteHistory(id: string): Promise<void> {
  await transaction("readwrite", (store) => store.delete(id))
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Allow the browser to start reading the URL before revoking it.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export type AlignedWord = { text: string; start_time: number; end_time: number }
export type Scene = {
  text: string
  start: number
  end: number
  cutStart: number
  cutEnd: number
}

export function splitScript(script: string): string[] {
  const lines = script.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (lines.length > 1) return lines
  return script.trim().split(/(?<=[.!?。！？])\s+/u).map((line) => line.trim()).filter(Boolean)
}

// Preserve the editing scenes, but do not feed layout newlines to Qwen.
export function planScript(script: string, mode: "full" | "chunk", maxLines: number): string[][] {
  const scenes = splitScript(script)
  if (!scenes.length) throw new Error("대본을 입력하세요.")
  if (mode === "full") return [scenes]
  if (!Number.isInteger(maxLines) || maxLines < 1 || maxLines > 4) throw new Error("분할 줄 수는 1~4여야 합니다.")
  const groups: string[][] = []
  for (let i = 0; i < scenes.length; i += maxLines) groups.push(scenes.slice(i, i + maxLines))
  return groups
}

export function speechText(scenes: string[]): string {
  return scenes.join(" ").replace(/\s+/gu, " ").trim()
}

// Retry only a confirmed token-limit failure; transport/configuration errors
// should surface rather than trigger another expensive inference.
export function retrySpeechRequest(base: SpeechRequestPayload, attempt: number): SpeechRequestPayload {
  if (attempt === 0) return { ...base }
  const request = { ...base, seed: ((base.seed ?? 0) + attempt) >>> 0 }
  if (attempt >= 2) {
    request.temperature = Math.max(base.temperature ?? 0.7, 0.7)
    request.repetition_penalty = Math.max(base.repetition_penalty ?? 1.05, 1.05)
  }
  return request
}

export async function generateWithRecovery(
  groups: string[][],
  base: SpeechRequestPayload,
  retryLimit: number,
  allowFallback: boolean,
  generate: (request: SpeechRequestPayload, group: number, attempt: number, fallback: boolean) => Promise<{ wav: WavInfo; requestId?: string | null }>,
  onAttempt?: (attempt: GenerationAttempt) => void,
): Promise<{ generated: GeneratedSpeech[]; attempts: GenerationAttempt[]; completedGroups: number; failure: string | null }> {
  if (!Number.isInteger(retryLimit) || retryLimit < 0 || retryLimit > 3) throw new Error("재시도 횟수는 0~3이어야 합니다.")
  const generated: GeneratedSpeech[] = []
  const attempts: GenerationAttempt[] = []
  let completedGroups = 0
  let failure: string | null = null
  const record = (attempt: GenerationAttempt) => {
    attempts.push(attempt)
    onAttempt?.(attempt)
  }
  const run = async (sceneTexts: string[], group: number, fallback: boolean, seedOffset: number) => {
    const initial = { ...base, input: base.require_eos ? speechText(sceneTexts) : base.input }
    if (fallback && base.seed !== undefined) initial.seed = (base.seed + seedOffset) >>> 0
    for (let attempt = 0; attempt <= retryLimit; attempt++) {
      const request = retrySpeechRequest(initial, attempt)
      try {
        const result = await generate(request, group, attempt + 1, fallback)
        generated.push({ ...result, request, sceneTexts })
        record({ group, fallback, attempt: attempt + 1, request, outcome: "success", requestId: result.requestId })
        return
      } catch (error) {
        const limit = error instanceof SpeechLimitError
        record({ group, fallback, attempt: attempt + 1, request, outcome: limit ? "limit" : "error", requestId: limit ? error.requestId : undefined, error: error instanceof Error ? error.message : String(error) })
        if (!limit || attempt === retryLimit) throw error
      }
    }
  }
  for (let i = 0; i < groups.length; i++) {
    try {
      try {
        await run(groups[i], i + 1, false, 0)
      } catch (error) {
        if (!(error instanceof SpeechLimitError) || !allowFallback || groups[i].length <= 1) throw error
        for (let j = 0; j < groups[i].length; j++) {
          await run([groups[i][j]], i + 1, true, (retryLimit + 1) * (j + 1))
        }
      }
      completedGroups++
    } catch (error) {
      failure = "분할 " + (i + 1) + "/" + groups.length + " 생성 실패: " + (error instanceof Error ? error.message : String(error))
      break
    }
  }
  return { generated, attempts, completedGroups, failure }
}

// Match the aligner's kept characters without inventing timestamps or guessing
// missing words. The aligner itself cannot verify that TTS spoke every word.
function normalized(text: string): string {
  return text.replace(/[^\p{L}\p{N}']/gu, "")
}

export function alignScenes(scenes: string[], words: AlignedWord[], duration: number): Scene[] {
  if (!scenes.length || !words.length || !Number.isFinite(duration) || duration <= 0) {
    throw new Error("정렬 결과 또는 음성 길이가 올바르지 않습니다.")
  }
  let cursor = 0
  let previousEnd = 0
  const result = scenes.map((text, index) => {
    const expected = normalized(text)
    if (!expected) throw new Error("문자나 숫자가 없는 장면은 정렬할 수 없습니다.")
    let actual = ""
    const first = words[cursor]
    let last: AlignedWord | undefined
    while (actual.length < expected.length && cursor < words.length) {
      const word = words[cursor++]
      const token = normalized(word.text)
      if (!token || !Number.isFinite(word.start_time) || !Number.isFinite(word.end_time) ||
          word.start_time < previousEnd - 0.001 || word.end_time < word.start_time ||
          word.start_time < 0 || word.end_time > duration + 0.1) {
        throw new Error("정렬된 단어의 시간 정보가 올바르지 않습니다.")
      }
      actual += token
      if (!expected.startsWith(actual)) throw new Error("대본과 정렬 결과가 일치하지 않습니다.")
      previousEnd = word.end_time
      last = word
    }
    if (actual !== expected || !first || !last) throw new Error("장면의 전체 대본을 정렬하지 못했습니다.")
    const start = Math.min(duration, first.start_time)
    const end = Math.min(duration, last.end_time)
    if (end <= start) {
      throw new Error("장면 " + (index + 1) + "의 길이가 0초입니다 (시작 " + start.toFixed(3) + "초, 종료 " + end.toFixed(3) + "초, 전체 " + duration.toFixed(3) + "초). 발화 누락 또는 정렬 오류일 수 있습니다. 원본 음성을 확인하거나 더 짧게 생성하세요. 대본: " + text.slice(0, 80))
    }
    return { text, start, end, cutStart: start, cutEnd: end }
  })
  if (cursor !== words.length) throw new Error("정렬 결과에 매칭되지 않은 단어가 있습니다.")
  // Cut in the middle of inter-scene silence. Preserve all original audio.
  result[0].cutStart = 0
  for (let i = 1; i < result.length; i++) {
    const boundary = (result[i - 1].end + result[i].start) / 2
    result[i - 1].cutEnd = boundary
    result[i].cutStart = boundary
  }
  result[result.length - 1].cutEnd = duration
  return result
}

export type DebugEvent = { time: string; event: string; data: Record<string, unknown> }
export type DebugSink = (event: string, data: Record<string, unknown>) => void

export async function requestAlignment(apiBase: string, audio: Blob, script: string, language: string, debug?: DebugSink): Promise<AlignedWord[]> {
  const body = new FormData()
  body.append("file", audio, "narration.wav")
  body.append("model", "mlx-community/Qwen3-ForcedAligner-0.6B-8bit")
  body.append("text", script.replace(/\s+/gu, " ").trim())
  body.append("language", language)
  body.append("response_format", "ndjson")
  if (debug) body.append("verbose", "true")
  const started = performance.now()
  debug?.("alignment.request", { language, text: script, bytes: audio.size })
  const response = await fetch(apiBase + "/v1/audio/transcriptions", { method: "POST", body })
  const requestId = response.headers.get("X-MLX-Request-ID")
  debug?.("alignment.response", { status: response.status, requestId, headersMs: Math.round(performance.now() - started) })
  if (!response.ok) throw new Error("정렬 API 오류 (HTTP " + response.status + "): " + (await response.text()).slice(0, 500))
  // The native NDJSON route preserves ForcedAlignResult.items, unlike the
  // OpenAI-compatible verbose_json projection in this server version.
  const lines = (await response.text()).split(/\r?\n/).filter((line) => line.trim())
  for (const line of lines) {
    const value = JSON.parse(line) as { items?: AlignedWord[]; error?: { message?: string } }
    if (value.error) throw new Error(value.error.message || "음성 정렬에 실패했습니다.")
    if (Array.isArray(value.items) && value.items.length) {
      if (!value.items.every((item) => typeof item.text === "string" && typeof item.start_time === "number" && typeof item.end_time === "number")) {
        throw new Error("정렬 API 응답 형식이 올바르지 않습니다.")
      }
      debug?.("alignment.words", {
        requestId,
        elapsedMs: Math.round(performance.now() - started),
        count: value.items.length,
        zeroDurationCount: value.items.filter((word) => word.end_time <= word.start_time).length,
        items: value.items.slice(0, 1000),
        truncated: value.items.length > 1000,
      })
      return value.items
    }
  }
  throw new Error("정렬 API에서 단어 타임스탬프를 반환하지 않았습니다.")
}

export type WavInfo = { bytes: ArrayBuffer; fmt: Uint8Array; dataOffset: number; dataLength: number; sampleRate: number; blockAlign: number; duration: number }

// Slice uncompressed PCM WAV at sample boundaries, without decoding/resampling.
export async function readWav(blob: Blob): Promise<WavInfo> {
  const bytes = await blob.arrayBuffer()
  const view = new DataView(bytes)
  const tag = (offset: number) => String.fromCharCode(...new Uint8Array(bytes, offset, 4))
  if (bytes.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("PCM WAV 파일만 자동 분할할 수 있습니다.")
  let fmt: Uint8Array | undefined
  let dataOffset = 0
  let dataLength = 0
  for (let offset = 12; offset + 8 <= bytes.byteLength;) {
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (start + size > bytes.byteLength) throw new Error("손상된 WAV 파일입니다.")
    if (tag(offset) === "fmt ") fmt = new Uint8Array(bytes.slice(start, start + size))
    if (tag(offset) === "data") { dataOffset = start; dataLength = size }
    offset = start + size + (size % 2)
  }
  if (!fmt || fmt.length < 16 || !dataLength) throw new Error("WAV 헤더 또는 오디오 데이터가 없습니다.")
  const format = new DataView(fmt.buffer, fmt.byteOffset, fmt.byteLength)
  const sampleRate = format.getUint32(4, true)
  const blockAlign = format.getUint16(12, true)
  if (format.getUint16(0, true) !== 1 || !sampleRate || !blockAlign || dataLength % blockAlign) {
    throw new Error("압축되지 않은 PCM WAV만 지원합니다.")
  }
  return { bytes, fmt, dataOffset, dataLength, sampleRate, blockAlign, duration: dataLength / blockAlign / sampleRate }
}

export function describeWav(wav: WavInfo): Record<string, unknown> {
  const format = new DataView(wav.fmt.buffer, wav.fmt.byteOffset, wav.fmt.byteLength)
  const frames = wav.dataLength / wav.blockAlign
  return {
    fileBytes: wav.bytes.byteLength,
    dataBytes: wav.dataLength,
    dataOffset: wav.dataOffset,
    sampleRate: wav.sampleRate,
    byteRate: format.getUint32(8, true),
    channels: format.getUint16(2, true),
    bitsPerSample: format.getUint16(14, true),
    blockAlign: wav.blockAlign,
    frames,
    durationSeconds: frames / wav.sampleRate,
    byteRateMatches: format.getUint32(8, true) === wav.sampleRate * wav.blockAlign,
  }
}

export function describeChunks(wav: WavInfo, chunks: GenerationChunk[]): Record<string, unknown>[] {
  return chunks.map((chunk, index) => ({
    chunk: index + 1,
    input: chunk.request.input,
    seed: chunk.request.seed,
    startFrame: chunk.startFrame,
    endFrame: chunk.endFrame,
    frames: chunk.endFrame - chunk.startFrame,
    durationSeconds: (chunk.endFrame - chunk.startFrame) / wav.sampleRate,
    inBounds: Number.isSafeInteger(chunk.startFrame) && Number.isSafeInteger(chunk.endFrame) &&
      chunk.startFrame >= 0 && chunk.endFrame > chunk.startFrame && chunk.endFrame <= wav.dataLength / wav.blockAlign,
    contiguous: chunk.startFrame === (index === 0 ? 0 : chunks[index - 1].endFrame),
  }))
}

export function sliceWav(wav: WavInfo, start: number, end: number): Blob {
  const frames = wav.dataLength / wav.blockAlign
  const begin = Math.min(frames, Math.max(0, Math.round(start * wav.sampleRate)))
  const finish = Math.min(frames, Math.max(begin, Math.round(end * wav.sampleRate)))
  const size = (finish - begin) * wav.blockAlign
  if (!size) throw new Error("빈 음성 구간입니다.")
  const fmtSize = wav.fmt.length
  const dataHeader = 20 + fmtSize + (fmtSize % 2)
  const header = new ArrayBuffer(dataHeader + 8)
  const view = new DataView(header)
  const writeTag = (offset: number, value: string) => new Uint8Array(header, offset, 4).set(Array.from(value, (c) => c.charCodeAt(0)))
  writeTag(0, "RIFF")
  view.setUint32(4, header.byteLength + size + (size % 2) - 8, true)
  writeTag(8, "WAVE")
  writeTag(12, "fmt ")
  view.setUint32(16, fmtSize, true)
  new Uint8Array(header, 20, fmtSize).set(wav.fmt)
  writeTag(dataHeader, "data")
  view.setUint32(dataHeader + 4, size, true)
  const offset = wav.dataOffset + begin * wav.blockAlign
  return new Blob([header, wav.bytes.slice(offset, offset + size), new Uint8Array(size % 2)], { type: "audio/wav" })
}

// Join PCM data using its exact sample-frame counts, not estimated durations.
// Reject incompatible formats rather than silently resampling or corrupting audio.
export function joinGeneratedWavs(parts: { wav: WavInfo; request: SpeechRequestPayload; sceneTexts: string[] }[]): { audio: Blob; chunks: GenerationChunk[] } {
  if (!parts.length) throw new Error("병합할 음성이 없습니다.")
  const first = parts[0].wav
  if (parts.some(({ wav }) => wav.sampleRate !== first.sampleRate || wav.blockAlign !== first.blockAlign ||
      wav.fmt.length !== first.fmt.length || wav.fmt.some((byte, i) => byte !== first.fmt[i]))) {
    throw new Error("분할 생성 WAV의 오디오 형식이 서로 달라 병합할 수 없습니다.")
  }
  const size = parts.reduce((sum, part) => sum + part.wav.dataLength, 0)
  if (size > 0xffffffff - 1024) throw new Error("병합된 WAV가 너무 큽니다.")
  const bytes = new ArrayBuffer(size)
  const output = new Uint8Array(bytes)
  let offset = 0
  const chunks = parts.map(({ wav, request, sceneTexts }) => {
    const startFrame = offset / first.blockAlign
    output.set(new Uint8Array(wav.bytes, wav.dataOffset, wav.dataLength), offset)
    offset += wav.dataLength
    return { request, sceneTexts, startFrame, endFrame: offset / first.blockAlign }
  })
  const duration = size / first.blockAlign / first.sampleRate
  return { audio: sliceWav({ ...first, bytes, dataOffset: 0, dataLength: size, duration }, 0, duration), chunks }
}

// Keep speech timestamps intact; shorten only verified quiet regions outside
// aligned speech. Existing history entries can be exported again without MLX.
export function narrationCuts(wav: WavInfo, scenes: Scene[], trim = true): Scene[] {
  const cuts = scenes.map((scene) => ({ ...scene }))
  if (!trim || !cuts.length) return cuts
  const format = new DataView(wav.fmt.buffer, wav.fmt.byteOffset, wav.fmt.byteLength)
  const channels = format.getUint16(2, true)
  if (format.getUint16(14, true) !== 16 || !channels || wav.blockAlign !== channels * 2) return cuts
  const samples = new DataView(wav.bytes, wav.dataOffset, wav.dataLength)
  const frames = wav.dataLength / wav.blockAlign
  const frame = (seconds: number) => Math.min(frames, Math.max(0, Math.round(seconds * wav.sampleRate)))
  const quiet = (start: number, end: number) => {
    const first = frame(start)
    const last = frame(end)
    if (last <= first) return false
    const windowFrames = Math.max(1, Math.round(wav.sampleRate * 0.02))
    // Conservative thresholds: peak -38 dBFS and RMS -45 dBFS per 20 ms.
    for (let i = first; i < last; i += windowFrames) {
      const stop = Math.min(last, i + windowFrames)
      let energy = 0
      for (let j = i; j < stop; j++) {
        for (let channel = 0; channel < channels; channel++) {
          const value = samples.getInt16(j * wav.blockAlign + channel * 2, true)
          if (Math.abs(value) > 412) return false
          energy += value * value
        }
      }
      if (Math.sqrt(energy / ((stop - i) * channels)) > 184) return false
    }
    return true
  }
  const head = 0.08
  const tail = 0.16
  const first = cuts[0]
  const leading = Math.max(first.cutStart, first.start - head)
  if (leading - first.cutStart >= 0.12 && quiet(first.cutStart, leading)) first.cutStart = leading
  for (let i = 1; i < cuts.length; i++) {
    const previous = cuts[i - 1]
    const next = cuts[i]
    const left = previous.end + tail
    const right = next.start - head
    // Remove only a long, quiet region between speech spans. Retain both
    // margins and never shorten an aligned speech interval.
    if (right - left >= 0.12 && left <= previous.cutEnd && right >= next.cutStart && quiet(left, right)) {
      previous.cutEnd = left
      next.cutStart = right
    }
  }
  const last = cuts[cuts.length - 1]
  const trailing = Math.min(last.cutEnd, last.end + tail)
  if (last.cutEnd - trailing >= 0.12 && quiet(trailing, last.cutEnd)) last.cutEnd = trailing
  return cuts
}

// Compact the original PCM samples and map subtitles to the new timeline.
export function compactNarration(wav: WavInfo, cuts: Scene[]): { audio: Blob; scenes: Scene[]; duration: number } {
  const frames = wav.dataLength / wav.blockAlign
  const frame = (seconds: number) => Math.min(frames, Math.max(0, Math.round(seconds * wav.sampleRate)))
  const ranges = cuts.map((scene) => ({ begin: frame(scene.cutStart), end: frame(scene.cutEnd) }))
  if (ranges.some((range, i) => range.end <= range.begin || (i > 0 && range.begin < ranges[i - 1].end))) {
    throw new Error("분할 구간이 겹치거나 비어 있습니다.")
  }
  const total = ranges.reduce((sum, range) => sum + range.end - range.begin, 0)
  const bytes = new ArrayBuffer(total * wav.blockAlign)
  const output = new Uint8Array(bytes)
  let offset = 0
  const scenes = cuts.map((scene, i) => {
    const { begin, end } = ranges[i]
    const count = end - begin
    output.set(new Uint8Array(wav.bytes, wav.dataOffset + begin * wav.blockAlign, count * wav.blockAlign), offset * wav.blockAlign)
    const cutStart = offset / wav.sampleRate
    const cutEnd = (offset + count) / wav.sampleRate
    const start = Math.max(cutStart, cutStart + scene.start - begin / wav.sampleRate)
    const finish = Math.min(cutEnd, cutStart + scene.end - begin / wav.sampleRate)
    offset += count
    return { text: scene.text, start, end: finish, cutStart, cutEnd }
  })
  const duration = total / wav.sampleRate
  return { audio: sliceWav({ ...wav, bytes, dataOffset: 0, dataLength: bytes.byteLength, duration }, 0, duration), scenes, duration }
}

function srtTime(seconds: number): string {
  const ms = Math.round(seconds * 1000)
  const hours = Math.floor(ms / 3600000)
  const minutes = Math.floor(ms / 60000) % 60
  const secs = Math.floor(ms / 1000) % 60
  return [hours, minutes, secs].map((n) => String(n).padStart(2, "0")).join(":") + "," + String(ms % 1000).padStart(3, "0")
}

export function makeSrt(scenes: Scene[]): string {
  return scenes.map((scene, i) => (i + 1) + "\n" + srtTime(scene.start) + " --> " + srtTime(scene.end) + "\n" + scene.text + "\n").join("\n")
}


// Stored ZIP (no compression): WAV is already binary and avoiding a library
// keeps the Studio dependency list unchanged.
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

export async function makeZip(files: { name: string; blob: Blob }[]): Promise<Blob> {
  if (files.length > 65535) throw new Error("ZIP에 너무 많은 파일이 있습니다.")
  const encoder = new TextEncoder()
  const local: BlobPart[] = []
  const central: BlobPart[] = []
  let offset = 0
  let centralSize = 0
  for (const file of files) {
    const name = encoder.encode(file.name)
    const bytes = new Uint8Array(await file.blob.arrayBuffer())
    if (bytes.length > 0xffffffff || name.length > 65535 || offset + bytes.length + 30 + name.length > 0xffffffff) {
      throw new Error("ZIP 파일이 너무 큽니다.")
    }
    const checksum = crc32(bytes)
    const header = new ArrayBuffer(30 + name.length)
    const h = new DataView(header)
    h.setUint32(0, 0x04034b50, true)
    h.setUint16(4, 20, true)
    h.setUint16(6, 0x0800, true)
    h.setUint16(12, 33, true) // 1980-01-01 DOS date
    h.setUint32(14, checksum, true)
    h.setUint32(18, bytes.length, true)
    h.setUint32(22, bytes.length, true)
    h.setUint16(26, name.length, true)
    new Uint8Array(header, 30).set(name)
    local.push(header, bytes)

    const directory = new ArrayBuffer(46 + name.length)
    const d = new DataView(directory)
    d.setUint32(0, 0x02014b50, true)
    d.setUint16(4, 20, true)
    d.setUint16(6, 20, true)
    d.setUint16(8, 0x0800, true)
    d.setUint16(14, 33, true)
    d.setUint32(16, checksum, true)
    d.setUint32(20, bytes.length, true)
    d.setUint32(24, bytes.length, true)
    d.setUint16(28, name.length, true)
    d.setUint32(42, offset, true)
    new Uint8Array(directory, 46).set(name)
    central.push(directory)
    offset += header.byteLength + bytes.length
    centralSize += directory.byteLength
  }
  if (offset + centralSize + 22 > 0xffffffff) throw new Error("ZIP 파일이 너무 큽니다.")
  const end = new ArrayBuffer(22)
  const e = new DataView(end)
  e.setUint32(0, 0x06054b50, true)
  e.setUint16(8, files.length, true)
  e.setUint16(10, files.length, true)
  e.setUint32(12, centralSize, true)
  e.setUint32(16, offset, true)
  return new Blob([...local, ...central, end], { type: "application/zip" })
}

export async function exportNarration(entry: HistoryEntry, trim = true): Promise<Blob> {
  if (!entry.scenes?.length) throw new Error("먼저 음성을 정렬하세요.")
  const wav = await readWav(entry.audio)
  const cuts = narrationCuts(wav, entry.scenes, trim)
  const compact = compactNarration(wav, cuts)
  const files = [
    { name: "narration.wav", blob: compact.audio },
    { name: "narration.srt", blob: new Blob([makeSrt(compact.scenes)], { type: "text/plain;charset=utf-8" }) },
    { name: "narration.json", blob: new Blob([JSON.stringify({ request: entry.request, generation: entry.generation, language: entry.alignmentLanguage, sampleRate: wav.sampleRate, duration: compact.duration, originalDuration: wav.duration, trimSilence: trim, scenes: compact.scenes, originalScenes: cuts }, null, 2)], { type: "application/json" }) },
    { name: "original.wav", blob: entry.audio },
    { name: "original.srt", blob: new Blob([makeSrt(entry.scenes)], { type: "text/plain;charset=utf-8" }) },
    ...cuts.map((scene, index) => ({
      name: "segments/scene_" + String(index + 1).padStart(3, "0") + ".wav",
      blob: sliceWav(wav, scene.cutStart, scene.cutEnd),
    })),
  ]
  return makeZip(files)
}
