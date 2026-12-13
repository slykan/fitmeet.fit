import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import {
  ActivityIndicator, Dimensions, FlatList, Image, Modal,
  Pressable, StyleSheet, Text, View,
} from 'react-native'
import { ResizeMode, Video } from 'expo-av'

import { api } from '@/src/lib/api'
import { MomentCoverImage, type MomentCoverPosition } from '@/src/components/MomentCoverImage'
import { reportContent } from '@/src/lib/moderation'
import { palette, spacing } from '@/src/theme'

interface Moment {
  id: number
  title: string
  image_url: string
  cover?: MomentCoverPosition | null
  category: string | null
  start_at: string
  video_url?: string | null
}

const { width } = Dimensions.get('window')
const COLS = 3
const CELL = (width - spacing.md * 2 - 4 * (COLS - 1)) / COLS

const CAT_EMOJI: Record<string, string> = {
  running:'🏃', cycling:'🚴', hiking:'🥾', swimming:'🏊', football:'⚽',
  basketball:'🏀', tennis:'🎾', volleyball:'🏐', yoga:'🧘', fitness:'💪',
  martial_arts:'🥊', climbing:'🧗', skiing:'⛷️', skating:'⛸️', surfing:'🏄',
  golf:'⛳', social:'🎉', other:'📅',
}

export interface MomentsGridHandle {
  scrollToTopOrFalse: () => boolean
}

export const MomentsGrid = forwardRef<MomentsGridHandle>(function MomentsGrid(_props, ref) {
  const [moments,  setMoments]  = useState<Moment[]>([])
  const [loading,  setLoading]  = useState(true)
  const [loadMore, setLoadMore] = useState(false)
  const [hasMore,  setHasMore]  = useState(false)
  const [page,     setPage]     = useState(1)
  const [lightbox, setLightbox] = useState<Moment | null>(null)
  const listRef = useRef<FlatList<Moment>>(null)
  const scrollYRef = useRef(0)

  useImperativeHandle(ref, () => ({
    scrollToTopOrFalse: () => {
      if (scrollYRef.current > 200) {
        listRef.current?.scrollToOffset({ offset: 0, animated: true })
        return true
      }
      return false
    },
  }))

  async function load(p: number) {
    if (p === 1) setLoading(true); else setLoadMore(true)
    try {
      const r = await api.get(`/moments?page=${p}`)
      setMoments(prev => p === 1 ? r.data.data : [...prev, ...r.data.data])
      setHasMore(r.data.has_more)
      setPage(p)
    } catch {}
    finally { setLoading(false); setLoadMore(false) }
  }

  useEffect(() => { load(1) }, [])

  if (loading) {
    return <ActivityIndicator color={palette.accent} style={{ marginTop: 40 }} />
  }

  return (
    <>
      <FlatList
        ref={listRef}
        style={{ flex: 1 }}
        data={moments}
        numColumns={COLS}
        keyExtractor={m => String(m.id)}
        onScroll={(e) => { scrollYRef.current = e.nativeEvent.contentOffset.y }}
        scrollEventThrottle={200}
        contentContainerStyle={styles.grid}
        columnWrapperStyle={{ gap: 4 }}
        ItemSeparatorComponent={() => <View style={{ height: 4 }} />}
        renderItem={({ item }) => (
          <Pressable onPress={() => setLightbox(item)} style={styles.cell}>
            <MomentCoverImage uri={item.image_url} cover={item.cover} style={styles.cellImg} />
            {item.video_url ? (
              <View style={styles.cellPlay}><Ionicons name="play" size={12} color="#fff" /></View>
            ) : null}
            {item.category && (
              <View style={styles.cellBadge}>
                <Text style={styles.cellEmoji}>{CAT_EMOJI[item.category] ?? '📅'}</Text>
              </View>
            )}
          </Pressable>
        )}
        onEndReached={() => { if (hasMore && !loadMore) load(page + 1) }}
        onEndReachedThreshold={0.5}
        ListFooterComponent={
          loadMore ? (
            <View style={styles.loadMore}>
              <ActivityIndicator size="small" color={palette.accent} />
            </View>
          ) : null
        }
        ListEmptyComponent={
          <Text style={styles.empty}>No moments yet. Events with photos will appear here.</Text>
        }
      />

      <Modal visible={!!lightbox} transparent animationType="fade" onRequestClose={() => setLightbox(null)}>
        <Pressable style={styles.lightboxOverlay} onPress={() => setLightbox(null)}>
          {lightbox && (
            <>
              {lightbox.video_url ? (
                <Pressable style={styles.lightboxImg} onPress={() => {}}>
                  <Video source={{ uri: lightbox.video_url }} posterSource={{ uri: lightbox.image_url }} usePoster
                    style={{ width: '100%', height: '100%' }} resizeMode={ResizeMode.CONTAIN}
                    shouldPlay isLooping useNativeControls />
                </Pressable>
              ) : (
                <Image source={{ uri: lightbox.image_url }} style={styles.lightboxImg} resizeMode="contain" />
              )}
              <View style={styles.lightboxInfo}>
                <Text style={styles.lightboxEmoji}>{CAT_EMOJI[lightbox.category ?? ''] ?? '📅'}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.lightboxTitle} numberOfLines={2}>{lightbox.title}</Text>
                  <Text style={styles.lightboxDate}>
                    {new Date(lightbox.start_at).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </Text>
                </View>
                <Pressable onPress={() => reportContent('event', lightbox.id)} hitSlop={12}>
                  <Ionicons name="flag-outline" size={22} color={palette.textDim} />
                </Pressable>
                <Pressable
                  onPress={() => { setLightbox(null); router.push(`/event/${lightbox.id}` as never) }}
                  hitSlop={12}
                >
                  <Ionicons name="arrow-forward-circle-outline" size={28} color={palette.accent} />
                </Pressable>
              </View>
            </>
          )}
        </Pressable>
      </Modal>
    </>
  )
})

const styles = StyleSheet.create({
  grid: { padding: spacing.md, paddingTop: 12 },
  cell: {
    width: CELL, height: CELL, borderRadius: 10, overflow: 'hidden',
    backgroundColor: palette.panel,
  },
  cellImg: { width: '100%', height: '100%' },
  cellBadge: {
    position: 'absolute', bottom: 4, left: 4,
    backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 6,
    paddingHorizontal: 4, paddingVertical: 1,
  },
  cellEmoji: { fontSize: 11 },

  loadMore: {
    alignItems: 'center', paddingVertical: 16, marginTop: 8,
  },

  empty: {
    color: palette.textDim, textAlign: 'center', marginTop: 60, fontSize: 14,
    paddingHorizontal: 32, lineHeight: 22,
  },

  cellPlay: {
    position: 'absolute', top: 6, right: 6, width: 22, height: 22, borderRadius: 11,
    backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', paddingLeft: 2,
  },
  lightboxOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.92)',
    justifyContent: 'center', alignItems: 'center',
  },
  lightboxImg: { width: '100%', height: '70%' },
  lightboxInfo: {
    position: 'absolute', bottom: 40, left: 20, right: 20,
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: 'rgba(0,0,0,0.7)',
    borderRadius: 16, padding: 14,
  },
  lightboxEmoji: { fontSize: 28 },
  lightboxTitle: { color: palette.text, fontSize: 15, fontWeight: '700' },
  lightboxDate:  { color: palette.textDim, fontSize: 12, marginTop: 2 },
})
