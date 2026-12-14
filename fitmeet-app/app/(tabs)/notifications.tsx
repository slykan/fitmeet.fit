import { Ionicons } from '@expo/vector-icons'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { badgeEvents } from './_layout'
import {
  ActivityIndicator, Image, Linking, Pressable, RefreshControl,
  ScrollView, StyleSheet, Text, View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs'

import { ActivityFeed } from '@/src/components/ActivityFeed'
import { HealthPanel } from '@/src/components/HealthPanel'
import { TrainingsFeedTab } from '@/src/components/TrainingsFeedTab'
import { api } from '@/src/lib/api'
import { useBadgesStore } from '@/src/store/badges'
import { palette, spacing } from '@/src/theme'

type FeedTab = 'activity' | 'trainings' | 'health' | 'alerts'

const TAB_ICONS: Record<FeedTab, keyof typeof Ionicons.glyphMap> = {
  activity:  'pulse-outline',
  trainings: 'barbell-outline',
  health:    'heart-outline',
  alerts:    'notifications-outline',
}
const TAB_LABELS: Record<FeedTab, string> = {
  activity:  'Feed',
  trainings: 'Trainings',
  health:    'Health',
  alerts:    'Alerts',
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface UserInfo { id: number; name: string; avatar: string | null }
interface EventInfo { id: number; title: string; start_at: string; address: string | null; category: string }
interface TrainingInfo { id: number; name: string | null; category: { value: string; label: string }; provider: string; distance_m: number | null; duration_s: number | null }

type Notification =
  | { id: number; type: 'friend_request';  sender:  UserInfo; created_at: string; unread?: boolean }
  | { id: number; type: 'friend_accepted'; friend:  UserInfo; created_at: string; unread?: boolean }
  | { id: number; type: 'event_reminder';  event:   EventInfo; remind_offset: string; created_at: string; unread?: boolean }
  | { id: number; type: 'new_event';       event:   EventInfo; created_at: string; unread?: boolean }
  | { id: number; type: 'event_cancelled'; event:   EventInfo; created_at: string; unread?: boolean }
  | { id: number; type: 'event_rescheduled'; event: EventInfo; created_at: string; unread?: boolean }
  | { id: number; type: 'event_started';   event:   EventInfo; created_at: string; unread?: boolean }
  | { id: number; type: 'event_comment';   event:   EventInfo; created_at: string; unread?: boolean }
  | { id: number; type: 'event_comment_mention'; event: EventInfo; created_at: string; unread?: boolean }
  | { id: number; type: 'moment_reminder'; event:   EventInfo; created_at: string; unread?: boolean }
  | { id: number; type: 'training_synced'; training: TrainingInfo; created_at: string; unread?: boolean }
  | { id: number; type: 'rider_stopped';   event:   EventInfo; stopped_user: UserInfo; created_at: string; unread?: boolean }
  | { id: string; type: 'announcement';   title: string; body: string; data?: { url?: string; type?: string; user_id?: number | string } | null; created_at: string; unread?: boolean }

// ─── Helpers ──────────────────────────────────────────────────────────────────

function timeAgo(iso: string) {
  const diff = Math.floor((Date.now() - new Date(iso).getTime()) / 1000)
  if (diff < 60)    return 'just now'
  if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

function formatEventDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit',
  })
}

function Avatar({ user }: { user: UserInfo }) {
  if (user.avatar) {
    return <Image source={{ uri: user.avatar }} style={styles.avatarImg} />
  }
  return (
    <View style={styles.avatarFallback}>
      <Text style={styles.avatarLetter}>{user.name.charAt(0).toUpperCase()}</Text>
    </View>
  )
}

// ─── Notification cards ───────────────────────────────────────────────────────

function FriendRequestCard({
  n, onAccept, onDecline, acting,
}: {
  n: Extract<Notification, { type: 'friend_request' }>
  onAccept: () => void
  onDecline: () => void
  acting: boolean
}) {
  return (
    <View style={[styles.card, (n.unread ?? true) ? styles.cardUnread : styles.cardRead]}>
      <View style={styles.cardRow}>
        <View style={[styles.iconWrap, { backgroundColor: 'rgba(57,255,20,0.1)' }]}>
          <Avatar user={n.sender} />
        </View>
        <View style={styles.cardBody}>
          <Text style={styles.cardTitle}>
            <Text style={styles.accent}>{n.sender.name}</Text>
            {' '}sent you a friend request
          </Text>
          <Text style={styles.cardTime}>{timeAgo(n.created_at)}</Text>
        </View>
      </View>
      <View style={styles.actionRow}>
        <Pressable
          style={[styles.acceptBtn, acting && styles.btnDisabled]}
          onPress={onAccept}
          disabled={acting}
        >
          {acting
            ? <ActivityIndicator size="small" color="#041109" />
            : <Text style={styles.acceptLabel}>Accept</Text>
          }
        </Pressable>
        <Pressable
          style={[styles.declineBtn, acting && styles.btnDisabled]}
          onPress={onDecline}
          disabled={acting}
        >
          <Text style={styles.declineLabel}>Decline</Text>
        </Pressable>
      </View>
    </View>
  )
}

function GenericCard({
  icon, iconColor, iconBg, title, subtitle, time, onPress, unread,
}: {
  icon: string; iconColor: string; iconBg: string
  title: React.ReactNode; subtitle?: string; time: string
  onPress?: () => void; unread?: boolean
}) {
  return (
    <Pressable style={[styles.card, unread ? styles.cardUnread : styles.cardRead]} onPress={onPress} disabled={!onPress}>
      <View style={styles.cardRow}>
        <View style={[styles.iconWrap, { backgroundColor: iconBg }]}>
          <Ionicons name={icon as never} size={18} color={iconColor} />
        </View>
        <View style={styles.cardBody}>
          <Text style={styles.cardTitle}>{title}</Text>
          {subtitle ? <Text style={styles.cardSubtitle}>{subtitle}</Text> : null}
          <Text style={styles.cardTime}>{time}</Text>
        </View>
        {onPress && <Ionicons name="chevron-forward" size={16} color={palette.textDim} />}
      </View>
    </Pressable>
  )
}

// ─── Screen ───────────────────────────────────────────────────────────────────

export default function NotificationsScreen() {
  const tabBarHeight = useBottomTabBarHeight()
  const { tab: tabParam } = useLocalSearchParams<{ tab?: string }>()
  const [tab,           setTab]           = useState<FeedTab>('trainings')
  const [healthKey, setHealthKey] = useState(0)
  const [healthRefreshing, setHealthRefreshing] = useState(false)
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [loading,       setLoading]       = useState(true)
  const [refreshing,    setRefreshing]    = useState(false)
  const [acting,        setActing]        = useState<number | null>(null)
  const [alertsUnread,  setAlertsUnread]  = useState(0)
  const appliedTabParamRef = useRef<string | null>(null)

  // A push (e.g. "new training synced") carries ?tab=trainings so tapping it
  // jumps straight to that sub-tab. Only apply a given param value once —
  // otherwise switching sub-tabs by hand would keep getting overridden back,
  // since the query param itself doesn't change while the screen stays mounted.
  useEffect(() => {
    if (!tabParam || tabParam === appliedTabParamRef.current) return
    // Moments moved out of the Feed (Meet › gallery button); old links still open it
    if (tabParam === 'moments') { appliedTabParamRef.current = tabParam; router.push('/moments' as never); return }
    if (!(['activity', 'trainings', 'health', 'alerts'] as const).includes(tabParam as FeedTab)) return
    appliedTabParamRef.current = tabParam
    setTab(tabParam as FeedTab)
  }, [tabParam])

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true)
    else setLoading(true)
    try {
      const { data } = await api.get('/notifications')
      const items = (data.data ?? []) as Notification[]
      setNotifications(items)
      if (items.some(item => item.unread)) {
        api.post('/notifications/read').then(() => badgeEvents.clearAlerts()).catch(() => {})
      }
    } catch {}
    finally { setLoading(false); setRefreshing(false) }
  }, [])

  useFocusEffect(useCallback(() => {
    if (tab === 'alerts') {
      load()
      badgeEvents.clearAlerts()
      setAlertsUnread(0)
    } else {
      // Not on the Alerts sub-tab right now -- still need to know whether it
      // has anything waiting, so the tab pill itself can show a dot (the
      // bottom nav badge alone doesn't say *which* Feed sub-tab it's for).
      api.get('/notifications/count').then(({ data }) => setAlertsUnread(data.count ?? 0)).catch(() => {})
    }
  }, [load, tab]))

  async function clearAll() {
    try {
      await api.delete('/notifications/clear-all')
    } catch {}
    setNotifications([])
    badgeEvents.clearAlerts()
  }

  async function accept(n: Extract<Notification, { type: 'friend_request' }>) {
    setActing(n.id)
    try {
      const { data } = await api.post(`/friends/accept/${n.id}`)
      if (data.newly_unlocked?.length) useBadgesStore.getState().enqueue(data.newly_unlocked)
      setNotifications(prev => prev.filter(x => x.id !== n.id))
    } catch {}
    finally { setActing(null) }
  }

  async function decline(n: Extract<Notification, { type: 'friend_request' }>) {
    setActing(n.id)
    try {
      await api.post(`/friends/decline/${n.id}`)
      setNotifications(prev => prev.filter(x => x.id !== n.id))
    } catch {}
    finally { setActing(null) }
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <View>
          <Text style={styles.eyebrow}>Activity</Text>
          <Text style={styles.title}>
            {tab === 'activity' ? 'Feed' : tab === 'trainings' ? 'Trainings' : tab === 'health' ? 'Health' : 'Alerts'}
          </Text>
        </View>
        {tab === 'alerts' && notifications.length > 0 && (
          <Pressable onPress={clearAll} style={styles.clearBtn}>
            <Text style={styles.clearBtnText}>Clear all</Text>
          </Pressable>
        )}
        {tab === 'trainings' && (
          <Pressable style={styles.momentsIconBtn} onPress={() => router.push('/weekly-report' as never)}>
            <Ionicons name="analytics-outline" size={19} color={palette.accent} />
          </Pressable>
        )}
      </View>

      <View style={styles.tabBar}>
        {(['trainings', 'health', 'activity', 'alerts'] as const).map(t => (
          <Pressable
            key={t}
            style={[styles.tabBtn, tab === t && styles.tabBtnActive]}
            onPress={() => setTab(t)}
          >
            <View>
              <Ionicons name={TAB_ICONS[t]} size={16} color={tab === t ? '#031109' : palette.textMuted} />
              {t === 'alerts' && alertsUnread > 0 && <View style={styles.tabDot} />}
            </View>
            <Text style={[styles.tabLabel, tab === t && styles.tabLabelActive]} numberOfLines={1}>
              {TAB_LABELS[t]}
            </Text>
          </Pressable>
        ))}
      </View>

      {tab === 'activity' && <ActivityFeed />}
      {tab === 'trainings' && <TrainingsFeedTab />}
      {tab === 'health' && (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + 8 }]} showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={healthRefreshing} tintColor={palette.accent} colors={[palette.accent]}
            onRefresh={() => { setHealthRefreshing(true); setHealthKey(k => k + 1); setTimeout(() => setHealthRefreshing(false), 800) }} />}>
          <HealthPanel key={healthKey} />
        </ScrollView>
      )}

      {tab === 'alerts' && (
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + 8 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => load(true)}
            tintColor={palette.accent}
            colors={[palette.accent]}
          />
        }
      >
        {loading && (
          <ActivityIndicator color={palette.accent} style={{ paddingVertical: spacing.xl }} />
        )}

        {!loading && notifications.length === 0 && (
          <View style={styles.emptyWrap}>
            <Ionicons name="notifications-off-outline" size={40} color={palette.textDim} />
            <Text style={styles.emptyText}>Nothing new</Text>
            <Text style={styles.emptyHint}>You're all caught up.</Text>
          </View>
        )}

        {!loading && notifications.map(n => {
          if (n.type === 'friend_request') {
            return (
              <FriendRequestCard
                key={`fr-${n.id}`}
                n={n}
                acting={acting === n.id}
                onAccept={() => accept(n)}
                onDecline={() => decline(n)}
              />
            )
          }

          if (n.type === 'friend_accepted') {
            return (
              <GenericCard
                key={`fa-${n.id}`}
                icon="people"
                iconColor={palette.accent}
                iconBg="rgba(57,255,20,0.1)"
                title={<><Text style={styles.accent}>{n.friend.name}</Text> accepted your friend request</>}
                time={timeAgo(n.created_at)}
                unread={n.unread ?? true}
              />
            )
          }

          if (n.type === 'event_reminder') {
            return (
              <GenericCard
                key={`er-${n.id}`}
                icon="alarm-outline"
                iconColor="#58beff"
                iconBg="rgba(0,168,255,0.1)"
                title={<>Reminder: <Text style={styles.accent}>{n.event.title}</Text></>}
                subtitle={`${formatEventDate(n.event.start_at)}${n.event.address ? ' · ' + n.event.address : ''}`}
                time={timeAgo(n.created_at)}
                onPress={() => router.push(`/event/${n.event.id}` as never)}
                unread={n.unread}
              />
            )
          }

          if (n.type === 'new_event') {
            return (
              <GenericCard
                key={`ne-${n.id}`}
                icon="calendar-outline"
                iconColor={palette.accent}
                iconBg="rgba(57,255,20,0.08)"
                title={<>New event: <Text style={styles.accent}>{n.event.title}</Text></>}
                subtitle={`${n.event.category} · ${formatEventDate(n.event.start_at)}${n.event.address ? ' · ' + n.event.address : ''}`}
                time={timeAgo(n.created_at)}
                onPress={() => router.push(`/event/${n.event.id}` as never)}
                unread={n.unread}
              />
            )
          }

          if (n.type === 'event_cancelled') {
            return (
              <GenericCard
                key={`ec-${n.id}`}
                icon="close-circle-outline"
                iconColor="#f87171"
                iconBg="rgba(248,113,113,0.1)"
                title={<>Event cancelled: <Text style={{ color: '#f87171' }}>{n.event.title}</Text></>}
                subtitle={n.event.address ?? undefined}
                time={timeAgo(n.created_at)}
                unread={n.unread}
              />
            )
          }

          if (n.type === 'event_rescheduled') {
            return (
              <GenericCard
                key={`erx-${n.id}`}
                icon="time-outline"
                iconColor="#f5a524"
                iconBg="rgba(245,165,36,0.1)"
                title={<>Time changed: <Text style={styles.accent}>{n.event.title}</Text></>}
                subtitle={`Now ${formatEventDate(n.event.start_at)}${n.event.address ? ' · ' + n.event.address : ''}`}
                time={timeAgo(n.created_at)}
                onPress={() => router.push(`/event/${n.event.id}` as never)}
                unread={n.unread}
              />
            )
          }

          if (n.type === 'event_started') {
            return (
              <GenericCard
                key={`es-${n.id}`}
                icon="play-circle-outline"
                iconColor={palette.accent}
                iconBg="rgba(57,255,20,0.1)"
                title={<>Started: <Text style={styles.accent}>{n.event.title}</Text></>}
                subtitle={`${formatEventDate(n.event.start_at)}${n.event.address ? ' Â· ' + n.event.address : ''}`}
                time={timeAgo(n.created_at)}
                onPress={() => router.push(`/event/${n.event.id}` as never)}
                unread={n.unread}
              />
            )
          }

          if (n.type === 'event_comment') {
            return (
              <GenericCard
                key={`ew-${n.id}`}
                icon="chatbubble-ellipses-outline"
                iconColor="#58beff"
                iconBg="rgba(0,168,255,0.1)"
                title={<>New Event Wall activity: <Text style={styles.accent}>{n.event.title}</Text></>}
                subtitle="Someone added a new comment."
                time={timeAgo(n.created_at)}
                onPress={() => router.push(`/event/${n.event.id}?wall=1` as never)}
                unread={n.unread}
              />
            )
          }

          if (n.type === 'event_comment_mention') {
            return (
              <GenericCard
                key={`ewm-${n.id}`}
                icon="at-outline"
                iconColor={palette.accent}
                iconBg="rgba(57,255,20,0.1)"
                title={<>You were mentioned in <Text style={styles.accent}>{n.event.title}</Text></>}
                subtitle="Open Event Wall to jump into the conversation."
                time={timeAgo(n.created_at)}
                onPress={() => router.push(`/event/${n.event.id}?wall=1` as never)}
                unread={n.unread}
              />
            )
          }

          if (n.type === 'moment_reminder') {
            return (
              <GenericCard
                key={`mr-${n.id}`}
                icon="camera-outline"
                iconColor="#f6c65b"
                iconBg="rgba(246,198,91,0.12)"
                title={<>📸 Add a Moment: <Text style={styles.accent}>{n.event.title}</Text></>}
                subtitle="Upload one photo to your event — it will appear in the Moments gallery."
                time={timeAgo(n.created_at)}
                onPress={() => router.push(`/event/${n.event.id}` as never)}
                unread={n.unread}
              />
            )
          }

          if (n.type === 'training_synced') {
            const meta = [
              n.training.distance_m ? (n.training.distance_m >= 1000 ? `${(n.training.distance_m / 1000).toFixed(1)} km` : `${Math.round(n.training.distance_m)} m`) : null,
              n.training.duration_s ? `${Math.round(n.training.duration_s / 60)} min` : null,
            ].filter(Boolean).join(' · ')
            return (
              <GenericCard
                key={`ts-${n.id}`}
                icon="barbell-outline"
                iconColor={palette.accent}
                iconBg="rgba(57,255,20,0.1)"
                title={<>New training synced: <Text style={styles.accent}>{n.training.name ?? n.training.category.label}</Text></>}
                subtitle={meta || n.training.category.label}
                time={timeAgo(n.created_at)}
                onPress={() => setTab('trainings')}
                unread={n.unread}
              />
            )
          }

          if (n.type === 'rider_stopped') {
            return (
              <GenericCard
                key={`rs-${n.id}`}
                icon="alert-circle-outline"
                iconColor="#ff6b6b"
                iconBg="rgba(255,59,48,0.12)"
                title={<><Text style={styles.accent}>{n.stopped_user.name}</Text> hasn&apos;t moved in a while</>}
                subtitle={n.event.title}
                time={timeAgo(n.created_at)}
                onPress={() => router.push(`/event/${n.event.id}` as never)}
                unread={n.unread}
              />
            )
          }

          if (n.type === 'announcement') {
            const url = n.data?.url
            const friendBirthdayId = n.data?.type === 'friend_birthday' && n.data.user_id != null ? String(n.data.user_id) : null
            const isBirthday = n.data?.type === 'birthday' || !!friendBirthdayId
            return (
              <View key={`ann-${n.id}`} style={[styles.card, n.unread ? (isBirthday ? styles.cardBirthday : styles.cardUnread) : styles.cardRead]}>
                <View style={styles.cardRow}>
                  <View style={[styles.iconWrap, { backgroundColor: isBirthday ? 'rgba(167,139,250,0.15)' : 'rgba(57,255,20,0.1)' }]}>
                    {isBirthday
                      ? <Text style={{ fontSize: 20 }}>🎂</Text>
                      : <Ionicons name="megaphone-outline" size={18} color={palette.accent} />
                    }
                  </View>
                  <View style={styles.cardBody}>
                    <Text style={styles.cardTitle}>
                      <Text style={styles.accent}>FitMeet</Text> · {n.title}
                    </Text>
                    <Text style={styles.cardSubtitle}>{n.body}</Text>
                    <Text style={styles.cardTime}>{timeAgo(n.created_at)}</Text>
                  </View>
                </View>
                {friendBirthdayId ? (
                  <Pressable style={styles.linkBtn} onPress={() => router.push(`/user/${friendBirthdayId}` as never)}>
                    <Text style={styles.linkBtnLabel}>Send wishes 🎉</Text>
                    <Ionicons name="chevron-forward" size={14} color="#041109" />
                  </Pressable>
                ) : null}
                {url ? (
                  <Pressable style={styles.linkBtn} onPress={() => Linking.openURL(url)}>
                    <Text style={styles.linkBtnLabel}>Check it out</Text>
                    <Ionicons name="open-outline" size={14} color="#041109" />
                  </Pressable>
                ) : null}
              </View>
            )
          }

          return null
        })}

      </ScrollView>
      )}
    </SafeAreaView>
  )
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  safe:    { flex: 1, backgroundColor: palette.bg },
  content: { padding: spacing.lg, gap: spacing.md },

  header: { marginBottom: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  eyebrow: { color: palette.accent, fontSize: 13, fontWeight: '700', textTransform: 'uppercase' },
  title:  { color: palette.text, fontSize: 20, fontWeight: '800' },
  clearBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: palette.line },
  clearBtnText: { color: palette.textDim, fontSize: 12, fontWeight: '700' },

  tabBar: {
    flexDirection: 'row', gap: 4, padding: 4, marginHorizontal: spacing.lg, marginTop: spacing.md, marginBottom: spacing.sm,
    backgroundColor: palette.panel, borderRadius: 16,
    borderWidth: 1, borderColor: palette.line,
  },
  tabBtn:       { flex: 1, minWidth: 0, paddingVertical: 8, borderRadius: 12, alignItems: 'center', gap: 3 },
  tabBtnActive: { backgroundColor: palette.accent },
  tabLabel:     { color: palette.textMuted, fontSize: 10, fontWeight: '700' },
  tabLabelActive: { color: '#031109' },
  tabDot: {
    position: 'absolute', top: -2, right: -6,
    width: 7, height: 7, borderRadius: 4,
    backgroundColor: '#f87171',
  },

  momentsIconBtn: {
    width: 42, height: 42, borderRadius: 14,
    backgroundColor: 'rgba(108,255,47,0.1)', borderWidth: 1, borderColor: 'rgba(108,255,47,0.25)',
    alignItems: 'center', justifyContent: 'center',
  },

  emptyWrap: { alignItems: 'center', paddingVertical: 56, gap: 10 },
  emptyText: { color: palette.text, fontSize: 16, fontWeight: '700' },
  emptyHint: { color: palette.textMuted, fontSize: 14 },

  card: {
    backgroundColor: palette.panel, borderRadius: 22,
    borderWidth: 1, borderColor: palette.line, padding: spacing.md, gap: 12,
  },
  cardUnread: {
    borderWidth: 2,
    borderColor: 'rgba(57,255,20,0.62)',
    backgroundColor: 'rgba(57,255,20,0.025)',
  },
  cardBirthday: {
    borderWidth: 2,
    borderColor: 'rgba(167,139,250,0.6)',
    backgroundColor: 'rgba(167,139,250,0.04)',
  },
  cardRead: {
    borderWidth: 1,
    borderColor: 'rgba(88,190,255,0.28)',
  },
  cardRow:  { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardBody: { flex: 1, gap: 3 },
  cardTitle:    { color: palette.text, fontSize: 14, fontWeight: '600', lineHeight: 20 },
  cardSubtitle: { color: palette.textMuted, fontSize: 12, lineHeight: 17 },
  cardTime:     { color: palette.textDim, fontSize: 11, fontWeight: '600' },
  accent:       { color: palette.accent, fontWeight: '800' },

  iconWrap: {
    width: 46, height: 46, borderRadius: 14,
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  avatarImg:      { width: 46, height: 46, borderRadius: 14 },
  avatarFallback: { width: 46, height: 46, borderRadius: 14, backgroundColor: palette.accent, alignItems: 'center', justifyContent: 'center' },
  avatarLetter:   { color: '#041109', fontSize: 18, fontWeight: '800' },

  actionRow: { flexDirection: 'row', gap: 10 },
  linkBtn: {
    height: 40, borderRadius: 12, paddingHorizontal: 16,
    backgroundColor: palette.accent, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 6,
    alignSelf: 'flex-start',
  },
  linkBtnLabel: { color: '#041109', fontSize: 14, fontWeight: '800' },

  acceptBtn: {
    flex: 1, height: 40, borderRadius: 12,
    backgroundColor: palette.accent, alignItems: 'center', justifyContent: 'center',
  },
  declineBtn: {
    flex: 1, height: 40, borderRadius: 12,
    borderWidth: 1, borderColor: palette.line,
    backgroundColor: palette.panelRaised, alignItems: 'center', justifyContent: 'center',
  },
  acceptLabel:  { color: '#041109', fontSize: 14, fontWeight: '800' },
  declineLabel: { color: palette.textMuted, fontSize: 14, fontWeight: '700' },
  btnDisabled:  { opacity: 0.5 },
})
