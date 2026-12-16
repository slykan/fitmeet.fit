<?php

use App\Jobs\SendPushNotification;
use App\Jobs\SendStartedEventNotifications;
use App\Mail\EventReminderMail;
use App\Models\ActivityRoute;
use App\Models\Event;
use App\Models\EventLocationPoint;
use App\Models\EventReminder;
use App\Models\User;
use App\Models\ProviderConnection;
use App\Services\BadgeService;
use App\Services\GpxElevationEnricher;
use App\Services\HuaweiSyncService;
use App\Services\TrainingSyncService;
use Illuminate\Foundation\Inspiring;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Schedule;
use Illuminate\Support\Facades\Storage;

Artisan::command('gpx:embed-elevation', function () {
    $enricher = app(GpxElevationEnricher::class);
    $enriched = 0;
    $skipped = 0;

    ActivityRoute::query()->whereNotNull('gpx_path')->chunkById(50, function ($routes) use ($enricher, &$enriched, &$skipped) {
        foreach ($routes as $route) {
            if (! Storage::disk('public')->exists($route->gpx_path)) {
                $skipped++;
                continue;
            }
            $xml = Storage::disk('public')->get($route->gpx_path);
            $result = $enricher->embed($xml);
            if ($result === null) {
                $skipped++;
                continue;
            }
            Storage::disk('public')->put($route->gpx_path, $result);
            $enriched++;
            $this->line("route #{$route->id}: embedded elevation");
        }
    });

    // Events that don't share a gpx_path with one of the routes above (e.g. private events).
    $routeGpxPaths = ActivityRoute::query()->whereNotNull('gpx_path')->pluck('gpx_path')->all();
    Event::query()->whereNotNull('gpx_path')->whereNotIn('gpx_path', $routeGpxPaths)
        ->chunkById(50, function ($events) use ($enricher, &$enriched, &$skipped) {
            foreach ($events as $event) {
                if (! Storage::disk('public')->exists($event->gpx_path)) {
                    $skipped++;
                    continue;
                }
                $xml = Storage::disk('public')->get($event->gpx_path);
                $result = $enricher->embed($xml);
                if ($result === null) {
                    $skipped++;
                    continue;
                }
                Storage::disk('public')->put($event->gpx_path, $result);
                $enriched++;
                $this->line("event #{$event->id}: embedded elevation");
            }
        });

    $this->info("Done. Embedded: {$enriched}, skipped (already had elevation / no file / lookup failed): {$skipped}.");
})->purpose('Backfill elevation into existing GPX files that are missing it');

Artisan::command('inspire', function () {
    $this->comment(Inspiring::quote());
})->purpose('Display an inspiring quote');

Artisan::command('reminders:send', function () {
    $reminders = EventReminder::with(['user', 'event'])
        ->whereNull('sent_at')
        ->where('remind_at', '<=', now())
        ->get();

    foreach ($reminders as $reminder) {
        if ($reminder->event->status !== 'active') {
            $reminder->update(['sent_at' => now()]);
            continue;
        }

        if ($reminder->user->email_event_reminders) {
            try {
                Mail::to($reminder->user->email)->send(new EventReminderMail($reminder));
            } catch (\Throwable $e) {
                $this->error("Failed reminder #{$reminder->id}: {$e->getMessage()}");
            }
        }

        SendPushNotification::dispatch(
            [$reminder->user_id],
            'Event reminder',
            $reminder->event->title,
            [
                'type' => 'event_reminder',
                'event_id' => $reminder->event_id,
                'remind_offset' => $reminder->remind_offset,
            ],
        );

        $reminder->update(['sent_at' => now()]);
    }

    $this->info("Sent {$reminders->count()} reminder(s).");
})->purpose('Send pending event reminder emails');

Schedule::command('reminders:send')->everyFifteenMinutes();

Artisan::command('events:send-started', function () {
    $events = Event::query()
        ->where('status', 'active')
        ->where('start_at', '<=', now()->addMinutes(25))
        ->where('start_at', '>=', now()->addMinutes(20))
        ->whereNotExists(function ($query) {
            $query->selectRaw('1')
                ->from('event_notifications')
                ->whereColumn('event_notifications.event_id', 'events.id')
                ->where('event_notifications.type', 'event_started')
                ->limit(1);
        })
        ->get();

    foreach ($events as $event) {
        SendStartedEventNotifications::dispatch($event);
    }

    $this->info("Dispatched {$events->count()} event(s) starting soon.");

    // Early arrivals (automatic check-in, present_at set before check-in opened) are
    // checked in as soon as it opens — not only when "Starting soon" goes out, which
    // misses them if that push already went (e.g. the event was moved later).
    $early = \DB::table('event_participants')
        ->join('events', 'events.id', '=', 'event_participants.event_id')
        ->join('users', 'users.id', '=', 'event_participants.user_id')
        ->where('event_participants.status', 'joined')
        ->whereNotNull('event_participants.present_at')
        ->whereNull('event_participants.checked_in_at')
        ->where('users.auto_check_in', true)
        ->where('events.status', 'active')
        ->where('events.start_at', '<=', now()->addMinutes(30))
        ->where('events.start_at', '>', now()->subHours(26))
        ->get(['event_participants.event_id', 'event_participants.user_id']);

    foreach ($early as $row) {
        $event = Event::find($row->event_id);
        if ($event && now()->lte(\App\Services\AutoCheckIn::window($event)[1])) {
            \App\Services\AutoCheckIn::checkIn($event, (int) $row->user_id);
        }
    }
})->purpose('Send notifications before joined events start');

Schedule::command('events:send-started')->everyMinute();

Artisan::command('moments:send-reminders', function () {
    $window = now()->subMinutes(15);

    // Fire after event ends: start_at + duration_minutes (0 treated as null → 120 min fallback)
    $events = Event::query()
        ->where('status', 'active')
        ->where('is_private', false)
        ->whereNull('moment_image_path')
        ->whereRaw("DATE_ADD(start_at, INTERVAL COALESCE(NULLIF(duration_minutes, 0), 120) MINUTE) <= UTC_TIMESTAMP()")
        ->whereRaw("DATE_ADD(start_at, INTERVAL COALESCE(NULLIF(duration_minutes, 0), 120) MINUTE) > ?", [$window])
        ->with('organizer')
        ->get();

    foreach ($events as $event) {
        if (! $event->organizer) continue;

        $notification = \App\Models\EventNotification::firstOrCreate([
            'user_id'  => $event->user_id,
            'event_id' => $event->id,
            'type'     => 'moment_reminder',
        ]);

        if (! $notification->wasRecentlyCreated) continue;

        SendPushNotification::dispatch(
            [$event->user_id],
            '📸 Add your Moment!',
            "How did {$event->title} go? Upload a photo to Moments.",
            [
                'type'     => 'moment_reminder',
                'event_id' => $event->id,
            ],
        );
    }

    $this->info("Sent moment reminders for {$events->count()} event(s).");
})->purpose('Send moment upload reminders to organizers after events end');

Schedule::command('moments:send-reminders')->everyFifteenMinutes();

Artisan::command('birthday:send', function () {
    $todayUtc  = now()->utc();
    $todayMonth = (int) $todayUtc->format('m');
    $todayDay   = (int) $todayUtc->format('d');
    $todayDate  = $todayUtc->toDateString();

    // Find users whose birthday is today (day + month match), not yet notified today,
    // and whose estimated local hour is between 8 and 9.
    // Timezone is approximated from home_lng: offset_hours = round(lng / 15).
    // We send when UTC_hour == (8 - offset + 24) % 24, i.e. when it's ~8 AM locally.
    $currentUtcHour = (int) $todayUtc->format('H');

    $users = \App\Models\User::whereNotNull('birth_date')
        ->whereMonth('birth_date', $todayMonth)
        ->whereDay('birth_date', $todayDay)
        ->where(fn ($q) => $q->whereNull('birthday_notified_date')
            ->orWhereDate('birthday_notified_date', '<', $todayDate))
        ->get();

    $sent = 0;
    foreach ($users as $user) {
        $lng    = $user->home_lng ?? 0;
        $offset = (int) round($lng / 15);
        $localHour = (($currentUtcHour + $offset) % 24 + 24) % 24;

        if ($localHour < 8 || $localHour >= 9) continue;

        \App\Jobs\SendPushNotification::dispatch(
            [$user->id],
            '🎂 Happy Birthday, ' . $user->name . '!',
            'Wishing you a wonderful day full of movement and joy. — FitMeet.Fit 🎉',
            ['type' => 'birthday'],
        );

        \App\Models\Announcement::create([
            'sent_by'        => null,
            'title'          => '🎂 Happy Birthday, ' . $user->name . '!',
            'body'           => "Wishing you a wonderful day full of movement, great people, and joy.\n\nWith warmth — the FitMeet.Fit team 🎉",
            'data'           => ['type' => 'birthday'],
            'target_user_id' => $user->id,
        ]);

        // Friends (accepted requests either way) get a heads-up with a link to the profile.
        $friendIds = \App\Models\FriendRequest::where('status', 'accepted')
            ->where(fn ($q) => $q->where('sender_id', $user->id)->orWhere('receiver_id', $user->id))
            ->get(['sender_id', 'receiver_id'])
            ->map(fn ($r) => $r->sender_id === $user->id ? $r->receiver_id : $r->sender_id)
            ->unique()->values()->all();

        if ($friendIds) {
            $title = "🎂 Today is {$user->name}'s birthday";
            $body  = 'Send a message and make their day. 🎉';
            $data  = ['type' => 'friend_birthday', 'user_id' => $user->id];

            \App\Jobs\SendPushNotification::dispatch($friendIds, $title, $body, $data);

            foreach ($friendIds as $friendId) {
                \App\Models\Announcement::create([
                    'sent_by'        => null,
                    'title'          => $title,
                    'body'           => $body,
                    'data'           => $data,
                    'target_user_id' => $friendId,
                ]);
            }
        }

        $user->update(['birthday_notified_date' => $todayDate]);
        $sent++;
    }

    $this->info("Sent birthday notifications to {$sent} user(s).");
})->purpose('Send birthday push notifications around 8 AM local time');

Schedule::command('birthday:send')->hourly();

Artisan::command('strava:subscribe-webhook', function () {
    $res = \Illuminate\Support\Facades\Http::asForm()->post('https://www.strava.com/api/v3/push_subscriptions', [
        'client_id'     => config('services.strava.client_id'),
        'client_secret' => config('services.strava.client_secret'),
        'callback_url'  => config('app.url') . '/api/strava/webhook',
        'verify_token'  => config('services.strava.webhook_verify_token'),
    ]);

    if ($res->successful()) {
        $this->info('Subscribed: ' . json_encode($res->json()));
    } else {
        $this->error('Failed: ' . $res->body());
    }
})->purpose('Register the Strava webhook subscription (run once per environment)');

Artisan::command('location-points:prune', function () {
    $deleted = EventLocationPoint::where('recorded_at', '<', now()->subDays(90))->delete();
    $this->info("Pruned {$deleted} old location point(s).");
})->purpose('Delete event location points older than 90 days');

Schedule::command('location-points:prune')->daily();

// Huawei Health has no webhook (unlike Strava, which pushes activity events in
// real time) — new trainings only ever showed up after a manual "Resync" tap
// or a fresh connect. Poll every connected account periodically instead.
Artisan::command('huawei:sync', function () {
    $huawei = app(HuaweiSyncService::class);
    $sync   = app(TrainingSyncService::class);

    $connections = ProviderConnection::where('provider', 'huawei')->get();
    $synced = 0;

    foreach ($connections as $connection) {
        // Revoked for more than 2 days: the refresh token is dead for good (Huawei 1203/31204) and
        // only a new authorization helps — stop polling it every 15 min and filling the log.
        if ($connection->status === ProviderConnection::REVOKED && $connection->status_changed_at?->lt(now()->subDays(2))) {
            continue;
        }
        try {
            // Paused connections (revoked / Health Kit off) get a live re-check each poll,
            // so one that recovers resumes syncing without the user doing anything.
            if (in_array($connection->status, [ProviderConnection::REVOKED, ProviderConnection::UNAVAILABLE], true)) {
                $huawei->verify($connection);
                $connection->refresh();
            }
            $synced += $huawei->backfillHuawei($connection, $sync, background: true);
        } catch (\Throwable $e) {
            $this->error("Huawei sync failed for connection #{$connection->id}: {$e->getMessage()}");
        }
    }

    $this->info("Synced {$synced} Huawei training(s) across {$connections->count()} connection(s).");
})->purpose('Poll Huawei Health for new activities on all connected accounts');

// Single lightweight request per connection (see HuaweiSyncService::backfillHuawei) —
// safe to run as often as the app's other polling schedules (reminders:send,
// moments:send-reminders), unlike Strava's per-activity-detail backfill.
Schedule::command('huawei:sync')->everyFifteenMinutes();

Artisan::command('badges:backfill', function () {
    $badgeService = app(BadgeService::class);
    $granted = 0;

    User::query()->chunkById(200, function ($users) use ($badgeService, &$granted) {
        foreach ($users as $user) {
            $granted += count($badgeService->evaluate($user, notify: false));
        }
    });

    $this->info("Backfill complete. Granted {$granted} badge(s).");
})->purpose('Silently grant already-earned badges to existing users (no push notifications)');

// Strava history + full detail (splits, laps, power, streams for charts) for the last
// N days. Lists missing activities (cheap: 100 per call), then queues one detail job
// per training, spaced out; the jobs also back off near Strava's rate limit.
Artisan::command('strava:import-history {--days=365} {--user=}', function () {
    $strava = app(\App\Services\StravaClient::class);
    $sync = app(TrainingSyncService::class);
    $after = now()->subDays((int) $this->option('days'));

    $connections = ProviderConnection::where('provider', 'strava')
        ->when($this->option('user'), fn ($q, $id) => $q->where('user_id', $id))
        ->with('user')
        ->get();

    $listed = 0;
    foreach ($connections as $connection) {
        $token = $strava->freshToken($connection);
        if (!$token || !$connection->user) {
            $this->warn("Connection #{$connection->id}: no valid token, skipped.");
            continue;
        }
        for ($page = 1; $page <= 20; $page++) {
            $res = $strava->get($token, 'athlete/activities', ['after' => $after->getTimestamp(), 'per_page' => 100, 'page' => $page]);
            if (!$res->successful()) {
                $this->warn("Connection #{$connection->id}: list failed (HTTP {$res->status()}).");
                break;
            }
            $activities = $res->json() ?? [];
            $known = \App\Models\Training::where('provider', 'strava')
                ->whereIn('external_id', array_map(fn ($a) => (string) $a['id'], $activities))
                ->pluck('external_id')->all();
            foreach ($activities as $activity) {
                // Existing trainings keep their detail-level fields (the list has no calories…).
                if (in_array((string) $activity['id'], $known, true)) {
                    continue;
                }
                if ($sync->storeStravaActivity($connection->user, $activity)) {
                    $listed++;
                }
            }
            if (count($activities) < 100) {
                break;
            }
        }
    }

    $queued = 0;
    \App\Models\Training::where('provider', 'strava')
        ->where('started_at', '>=', $after)
        ->when($this->option('user'), fn ($q, $id) => $q->where('user_id', $id))
        ->where(fn ($q) => $q->doesntHave('detail')
            ->orWhereHas('detail', fn ($d) => $d->whereNull('details_fetched_at')->orWhereNull('streams_fetched_at')))
        ->orderByDesc('started_at')
        ->pluck('id')
        ->each(function ($id) use (&$queued) {
            // ~4 calls/min from this import, well under 100 per 15 min.
            \App\Jobs\FetchStravaTrainingDetails::dispatch($id)->delay(now()->addSeconds($queued * 30));
            $queued++;
        });

    $this->info("Listed {$listed} activit(y/ies); queued detail import for {$queued} training(s).");
})->purpose('Import the last N days of Strava activities with full detail and streams');

// Dijagnostika jedne HUAWEI Health veze: što Huawei vraća (bez tokena) i što je FitMeet spremio.
// Primjer: php artisan huawei:diag 23 --days=2
Artisan::command('huawei:diag {connection} {--days=2}', function () {
    $c = \App\Models\ProviderConnection::where('provider', 'huawei')->find($this->argument('connection'));
    if (!$c) {
        $this->error('Nema te Huawei veze.');
        return;
    }
    $this->line("Veza {$c->id}, korisnik {$c->user_id}, status {$c->status}, spojena {$c->connected_at}");
    $tok = app(\App\Services\HuaweiSyncService::class)->ensureFreshToken($c);
    if (!$tok) {
        $this->error('Osvježavanje tokena nije uspjelo.');
        return;
    }
    $h = ['x-client-id' => config('services.huawei.client_id')];
    $base = 'https://health-api.cloud.huawei.com/healthkit/';

    $p = \Illuminate\Support\Facades\Http::withToken($tok)->withHeaders($h)->get($base . 'v1/profile/privacyRecords');
    $this->line("PRIVACY HTTP {$p->status()}: " . $p->body());

    $days = (int) $this->option('days');
    $a = \Illuminate\Support\Facades\Http::withToken($tok)->withHeaders($h)->get($base . 'v2/activityRecords', [
        'startTime' => now()->subDays($days)->getTimestampMs(),
        'endTime'   => now()->getTimestampMs(),
    ]);
    $r = (array) ($a->json('activityRecord') ?? []);
    $this->line("ACTIVITY HTTP {$a->status()}, zapisa u Huawei oblaku (zadnjih {$days} d): " . count($r));
    foreach ($r as $x) {
        $this->line('  ' . date('d.m. H:i', (int) (($x['startTime'] ?? 0) / 1000)) . ' tip ' . ($x['activityType'] ?? '?') . ' id ' . ($x['id'] ?? '?'));
    }
    if (!$a->successful()) {
        $this->line('  ' . substr($a->body(), 0, 400));
    }

    $saved = \App\Models\Training::where('user_id', $c->user_id)->where('provider', 'huawei')
        ->where('started_at', '>=', now()->subDays($days))->orderByDesc('started_at')->get(['started_at', 'category', 'external_id']);
    $this->line('Spremljeno u FitMeet (zadnjih ' . $days . ' d): ' . $saved->count());
    foreach ($saved as $s) {
        $category = $s->category instanceof \BackedEnum ? $s->category->value : (string) $s->category;
        $this->line('  ' . $s->started_at . ' ' . $category . ' id ' . $s->external_id);
    }
})->purpose('Diagnose one HUAWEI Health connection (no tokens printed)');

// Health: once a night, recalculate yesterday (trainings synced after midnight still count) and
// freeze it in health_days — later weight/profile changes don't rewrite past days.
Artisan::command('health:close-day {--date=}', function () {
    $tz = \App\Services\HealthProfile::tz();
    $day = $this->option('date') ? \Carbon\Carbon::parse($this->option('date'), $tz) : now($tz)->subDay();
    $n = 0;
    User::whereNotNull('weight_kg')->whereNotNull('height_cm')->whereNotNull('sex')->whereNotNull('birth_date')
        ->chunkById(200, function ($users) use ($day, &$n) {
            foreach ($users as $u) {
                \App\Services\HealthProfile::day($u, $day, null, true);
                $n++;
            }
        });
    $this->info("health_days {$day->toDateString()}: {$n} users");
})->purpose('Recalculate and freeze yesterday\'s Health energy snapshot');
Schedule::command('health:close-day')->dailyAt('03:00')->timezone(config('app.event_timezone', 'Europe/Zagreb'));

// Moment video koji je zapeo u "processing" (npr. obrada nakon odgovora nije prošla): ponovi jednom preko queuea.
Schedule::call(function () {
    Event::where('moment_video_status', 'processing')
        ->whereNotNull('moment_video_raw_path')
        ->where('updated_at', '<', now()->subMinutes(10))
        ->each(function (Event $e) {
            $e->touch();
            \App\Jobs\TranscodeMomentVideo::dispatch($e->id);
        });
})->everyTenMinutes()->name('moment-video-retry')->withoutOverlapping();

// Video montaža Momentsa (admin → /admin/moments-video): uzme najstariji video u redu i renderira ga ffmpegom.
Artisan::command('moments:video-red', function () {
    // zapelo (npr. restart servera) → označi kao neuspjelo
    \App\Models\MomentVideo::where('status', 'rendering')->where('updated_at', '<', now()->subMinutes(45))
        ->update(['status' => 'failed', 'error' => 'Render je prekinut (više od 45 min bez napretka).']);

    $video = \App\Models\MomentVideo::where('status', 'queued')->oldest()->first();
    if (! $video) {
        return;
    }
    $video->update(['status' => 'rendering', 'progress' => 1, 'error' => null]);

    $disk = Storage::disk('public');
    $ids = $video->event_ids ?? [];
    $events = Event::whereIn('id', $ids)->where('is_private', false)->get()->keyBy('id');
    $items = [];
    foreach ($ids as $id) {
        $e = $events->get($id);
        if (! $e) {
            continue;
        }
        $slika = $e->moment_image_path ?: $e->moment_video_poster_path;
        if (! $slika || ! $disk->exists($slika)) {
            continue;
        }
        $vid = $e->moment_video_status === 'ready' && $e->moment_video_path && $disk->exists($e->moment_video_path) ? $disk->path($e->moment_video_path) : null;
        $items[] = [
            'img'   => $disk->path($slika),
            'video' => $vid,
            'dur'   => $e->moment_video_duration !== null ? (float) $e->moment_video_duration : null,
            'cx'    => $e->moment_cover_x ?? 0.5,
            'cy'    => $e->moment_cover_y ?? 0.5,
            // naslovi su opcija: u videu su slike iz više evenata
            'title' => $video->titles ? (string) $e->title : '',
            'date'  => $video->titles ? $e->start_at?->format('M j, Y') : null,
        ];
    }
    if ($video->shuffle) {
        shuffle($items);
    }

    $tmp = storage_path('app/moments-video-tmp/' . $video->id);
    $disk->makeDirectory('moments/exports');
    $rel = 'moments/exports/' . $video->id . '-' . \Illuminate\Support\Str::random(12) . '.mp4';
    $zadnji = 0;
    try {
        if (count($items) < 2) {
            throw new RuntimeException('Odabrani Momentsi više nisu dostupni.');
        }
        $renderer = new \App\Services\MomentsVideo\Renderer(config('services.ffmpeg.bin', '/usr/bin/ffmpeg'));
        $trajanje = $renderer->render($items, $video->format, $disk->path($rel), $tmp, function (int $p) use ($video, &$zadnji) {
            if ($p - $zadnji >= 3 || $p === 100) {
                $zadnji = $p;
                $video->update(['progress' => $p]);
            }
        }, $video->id, \App\Services\MomentsVideo\Glazba::put($video->music));
        $video->update(['status' => 'ready', 'progress' => 100, 'path' => $rel, 'duration' => $trajanje, 'size' => $disk->size($rel)]);
        $this->info("Video {$video->id}: " . round($trajanje, 1) . ' s');
    } catch (\Throwable $ex) {
        $disk->delete($rel);
        $video->update(['status' => 'failed', 'error' => $ex->getMessage()]);
        report($ex);
    } finally {
        \Illuminate\Support\Facades\File::deleteDirectory($tmp);
    }
})->purpose('Renderira sljedeći Moments video iz reda');

Schedule::command('moments:video-red')->everyMinute()->withoutOverlapping(60)->runInBackground();
