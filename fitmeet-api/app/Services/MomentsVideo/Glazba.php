<?php

namespace App\Services\MomentsVideo;

/**
 * Glazba za Moments video (Free To Use, freetouse.com): besplatna uz navođenje u opisu videa
 * (izvođač, naziv i link freetouse.com/music). Datoteke su u assets/glazba/{slug}.mp3.
 */
class Glazba
{
    public const NEMA = 'none';

    public const PJESME = [
        'good-days'   => ['title' => 'Good Days',   'artist' => 'Aylex'],
        'mood'        => ['title' => 'Mood',        'artist' => 'Sunova'],
        'overdrive'   => ['title' => 'Overdrive',   'artist' => 'Nebulite'],
        'city-lights' => ['title' => 'City Lights', 'artist' => 'Aylex'],
        'blast'       => ['title' => 'Blast',       'artist' => 'Aylex'],
        'creamy'      => ['title' => 'Creamy',      'artist' => 'Aylex'],
    ];

    /** Dopuštene vrijednosti za validaciju (pjesme + bez glazbe). */
    public static function kljucevi(): array
    {
        return [...array_keys(self::PJESME), self::NEMA];
    }

    /** Put do mp3 ili null kad je video bez glazbe (ili nepoznata pjesma). */
    public static function put(?string $slug): ?string
    {
        if (! $slug || ! isset(self::PJESME[$slug])) {
            return null;
        }
        $put = __DIR__ . '/assets/glazba/' . $slug . '.mp3';

        return is_file($put) ? $put : null;
    }

    /** Tekst za opis na YouTubeu (copy-paste), s obaveznim navođenjem glazbe. */
    public static function opis(?string $slug, string $format): string
    {
        $redovi = [
            'FitMeet Moments – real people, real workouts, together.',
            'Find people to train with near you: https://fitmeet.fit',
        ];
        if (isset(self::PJESME[$slug])) {
            $p = self::PJESME[$slug];
            array_push($redovi, '', "Music: {$p['title']} by {$p['artist']}", 'Source: https://freetouse.com/music');
        }
        $redovi[] = '';
        $redovi[] = '#fitmeet #fitness #running #cycling #workout' . ($format === '9x16' ? ' #shorts' : '');

        return implode("\n", $redovi);
    }
}
