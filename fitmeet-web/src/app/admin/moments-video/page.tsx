'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Check, Copy, Download, Film, Loader2, Music, Pause, Play, Shuffle, Trash2, Type, VolumeX } from 'lucide-react'
import { Navbar } from '@/components/navbar'
import api from '@/lib/api'
import { useAuthStore } from '@/store/auth'

interface Moment {
  id: number
  title: string
  image_url: string | null
  is_video: boolean
  start_at: string
}

interface Render {
  id: number
  format: '9x16' | '16x9'
  count: number
  status: 'queued' | 'rendering' | 'ready' | 'failed'
  progress: number
  duration: number | null
  size: number | null
  error: string | null
  preview_url: string | null
  download_url: string | null
  music: string
  description: string
  created_at: string
}

interface Track {
  slug: string
  title: string
  artist: string
  preview_url: string
}

const FORMATS = [
  { value: '9x16', label: '9:16', hint: 'Shorts, Reels, TikTok' },
  { value: '16x9', label: '16:9', hint: 'YouTube, web' },
] as const

const card = { background: 'var(--surface)', borderColor: 'var(--border)' }

function fmtDate(iso: string) {
  const d = new Date(iso)
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}.`
}

function fmtSize(b: number | null) {
  if (!b) return ''
  return b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} kB`
}

export default function MomentsVideoPage() {
  const { token, user } = useAuthStore()
  const router = useRouter()
  const [mounted, setMounted] = useState(false)
  const [moments, setMoments] = useState<Moment[]>([])
  const [renders, setRenders] = useState<Render[]>([])
  const [selected, setSelected] = useState<number[]>([])
  const [year, setYear] = useState('all')
  const [format, setFormat] = useState<'9x16' | '16x9'>('9x16')
  const [shuffle, setShuffle] = useState(true)
  const [titles, setTitles] = useState(false)
  const [tracks, setTracks] = useState<Track[]>([])
  const [music, setMusic] = useState('good-days')
  const [playing, setPlaying] = useState<string | null>(null)
  const [copied, setCopied] = useState<number | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => setMounted(true), [])

  const loadRenders = useCallback(async () => {
    const { data } = await api.get('/admin/moment-videos')
    setRenders(data)
  }, [])

  useEffect(() => {
    if (!mounted) return
    if (!token) { router.replace('/login?redirect=/admin/moments-video'); return }
    if (user && !user.is_admin) { router.replace('/'); return }
    Promise.all([api.get('/admin/moments'), api.get('/admin/moment-videos'), api.get('/admin/moment-music')])
      .then(([m, r, t]) => { setMoments(m.data); setRenders(r.data); setTracks(t.data) })
      .finally(() => setLoading(false))
  }, [mounted, token, user, router])

  // dok se nešto renderira, osvježavaj popis
  const busy = renders.some(r => r.status === 'queued' || r.status === 'rendering')
  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => { loadRenders().catch(() => {}) }, 4000)
    return () => clearInterval(t)
  }, [busy, loadRenders])

  // preslušavanje: isti gumb pokreće i zaustavlja, nova pjesma zaustavi prethodnu
  const preview = (t: Track) => {
    const a = audioRef.current ?? (audioRef.current = new Audio())
    if (playing === t.slug) { a.pause(); setPlaying(null); return }
    a.src = t.preview_url
    a.currentTime = 0
    a.onended = () => setPlaying(null)
    a.play().then(() => setPlaying(t.slug)).catch(() => setPlaying(null))
  }
  useEffect(() => () => { audioRef.current?.pause() }, [])

  const copyDescription = async (r: Render) => {
    await navigator.clipboard.writeText(r.description).catch(() => {})
    setCopied(r.id)
    setTimeout(() => setCopied(c => (c === r.id ? null : c)), 2000)
  }

  const toggle = (id: number) =>
    setSelected(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]))

  // procjena: prosječno ~3,2 slike po sceni, scena ~3,55 s, video do 12 s, + završna kartica
  const estimate = useMemo(() => {
    const vids = moments.filter(m => selected.includes(m.id) && m.is_video).length
    const imgs = selected.length - vids
    return Math.round(imgs * 1.11 + vids * 9 + 4)
  }, [selected, moments])

  // Godine eventa (najnovija prva) i momenti odabrane godine
  const years = useMemo(() => [...new Set(moments.map(m => m.start_at?.slice(0, 4)).filter(Boolean))].sort().reverse() as string[], [moments])
  const visible = useMemo(() => year === 'all' ? moments : moments.filter(m => m.start_at?.startsWith(year)), [moments, year])
  const pickYear = (y: string) => {
    setYear(y)
    // odabir ostaje samo unutar vidljive godine
    const ids = new Set((y === 'all' ? moments : moments.filter(m => m.start_at?.startsWith(y))).map(m => m.id))
    setSelected(s => s.filter(id => ids.has(id)))
  }

  async function create() {
    setCreating(true)
    setError('')
    try {
      await api.post('/admin/moment-videos', { event_ids: selected, format, shuffle, titles, music })
      await loadRenders()
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (e: unknown) {
      const msg = (e as { response?: { data?: { message?: string } } })?.response?.data?.message
      setError(msg ?? 'Could not start the video.')
    } finally {
      setCreating(false)
    }
  }

  async function remove(id: number) {
    if (!confirm('Delete this video?')) return
    await api.delete(`/admin/moment-videos/${id}`).catch(() => {})
    loadRenders()
  }

  if (!mounted || loading) {
    return (
      <>
        <Navbar />
        <main className="min-h-screen flex items-center justify-center">
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Loading…</p>
        </main>
      </>
    )
  }

  return (
    <>
      <Navbar />
      <main className="min-h-screen px-4 py-8">
        <div style={{ maxWidth: 1100, margin: '0 auto' }}>

          <div className="flex items-center justify-between gap-4 mb-8 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center"
                style={{ background: 'rgba(57,255,20,0.12)', border: '1px solid rgba(57,255,20,0.3)' }}>
                <Film size={20} style={{ color: 'var(--primary)' }} />
              </div>
              <div>
                <h1 className="text-xl font-bold">Moments video</h1>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>MP4 with music and the FitMeet logo in the corner, for YouTube, Reels or sharing</p>
              </div>
            </div>
            <Link href="/admin" className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold hover:opacity-80"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
              <ArrowLeft size={15} /> Admin
            </Link>
          </div>

          {/* Gotovi i aktivni videi */}
          {renders.length > 0 && (
            <div className="mb-10">
              <h2 className="text-sm font-semibold mb-3" style={{ color: 'var(--text-muted)' }}>VIDEOS</h2>
              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
                {renders.map(r => (
                  <div key={r.id} className="rounded-2xl border p-4" style={card}>
                    {r.status === 'ready' && r.preview_url ? (
                      <video src={r.preview_url} controls preload="metadata" playsInline
                        className="w-full rounded-xl mb-3"
                        style={{ background: '#000', aspectRatio: r.format === '9x16' ? '9 / 16' : '16 / 9', maxHeight: 420, objectFit: 'contain' }} />
                    ) : (
                      <div className="w-full rounded-xl mb-3 flex flex-col items-center justify-center gap-3"
                        style={{ background: '#000', aspectRatio: '16 / 9' }}>
                        {r.status === 'failed' ? (
                          <p className="text-sm text-red-400 px-4 text-center">Failed</p>
                        ) : (
                          <>
                            <Loader2 size={26} className="animate-spin" style={{ color: 'var(--primary)' }} />
                            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                              {r.status === 'queued' ? 'Waiting to start (up to 1 min)…' : `Rendering… ${r.progress}%`}
                            </p>
                            <div className="w-3/4 h-1 rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.12)' }}>
                              <div className="h-full rounded-full" style={{ width: `${r.progress}%`, background: 'var(--primary)', transition: 'width .6s' }} />
                            </div>
                          </>
                        )}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        <span className="font-semibold" style={{ color: 'var(--text)' }}>{r.format === '9x16' ? '9:16' : '16:9'}</span>
                        {' · '}{r.count} moments
                        {r.duration ? ` · ${Math.round(r.duration)} s` : ''}
                        {r.size ? ` · ${fmtSize(r.size)}` : ''}
                        <br />{fmtDate(r.created_at)}
                      </div>
                      <div className="flex items-center gap-2">
                        {r.download_url && (
                          <a href={r.download_url} className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold hover:opacity-80"
                            style={{ background: 'var(--primary)', color: '#000' }}>
                            <Download size={14} /> MP4
                          </a>
                        )}
                        {r.status !== 'rendering' && (
                          <button onClick={() => remove(r.id)} className="p-2 rounded-xl hover:opacity-80" title="Delete"
                            style={{ background: 'var(--background)', border: '1px solid var(--border)' }}>
                            <Trash2 size={14} style={{ color: 'var(--text-muted)' }} />
                          </button>
                        )}
                      </div>
                    </div>
                    {r.error && <p className="text-xs text-red-400 mt-2 break-words">{r.error}</p>}
                    {r.status === 'ready' && r.description && (
                      <div className="mt-3">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-semibold" style={{ color: 'var(--text-muted)' }}>YouTube description</span>
                          <button onClick={() => copyDescription(r)} className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold hover:opacity-80"
                            style={{ background: 'var(--background)', border: '1px solid var(--border)', color: copied === r.id ? 'var(--primary)' : undefined }}>
                            {copied === r.id ? <><Check size={12} /> Copied</> : <><Copy size={12} /> Copy</>}
                          </button>
                        </div>
                        <textarea readOnly value={r.description} rows={6} onFocus={e => e.currentTarget.select()}
                          className="w-full rounded-xl p-2 text-xs resize-none"
                          style={{ background: 'var(--background)', border: '1px solid var(--border)', color: 'inherit', fontFamily: 'inherit' }} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Glazba: odabir s preslušavanjem */}
          <div className="rounded-2xl border p-5 mb-4" style={card}>
            <div className="flex items-center gap-2 mb-3 text-sm font-semibold"><Music size={15} style={{ color: 'var(--primary)' }} /> Music</div>
            <div className="flex flex-wrap gap-2">
              {tracks.map(t => {
                const on = music === t.slug
                return (
                  <div key={t.slug} className="flex items-center rounded-xl overflow-hidden"
                    style={on ? { border: '1px solid var(--primary)', background: 'rgba(57,255,20,0.12)' } : { border: '1px solid var(--border)', background: 'var(--background)' }}>
                    <button onClick={() => preview(t)} className="p-2.5 hover:opacity-80" title={playing === t.slug ? 'Stop' : 'Listen'}
                      style={{ color: playing === t.slug ? 'var(--primary)' : 'var(--text-muted)' }}>
                      {playing === t.slug ? <Pause size={14} /> : <Play size={14} />}
                    </button>
                    <button onClick={() => setMusic(t.slug)} className="pr-3 py-2 text-left text-xs">
                      <span className="font-semibold" style={{ color: on ? 'var(--primary)' : 'var(--text)' }}>{t.title}</span>
                      <span className="block" style={{ color: 'var(--text-muted)' }}>{t.artist}</span>
                    </button>
                  </div>
                )
              })}
              <button onClick={() => setMusic('none')} className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold"
                style={music === 'none' ? { border: '1px solid var(--primary)', background: 'rgba(57,255,20,0.12)', color: 'var(--primary)' } : { border: '1px solid var(--border)', background: 'var(--background)' }}>
                <VolumeX size={14} /> No music
              </button>
            </div>
            <p className="text-xs mt-3" style={{ color: 'var(--text-muted)' }}>
              Free To Use music: paste the YouTube description (shown under each video, with the music credit) before publishing, so YouTube does not block the Short.
            </p>
          </div>

          {/* Postavke */}
          <div className="rounded-2xl border p-5 mb-6 flex flex-wrap items-center gap-4 sticky top-16 z-20" style={card}>
            <div className="flex gap-2">
              {FORMATS.map(f => (
                <button key={f.value} onClick={() => setFormat(f.value)}
                  className="px-4 py-2 rounded-xl text-sm font-semibold text-left"
                  style={format === f.value
                    ? { background: 'rgba(57,255,20,0.15)', border: '1px solid var(--primary)', color: 'var(--primary)' }
                    : { background: 'var(--background)', border: '1px solid var(--border)' }}>
                  {f.label} <span className="text-xs font-normal" style={{ color: 'var(--text-muted)' }}>{f.hint}</span>
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={shuffle} onChange={e => setShuffle(e.target.checked)} />
              <Shuffle size={14} /> Shuffle
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer" title="Event title and date at the bottom of each slide">
              <input type="checkbox" checked={titles} onChange={e => setTitles(e.target.checked)} />
              <Type size={14} /> Titles
            </label>
            <div className="flex gap-2 flex-wrap">
              <select value={year} onChange={e => pickYear(e.target.value)} className="px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer"
                style={{ background: 'var(--background)', border: '1px solid var(--border)', color: 'inherit' }}>
                <option value="all">All years ({moments.length})</option>
                {years.map(y => <option key={y} value={y}>{y} ({moments.filter(m => m.start_at?.startsWith(y)).length})</option>)}
              </select>
              <button onClick={() => setSelected(visible.map(m => m.id))} className="px-3 py-2 rounded-xl text-xs font-semibold"
                style={{ background: 'var(--background)', border: '1px solid var(--border)' }}>Select all ({visible.length})</button>
              <button onClick={() => setSelected(visible.slice(0, 40).map(m => m.id))} className="px-3 py-2 rounded-xl text-xs font-semibold"
                style={{ background: 'var(--background)', border: '1px solid var(--border)' }}>Latest 40</button>
              <button onClick={() => setSelected([])} className="px-3 py-2 rounded-xl text-xs font-semibold"
                style={{ background: 'var(--background)', border: '1px solid var(--border)' }}>Clear</button>
            </div>
            <div className="ml-auto flex items-center gap-4">
              <p className="text-sm">
                <strong style={{ color: 'var(--primary)' }}>{selected.length}</strong> selected
                {selected.length > 1 && <span style={{ color: 'var(--text-muted)' }}> · ~{estimate} s</span>}
              </p>
              <button onClick={create} disabled={creating || selected.length < 2}
                className="flex items-center gap-2 px-5 py-3 rounded-xl font-semibold text-sm hover:opacity-80 disabled:opacity-40"
                style={{ background: 'var(--primary)', color: '#000' }}>
                {creating ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
                Make video
              </button>
            </div>
            {error && <p className="text-sm text-red-400 w-full">{error}</p>}
            {!shuffle && selected.length > 0 && (
              <p className="text-xs w-full" style={{ color: 'var(--text-muted)' }}>Order follows the numbers (the order you clicked).</p>
            )}
          </div>

          {/* Odabir Momentsa */}
          <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))' }}>
            {visible.map(m => {
              const n = selected.indexOf(m.id)
              const on = n > -1
              return (
                <button key={m.id} onClick={() => toggle(m.id)} title={m.title}
                  className="relative rounded-xl overflow-hidden text-left"
                  style={{ aspectRatio: '3 / 4', background: '#111', outline: on ? '3px solid var(--primary)' : '1px solid var(--border)', outlineOffset: on ? -3 : -1 }}>
                  {m.image_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.image_url} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover"
                      style={{ opacity: on ? 1 : 0.75 }} />
                  )}
                  <span className="absolute inset-x-0 bottom-0 p-2 text-[11px] leading-tight text-white font-semibold"
                    style={{ background: 'linear-gradient(transparent, rgba(0,0,0,.85))' }}>
                    {m.title}
                    <span className="block font-normal opacity-60">{fmtDate(m.start_at)}</span>
                  </span>
                  {m.is_video && (
                    <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded-md text-[10px] font-bold" style={{ background: 'rgba(0,0,0,.6)', color: '#fff' }}>VIDEO</span>
                  )}
                  <span className="absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold"
                    style={on ? { background: 'var(--primary)', color: '#000' } : { background: 'rgba(0,0,0,.45)', border: '1.5px solid rgba(255,255,255,.7)' }}>
                    {on ? (shuffle ? <Check size={13} strokeWidth={3} /> : n + 1) : ''}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      </main>
    </>
  )
}
