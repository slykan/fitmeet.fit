import { Ionicons } from '@expo/vector-icons'
import { Audio, ResizeMode, Video } from 'expo-av'
import { router, useLocalSearchParams } from 'expo-router'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import {
  Animated, Dimensions, Easing, Image, Pressable, Share,
  StyleSheet, Text, View,
} from 'react-native'

import { api } from '@/src/lib/api'
import { type MomentCoverPosition } from '@/src/components/MomentCoverImage'
import { palette } from '@/src/theme'

interface Moment {
  id: number
  title: string
  image_url: string
  cover?: MomentCoverPosition | null
  category: string | null
  start_at: string
  video_url?: string | null
  video_duration?: number | null
}

const { width: W, height: H } = Dimensions.get('window')

const CAT_EMOJI: Record<string, string> = {
  running:'🏃', cycling:'🚴', hiking:'🥾', swimming:'🏊', football:'⚽',
  basketball:'🏀', tennis:'🎾', volleyball:'🏐', yoga:'🧘', fitness:'💪',
  martial_arts:'🥊', climbing:'🧗', skiing:'⛷️', skating:'⛸️', surfing:'🏄',
  golf:'⛳', social:'🎉', other:'📅',
}

// Scene kao u CapCut montaži (isto kao web /moments/slideshow)
const SCENES = {
  full:    { n: 1,  ms: 3200, w: 6 },
  collage: { n: 6,  ms: 4400, w: 1 },
  mosaic:  { n: 12, ms: 3600, w: 1 },
  strips:  { n: 3,  ms: 3400, w: 2 },
  splitV:  { n: 2,  ms: 3200, w: 1 },
  splitH:  { n: 2,  ms: 3200, w: 1 },
  card:    { n: 1,  ms: 3800, w: 1 },
  checker: { n: 6,  ms: 3800, w: 1 },
  reel:    { n: 6,  ms: 5200, w: 1 },
} as const
type SceneType = keyof typeof SCENES

const TRANSITIONS = [
  'fade', 'punch', 'pop', 'push-l', 'push-r', 'push-u', 'push-d', 'whip-l', 'whip-r',
  'spin', 'flash', 'circle', 'split', 'flip', 'cube', 'glitch', 'shake',
] as const
type Transition = typeof TRANSITIONS[number]
const MOTIONS = ['in', 'out', 'l', 'r', 'u', 'd', 'tilt'] as const
type Motion = typeof MOTIONS[number]

const TRANS_MS = 750
const VIDEO_MAX_MS = 12000

interface Layer { key: number; idxs: number[]; scene: SceneType; trans: Transition; motion: Motion; seed: number[]; ms: number }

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
function pickScene(not?: SceneType): SceneType {
  const all = (Object.keys(SCENES) as SceneType[]).filter(t => t !== not)
  const total = all.reduce((a, t) => a + SCENES[t].w, 0)
  let r = Math.random() * total
  for (const t of all) { r -= SCENES[t].w; if (r <= 0) return t }
  return 'full'
}

/** Vrijednost 0→1 koja kreće kad se komponenta prikaže. */
function useRun(duration: number, delay = 0, easing = Easing.out(Easing.cubic)) {
  const v = useRef(new Animated.Value(0)).current
  useEffect(() => {
    const a = Animated.timing(v, { toValue: 1, duration, delay, easing, useNativeDriver: true })
    a.start()
    return () => a.stop()
  // easing se namjerno ne prati: nova funkcija na svakom renderu bi ponovno pokrenula animaciju
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, duration, delay])
  return v
}

/** Slika s laganim Ken Burns pokretom. */
function KBImage({ uri, motion, ms, style }: { uri: string; motion: Motion; ms: number; style?: object }) {
  const t = useRun(ms + TRANS_MS * 2, 0, Easing.linear)
  const from = { in: [1.02, 0, 0, 0], out: [1.22, 0, 0, 0], l: [1.14, 0.04, 0, 0], r: [1.14, -0.04, 0, 0], u: [1.14, 0, 0.04, 0], d: [1.14, 0, -0.04, 0], tilt: [1.18, 0, 0, -2.5] }[motion]
  const to = { in: [1.2, 0, 0, 0], out: [1.03, 0, 0, 0], l: [1.14, -0.04, 0, 0], r: [1.14, 0.04, 0, 0], u: [1.14, 0, -0.04, 0], d: [1.14, 0, 0.04, 0], tilt: [1.08, 0, 0, 1.5] }[motion]
  return (
    <Animated.Image source={{ uri }} resizeMode="cover" style={[StyleSheet.absoluteFill, style, {
      transform: [
        { scale: t.interpolate({ inputRange: [0, 1], outputRange: [from[0], to[0]] }) },
        { translateX: t.interpolate({ inputRange: [0, 1], outputRange: [from[1] * W, to[1] * W] }) },
        { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [from[2] * H, to[2] * H] }) },
        { rotate: t.interpolate({ inputRange: [0, 1], outputRange: [`${from[3]}deg`, `${to[3]}deg`] }) },
      ],
    }]} />
  )
}

/** Element koji uleti (pop / slide) sa zadrškom. */
function Enter({ kind, delay, style, children }: { kind: 'pop' | 'drop' | 'l' | 'r' | 'u' | 'd'; delay: number; style?: object; children: React.ReactNode }) {
  const t = useRun(kind === 'drop' ? 650 : 550, delay, Easing.out(Easing.back(1.2)))
  const tr = kind === 'pop' ? [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }]
    : kind === 'drop' ? [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [1.9, 1] }) }]
    : kind === 'l' ? [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [-W, 0] }) }]
    : kind === 'r' ? [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [W, 0] }) }]
    : kind === 'u' ? [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [-H, 0] }) }]
    : [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [H, 0] }) }]
  const opacity = kind === 'pop' || kind === 'drop' ? t.interpolate({ inputRange: [0, 0.4, 1], outputRange: [0, 1, 1] }) : 1
  return <Animated.View style={[{ overflow: 'hidden' }, style, { opacity, transform: tr }]}>{children}</Animated.View>
}

const Scene = memo(function Scene({ layer, moments }: { layer: Layer; moments: Moment[] }) {
  const ms = layer.idxs.map(i => moments[i]).filter(Boolean)
  const kb = (i: number): Motion => MOTIONS[(i + Math.floor(layer.seed[0] * 10)) % MOTIONS.length]
  const run = useRun(layer.ms + TRANS_MS * 2, 0, Easing.linear)
  const img = (m: Moment, i: number, motion = true) => motion
    ? <KBImage uri={m.image_url} motion={kb(i)} ms={layer.ms} />
    : <Image source={{ uri: m.image_url }} style={StyleSheet.absoluteFill} resizeMode="cover" />

  switch (layer.scene) {
    case 'collage':
      return (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#efe9dc' }]}>
          {ms.map((m, i) => {
            const r = layer.seed[i]
            const col = i % 2, row = Math.floor(i / 2)
            const w = W * 0.5
            return (
              <Enter key={i} kind="drop" delay={i * 420} style={{
                position: 'absolute', width: w, height: w * 1.3, padding: 6, backgroundColor: '#fff',
                left: col * W * 0.46 + (r - 0.5) * W * 0.12 + W * 0.02,
                top: row * H * 0.28 + ((r * 7) % 1 - 0.5) * H * 0.08 + H * 0.04,
                shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 14, elevation: 8,
              }}>
                <View style={{ flex: 1, overflow: 'hidden', transform: [{ rotate: `${(r - 0.5) * 16}deg` }] }}>{img(m, i, false)}</View>
              </Enter>
            )
          })}
        </View>
      )
    case 'mosaic':
      return (
        <View style={[StyleSheet.absoluteFill, { flexDirection: 'row', flexWrap: 'wrap', gap: 3, backgroundColor: '#000' }]}>
          {ms.map((m, i) => (
            <Enter key={i} kind="pop" delay={Math.round(layer.seed[i] * 1100)} style={{ width: (W - 6) / 3, height: (H - 9) / 4 }}>{img(m, i, false)}</Enter>
          ))}
        </View>
      )
    case 'strips':
      return (
        <View style={[StyleSheet.absoluteFill, { gap: 4, backgroundColor: '#000' }]}>
          {ms.map((m, i) => (
            <Enter key={i} kind={i % 2 ? 'r' : 'l'} delay={i * 220} style={{ flex: 1 }}>{img(m, i)}</Enter>
          ))}
        </View>
      )
    case 'splitV':
    case 'splitH': {
      const v = layer.scene === 'splitV'
      return (
        <View style={[StyleSheet.absoluteFill, { flexDirection: v ? 'row' : 'column', gap: 4, backgroundColor: '#000' }]}>
          {ms.map((m, i) => (
            <Enter key={i} kind={v ? (i ? 'd' : 'u') : (i ? 'r' : 'l')} delay={i * 180} style={{ flex: 1 }}>{img(m, i)}</Enter>
          ))}
        </View>
      )
    }
    case 'card': {
      const s = run.interpolate({ inputRange: [0, 0.3, 0.75, 1], outputRange: [0.38, 0.46, 1, 1] })
      const rot = run.interpolate({ inputRange: [0, 0.3, 0.75, 1], outputRange: ['-4deg', '2deg', '0deg', '0deg'] })
      return (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }]}>
          <Image source={{ uri: ms[0].image_url }} blurRadius={25} style={[StyleSheet.absoluteFill, { opacity: 0.45 }]} />
          <Animated.View style={[StyleSheet.absoluteFill, { overflow: 'hidden', borderRadius: 20, transform: [{ scale: s }, { rotate: rot }] }]}>
            {img(ms[0], 0)}
          </Animated.View>
        </View>
      )
    }
    case 'checker': {
      const order = [0, 3, 4, 1, 2, 5]
      return (
        <View style={[StyleSheet.absoluteFill, { flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 6, backgroundColor: '#000' }]}>
          {ms.map((m, i) => (
            <Enter key={i} kind="pop" delay={order.indexOf(i) * 380} style={{ width: (W - 18) / 2, height: (H - 24) / 3, borderRadius: 6 }}>{img(m, i, false)}</Enter>
          ))}
        </View>
      )
    }
    case 'reel': {
      const itemH = H * 0.34, gap = 10
      const total = ms.length * (itemH + gap)
      const y = run.interpolate({ inputRange: [0, 1], outputRange: [0, -(total - H)] })
      return (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }]}>
          <Animated.View style={{ position: 'absolute', left: W * 0.06, right: W * 0.06, top: 0, gap, transform: [{ translateY: y }] }}>
            {ms.map((m, i) => <View key={i} style={{ height: itemH, borderRadius: 8, overflow: 'hidden' }}>{img(m, i, false)}</View>)}
          </Animated.View>
        </View>
      )
    }
    default:
      if (ms[0].video_url) {
        return (
          <Video source={{ uri: ms[0].video_url }} posterSource={{ uri: ms[0].image_url }} usePoster
            style={StyleSheet.absoluteFill} resizeMode={ResizeMode.COVER} shouldPlay isMuted />
        )
      }
      return <KBImage uri={ms[0].image_url} motion={layer.motion} ms={layer.ms} />
  }
})

/** Sloj scene s ulaznim / izlaznim prijelazom. */
function LayerView({ layer, moments, role, trans }: { layer: Layer; moments: Moment[]; role: 'in' | 'out' | 'still'; trans: Transition }) {
  const p = useRun(role === 'still' ? 1 : TRANS_MS, 0, trans.startsWith('whip') ? Easing.bezier(0.7, 0, 0.2, 1) : Easing.bezier(0.2, 0.75, 0.15, 1))
  const i = (o: number[], inp: number[] = [0, 1]) => p.interpolate({ inputRange: inp, outputRange: o })
  const is = (o: string[], inp: number[] = [0, 1]) => p.interpolate({ inputRange: inp, outputRange: o })
  let style: object = {}
  let overlay: React.ReactNode = null
  let clip: object | null = null

  if (role === 'in') {
    switch (trans) {
      case 'fade': style = { opacity: i([0, 1]) }; break
      case 'punch': style = { opacity: i([0, 1, 1], [0, 0.6, 1]), transform: [{ scale: i([1.7, 0.97, 1], [0, 0.8, 1]) }] }; break
      case 'pop': style = { opacity: i([0, 1, 1], [0, 0.7, 1]), transform: [{ scale: i([0.55, 1.04, 1], [0, 0.7, 1]) }] }; break
      case 'push-l': style = { transform: [{ translateX: i([W, 0]) }] }; break
      case 'push-r': style = { transform: [{ translateX: i([-W, 0]) }] }; break
      case 'push-u': style = { transform: [{ translateY: i([H, 0]) }] }; break
      case 'push-d': style = { transform: [{ translateY: i([-H, 0]) }] }; break
      case 'whip-l': style = { transform: [{ translateX: i([W * 1.1, 0]) }, { skewX: is(['-12deg', '0deg']) }] }; break
      case 'whip-r': style = { transform: [{ translateX: i([-W * 1.1, 0]) }, { skewX: is(['12deg', '0deg']) }] }; break
      case 'spin': style = { opacity: i([0, 1, 1], [0, 0.7, 1]), transform: [{ rotate: is(['-200deg', '0deg']) }, { scale: i([0.2, 1]) }] }; break
      case 'flash':
        style = { opacity: i([0, 1, 1], [0, 0.45, 1]) }
        overlay = <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#fff', opacity: i([0.9, 0.7, 0], [0, 0.45, 1]) }]} />
        break
      case 'circle': {
        const D = Math.hypot(W, H)
        clip = { position: 'absolute', width: D, height: D, borderRadius: D / 2, left: (W - D) / 2, top: (H - D) / 2, overflow: 'hidden', transform: [{ scale: i([0.001, 1]) }] }
        break
      }
      case 'split':
        clip = { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, overflow: 'hidden', transform: [{ scaleX: i([0.001, 1]) }] }
        break
      case 'flip': style = { opacity: i([0, 0, 1, 1], [0, 0.49, 0.5, 1]), transform: [{ perspective: 1400 }, { rotateY: is(['-90deg', '-90deg', '0deg'], [0, 0.5, 1]) }] }; break
      case 'cube': style = { transform: [{ perspective: 1400 }, { translateX: i([W, 0]) }, { rotateY: is(['70deg', '0deg']) }] }; break
      case 'glitch': style = { opacity: i([0, 1, 1, 1, 1, 1], [0, 0.1, 0.3, 0.5, 0.7, 1]), transform: [{ translateX: i([0, -0.06 * W, 0.05 * W, -0.03 * W, 0.015 * W, 0], [0, 0.1, 0.2, 0.3, 0.55, 0.85]) }, { skewX: is(['0deg', '8deg', '0deg', '-6deg', '0deg'], [0, 0.1, 0.2, 0.3, 0.4]) }] }; break
      case 'shake': style = { transform: [{ scale: i([1.25, 1.15, 1.06, 1], [0, 0.3, 0.6, 1]) }, { translateX: i([0, -0.03 * W, 0.03 * W, -0.02 * W, 0.02 * W, 0], [0, 0.15, 0.3, 0.45, 0.6, 1]) }, { translateY: i([0, 0.02 * H, -0.02 * H, 0.01 * H, 0], [0, 0.15, 0.3, 0.45, 1]) }] }; break
    }
  } else if (role === 'out') {
    switch (trans) {
      case 'punch': style = { opacity: i([1, 0]), transform: [{ scale: i([1, 1.35]) }] }; break
      case 'pop': style = { opacity: i([1, 0]), transform: [{ scale: i([1, 0.85]) }] }; break
      case 'push-l': style = { opacity: i([1, 0.35]), transform: [{ translateX: i([0, -0.35 * W]) }] }; break
      case 'push-r': style = { opacity: i([1, 0.35]), transform: [{ translateX: i([0, 0.35 * W]) }] }; break
      case 'push-u': style = { opacity: i([1, 0.35]), transform: [{ translateY: i([0, -0.35 * H]) }] }; break
      case 'push-d': style = { opacity: i([1, 0.35]), transform: [{ translateY: i([0, 0.35 * H]) }] }; break
      case 'whip-l': style = { transform: [{ translateX: i([0, -1.1 * W]) }, { skewX: is(['0deg', '12deg']) }] }; break
      case 'whip-r': style = { transform: [{ translateX: i([0, 1.1 * W]) }, { skewX: is(['0deg', '-12deg']) }] }; break
      case 'spin': style = { opacity: i([1, 0]), transform: [{ rotate: is(['0deg', '160deg']) }, { scale: i([1, 1.6]) }] }; break
      case 'flip': style = { opacity: i([1, 1, 0, 0], [0, 0.5, 0.51, 1]), transform: [{ perspective: 1400 }, { rotateY: is(['0deg', '90deg', '90deg'], [0, 0.5, 1]) }] }; break
      case 'cube': style = { opacity: i([1, 0.4]), transform: [{ perspective: 1400 }, { translateX: i([0, -W]) }, { rotateY: is(['0deg', '-70deg']) }] }; break
      case 'split': case 'circle': style = { opacity: i([1, 0.4]), transform: [{ scale: i([1, 1.08]) }] }; break
      default: style = { opacity: i([1, 0]) }
    }
  }

  const body = <Scene layer={layer} moments={moments} />
  if (clip) {
    // krug / rez od sredine: vanjski okvir se otvara, slika unutra ostaje na mjestu
    const D = Math.hypot(W, H)
    const inner = trans === 'circle' ? { position: 'absolute' as const, width: W, height: H, left: (D - W) / 2, top: (D - H) / 2 } : StyleSheet.absoluteFill
    return (
      <View style={[StyleSheet.absoluteFill, { zIndex: 2 }]}>
        <Animated.View style={clip}><View style={inner}>{body}</View></Animated.View>
      </View>
    )
  }
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { overflow: 'hidden', zIndex: role === 'in' ? 2 : 1 }, style]}>
      {body}
      {overlay}
    </Animated.View>
  )
}

export default function MomentsSlideshowScreen() {
  const [moments, setMoments] = useState<Moment[]>([])
  const [loading, setLoading] = useState(true)
  const [started, setStarted] = useState(false)
  const [muted, setMuted] = useState(false)
  const [layers, setLayers] = useState<Layer[]>([])
  const fadeAnim = useRef(new Animated.Value(1)).current
  const soundRef = useRef<Audio.Sound | null>(null)
  const keyRef = useRef(0)
  const orderRef = useRef<number[]>([])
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
  useEffect(() => () => { soundRef.current?.unloadAsync() }, [])

  // prolazi kroz sve slike nasumično, pa ponovno promiješa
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
      if (vid) scene = 'full'
      const idxs = [first, ...Array.from({ length: SCENES[scene].n - 1 }, () => nextIdx())]
      const layer: Layer = {
        key: ++keyRef.current, idxs, scene,
        trans: pick(TRANSITIONS, top?.trans),
        motion: pick(MOTIONS, top?.motion),
        seed: idxs.map(() => Math.random()),
        ms: vid ? Math.min(VIDEO_MAX_MS, Math.max(3000, (vid.video_duration ?? 8) * 1000)) : SCENES[scene].ms,
      }
      return top ? [top, layer] : [layer]
    })
  }, [nextIdx, moments])

  const topLayer = layers[layers.length - 1]
  useEffect(() => {
    if (!started || !topLayer) return
    const t = setTimeout(advance, topLayer.ms + TRANS_MS)
    return () => clearTimeout(t)
  }, [started, topLayer, advance])

  useEffect(() => {
    if (layers.length < 2) return
    const t = setTimeout(() => setLayers(l => l.slice(-1)), TRANS_MS + 60)
    return () => clearTimeout(t)
  }, [layers])

  // unaprijed učitaj slike sljedeće scene
  useEffect(() => {
    const o = orderRef.current
    for (let k = posRef.current; k < Math.min(o.length, posRef.current + 12); k++) {
      const m = moments[o[k]]
      if (m) Image.prefetch(m.image_url).catch(() => {})
    }
  }, [layers, moments])

  const startPlayback = useCallback(async () => {
    setStarted(true)
    try {
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true })
      const { sound } = await Audio.Sound.createAsync(
        { uri: 'https://fitmeet.fit/background-slideshow.mp3?v=20261214' },
        { shouldPlay: true, isLooping: true },
      )
      soundRef.current = sound
    } catch {}
    orderRef.current = []
    posRef.current = 0
    advance()
  }, [advance])

  // ?auto=1 pokreće odmah (npr. dijeljeni link)
  const { auto } = useLocalSearchParams<{ auto?: string }>()
  useEffect(() => {
    if (auto && !loading && !started && moments.length > 0) startPlayback()
  }, [auto, loading, started, moments.length, startPlayback])

  const toggleMute = useCallback(async () => {
    if (soundRef.current) await soundRef.current.setIsMutedAsync(!muted)
    setMuted(m => !m)
  }, [muted])

  function handleShare() {
    Share.share({
      message: 'FitMeet — Video Moments from Events! Real people, real events 📸🎶 https://fitmeet.fit/moments/slideshow',
    })
  }

  if (loading) {
    return (
      <View style={styles.container}>
        <Animated.View style={[styles.loader, { opacity: fadeAnim }]}>
          <Text style={styles.loaderText}>Loading moments…</Text>
        </Animated.View>
      </View>
    )
  }

  if (moments.length === 0) {
    return (
      <View style={styles.container}>
        <Text style={styles.emptyText}>No moments yet.</Text>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <Text style={styles.backBtnText}>Back</Text>
        </Pressable>
      </View>
    )
  }

  if (!started) {
    return (
      <View style={styles.container}>
        <View style={styles.previewGrid}>
          {moments.slice(0, 9).map((m, i) => (
            <Image key={i} source={{ uri: m.image_url }} style={styles.previewCell} />
          ))}
        </View>
        <Text style={styles.previewTitle}>FitMeet Moments</Text>
        <Text style={styles.previewSub}>Real events, real people</Text>
        <Pressable onPress={startPlayback} style={styles.playBtn}>
          <Ionicons name="play" size={32} color="#000" style={{ marginLeft: 3 }} />
        </Pressable>
        <Text style={styles.tapText}>Tap to play with music</Text>
        <Pressable onPress={() => router.back()} style={styles.previewBack}>
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </Pressable>
      </View>
    )
  }

  const current = topLayer ? moments[topLayer.idxs[0]] : moments[0]
  const shown = Math.min(posRef.current, moments.length)

  return (
    <View style={styles.container}>
      {layers.map((l, k) => (
        <LayerView
          key={l.key}
          layer={l}
          moments={moments}
          role={layers.length === 1 ? 'still' : k === layers.length - 1 ? 'in' : 'out'}
          trans={layers[layers.length - 1].trans}
        />
      ))}

      {/* Top bar */}
      <View style={[styles.topBar, { zIndex: 5 }]}>
        <Pressable onPress={() => {
          soundRef.current?.stopAsync()
          router.back()
        }} style={styles.iconBtn} hitSlop={12}>
          <Ionicons name="chevron-back" size={22} color="#fff" />
        </Pressable>
        <View style={styles.topRight}>
          <Pressable onPress={toggleMute} style={styles.iconBtn} hitSlop={12}>
            <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={20} color="#fff" />
          </Pressable>
          <Pressable onPress={handleShare} style={styles.shareBtn} hitSlop={12}>
            <Ionicons name="share-social" size={16} color={palette.accent} />
            <Text style={styles.shareBtnText}>Share</Text>
          </Pressable>
        </View>
      </View>

      {/* Bottom info */}
      {current && (
        <View style={[styles.bottomInfo, { zIndex: 5 }]}>
          <View style={styles.infoRow}>
            <Text style={styles.infoEmoji}>{CAT_EMOJI[current.category ?? ''] ?? '📅'}</Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.infoTitle} numberOfLines={1}>{current.title}</Text>
              <Text style={styles.infoDate}>
                {new Date(current.start_at).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}
              </Text>
            </View>
          </View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${(shown / moments.length) * 100}%` }]} />
          </View>
          <Text style={styles.counter}>{shown} / {moments.length}</Text>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1, backgroundColor: '#000',
    alignItems: 'center', justifyContent: 'center',
  },

  loader: { alignItems: 'center' },
  loaderText: { color: '#fff', fontSize: 14, opacity: 0.5 },

  emptyText: { color: '#fff', fontSize: 14, opacity: 0.5, marginBottom: 16 },
  backBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.1)' },
  backBtnText: { color: palette.accent, fontSize: 14, fontWeight: '600' },

  previewGrid: {
    width: 200, height: 200, borderRadius: 16, overflow: 'hidden',
    flexDirection: 'row', flexWrap: 'wrap', opacity: 0.4,
  },
  previewCell: {
    width: 200 / 3, height: 200 / 3,
  },
  previewTitle: { color: '#fff', fontSize: 20, fontWeight: '900', marginTop: 24 },
  previewSub: { color: '#fff', fontSize: 13, opacity: 0.5, marginTop: 4 },
  playBtn: {
    width: 64, height: 64, borderRadius: 32,
    backgroundColor: palette.accent,
    alignItems: 'center', justifyContent: 'center',
    marginTop: 24,
  },
  tapText: { color: '#fff', fontSize: 12, opacity: 0.3, marginTop: 12 },
  previewBack: {
    position: 'absolute', top: 56, left: 16,
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center', justifyContent: 'center',
  },

  gradient: {
    ...StyleSheet.absoluteFillObject,
    top: '40%',
    backgroundColor: 'transparent',
    // RN doesn't support CSS gradients, using a semi-transparent overlay
    opacity: 0.8,
    // Simulated via background
  },

  topBar: {
    position: 'absolute', top: 56, left: 16, right: 16,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
  },
  topRight: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  iconBtn: {
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center', justifyContent: 'center',
  },
  shareBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
    backgroundColor: 'rgba(108,255,47,0.15)',
    borderWidth: 1, borderColor: 'rgba(108,255,47,0.3)',
  },
  shareBtnText: { color: palette.accent, fontSize: 13, fontWeight: '600' },

  bottomInfo: {
    position: 'absolute', bottom: 50, left: 20, right: 20,
  },
  infoRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 16, padding: 14,
  },
  infoEmoji: { fontSize: 28 },
  infoTitle: { color: '#fff', fontSize: 15, fontWeight: '700' },
  infoDate: { color: 'rgba(255,255,255,0.5)', fontSize: 12, marginTop: 2 },

  progressTrack: {
    height: 3, borderRadius: 2, marginTop: 12,
    backgroundColor: 'rgba(255,255,255,0.15)', overflow: 'hidden',
  },
  progressFill: {
    height: '100%', borderRadius: 2,
    backgroundColor: palette.accent,
  },
  counter: {
    color: 'rgba(255,255,255,0.3)', fontSize: 11, textAlign: 'center', marginTop: 6,
  },
})
