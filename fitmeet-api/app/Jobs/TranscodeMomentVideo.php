<?php

namespace App\Jobs;

use App\Models\Event;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

/**
 * Moment video: skrati na max 60 s, 720p (kraća stranica), H.264 + AAC, faststart, i naslovna sličica.
 * Pokreće se odmah nakon odgovora (dispatchAfterResponse); ako to ne uspije, cron queue:work ga pokupi.
 */
class TranscodeMomentVideo implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable;

    public int $timeout = 600;
    public int $tries = 1;

    public const MAX_SECONDS = 60;

    public function __construct(public int $eventId) {}

    public function handle(): void
    {
        $event = Event::find($this->eventId);
        if (! $event || ! $event->moment_video_raw_path) {
            return;
        }

        $raw = Storage::disk('local')->path($event->moment_video_raw_path);
        if (! is_file($raw)) {
            $event->update(['moment_video_status' => 'failed', 'moment_video_raw_path' => null]);
            return;
        }

        $disk = Storage::disk('public');
        $base = 'moments/videos/' . $event->id . '-' . Str::random(10);
        $disk->makeDirectory('moments/videos');
        $mp4 = $disk->path($base . '.mp4');
        $jpg = $disk->path($base . '.jpg');

        $ffmpeg = config('services.ffmpeg.bin', '/usr/bin/ffmpeg');
        $ffprobe = config('services.ffmpeg.probe', '/usr/bin/ffprobe');

        $duration = (float) trim((string) shell_exec(escapeshellarg($ffprobe) . ' -v error -show_entries format=duration -of csv=p=0 ' . escapeshellarg($raw) . ' 2>/dev/null'));

        // kraća stranica 720 px, uspravni i položeni video zadržavaju omjer
        $scale = "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'";
        $cmd = escapeshellarg($ffmpeg) . ' -y -v error -i ' . escapeshellarg($raw)
            . ' -t ' . self::MAX_SECONDS
            . ' -vf ' . escapeshellarg($scale . ',fps=30')
            . ' -c:v libx264 -preset veryfast -crf 26 -maxrate 3M -bufsize 6M -pix_fmt yuv420p'
            . ' -c:a aac -b:a 96k -ac 2 -movflags +faststart ' . escapeshellarg($mp4) . ' 2>&1';
        exec($cmd, $out, $code);

        if ($code !== 0 || ! is_file($mp4) || filesize($mp4) < 1000) {
            Log::warning('Moment video transcode failed', ['event' => $event->id, 'out' => implode("\n", array_slice($out, -5))]);
            @unlink($mp4);
            @unlink($raw);
            $event->update(['moment_video_status' => 'failed', 'moment_video_raw_path' => null]);
            return;
        }

        $at = $duration > 2 ? 1 : 0;
        exec(escapeshellarg($ffmpeg) . ' -y -v error -ss ' . $at . ' -i ' . escapeshellarg($mp4) . ' -frames:v 1 -q:v 3 ' . escapeshellarg($jpg) . ' 2>&1');

        // stari video makni tek kad je novi gotov
        foreach ([$event->moment_video_path, $event->moment_video_poster_path] as $old) {
            if ($old) {
                $disk->delete($old);
            }
        }
        @unlink($raw);

        $event->update([
            'moment_video_path'        => $base . '.mp4',
            'moment_video_poster_path' => is_file($jpg) ? $base . '.jpg' : null,
            'moment_video_raw_path'    => null,
            'moment_video_status'      => 'ready',
            'moment_video_duration'    => $duration > 0 ? min($duration, self::MAX_SECONDS) : null,
        ]);
    }
}
