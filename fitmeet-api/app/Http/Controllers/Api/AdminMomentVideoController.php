<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Event;
use App\Models\MomentVideo;
use App\Services\MomentsVideo\Glazba;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

/**
 * Admin: video montaža Momentsa (MP4 sa znakom FitMeet). Render radi naredba moments:video-red (scheduler svake minute).
 */
class AdminMomentVideoController extends Controller
{
    /** Svi javni Momentsi za odabir (najnoviji prvi). */
    public function moments(): JsonResponse
    {
        $moments = Event::query()
            ->where('is_private', false)
            ->where(fn ($q) => $q->whereNotNull('moment_image_path')->orWhere('moment_video_status', 'ready'))
            ->where('start_at', '<', now())
            ->orderByDesc('start_at')
            ->get(['id', 'title', 'moment_image_path', 'moment_video_path', 'moment_video_poster_path', 'moment_video_status', 'moment_video_duration', 'start_at'])
            ->map(fn ($e) => [
                'id'        => $e->id,
                'title'     => $e->title,
                'image_url' => $e->moment_image_path
                    ? url('/storage/' . $e->moment_image_path)
                    : ($e->moment_video_poster_path ? url('/storage/' . $e->moment_video_poster_path) : null),
                'is_video'  => $e->moment_video_status === 'ready' && (bool) $e->moment_video_path,
                'start_at'  => $e->start_at->toIso8601String(),
            ]);

        return response()->json($moments);
    }

    public function index(): JsonResponse
    {
        return response()->json(MomentVideo::latest()->limit(30)->get()->map(fn ($v) => $this->prikaz($v)));
    }

    public function show(MomentVideo $video): JsonResponse
    {
        return response()->json($this->prikaz($video));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'event_ids'   => ['required', 'array', 'min:2', 'max:200'],
            'event_ids.*' => ['integer', 'distinct'],
            'format'      => ['required', 'in:9x16,16x9'],
            'shuffle'     => ['boolean'],
            'titles'      => ['boolean'],
            'music'       => ['nullable', 'in:' . implode(',', Glazba::kljucevi())],
        ]);

        if (MomentVideo::whereIn('status', ['queued', 'rendering'])->count() >= 3) {
            return response()->json(['message' => 'Already 3 videos waiting, try again when one is done.'], 429);
        }

        $video = MomentVideo::create([
            'user_id'   => $request->user()->id,
            'format'    => $data['format'],
            'event_ids' => array_values($data['event_ids']),
            'shuffle'   => $data['shuffle'] ?? true,
            'titles'    => $data['titles'] ?? false,
            'music'     => $data['music'] ?? 'good-days',
            'status'    => 'queued',
            'key'       => Str::random(32),
        ]);

        return response()->json($this->prikaz($video), 201);
    }

    public function destroy(MomentVideo $video): JsonResponse
    {
        if ($video->status === 'rendering') {
            return response()->json(['message' => 'Video is rendering, delete it when it is done.'], 409);
        }
        if ($video->path) {
            Storage::disk('public')->delete($video->path);
        }
        $video->delete();

        return response()->json(['ok' => true]);
    }

    /** Popis glazbe za odabir (s linkom za preslušavanje). */
    public function music(): JsonResponse
    {
        return response()->json(collect(Glazba::PJESME)->map(fn ($p, $slug) => [
            'slug'        => $slug,
            'title'       => $p['title'],
            'artist'      => $p['artist'],
            'preview_url' => url('/api/moment-music/' . $slug),
        ])->values());
    }

    /** Preslušavanje pjesme (javno: <audio> ne šalje Bearer token; samo pjesme s popisa, besplatne licence). */
    public function musicFile(string $slug): BinaryFileResponse
    {
        $put = Glazba::put($slug);
        abort_unless($put, 404);

        return response()->file($put, ['Content-Type' => 'audio/mpeg', 'Cache-Control' => 'public, max-age=86400']);
    }

    /** Javno preuzimanje uz tajni ključ (preglednik ne šalje Bearer token na običnom linku). */
    public function download(Request $request, MomentVideo $video): BinaryFileResponse
    {
        abort_unless($video->status === 'ready' && $video->path && hash_equals($video->key, (string) $request->query('k')), 404);
        $path = Storage::disk('public')->path($video->path);
        abort_unless(is_file($path), 404);
        $ime = 'fitmeet-moments-' . $video->format . '-' . $video->created_at->format('Y-m-d') . '-' . $video->id . '.mp4';

        return response()->download($path, $ime, ['Content-Type' => 'video/mp4']);
    }

    private function prikaz(MomentVideo $v): array
    {
        return [
            'id'           => $v->id,
            'format'       => $v->format,
            'count'        => count($v->event_ids ?? []),
            'status'       => $v->status,
            'progress'     => $v->progress,
            'duration'     => $v->duration,
            'size'         => $v->size,
            'error'        => $v->status === 'failed' ? Str::limit((string) $v->error, 300) : null,
            'preview_url'  => $v->status === 'ready' && $v->path ? url('/storage/' . $v->path) : null,
            'download_url' => $v->downloadUrl(),
            'music'        => $v->music,
            'description'  => Glazba::opis($v->music, $v->format),
            'created_at'   => $v->created_at,
        ];
    }
}
