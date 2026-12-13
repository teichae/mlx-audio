"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { LayoutWrapper } from "@/components/layout-wrapper"
import {
  API_BASE, ALIGN_LANGUAGES, api, artifactUrl, blankScene, effectiveInstruct,
  initialDraft, jobPath, optionsFromDraft, parseRequest, requestFromDraft, saveBlob, saveJson,
  terminal, validateProfileDirections,
  type Draft, type Job, type JobList, type NarrationRequest, type Result,
  type SceneInput, type SceneResult, type Snapshot, type VoiceProfile,
} from "./narration-client"

const field = "w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-900"
const panel = "rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-900"
const button = "rounded-md border border-gray-300 px-3 py-2 text-sm font-medium hover:bg-gray-100 disabled:opacity-40 dark:border-gray-700 dark:hover:bg-gray-800"
const primary = "rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-40"
const muted = "text-xs text-gray-500 dark:text-gray-400"
const statuses: Record<Job["status"], string> = { queued: "대기", running: "진행 중", completed: "완료", partial: "부분 완료", failed: "실패", interrupted: "중단" }
const phases: Record<string, string> = { queued: "대기", generating: "음성 생성", aligning: "정렬", exporting: "결과 패키징", done: "종료" }
const languages: Record<string, string> = { korean: "한국어", english: "영어", chinese: "중국어", german: "독일어", french: "프랑스어", spanish: "스페인어", italian: "이탈리아어", portuguese: "포르투갈어", russian: "러시아어" }

function errorText(error: unknown) { return error instanceof Error ? error.message : String(error) }
function seconds(n?: number | null) { return typeof n === "number" && Number.isFinite(n) ? n.toFixed(2) + "초" : "—" }

function SceneEditor({ scene, change, disabled, profile, lockId }: {
  scene: SceneInput; change: (scene: SceneInput) => void; disabled?: boolean; profile?: VoiceProfile; lockId?: boolean
}) {
  return <div className="space-y-3">
    <label className="block text-sm">장면 ID<input className={field} value={scene.id} maxLength={64} disabled={disabled || lockId} onChange={e => change({ ...scene, id: e.target.value })}/></label>
    <label className="block text-sm">대본<textarea className={field} rows={3} value={scene.text} disabled={disabled} onChange={e => change({ ...scene, text: e.target.value })}/></label>
    <label className="block text-sm">장면별 Instruct<textarea className={field} rows={3} maxLength={2000} placeholder="예: Curious and energetic, with a rising intonation." value={scene.instruct} disabled={disabled} onChange={e => change({ ...scene, instruct: e.target.value })}/></label>
    <label className="block text-sm">연출 적용 방식<select className={field} value={scene.instruct_mode} disabled={disabled} onChange={e => change({ ...scene, instruct_mode: e.target.value as SceneInput["instruct_mode"] })}><option value="append">기본 프로필 + 장면 지시 (Append)</option><option value="replace">장면 지시만 적용 (Replace)</option></select></label>
    {profile && <details className={muted}><summary className="cursor-pointer">최종 Instruct 확인</summary><p className="mt-2 whitespace-pre-wrap break-words">{effectiveInstruct(profile, scene) || "(없음)"}</p><p>{effectiveInstruct(profile, scene).length} / 2,000자</p></details>}
  </div>
}

export default function NarrationPage() {
  const [draft, setDraft] = useState<Draft>(initialDraft)
  const [profiles, setProfiles] = useState<VoiceProfile[]>([])
  const [profileEdit, setProfileEdit] = useState("")
  const [showProfile, setShowProfile] = useState(false)
  const [history, setHistory] = useState<JobList>({ data: [], total: 0, limit: 30, offset: 0 })
  const [offset, setOffset] = useState(0)
  const [selectedId, setSelectedId] = useState("")
  const [job, setJob] = useState<Job | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [revision, setRevision] = useState<SceneInput | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [historyError, setHistoryError] = useState("")
  const [jobError, setJobError] = useState("")
  const [notice, setNotice] = useState("")
  const [showRequest, setShowRequest] = useState(false)
  const [pollVersion, setPollVersion] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const dragIndex = useRef<number | null>(null)
  const profile = profiles.find(p => p.name === draft.voice_profile)

  const loadProfiles = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await api<{ data: VoiceProfile[] }>("/v1/audio/voice-profiles", undefined, signal)
      if (!signal?.aborted) setProfiles(response.data)
    } catch (err) { if (!signal?.aborted) setError("프로필 조회 실패: " + errorText(err)) }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void loadProfiles(controller.signal)
    return () => controller.abort()
  }, [loadProfiles])

  const loadHistory = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await api<JobList>("/v1/audio/narrations?limit=30&offset=" + offset, undefined, signal)
      if (!signal?.aborted) { setHistory(data); setHistoryError("") }
    } catch (err) { if (!signal?.aborted) setHistoryError(errorText(err)) }
  }, [offset])

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      await loadHistory(controller.signal)
      if (!controller.signal.aborted) timer = setTimeout(refresh, 5000)
    }
    void refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [loadHistory])

  useEffect(() => {
    if (!selectedId) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const signal = controller.signal
    async function poll() {
      try {
        const state = await api<Job>(jobPath(selectedId), undefined, signal)
        if (signal.aborted) return
        setJob(state)
        setJobError("")
        if (!terminal(state)) {
          timer = setTimeout(poll, 1500)
          return
        }
        const saved = await api<Snapshot>(jobPath(selectedId) + "/request", undefined, signal)
        if (signal.aborted) return
        setSnapshot(saved)
        if (state.result_available) {
          const manifest = await api<Result>(jobPath(selectedId) + "/result", undefined, signal)
          if (!signal.aborted) setResult(manifest)
        }
      } catch (err) {
        if (!signal.aborted) {
          setJobError(errorText(err))
          timer = setTimeout(poll, 5000)
        }
      }
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [selectedId, pollVersion])

  function chooseJob(id: string) {
    setJob(null); setResult(null); setSnapshot(null); setRevision(null); setJobError("")
    setSelectedId(id)
    setPollVersion(v => v + 1)
  }

  function change<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(old => ({ ...old, [key]: value }))
  }

  function editScene(index: number, scene: SceneInput) {
    setDraft(old => ({ ...old, scenes: old.scenes.map((item, i) => i === index ? scene : item) }))
  }

  function moveScene(from: number, to: number) {
    setDraft(old => {
      if (from < 0 || to < 0 || from >= old.scenes.length || to >= old.scenes.length || from === to) return old
      const scenes = [...old.scenes]
      const [scene] = scenes.splice(from, 1)
      scenes.splice(to, 0, scene)
      return { ...old, scenes }
    })
  }

  function checkedRequest(): NarrationRequest {
    const body = requestFromDraft(draft)
    if (!profile) throw new Error("서버에서 확인된 음성 프로필을 선택하세요.")
    validateProfileDirections(body, profile)
    return body
  }

  async function submit(preview?: SceneInput) {
    if (busy) return
    setBusy(true); setError(""); setNotice("")
    try {
      let body: NarrationRequest
      if (preview) {
        const previewDraft: Draft = { ...draft, mode: "scenes", scenes: [preview], chunk_lines: 1,
          project_name: (draft.project_name.slice(0, 100) + " - preview"), auto_align: false,
          export_srt: false, export_segments: false, trim_silence: false }
        body = requestFromDraft(previewDraft)
        if (!profile) throw new Error("음성 프로필을 선택하세요.")
        validateProfileDirections(body, profile)
      } else body = checkedRequest()
      const state = await api<Job>("/v1/audio/narrations", body)
      chooseJob(state.job_id)
      setJob(state)
      setOffset(0)
      setNotice(preview ? "미리 듣기 작업을 등록했습니다. 기존 대본은 유지됩니다." : "내레이션 작업을 등록했습니다.")
    } catch (err) { setError(errorText(err)) }
    finally { setBusy(false) }
  }

  async function importFile(file?: File) {
    if (!file) return
    setError(""); setNotice("")
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("JSON 파일은 2MiB 이하로 가져오세요.")
      const parsed = parseRequest(JSON.parse(await file.text()), optionsFromDraft(draft))
      setDraft(parsed)
      setNotice("JSON 대본을 불러왔습니다. 생성 전 프로필과 연출을 확인하세요.")
    } catch (err) { setError(errorText(err)) }
  }

  function exportRequest() {
    setError("")
    try { saveJson(checkedRequest(), "narration-request.json") }
    catch (err) { setError(errorText(err)) }
  }

  function loadSnapshot() {
    if (!snapshot) return
    setError("")
    try {
      setDraft(parseRequest(snapshot.request))
      setNotice("기존 요청을 편집기에 불러왔습니다. 새 작업 생성은 현재 서버의 이름 기반 프로필을 사용합니다. 원본 작업은 보존됩니다.")
    } catch (err) { setError(errorText(err)) }
  }

  async function createProfile() {
    if (busy) return
    setBusy(true); setError(""); setNotice("")
    try {
      const body = JSON.parse(profileEdit)
      const saved = await api<VoiceProfile>("/v1/audio/voice-profiles", body)
      setProfiles(old => [...old.filter(p => p.name !== saved.name), saved])
      change("voice_profile", saved.name)
      setShowProfile(false)
      setNotice("새 프로필을 저장했습니다. 기존 프로필은 변경하지 않았습니다.")
    } catch (err) { setError(errorText(err)) }
    finally { setBusy(false) }
  }

  function beginRevision(scene: SceneResult) {
    if (!scene.id) return
    setRevision({ id: scene.id, text: scene.text, instruct: scene.instruct || "", instruct_mode: scene.instructMode || "append" })
  }

  async function regenerate() {
    if (!revision || !job || busy) return
    setBusy(true); setError(""); setNotice("")
    try {
      const state = await api<Job>(jobPath(job.job_id) + "/scenes/" + encodeURIComponent(revision.id) + "/regenerate", revision)
      chooseJob(state.job_id)
      setJob(state)
      setOffset(0)
      setNotice("선택한 장면의 재생성 작업을 등록했습니다. 원본 작업은 그대로 보존됩니다.")
    } catch (err) { setError(errorText(err)) }
    finally { setBusy(false) }
  }

  async function download(name: string) {
    if (!job || !result?.files.includes(name)) return
    try {
      const response = await fetch(artifactUrl(job.job_id, name))
      if (!response.ok) throw new Error("HTTP " + response.status)
      saveBlob(await response.blob(), name.split("/").pop() || name)
    } catch (err) { setError("다운로드 실패: " + errorText(err)) }
  }

  const revisionSupported = job?.status === "completed" && result?.complete && result.alignmentComplete &&
    !!result.plannedScenes?.length && result.plannedScenes.length === result.generatedSceneIds?.length &&
    result.scenes?.length === result.plannedScenes.length

  return <LayoutWrapper activePage="narration">
    <main className="flex-1 overflow-y-auto bg-gray-50 dark:bg-gray-950">
      <div className="mx-auto max-w-7xl space-y-5 p-5 md:p-7">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div><h1 className="text-2xl font-semibold">내레이션 스튜디오</h1><p className="mt-1 text-sm text-gray-500">장면별 음성 연출 · 공통 서버 작업 · Codex 결과 검수</p></div>
          <Link className={button} href="/text-to-speech">기존 TTS Studio</Link>
        </header>
        {(error || notice) && <div role={error ? "alert" : "status"} className={panel + " text-sm whitespace-pre-wrap break-words"}><p className={error ? "text-red-600 dark:text-red-400" : "text-sky-700 dark:text-sky-300"}>{error || notice}</p><button className="mt-2 text-xs underline" onClick={() => { setError(""); setNotice("") }}>닫기</button></div>}
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <section className="min-w-0 space-y-4">
            <div className={panel + " space-y-4"}>
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">프로젝트 및 음성 프로필</h2><button className={button} onClick={() => void loadProfiles()}>프로필 새로고침</button></div>
              <label className="block text-sm">프로젝트 이름<input className={field} value={draft.project_name} maxLength={120} onChange={e => change("project_name", e.target.value)}/></label>
              <label className="block text-sm">서버 음성 프로필<select className={field} value={draft.voice_profile} onChange={e => change("voice_profile", e.target.value)}>
                {!profile && <option value={draft.voice_profile}>{draft.voice_profile} (미확인)</option>}
                {profiles.map(p => <option key={p.name} value={p.name}>{p.name} · {p.voice}</option>)}
              </select></label>
              {profile && <div className="space-y-2 rounded-md bg-gray-50 p-3 text-sm dark:bg-gray-800">
                <p className="break-all font-medium">{profile.model}</p>
                <p>{profile.voice} / {profile.lang_code} · Seed {profile.seed} · Temperature {profile.temperature}</p>
                <p className={muted}>Top P {profile.top_p} · Top K {profile.top_k} · Repetition {profile.repetition_penalty} · {profile.max_tokens} 토큰 · {profile.chunk_lines}줄</p>
                <p className="whitespace-pre-wrap break-words">{profile.instruct || "(기본 Instruct 없음)"}</p>
                <button className={button} onClick={() => { setProfileEdit(JSON.stringify({ ...profile, name: profile.name.slice(0, 56) + "-v2" }, null, 2)); setShowProfile(true) }}>복제하여 새 프로필 저장</button>
              </div>}
              {showProfile && <div className="space-y-2"><p className={muted}>모든 설정을 편집할 수 있습니다. 새 이름으로 등록하며 기존 이름은 덮어쓰지 않습니다.</p><textarea aria-label="새 음성 프로필 JSON" className={field + " font-mono"} rows={13} value={profileEdit} onChange={e => setProfileEdit(e.target.value)}/><div className="flex gap-2"><button className={primary} disabled={busy} onClick={() => void createProfile()}>새 프로필 저장</button><button className={button} onClick={() => setShowProfile(false)}>취소</button></div></div>}
              <details><summary className="cursor-pointer text-sm font-medium">생성 옵션</summary><div className="mt-3 grid grid-cols-2 gap-3">
                <label className="text-sm">분할 장면 수<select className={field} value={draft.chunk_lines ?? ""} onChange={e => change("chunk_lines", e.target.value ? Number(e.target.value) : null)}><option value="">프로필 기본</option>{[1,2,3,4].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
                <label className="text-sm">최대 토큰<input type="number" min={1} max={3750} className={field} placeholder="프로필 기본" value={draft.max_tokens ?? ""} onChange={e => change("max_tokens", e.target.value ? Number(e.target.value) : null)}/></label>
                <label className="text-sm">재시도<select className={field} value={draft.max_retries} onChange={e => change("max_retries", Number(e.target.value))}>{[0,1,2,3].map(n => <option key={n} value={n}>{n}회</option>)}</select></label>
                <label className="text-sm">정렬 언어<select className={field} value={draft.alignment_language} onChange={e => change("alignment_language", e.target.value)}>{ALIGN_LANGUAGES.map(lang => <option key={lang} value={lang}>{languages[lang]}</option>)}</select></label>
                {([["auto_align","자동 정렬"],["trim_silence","긴 무음 축소"],["export_srt","SRT 내보내기"],["export_segments","장면 WAV"],["verbose","디버그 로그"]] as const).map(([key,label]) => <label className="flex items-center gap-2 text-sm" key={key}><input type="checkbox" checked={draft[key]} onChange={e => change(key, e.target.checked)}/>{label}</label>)}
              </div></details>
            </div>
            <div className={panel + " space-y-3"}>
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">대본 편집</h2><div className="flex flex-wrap gap-2">
                <input type="file" accept=".json,application/json" className="hidden" ref={fileInput} onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; void importFile(file) }}/>
                <button className={button} onClick={() => fileInput.current?.click()}>JSON 가져오기</button><button className={button} onClick={exportRequest}>JSON 저장</button>
              </div></div>
              <div className="flex gap-2">{(["scenes","script"] as const).map(mode => <button key={mode} className={draft.mode === mode ? primary : button} onClick={() => change("mode", mode)}>{mode === "scenes" ? "장면별 연출" : "일반 대본"}</button>)}</div>
              {draft.mode === "script" ? <textarea aria-label="일반 대본" className={field} rows={12} maxLength={16000} placeholder="한 줄에 한 장면씩 작성하세요." value={draft.script} onChange={e => change("script", e.target.value)}/> : <>
                <p className={muted}>장면을 드래그하거나 위·아래 버튼으로 순서를 변경하세요. 같은 최종 Instruct의 인접 장면만 묶입니다.</p>
                {draft.scenes.map((scene, index) => <div key={index} className="space-y-3 rounded-lg border p-3 dark:border-gray-700" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (dragIndex.current !== null) moveScene(dragIndex.current, index); dragIndex.current = null }}>
                  <div className="flex flex-wrap items-center gap-2"><span draggable onDragStart={e => { dragIndex.current = index; e.dataTransfer.setData("text/plain", String(index)); e.dataTransfer.effectAllowed = "move" }} onDragEnd={() => { dragIndex.current = null }} className="cursor-grab select-none text-sm font-semibold">☰ 장면 {index+1}</span><div className="ml-auto flex flex-wrap gap-1">
                    <button aria-label="위로 이동" className={button} disabled={index === 0} onClick={() => moveScene(index,index-1)}>↑</button><button aria-label="아래로 이동" className={button} disabled={index === draft.scenes.length-1} onClick={() => moveScene(index,index+1)}>↓</button>
                    <button className={button} disabled={busy || !profile || !scene.text.trim()} onClick={() => void submit(scene)}>미리 듣기</button>
                    <button className={button} disabled={draft.scenes.length === 1} onClick={() => change("scenes", draft.scenes.filter((_,i) => i !== index))}>삭제</button>
                  </div></div>
                  <SceneEditor scene={scene} change={value => editScene(index,value)} profile={profile}/>
                </div>)}
                <button className={button + " w-full"} disabled={draft.scenes.length >= 120} onClick={() => change("scenes", [...draft.scenes, blankScene(draft.scenes)])}>+ 장면 추가</button>
              </>}
              <button className={button} onClick={() => setShowRequest(!showRequest)}>{showRequest ? "API 요청 닫기" : "API 요청 미리보기"}</button>
              {showRequest && <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md bg-gray-50 p-3 text-xs dark:bg-gray-800">{JSON.stringify({ ...draft, mode: undefined, script: draft.mode === "script" ? draft.script : undefined, scenes: draft.mode === "scenes" ? draft.scenes : undefined }, null, 2)}</pre>}
              <button className={primary + " w-full"} disabled={busy || !profile} onClick={() => void submit()}>{busy ? "요청 처리 중..." : "내레이션 생성"}</button>
              <p className={muted}>서버 작업은 페이지를 닫아도 서버가 실행 중이면 계속됩니다. 완료된 작업은 오른쪽 이력에서 다시 열 수 있습니다.</p>
            </div>
          </section>
          <section className="min-w-0 space-y-4">
            <div className={panel + " space-y-3"}>
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">공통 서버 작업 이력</h2><button className={button} onClick={() => void loadHistory()}>새로고침</button></div>
              <p className={muted}>웹과 Codex에서 등록한 작업 · 5초마다 갱신</p>
              {historyError && <p className="break-words text-sm text-red-600">{historyError}</p>}
              <div className="max-h-72 space-y-2 overflow-auto">
                {!history.data.length && <p className={muted}>표시할 서버 작업이 없습니다.</p>}
                {history.data.map(item => <button key={item.job_id} onClick={() => chooseJob(item.job_id)} className={"block w-full rounded-md border p-3 text-left text-sm " + (selectedId === item.job_id ? "border-sky-500 bg-sky-50 dark:bg-sky-950" : "hover:bg-gray-50 dark:hover:bg-gray-800")}>
                  <div className="flex justify-between gap-2"><span className="min-w-0 break-all font-medium">{item.project_name}</span><span className="shrink-0">{statuses[item.status]}</span></div>
                  <div className={muted}>{new Date(item.created_at*1000).toLocaleString("ko-KR")} · {item.total_scenes}장면 · {seconds(item.duration)}{item.parent_job_id ? " · 수정본" : ""}</div>
                  <div className={muted + " font-mono"}>{item.job_id.slice(0,12)}…</div>
                </button>)}
              </div>
              <div className="flex items-center justify-between"><button className={button} disabled={offset === 0} onClick={() => setOffset(Math.max(0,offset-30))}>이전</button><span className={muted}>{history.total}개 · {history.total ? offset+1 : 0}~{Math.min(offset+30,history.total)}</span><button className={button} disabled={offset+30 >= history.total} onClick={() => setOffset(offset+30)}>다음</button></div>
            </div>
            <div className={panel + " space-y-3"}>
              <h2 className="font-semibold">작업 진행 및 결과</h2>
              {!selectedId && <p className={muted}>작업을 등록하거나 이력에서 선택하세요.</p>}
              {selectedId && !job && <p className={muted}>작업 조회 중 · {selectedId}</p>}
              {jobError && <p className="break-words text-sm text-red-600">{jobError}</p>}
              {job && <>
                <div className="flex items-center justify-between gap-2"><span className="break-all font-medium">{job.project_name}</span><span className="text-sm">{statuses[job.status]} / {phases[job.phase] || job.phase}</span></div>
                <p className={muted + " break-all font-mono"}>{job.job_id}</p>
                {job.parent_job_id && <button className={button} onClick={() => chooseJob(job.parent_job_id!)}>원본 작업 열기</button>}
                <progress className="w-full accent-sky-600" max={Math.max(1,job.total_groups)} value={job.completed_groups}/>
                <p className="text-sm">그룹 {job.completed_groups}/{job.total_groups} · 정렬 {job.aligned_chunks}/{job.generated_chunks} · 추론 시도 {job.attempts}{job.reused_scenes !== undefined ? " · 재사용 " + job.reused_scenes : ""}</p>
                {job.error && <p className="whitespace-pre-wrap break-words text-sm text-red-600">{job.error}</p>}
                {snapshot && <button className={button} onClick={loadSnapshot}>요청을 편집기로 불러오기</button>}
                {result && <>
                  <div className="rounded-md bg-gray-50 p-3 text-sm dark:bg-gray-800"><p>{result.complete ? "요청 완료" : "부분/실패 결과 — 완성본 아님"} · {seconds(result.duration)} · {result.sampleRate ?? "—"} Hz</p><p className={muted}>{result.alignmentComplete ? "정렬 결과 있음" : "정렬 결과 없음"} · {result.voiceProfile?.name || "프로필 정보 없음"}</p>
                    {result.revision && <p className={muted}>재생성: {result.revision.sceneId} · 재사용: {result.revision.reusedSceneIds.length}장면</p>}
                  </div>
                  {["narration.wav","original.wav"].filter(name => result.files.includes(name)).map(name => <div key={name}><p className="text-sm font-medium">{name === "narration.wav" ? "최종 음성" : "원본 음성"}</p><audio className="w-full" controls preload="none" src={artifactUrl(job.job_id,name)}/></div>)}
                  <a className={primary + " inline-block"} href={API_BASE+jobPath(job.job_id)+"/download"}>결과 ZIP 다운로드</a>
                  <div className="flex flex-wrap gap-2">{result.files.filter(name => !name.startsWith("segments/")).map(name => <button key={name} className={button} onClick={() => void download(name)}>{name}</button>)}</div>
                  {!!result.scenes?.length && <div className="space-y-3"><h3 className="font-medium">장면별 검수</h3>{result.scenes.map((scene,index) => <div key={scene.id || index} className="rounded-md border p-3 text-sm dark:border-gray-700 space-y-2">
                    <p className="font-medium">{scene.id || "장면 "+(index+1)} <span className={muted}>{seconds(scene.start)}–{seconds(scene.end)}</span></p>
                    <p className="whitespace-pre-wrap break-words">{scene.text}</p>
                    {scene.effectiveInstruct && <details className={muted}><summary>실제 Instruct</summary><p className="whitespace-pre-wrap break-words">{scene.effectiveInstruct}</p></details>}
                    {scene.segmentFile && result.files.includes(scene.segmentFile) && <audio controls preload="none" className="w-full" src={artifactUrl(job.job_id,scene.segmentFile)}/>}
                    {revisionSupported && scene.id && <button className={button} disabled={busy} onClick={() => beginRevision(scene)}>이 장면만 재생성</button>}
                    {revision?.id === scene.id && revision && <div className="space-y-2 border-t pt-3"><p className={muted}>원본의 프로필 스냅샷을 유지합니다. 수정된 장면만 추론하고 새 Job으로 WAV/SRT를 재구성합니다.</p><SceneEditor scene={revision} change={value => setRevision({ ...value, id: revision.id })} profile={result.voiceProfile} lockId/><div className="flex gap-2"><button className={primary} disabled={busy} onClick={() => void regenerate()}>수정본 생성</button><button className={button} onClick={() => setRevision(null)}>취소</button></div></div>}
                  </div>)}</div>}
                  {!revisionSupported && <p className={muted}>개별 장면 재생성에는 장면 ID와 완전한 정렬·원본 WAV가 있는 완료 작업이 필요합니다.</p>}
                </>}
              </>}
            </div>
          </section>
        </div>
      </div>
    </main>
  </LayoutWrapper>
}
