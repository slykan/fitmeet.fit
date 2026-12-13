<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Event;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class MomentsController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $page    = max(1, (int) $request->query('page', 1));
        $perPage = 18;

        $moments = Event::query()
            ->where('is_private', false)
            ->where(fn ($q) => $q->whereNotNull('moment_image_path')->orWhere('moment_video_status', 'ready'))
            ->where('start_at', '<', now())
            ->orderByDesc('start_at')
            ->select('id', 'title', 'moment_image_path', 'moment_cover_x', 'moment_cover_y', 'moment_video_path', 'moment_video_poster_path', 'moment_video_status', 'moment_video_duration', 'category', 'start_at', 'user_id')
            ->paginate($perPage, ['*'], 'page', $page);

        return response()->json([
            'data' => $moments->map(fn ($e) => [
                'id'        => $e->id,
                'title'     => $e->title,
                'image_url' => $e->moment_image_path
                    ? url('/storage/' . $e->moment_image_path)
                    : ($e->moment_video_poster_path ? url('/storage/' . $e->moment_video_poster_path) : null),
                'video_url' => $e->moment_video_status === 'ready' && $e->moment_video_path ? url('/storage/' . $e->moment_video_path) : null,
                'video_poster_url' => $e->moment_video_poster_path ? url('/storage/' . $e->moment_video_poster_path) : null,
                'video_duration' => $e->moment_video_duration !== null ? (float) $e->moment_video_duration : null,
                'cover'     => [
                    'x' => $e->moment_cover_x ?? 0.5,
                    'y' => $e->moment_cover_y ?? 0.5,
                ],
                'category'  => $e->category?->value,
                'start_at'  => $e->start_at->toIso8601String(),
            ]),
            'has_more' => $moments->hasMorePages(),
        ]);
    }
}
