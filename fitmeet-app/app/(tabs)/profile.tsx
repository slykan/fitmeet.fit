import { Ionicons } from '@expo/vector-icons'
import Constants from 'expo-constants'
import { router } from 'expo-router'
import { useState } from 'react'
import { Linking } from 'react-native'
import { ActivityIndicator, Alert, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs'

import { api } from '@/src/lib/api'
import { syncPushToken, unregisterPushToken } from '@/src/lib/push-notifications'
import { useAuthStore } from '@/src/store/auth'
import { palette, spacing } from '@/src/theme'
import { AlibiCard } from '@/src/components/AlibiCard'
import { BadgeGrid } from '@/src/components/BadgeGrid'

function isBirthday(birthDate: string | null | undefined): boolean {
  if (!birthDate) return false
  const today = new Date()
  const [, m, d] = birthDate.split('-').map(Number)
  return today.getMonth() + 1 === m && today.getDate() === d
}

const RADIUS_LABELS: Record<string, string> = {
  nearby: 'Nearby (50 km)',
  city: 'City (200 km)',
  region: 'Region (500 km)',
  unlimited: 'Unlimited',
}

type PrefField = 'email_friend_requests' | 'email_new_events' | 'email_event_reminders' | 'email_friend_events'

const PREF_ROWS: { field: PrefField; label: string; desc: string; icon: string }[] = [
  { field: 'email_friend_requests', label: 'Friend activity',       desc: 'Friend requests and accepted requests.',       icon: 'person-add-outline'    },
  { field: 'email_new_events',      label: 'New events near you',   desc: 'Events matching your interests and radius.',  icon: 'calendar-outline'      },
  { field: 'email_event_reminders', label: 'Event reminders',       desc: 'Reminder emails for events you joined.',      icon: 'notifications-outline' },
  { field: 'email_friend_events',   label: "Friends' new events",   desc: 'When a friend creates a new event.',          icon: 'people-outline'        },
]

const PREF_KEY: Record<PrefField, keyof NonNullable<ReturnType<typeof useAuthStore.getState>['user']>['email_preferences']> = {
  email_friend_requests: 'friend_requests',
  email_new_events:      'new_events',
  email_event_reminders: 'event_reminders',
  email_friend_events:   'friend_events',
}

export default function ProfileScreen() {
  const tabBarHeight = useBottomTabBarHeight()
  const user       = useAuthStore((s) => s.user)
  const logout     = useAuthStore((s) => s.logout)
  const refreshMe  = useAuthStore((s) => s.refreshMe)
  const [saving, setSaving]     = useState<PrefField | null>(null)
  const [prefError, setPrefError] = useState<string | null>(null)
  const [pushSaving, setPushSaving] = useState(false)
  const [profileRefreshing, setProfileRefreshing] = useState(false)
  // dropdowns on the profile, closed by default
  const [emailOpen, setEmailOpen] = useState(false)
  const [pushOpen, setPushOpen] = useState(false)
  const [eventsOpen, setEventsOpen] = useState(false)
  const [exporting, setExporting] = useState(false)

  async function downloadMyData() {
    setExporting(true)
    try {
      const { data } = await api.post('/me/export-link')
      if (data?.url) await Linking.openURL(data.url)
    } catch {
      Alert.alert('Error', 'Could not prepare your data. Please try again.')
    } finally {
      setExporting(false)
    }
  }
  const pushEnabled = user?.push_notifications !== false

  async function togglePref(field: PrefField) {
    if (!user || saving !== null) return
    const key     = PREF_KEY[field]
    const current = user.email_preferences?.[key] ?? true
    setSaving(field)
    setPrefError(null)
    try {
      await api.patch('/me', { [field]: !current })
      await refreshMe()
    } catch {
      setPrefError('Could not save. Try again.')
    } finally {
      setSaving(null)
    }
  }

  async function togglePush() {
    if (!user || pushSaving) return

    setPushSaving(true)
    setPrefError(null)

    try {
      const next = !pushEnabled
      await api.patch('/me', { push_notifications: next })
      await refreshMe()

      if (next) {
        try {
          await syncPushToken(true)
        } catch {}
      } else {
        try {
          await unregisterPushToken()
        } catch {}
      }
    } catch {
      setPrefError('Could not save push setting. Try again.')
    } finally {
      setPushSaving(false)
    }
  }

  if (!user) return null
  const emailPreferences = user.email_preferences ?? {
    friend_requests: true,
    new_events: true,
    event_reminders: true,
    friend_events: true,
  }
  const home = user.home ?? { city: null, country: null }
  const categories = user.categories ?? []

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + 8 }]} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={profileRefreshing} tintColor={palette.accent} colors={[palette.accent]}
          onRefresh={async () => { setProfileRefreshing(true); try { await refreshMe() } catch {} setProfileRefreshing(false) }} />}>

        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.eyebrow}>Profile</Text>
          <Text style={styles.title}>Your account</Text>
        </View>

        {/* Identity card */}
        <View style={styles.card}>
          <Pressable style={styles.cardEditBtn} onPress={() => router.push('/settings' as never)} hitSlop={8} accessibilityLabel="Edit profile & settings">
            <Ionicons name="create-outline" size={15} color={palette.text} />
            <Text style={styles.cardEditText}>Edit</Text>
          </Pressable>
          <View>
            {user.avatar ? (
              <Image source={{ uri: user.avatar }} style={styles.avatar} />
            ) : (
              <View style={styles.avatarFallback}>
                <Text style={styles.avatarInitial}>{user.name.charAt(0).toUpperCase()}</Text>
              </View>
            )}
            {isBirthday(user.birth_date) && (
              <View style={styles.birthdayBadge}>
                <Text style={styles.birthdayBadgeText}>🎂</Text>
              </View>
            )}
          </View>
          <View style={styles.userInfo}>
            <Text style={styles.name}>{user.name}</Text>
            <Text style={styles.email}>{user.email}</Text>
            {user.phone ? (
              <View style={styles.row}>
                <Ionicons name="call-outline" size={12} color={palette.textDim} />
                <Text style={styles.phone}>{user.phone}</Text>
              </View>
            ) : null}
            {user.birth_date ? (
              <View style={styles.row}>
                <Ionicons name="gift-outline" size={12} color={palette.textDim} />
                <Text style={styles.phone}>
                  {new Date(user.birth_date + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
                </Text>
              </View>
            ) : null}
            {home.city ? (
              <>
                <View style={styles.row}>
                  <Ionicons name="location-outline" size={12} color={palette.textDim} />
                  <Text style={styles.phone}>{home.city}{home.country ? `, ${home.country}` : ''}</Text>
                </View>
                <View style={styles.row}>
                  <Ionicons name="navigate-outline" size={12} color={palette.textDim} />
                  <Text style={styles.phone}>{RADIUS_LABELS[user.radius] ?? user.radius}</Text>
                </View>
              </>
            ) : null}
            {/* interests (was a separate card) */}
            {categories.length > 0 && (
              <View style={[styles.tags, { marginTop: 6 }]}>
                {categories.map(cat => (
                  <View key={cat} style={styles.tag}>
                    <Text style={styles.tagText}>{cat.replace('_', ' ')}</Text>
                  </View>
                ))}
              </View>
            )}
            {user.skill_level ? (
              <Text style={[styles.skillText, { marginTop: 2 }]}>
                Level: <Text style={styles.skillValue}>{user.skill_level}</Text>
              </Text>
            ) : null}
          </View>
        </View>

        {/* Alibi stats */}
        <AlibiCard />

        {/* Badges */}
        <BadgeGrid />

        {/* Share profile link */}
        <Pressable style={styles.settingsLink} onPress={() => router.push(`/user/${user.id}` as never)}>
          <Ionicons name="share-social-outline" size={18} color={palette.accent} />
          <Text style={styles.settingsLinkText}>Share profile</Text>
          <Ionicons name="chevron-forward" size={16} color={palette.textDim} />
        </Pressable>

        {/* Edit profile link */}
        <Pressable style={styles.settingsLink} onPress={() => router.push('/settings' as never)}>
          <Ionicons name="settings-outline" size={18} color={palette.accent} />
          <Text style={styles.settingsLinkText}>Edit profile & settings</Text>
          <Ionicons name="chevron-forward" size={16} color={palette.textDim} />
        </Pressable>

        {/* Health: sex, weight, height, body fat, steps, FTP, heart rate zones — BMR, daily energy, AI coach */}
        <Pressable style={styles.settingsLink} onPress={() => router.push('/health' as never)}>
          <Ionicons name="heart-outline" size={18} color="#ff3b30" />
          <Text style={styles.settingsLinkText}>Health settings</Text>
          <Ionicons name="chevron-forward" size={16} color={palette.textDim} />
        </Pressable>

        {/* Connected apps link */}
        <Pressable style={styles.settingsLink} onPress={() => router.push('/connected-apps' as never)}>
          <Ionicons name="link-outline" size={18} color={palette.accent} />
          <Text style={styles.settingsLinkText}>Connected apps</Text>
          <Ionicons name="chevron-forward" size={16} color={palette.textDim} />
        </Pressable>

        {/* Privacy policy — in-app entry path (Huawei App Release Checklist 1.1) */}
        <Pressable style={styles.settingsLink} onPress={() => Linking.openURL('https://fitmeet.fit/privacy')}>
          <Ionicons name="shield-outline" size={18} color={palette.accent} />
          <Text style={styles.settingsLinkText}>Privacy Policy</Text>
          <Ionicons name="open-outline" size={16} color={palette.textDim} />
        </Pressable>

        {/* Data export — "right to access": a short-lived download link opened in the browser */}
        <Pressable style={styles.settingsLink} onPress={downloadMyData} disabled={exporting}>
          <Ionicons name="download-outline" size={18} color={palette.accent} />
          <Text style={styles.settingsLinkText}>Download my data</Text>
          {exporting ? <ActivityIndicator size="small" color={palette.textDim} /> : <Ionicons name="open-outline" size={16} color={palette.textDim} />}
        </Pressable>

        {/* Admin broadcast */}
        {user.is_admin && (
          <Pressable style={styles.settingsLink} onPress={() => router.push('/admin-broadcast' as never)}>
            <Ionicons name="megaphone-outline" size={18} color={palette.accent} />
            <Text style={styles.settingsLinkText}>Broadcast</Text>
            <Ionicons name="chevron-forward" size={16} color={palette.textDim} />
          </Pressable>
        )}

        {/* Admin reports / moderation */}
        {user.is_admin && (
          <Pressable style={styles.settingsLink} onPress={() => router.push('/admin-reports' as never)}>
            <Ionicons name="shield-checkmark-outline" size={18} color={palette.accent} />
            <Text style={styles.settingsLinkText}>Reports</Text>
            <Ionicons name="chevron-forward" size={16} color={palette.textDim} />
          </Pressable>
        )}

        {/* Events shortcuts */}
        <View style={styles.card}>
          <Pressable style={styles.dropHeader} onPress={() => setEventsOpen(v => !v)} hitSlop={6}>
            <Text style={[styles.sectionLabel, { flex: 1, marginBottom: 0 }]}>Events</Text>
            <Ionicons name={eventsOpen ? 'chevron-up' : 'chevron-down'} size={16} color={palette.textDim} />
          </Pressable>
          {eventsOpen && (
            <>
              <Pressable style={styles.linkRow} onPress={() => router.push('/event/my' as never)}>
                <Ionicons name="calendar-outline" size={18} color={palette.accent} />
                <Text style={styles.linkText}>My Events</Text>
                <Ionicons name="chevron-forward" size={16} color={palette.textDim} />
              </Pressable>
              <Pressable style={styles.linkRow} onPress={() => router.push('/event/create' as never)}>
                <Ionicons name="add-circle-outline" size={18} color={palette.accent} />
                <Text style={styles.linkText}>Create New Event</Text>
                <Ionicons name="chevron-forward" size={16} color={palette.textDim} />
              </Pressable>
            </>
          )}
        </View>

        {/* Email preferences */}
        <View style={styles.card}>
          <Pressable style={styles.dropHeader} onPress={() => setEmailOpen(v => !v)} hitSlop={6}>
            <Text style={[styles.sectionLabel, { flex: 1, marginBottom: 0 }]}>Email settings</Text>
            <Text style={styles.dropSummary}>
              {PREF_ROWS.filter(r => emailPreferences[PREF_KEY[r.field]]).length} of {PREF_ROWS.length} on
            </Text>
            <Ionicons name={emailOpen ? 'chevron-up' : 'chevron-down'} size={16} color={palette.textDim} />
          </Pressable>
          {emailOpen && (
          <View style={styles.prefList}>
            {PREF_ROWS.map(({ field, label, desc, icon }) => {
              const enabled  = emailPreferences[PREF_KEY[field]]
              const isSaving = saving === field
              return (
                <View key={field} style={styles.prefRow}>
                  <Ionicons
                    name={icon as 'person-add-outline'}
                    size={17}
                    color={enabled ? palette.accent : palette.textDim}
                    style={styles.prefIcon}
                  />
                  <View style={styles.prefText}>
                    <Text style={styles.prefLabel}>{label}</Text>
                    <Text style={styles.prefDesc}>{desc}</Text>
                  </View>
                  {isSaving ? (
                    <ActivityIndicator size="small" color={palette.accent} />
                  ) : (
                    <Pressable
                      onPress={() => togglePref(field)}
                      disabled={saving !== null}
                      style={[styles.toggle, enabled && styles.toggleOn]}
                    >
                      <View style={[styles.knob, enabled && styles.knobOn]} />
                    </Pressable>
                  )}
                </View>
              )
            })}
          </View>
          )}
          {prefError ? <Text style={styles.errorText}>{prefError}</Text> : null}
        </View>

        {/* Push notifications */}
        <View style={styles.card}>
          <Pressable style={styles.dropHeader} onPress={() => setPushOpen(v => !v)} hitSlop={6}>
            <Text style={[styles.sectionLabel, { flex: 1, marginBottom: 0 }]}>Push notifications</Text>
            <Text style={styles.dropSummary}>{pushEnabled ? 'On' : 'Off'}</Text>
            <Ionicons name={pushOpen ? 'chevron-up' : 'chevron-down'} size={16} color={palette.textDim} />
          </Pressable>
          {pushOpen && (
          <View style={styles.prefList}>
            <View style={styles.prefRow}>
              <Ionicons
                name="phone-portrait-outline"
                size={17}
                color={pushEnabled ? palette.accent : palette.textDim}
                style={styles.prefIcon}
              />
              <View style={styles.prefText}>
                <Text style={styles.prefLabel}>Enable push notifications</Text>
                <Text style={styles.prefDesc}>Friend requests, accepted requests, messages, reminders and new events.</Text>
              </View>
              {pushSaving ? (
                <ActivityIndicator size="small" color={palette.accent} />
              ) : (
                <Pressable onPress={togglePush} style={[styles.toggle, pushEnabled && styles.toggleOn]}>
                  <View style={[styles.knob, pushEnabled && styles.knobOn]} />
                </Pressable>
              )}
            </View>
            {[
              { icon: 'person-add-outline',    label: 'Friend requests',      desc: 'When someone sends you a friend request.' },
              { icon: 'people-outline',        label: 'Friend accepted',      desc: 'When someone accepts your request.' },
              { icon: 'calendar-outline',       label: 'New events near you',  desc: 'Events matching your interests.' },
              { icon: 'notifications-outline',  label: 'Event reminders',      desc: 'Before events you\'ve joined.' },
              { icon: 'chatbubble-outline',     label: 'New messages',         desc: 'When you receive a new message.' },
            ].map(({ icon, label, desc }) => (
              <View key={label} style={styles.prefRow}>
                <Ionicons name={icon as never} size={17} color={palette.textDim} style={styles.prefIcon} />
                <View style={styles.prefText}>
                  <Text style={styles.prefLabel}>{label}</Text>
                  <Text style={styles.prefDesc}>{desc}</Text>
                </View>
                <View style={[styles.toggle, pushEnabled && styles.toggleOn]}>
                  <View style={[styles.knob, pushEnabled && styles.knobOn]} />
                </View>
              </View>
            ))}
          </View>
          )}
        </View>

        {/* About */}
        <Pressable style={styles.settingsLink} onPress={() => router.push('/about' as never)}>
          <Ionicons name="information-circle-outline" size={18} color={palette.accent} />
          <Text style={styles.settingsLinkText}>About</Text>
          <Ionicons name="chevron-forward" size={16} color={palette.textDim} />
        </Pressable>

        {/* Logout */}
        <Pressable
          onPress={async () => {
            await logout()
            router.replace('/welcome')
          }}
          style={styles.logoutBtn}
        >
          <Ionicons name="log-out-outline" size={18} color="#ff9b9b" />
          <Text style={styles.logoutLabel}>Log out</Text>
        </Pressable>

        <Text style={styles.versionLabel}>FitMeet v{Constants.expoConfig?.version ?? '1.0'}</Text>

      </ScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  safe:    { flex: 1, backgroundColor: palette.bg },
  content: { padding: spacing.lg, gap: spacing.md },

  header:  { gap: 2 },
  eyebrow: { color: palette.accent, fontSize: 13, fontWeight: '700', textTransform: 'uppercase' },
  title:   { color: palette.text, fontSize: 20, fontWeight: '800' },

  card: {
    backgroundColor: palette.panel,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: palette.line,
    padding: spacing.md,
    gap: spacing.sm,
  },

  avatar:        { width: 72, height: 72, borderRadius: 18 },
  birthdayBadge: { position: 'absolute', top: -10, left: '50%', marginLeft: -12, backgroundColor: palette.panel, borderRadius: 12, width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: palette.line },
  birthdayBadgeText: { fontSize: 14 },
  avatarFallback: {
    width: 72, height: 72, borderRadius: 18,
    backgroundColor: palette.accent,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarInitial: { color: '#041109', fontSize: 30, fontWeight: '800' },

  userInfo: { gap: 3 },
  name:     { color: palette.text, fontSize: 20, fontWeight: '800' },
  email:    { color: palette.textMuted, fontSize: 14 },
  phone:    { color: palette.textDim, fontSize: 13 },

  row:     { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowText: { color: palette.textMuted, fontSize: 14, flex: 1 },

  sectionLabel: { color: palette.text, fontSize: 15, fontWeight: '800', marginBottom: 4 },

  tags:    { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: {
    borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5,
    borderWidth: 1, borderColor: 'rgba(108,255,47,0.35)',
    backgroundColor: 'rgba(108,255,47,0.07)',
  },
  tagText:    { color: palette.accent, fontSize: 12, fontWeight: '700' },
  skillText:  { color: palette.textMuted, fontSize: 13 },
  skillValue: { color: palette.text, fontWeight: '700' },

  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  linkText: { flex: 1, color: palette.text, fontSize: 15, fontWeight: '600' },

  settingsLink: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: palette.panel, borderRadius: 22,
    borderWidth: 1, borderColor: palette.line, padding: spacing.md,
  },
  settingsLinkText: { flex: 1, color: palette.text, fontSize: 15, fontWeight: '700' },

  cardEditBtn: { position: 'absolute', top: 12, right: 12, zIndex: 2, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1, borderColor: palette.line, backgroundColor: palette.panel },
  cardEditText: { color: palette.text, fontSize: 12, fontWeight: '700' },
  dropHeader:  { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dropSummary: { color: palette.textDim, fontSize: 12, fontWeight: '600' },
  pushHeader:  { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  comingBadge: { backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, borderWidth: 1, borderColor: palette.line },
  comingText:  { color: palette.textDim, fontSize: 11, fontWeight: '600' },

  prefList: { gap: 14 },
  prefRow:  { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  prefIcon: { marginTop: 1, width: 20 },
  prefText: { flex: 1, gap: 2 },
  prefLabel:{ color: palette.text, fontSize: 14, fontWeight: '700' },
  prefDesc: { color: palette.textDim, fontSize: 12 },

  toggle: {
    width: 48, height: 28, borderRadius: 999,
    backgroundColor: palette.panelRaised,
    borderWidth: 1, borderColor: palette.line,
    justifyContent: 'center', paddingHorizontal: 3,
  },
  toggleOn: { backgroundColor: palette.accent, borderColor: palette.accent },
  knob: {
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: palette.textDim,
  },
  knobOn: { backgroundColor: '#041109', alignSelf: 'flex-end' },

  errorText:  { color: '#f87171', fontSize: 12, marginTop: 4 },

  logoutBtn: {
    height: 52, borderRadius: 18,
    backgroundColor: 'rgba(255,107,107,0.08)',
    borderWidth: 1, borderColor: 'rgba(255,107,107,0.18)',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
  },
  logoutLabel: { color: '#ff9b9b', fontSize: 15, fontWeight: '700' },
  versionLabel: { textAlign: 'center', color: palette.textDim, fontSize: 11, marginTop: 16, opacity: 0.5 },
})
