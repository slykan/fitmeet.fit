<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Throwable;

/**
 * Podloga ceste uz GPX rutu (Surface mix): posrednik prema OSM Overpassu.
 * Aplikacija i web su prije išli izravno na javni Overpass, koji je često preopterećen (406/502 ili bez odgovora),
 * pa se na mapi beskonačno vrtio spinner, a za svaku rutu skidalo se ~5 MB (sve ceste u pravokutniku).
 * Sad: samo ceste do 30 m od rute, samo potrebni tagovi, više poslužitelja redom i cache 30 dana po ruti.
 */
class RouteSurfaceController extends Controller
{
    private const ENDPOINTS = [
        'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
        'https://overpass-api.de/api/interpreter',
        'https://overpass.private.coffee/api/interpreter',
        'https://overpass.kumi.systems/api/interpreter',
    ];

    public function show(Request $request): JsonResponse
    {
        $data = $request->validate([
            'points' => 'required|array|min:2|max:200',
            'points.*' => 'required|array|size:2',
            'points.*.0' => 'required|numeric|between:-90,90',
            'points.*.1' => 'required|numeric|between:-180,180',
        ]);

        $points = array_map(fn ($p) => [round((float) $p[0], 4), round((float) $p[1], 4)], $data['points']);
        $key = 'route-surface:' . sha1(json_encode($points));

        if ($cached = Cache::get($key)) {
            return $this->respond($cached);
        }
        if (Cache::has($key . ':fail')) {
            return response()->json(['message' => 'Surface data unavailable'], 503);
        }

        @set_time_limit(90);
        $coords = implode(',', array_map(fn ($p) => $p[0] . ',' . $p[1], $points));
        $query = "[out:json][timeout:25];way[\"highway\"](around:30,{$coords});out tags geom;";

        foreach (self::ENDPOINTS as $endpoint) {
            try {
                $response = Http::timeout(30)->connectTimeout(5)
                    ->withHeaders(['User-Agent' => 'FitMeet/1.0 route-surface (+https://fitmeet.fit)', 'Accept' => 'application/json'])
                    ->asForm()->post($endpoint, ['data' => $query]);
                $json = $response->successful() ? $response->json() : null;
                if (! is_array($json) || ! isset($json['elements']) || ! is_array($json['elements'])) {
                    continue;   // preopterećen poslužitelj vraća HTML/XML umjesto JSON-a
                }

                $elements = [];
                foreach ($json['elements'] as $way) {
                    if (empty($way['geometry']) || count($way['geometry']) < 2) {
                        continue;
                    }
                    $tags = array_intersect_key($way['tags'] ?? [], array_flip(['highway', 'surface', 'tracktype']));
                    $geometry = array_map(fn ($g) => ['lat' => round($g['lat'], 6), 'lon' => round($g['lon'], 6)], $way['geometry']);
                    $elements[] = ['tags' => $tags, 'geometry' => $geometry];
                }

                $result = ['elements' => $elements];
                Cache::put($key, $result, now()->addDays(30));

                return $this->respond($result);
            } catch (Throwable) {
                continue;
            }
        }

        Cache::put($key . ':fail', true, now()->addMinutes(10));

        return response()->json(['message' => 'Surface data unavailable'], 503);
    }

    private function respond(array $result): JsonResponse
    {
        return response()->json($result)->header('Cache-Control', 'public, max-age=86400');
    }
}
