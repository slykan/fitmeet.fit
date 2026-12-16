<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/**
 * Video montaža Momentsa (MP4 za YouTube / Reels / dijeljenje), radi App\Services\MomentsVideo\Renderer.
 */
class MomentVideo extends Model
{
    protected $fillable = ['user_id', 'format', 'event_ids', 'shuffle', 'titles', 'music', 'status', 'progress', 'path', 'key', 'duration', 'size', 'error'];

    protected $casts = [
        'event_ids' => 'array',
        'shuffle'   => 'boolean',
        'titles'    => 'boolean',
        'duration'  => 'float',
    ];

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function downloadUrl(): ?string
    {
        return $this->status === 'ready' ? url('/api/moment-videos/' . $this->id . '/download?k=' . $this->key) : null;
    }
}
