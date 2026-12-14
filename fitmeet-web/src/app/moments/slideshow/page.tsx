'use client'

import { useEffect, useState, useCallback, useRef } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { Share2, ArrowLeft, Volume2, VolumeX } from 'lucide-react'
import api from '@/lib/api'

interface Moment {
  id: number
  title: string
  image_url: string
  cover?: { x: number; y: number } | null
  category: string | null
  start_at: string
  video_url?: string | null
  video_duration?: number | null
}

const CAT_EMOJI: Record<string, string> = {
  running:'🏃', cycling:'🚴', hiking:'🥾', swimming:'🏊', football:'⚽',
  basketball:'🏀', tennis:'🎾', volleyball:'🏐', yoga:'🧘', fitness:'💪',
  martial_arts:'🥊', climbing:'🧗', skiing:'⛷️', skating:'⛸️', surfing:'🏄',
  golf:'⛳', social:'🎉', other:'📅',
}

// Prijelazi u stilu kratkih videa: svaki put nasumično jedan (nikad isti dvaput zaredom).
const TRANSITIONS = [
  'fade', 'punch', 'pop', 'push-l', 'push-r', 'push-u', 'push-d', 'whip-l', 'whip-r',
  'spin', 'flash', 'circle', 'diag', 'split', 'flip', 'cube', 'glitch', 'shake',
] as const
type Transition = typeof TRANSITIONS[number]
const MOTIONS = ['kb-in', 'kb-out', 'kb-l', 'kb-r', 'kb-u', 'kb-d', 'kb-tilt'] as const

const TRANS_MS = 750   // trajanje prijelaza između scena

// Scene kao u CapCut montaži: puna slika, kolaž, mozaik, trake, podijeljeni ekran, kartica koja raste, šahovnica, traka koja se vrti
const SCENES = {
  full:    { n: 1,  ms: 3200, w: 6 },
  collage: { n: 7,  ms: 4400, w: 1 },
  mosaic:  { n: 12, ms: 3600, w: 1 },
  strips:  { n: 3,  ms: 3400, w: 2 },
  splitV:  { n: 2,  ms: 3200, w: 1 },
  splitH:  { n: 2,  ms: 3200, w: 1 },
  card:    { n: 1,  ms: 3800, w: 1 },
  checker: { n: 6,  ms: 3800, w: 1 },
  reel:    { n: 6,  ms: 5200, w: 1 },
} as const
type SceneType = keyof typeof SCENES
const HOLD_MS = 3600   // osnovno trajanje (Ken Burns)

interface Layer { key: number; idx: number; idxs: number[]; scene: SceneType; trans: Transition; motion: string; seed: number[]; ms: number }
const VIDEO_MAX_MS = 12000  // video u slideshowu traje najviše 12 s

function pickScene(not?: SceneType): SceneType {
  const all = (Object.keys(SCENES) as SceneType[]).filter(t => t !== not)
  const total = all.reduce((a, t) => a + SCENES[t].w, 0)
  let r = Math.random() * total
  for (const t of all) { r -= SCENES[t].w; if (r <= 0) return t }
  return 'full'
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}
function pick<T>(arr: readonly T[], not?: T): T {
  let v = arr[Math.floor(Math.random() * arr.length)]
  if (v === not && arr.length > 1) v = arr[(arr.indexOf(v) + 1) % arr.length]
  return v
}

const CSS = `
.ss-layer{position:absolute;inset:0;overflow:hidden;will-change:transform,opacity,clip-path,filter;backface-visibility:hidden}
.ss-stage{position:absolute;inset:0;perspective:1400px;overflow:hidden;background:#000}
.ss-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;animation-duration:${HOLD_MS + TRANS_MS * 2}ms;animation-timing-function:linear;animation-fill-mode:both}
.kb-in{animation-name:kbIn}.kb-out{animation-name:kbOut}.kb-l{animation-name:kbL}.kb-r{animation-name:kbR}.kb-u{animation-name:kbU}.kb-d{animation-name:kbD}.kb-tilt{animation-name:kbTilt}
@keyframes kbIn{from{transform:scale(1.02)}to{transform:scale(1.2)}}
@keyframes kbOut{from{transform:scale(1.22)}to{transform:scale(1.03)}}
@keyframes kbL{from{transform:scale(1.14) translateX(4%)}to{transform:scale(1.14) translateX(-4%)}}
@keyframes kbR{from{transform:scale(1.14) translateX(-4%)}to{transform:scale(1.14) translateX(4%)}}
@keyframes kbU{from{transform:scale(1.14) translateY(4%)}to{transform:scale(1.14) translateY(-4%)}}
@keyframes kbD{from{transform:scale(1.14) translateY(-4%)}to{transform:scale(1.14) translateY(4%)}}
@keyframes kbTilt{from{transform:scale(1.18) rotate(-2.5deg)}to{transform:scale(1.08) rotate(1.5deg)}}

.ss-in,.ss-out{animation-duration:${TRANS_MS}ms;animation-fill-mode:both;animation-timing-function:cubic-bezier(.2,.75,.15,1)}
.ss-out{z-index:1}.ss-in{z-index:2}

.in-fade{animation-name:inFade}.out-fade{animation-name:outFade}
@keyframes inFade{from{opacity:0}to{opacity:1}}
@keyframes outFade{from{opacity:1}to{opacity:0}}

.in-punch{animation-name:inPunch}.out-punch{animation-name:outPunch}
@keyframes inPunch{0%{opacity:0;transform:scale(1.7);filter:blur(14px)}60%{opacity:1;filter:blur(0)}80%{transform:scale(.97)}100%{transform:scale(1)}}
@keyframes outPunch{to{opacity:0;transform:scale(1.35);filter:blur(10px)}}

.in-pop{animation-name:inPop}.out-pop{animation-name:outPop}
@keyframes inPop{0%{opacity:0;transform:scale(.55);border-radius:40px}70%{opacity:1;transform:scale(1.04)}100%{transform:scale(1);border-radius:0}}
@keyframes outPop{to{transform:scale(.85);opacity:.0;filter:brightness(.4)}}

.in-push-l{animation-name:inPushL}.out-push-l{animation-name:outPushL}
@keyframes inPushL{from{transform:translateX(100%)}to{transform:none}}
@keyframes outPushL{to{transform:translateX(-35%);filter:brightness(.35)}}
.in-push-r{animation-name:inPushR}.out-push-r{animation-name:outPushR}
@keyframes inPushR{from{transform:translateX(-100%)}to{transform:none}}
@keyframes outPushR{to{transform:translateX(35%);filter:brightness(.35)}}
.in-push-u{animation-name:inPushU}.out-push-u{animation-name:outPushU}
@keyframes inPushU{from{transform:translateY(100%)}to{transform:none}}
@keyframes outPushU{to{transform:translateY(-35%);filter:brightness(.35)}}
.in-push-d{animation-name:inPushD}.out-push-d{animation-name:outPushD}
@keyframes inPushD{from{transform:translateY(-100%)}to{transform:none}}
@keyframes outPushD{to{transform:translateY(35%);filter:brightness(.35)}}

.in-whip-l{animation-name:inWhipL;animation-timing-function:cubic-bezier(.7,0,.2,1)}.out-whip-l{animation-name:outWhipL;animation-timing-function:cubic-bezier(.7,0,.2,1)}
@keyframes inWhipL{0%{transform:translateX(110%) skewX(-12deg);filter:blur(22px)}70%{filter:blur(4px)}100%{transform:none;filter:blur(0)}}
@keyframes outWhipL{to{transform:translateX(-110%) skewX(12deg);filter:blur(22px)}}
.in-whip-r{animation-name:inWhipR;animation-timing-function:cubic-bezier(.7,0,.2,1)}.out-whip-r{animation-name:outWhipR;animation-timing-function:cubic-bezier(.7,0,.2,1)}
@keyframes inWhipR{0%{transform:translateX(-110%) skewX(12deg);filter:blur(22px)}70%{filter:blur(4px)}100%{transform:none;filter:blur(0)}}
@keyframes outWhipR{to{transform:translateX(110%) skewX(-12deg);filter:blur(22px)}}

.in-spin{animation-name:inSpin}.out-spin{animation-name:outSpin}
@keyframes inSpin{0%{opacity:0;transform:rotate(-200deg) scale(.2)}70%{opacity:1}100%{transform:none}}
@keyframes outSpin{to{opacity:0;transform:rotate(160deg) scale(1.6);filter:blur(8px)}}

.in-flash{animation-name:inFlash}.out-flash{animation-name:outFlash}
@keyframes inFlash{0%{opacity:0;filter:brightness(4)}45%{opacity:1;filter:brightness(3.2)}100%{filter:brightness(1)}}
@keyframes outFlash{0%{filter:brightness(1)}45%{filter:brightness(4);opacity:1}100%{opacity:0}}

.in-circle{animation-name:inCircle}.out-circle{animation-name:outFade}
@keyframes inCircle{from{clip-path:circle(0% at 50% 50%)}to{clip-path:circle(75% at 50% 50%)}}

.in-diag{animation-name:inDiag}.out-diag{animation-name:outDiag}
@keyframes inDiag{from{clip-path:polygon(0 0,0 0,0 0,0 0)}to{clip-path:polygon(0 0,200% 0,0 200%,0 0)}}
@keyframes outDiag{to{filter:brightness(.4);transform:scale(1.08)}}

.in-split{animation-name:inSplit}.out-split{animation-name:outDiag}
@keyframes inSplit{from{clip-path:inset(0 50% 0 50%)}to{clip-path:inset(0 0 0 0)}}

.in-flip{animation-name:inFlip;transform-origin:50% 50%}.out-flip{animation-name:outFlip;transform-origin:50% 50%}
@keyframes inFlip{0%{transform:rotateY(-90deg);opacity:0}49%{opacity:0}50%{transform:rotateY(-90deg);opacity:1}100%{transform:rotateY(0)}}
@keyframes outFlip{0%{transform:rotateY(0)}50%{transform:rotateY(90deg);opacity:1}51%,100%{opacity:0;transform:rotateY(90deg)}}

.in-cube{animation-name:inCube;transform-origin:0% 50%}.out-cube{animation-name:outCube;transform-origin:100% 50%}
@keyframes inCube{from{transform:translateX(100%) rotateY(70deg)}to{transform:none}}
@keyframes outCube{to{transform:translateX(-100%) rotateY(-70deg);filter:brightness(.4)}}

.in-glitch{animation-name:inGlitch;animation-timing-function:steps(1,end)}.out-glitch{animation-name:outFade;animation-duration:${TRANS_MS / 2}ms}
@keyframes inGlitch{0%{opacity:0}10%{opacity:1;transform:translate(-6%,1%) skewX(8deg);filter:hue-rotate(90deg) saturate(3);clip-path:inset(10% 0 55% 0)}20%{transform:translate(5%,-2%);clip-path:inset(60% 0 8% 0);filter:hue-rotate(-90deg) saturate(3)}30%{transform:translate(-3%,0) skewX(-6deg);clip-path:inset(30% 0 30% 0);filter:invert(1)}40%{transform:translate(2%,1%);clip-path:inset(0 0 70% 0);filter:none}55%{transform:translate(-1%,0);clip-path:inset(0)}70%{transform:translate(1.5%,0);filter:contrast(1.6)}85%,100%{transform:none;filter:none;clip-path:inset(0)}}

.in-shake{animation-name:inShake}.out-shake{animation-name:outFade;animation-duration:${TRANS_MS / 3}ms}
@keyframes inShake{0%{transform:scale(1.25) translate(0,0);filter:blur(6px)}15%{transform:scale(1.2) translate(-3%,2%)}30%{transform:scale(1.15) translate(3%,-2%);filter:blur(0)}45%{transform:scale(1.1) translate(-2%,-1%)}60%{transform:scale(1.06) translate(2%,1%)}75%{transform:scale(1.03) translate(-1%,0)}100%{transform:none}}

.sc{position:absolute;inset:0;overflow:hidden}
.sc .it{position:relative}
.sc img{display:block;width:100%;height:100%;object-fit:cover}
.sc-collage{background:#efe9dc}
.sc-collage .it{position:absolute;width:46%;aspect-ratio:3/4;padding:6px;background:#fff;box-shadow:0 18px 40px -12px rgba(0,0,0,.55);animation:dropIn 650ms cubic-bezier(.2,.9,.25,1.15) both}
@keyframes dropIn{from{opacity:0;transform:var(--r) scale(1.9)}to{opacity:1;transform:var(--r) scale(1)}}
.sc-mosaic{display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(4,1fr);gap:3px;background:#000}
.sc-mosaic .it{overflow:hidden;animation:popIn 420ms cubic-bezier(.2,.9,.3,1.2) both}
@keyframes popIn{from{opacity:0;transform:scale(.3)}to{opacity:1;transform:none}}
.sc-strips{display:grid;grid-template-rows:repeat(3,1fr);gap:4px;background:#000}
.sc-strips .it{overflow:hidden;animation:stripL 600ms cubic-bezier(.2,.8,.2,1) both}
.sc-strips .it:nth-child(2){animation-name:stripR}
@keyframes stripL{from{transform:translateX(-105%)}to{transform:none}}
@keyframes stripR{from{transform:translateX(105%)}to{transform:none}}
.sc-splitV{display:grid;grid-template-columns:1fr 1fr;gap:4px;background:#000}
.sc-splitH{display:grid;grid-template-rows:1fr 1fr;gap:4px;background:#000}
.sc-splitV .it,.sc-splitH .it{overflow:hidden;animation:stripU 650ms cubic-bezier(.2,.8,.2,1) both}
.sc-splitV .it:nth-child(2),.sc-splitH .it:nth-child(2){animation-name:stripD;animation-delay:180ms}
.sc-splitH .it{animation-name:stripL}.sc-splitH .it:nth-child(2){animation-name:stripR}
@keyframes stripU{from{transform:translateY(-105%)}to{transform:none}}
@keyframes stripD{from{transform:translateY(105%)}to{transform:none}}
.sc-card{background:#000}
.sc-card .bg{position:absolute;inset:-8%;width:116%;height:116%;object-fit:cover;filter:blur(28px) brightness(.45)}
.sc-card .it{position:absolute;inset:0;overflow:hidden;animation:cardGrow var(--d) cubic-bezier(.6,0,.2,1) both;box-shadow:0 30px 60px rgba(0,0,0,.6)}
@keyframes cardGrow{0%{transform:scale(.38) rotate(-4deg);border-radius:22px}30%{transform:scale(.46) rotate(2deg);border-radius:22px}75%,100%{transform:none;border-radius:0}}
.sc-checker{display:grid;grid-template-columns:repeat(2,1fr);grid-template-rows:repeat(3,1fr);gap:6px;padding:6px;background:#000}
.sc-checker .it{overflow:hidden;border-radius:6px;animation:popIn 380ms cubic-bezier(.2,.9,.3,1.25) both}
.sc-reel{background:#000}
.sc-reel .track{position:absolute;left:6%;right:6%;top:0;display:flex;flex-direction:column;gap:10px;animation:reelUp var(--d) linear both}
.sc-reel .it{height:34vh;overflow:hidden;border-radius:8px;flex:none}
@keyframes reelUp{from{transform:translateY(0)}to{transform:translateY(calc(-100% + 100vh))}}
@media (prefers-reduced-motion: reduce){.ss-img{animation:none!important}.ss-in,.ss-out{animation-name:inFade!important}.ss-out{animation-name:outFade!important}}
`

export default function SlideshowPage() {
  const [moments, setMoments] = useState<Moment[]>([])
  const [loading, setLoading] = useState(true)
  const [layers, setLayers] = useState<Layer[]>([])
  const [muted, setMuted] = useState(false)
  const [started, setStarted] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const keyRef = useRef(0)
  const orderRef = useRef<number[]>([])   // nasumičan redoslijed indeksa, novi krug = novo miješanje
  const posRef = useRef(0)

  const load = useCallback(async () => {
    try {
      let all: Moment[] = []
      let p = 1
      let hasMore = true
      while (hasMore && p <= 20) {
        const r = await api.get(`/moments?page=${p}`)
        const data = r.data.data ?? []
        all = [...all, ...data]
        hasMore = !!r.data.has_more && data.length > 0
        p++
      }
      const seen = new Set<string>()
      all = all.filter(m => {
        if (seen.has(m.image_url)) return false
        seen.add(m.image_url)
        return true
      })
      setMoments(shuffle(all))
    } catch {}
    finally { setLoading(false) }
  }, [])

  useEffect(() => { load() }, [load])

  // sljedeći indeks: prolazi kroz sve slike nasumično, pa ponovno promiješa (bez iste slike na spoju)
  const nextIdx = useCallback(() => {
    const n = moments.length
    if (posRef.current >= orderRef.current.length) {
      const last = orderRef.current[orderRef.current.length - 1]
      let o = shuffle([...Array(n).keys()])
      if (n > 1 && o[0] === last) o = [...o.slice(1), o[0]]
      orderRef.current = o
      posRef.current = 0
    }
    return orderRef.current[posRef.current++]
  }, [moments.length])

  const advance = useCallback(() => {
    setLayers(prev => {
      const top = prev[prev.length - 1]
      let scene: SceneType = moments.length < 2 ? 'full' : pickScene(top?.scene)
      const first = nextIdx()
      const vid = moments[first]?.video_url ? moments[first] : null
      if (vid) scene = 'full'   // video uvijek preko cijelog ekrana
      const idxs = [first, ...Array.from({ length: SCENES[scene].n - 1 }, () => nextIdx())]
      const ms = vid ? Math.min(VIDEO_MAX_MS, Math.max(3000, (vid.video_duration ?? 8) * 1000)) : SCENES[scene].ms
      const layer: Layer = {
        key: ++keyRef.current,
        idx: idxs[0],
        idxs,
        scene,
        trans: pick(TRANSITIONS, top?.trans),
        motion: pick(MOTIONS, top?.motion),
        seed: idxs.map(() => Math.random()),
        ms,
      }
      return top ? [top, layer] : [layer]
    })
  }, [nextIdx, moments.length])

  const startPlayback = () => {
    setStarted(true)
    if (!audioRef.current) {
      audioRef.current = new Audio('/background-slideshow.mp3?v=20261214')
      audioRef.current.loop = true
    }
    audioRef.current.currentTime = 0
    audioRef.current.play().catch(() => {})
    orderRef.current = []
    posRef.current = 0
    advance()
  }

  const toggleMute = () => {
    if (audioRef.current) audioRef.current.muted = !muted
    setMuted(!muted)
  }

  const topLayer = layers[layers.length - 1]
  useEffect(() => {
    if (!started || moments.length === 0 || !topLayer) return
    const t = setTimeout(advance, topLayer.ms + TRANS_MS)
    return () => clearTimeout(t)
  }, [started, moments.length, advance, topLayer])

  // nakon prijelaza makni staru sliku
  useEffect(() => {
    if (layers.length < 2) return
    const t = setTimeout(() => setLayers(l => l.slice(-1)), TRANS_MS + 60)
    return () => clearTimeout(t)
  }, [layers])

  // unaprijed učitaj sljedeću sliku
  useEffect(() => {
    const o = orderRef.current, p = posRef.current
    const m = moments[o[p] ?? -1]
    if (m) { const i = new window.Image(); i.src = m.image_url }
  }, [layers, moments])

  // ?auto = pokreni odmah (dijeljeni link / ekran na eventu); bez klika preglednik ne pušta zvuk
  useEffect(() => {
    if (loading || started || moments.length === 0) return
    if (new URLSearchParams(window.location.search).has('auto')) startPlayback()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, moments.length])

  useEffect(() => () => { audioRef.current?.pause() }, [])

  function handleShare() {
    const url = 'https://fitmeet.fit/moments/slideshow'
    if (navigator.share) {
      navigator.share({ title: 'FitMeet — Video Moments from Events!', text: 'Real people, real events — watch the highlights! 📸🎶', url })
    } else {
      navigator.clipboard.writeText(url)
        .then(() => alert('Link copied!'))
        .catch(() => {})
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: '#000' }}>
        <div className="w-8 h-8 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: '#39ff14', borderTopColor: 'transparent' }} />
      </div>
    )
  }

  if (moments.length === 0) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4" style={{ background: '#000', color: '#fff' }}>
        <p className="text-sm opacity-60">No moments yet.</p>
        <Link href="/moments" className="text-sm underline" style={{ color: '#39ff14' }}>Back to Moments</Link>
      </div>
    )
  }

  if (!started) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-6" style={{ background: '#000', color: '#fff' }}>
        <div className="grid grid-cols-3 gap-1 w-64 h-64 rounded-2xl overflow-hidden opacity-40">
          {moments.slice(0, 9).map((m, i) => (
            <div key={i} className="relative aspect-square">
              <Image src={m.image_url} alt="" fill sizes="85px" className="object-cover" />
            </div>
          ))}
        </div>
        <div className="text-center">
          <h1 className="text-xl font-black">FitMeet Moments</h1>
          <p className="text-sm opacity-50 mt-1">Real events, real people</p>
        </div>
        <button
          onClick={startPlayback}
          className="w-16 h-16 rounded-full flex items-center justify-center transition-transform hover:scale-110"
          style={{ background: '#39ff14' }}
        >
          <svg viewBox="0 0 24 24" fill="#000" width="28" height="28"><polygon points="6,3 20,12 6,21" /></svg>
        </button>
        <p className="text-xs opacity-30">Tap to play with music</p>
      </div>
    )
  }

  const top = layers[layers.length - 1]
  const current = top ? moments[top.idx] : moments[0]
  const changing = layers.length > 1

  return (
    <div className="absolute inset-0" style={{ background: '#000' }}>
      <style>{CSS}</style>

      <div className="ss-stage">
        {layers.map((l, i) => {
          const m = moments[l.idx]
          if (!m) return null
          const isNew = i === layers.length - 1
          const cls = layers.length === 1 ? '' : isNew ? `ss-in in-${l.trans}` : `ss-out out-${layers[layers.length - 1].trans}`
          return (
            <div key={l.key} className={`ss-layer ${cls}`}>
              <Scene layer={l} moments={moments} />
            </div>
          )
        })}
        <div className="absolute inset-0 z-[3] pointer-events-none" style={{ background: 'linear-gradient(transparent 40%, rgba(0,0,0,0.8))' }} />
      </div>

      {/* Top bar */}
      <div className="absolute top-0 left-0 right-0 z-10 flex items-center justify-between p-4">
        <Link href="/moments" className="p-2.5 rounded-full" style={{ background: 'rgba(0,0,0,0.5)' }}>
          <ArrowLeft size={20} className="text-white" />
        </Link>
        <div className="flex gap-2">
          <button onClick={toggleMute} className="p-2.5 rounded-full" style={{ background: 'rgba(0,0,0,0.5)' }}>
            {muted ? <VolumeX size={20} className="text-white" /> : <Volume2 size={20} className="text-white" />}
          </button>
          <button
            onClick={handleShare}
            className="flex items-center gap-1.5 px-3 py-2 rounded-full text-sm font-semibold"
            style={{ background: 'rgba(57,255,20,0.2)', border: '1px solid rgba(57,255,20,0.4)', color: '#39ff14' }}
          >
            <Share2 size={15} /> Share
          </button>
        </div>
      </div>

      {/* Bottom info */}
      {current && (
        <div
          key={top?.key}
          className="absolute bottom-0 left-0 right-0 p-6 z-10"
          style={{ animation: changing ? 'inFade 500ms ease both' : undefined }}
        >
          <div className="flex items-center gap-3 max-w-2xl mx-auto">
            <span className="text-3xl">{CAT_EMOJI[current.category ?? ''] ?? '📅'}</span>
            <div className="flex-1 min-w-0">
              <p className="text-base font-bold text-white truncate">{current.title}</p>
              <p className="text-sm text-white/50">
                {new Date(current.start_at).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}
              </p>
            </div>
          </div>
          <div className="mt-4 max-w-2xl mx-auto">
            <div className="h-0.5 rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.15)' }}>
              <div
                className="h-full rounded-full"
                style={{ background: '#39ff14', width: `${(posRef.current / Math.max(1, moments.length)) * 100}%`, transition: 'width 0.4s ease' }}
              />
            </div>
            <p className="text-center text-xs text-white/30 mt-2">{posRef.current} / {moments.length}</p>
          </div>
        </div>
      )}
    </div>
  )
}

function Pic({ m, motion, cls = 'ss-img' }: { m: Moment; motion?: string; cls?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={m.image_url}
      alt={m.title}
      className={`${cls} ${motion ?? ''}`}
      style={{ objectPosition: `${(m.cover?.x ?? 0.5) * 100}% ${(m.cover?.y ?? 0.5) * 100}%` }}
    />
  )
}

function Scene({ layer, moments }: { layer: Layer; moments: Moment[] }) {
  const ms = layer.idxs.map(i => moments[i]).filter(Boolean)
  const kb = (i: number) => MOTIONS[(i + Math.floor(layer.seed[0] * 10)) % MOTIONS.length]
  const d = `${SCENES[layer.scene].ms + TRANS_MS * 2}ms`
  switch (layer.scene) {
    case 'collage':
      return (
        <div className="sc sc-collage">
          {ms.map((m, i) => {
            const r = layer.seed[i]
            const col = i % 2, row = Math.floor(i / 2)
            const left = col * 46 + (r - 0.5) * 16 + 4
            const top = row * 22 + ((r * 7) % 1 - 0.5) * 10 - 4
            const rot = (r - 0.5) * 16
            return (
              <div key={i} className="it" style={{ left: `${left}%`, top: `${top}%`, animationDelay: `${i * 420}ms`, ['--r' as string]: `rotate(${rot}deg)` }}>
                <Pic m={m} motion={kb(i)} />
              </div>
            )
          })}
        </div>
      )
    case 'mosaic':
      return (
        <div className="sc sc-mosaic">
          {ms.map((m, i) => (
            <div key={i} className="it" style={{ animationDelay: `${Math.round(layer.seed[i] * 1100)}ms` }}><Pic m={m} /></div>
          ))}
        </div>
      )
    case 'strips':
    case 'splitV':
    case 'splitH':
      return (
        <div className={`sc sc-${layer.scene}`}>
          {ms.map((m, i) => (
            <div key={i} className="it" style={{ animationDelay: `${i * 220}ms` }}><Pic m={m} motion={kb(i)} /></div>
          ))}
        </div>
      )
    case 'card':
      return (
        <div className="sc sc-card">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="bg" src={ms[0].image_url} alt="" />
          <div className="it" style={{ ['--d' as string]: d }}><Pic m={ms[0]} motion="kb-in" /></div>
        </div>
      )
    case 'checker': {
      const order = [0, 3, 4, 1, 2, 5]
      return (
        <div className="sc sc-checker">
          {ms.map((m, i) => (
            <div key={i} className="it" style={{ animationDelay: `${order.indexOf(i) * 380}ms` }}><Pic m={m} /></div>
          ))}
        </div>
      )
    }
    case 'reel':
      return (
        <div className="sc sc-reel">
          <div className="track" style={{ ['--d' as string]: d }}>
            {ms.map((m, i) => <div key={i} className="it"><Pic m={m} /></div>)}
          </div>
        </div>
      )
    default:
      if (ms[0].video_url) {
        return (
          <video className="ss-img" src={ms[0].video_url} poster={ms[0].image_url} autoPlay muted playsInline
            style={{ objectPosition: `${(ms[0].cover?.x ?? 0.5) * 100}% ${(ms[0].cover?.y ?? 0.5) * 100}%` }} />
        )
      }
      return <Pic m={ms[0]} motion={layer.motion} />
  }
}