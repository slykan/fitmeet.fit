<?php

namespace App\Services\MomentsVideo;

use RuntimeException;

/**
 * Montaža Momentsa u MP4 (ffmpeg), po uzoru na web /moments/slideshow:
 * scene (puna slika s Ken Burnsom, kolaž, mozaik, trake, podijeljeni ekran, kartica, šahovnica, traka koja se vrti),
 * prijelazi (xfade), naslov eventa, FitMeet znak u kutu, glazba i završna kartica.
 *
 * Čisti PHP bez Laravela (da se može probati i iz obične skripte). Svaka scena se renderira u zasebni kratki klip,
 * pa se klipovi spoje prijelazima u jednom prolazu.
 *
 * Stavka: ['img' => putanja slike, 'video' => putanja videa|null, 'dur' => trajanje videa|null,
 *          'cx' => 0..1, 'cy' => 0..1 (fokus naslovne), 'title' => naslov, 'date' => 'Dec 5, 2026']
 */
class Renderer
{
    public const FPS = 30;
    public const T = 0.75;          // trajanje prijelaza (s)
    public const VIDEO_MAX = 12.0;  // video moment najviše 12 s

    // trajanje scene (s) i težina za nasumični odabir, kao u slideshowu
    private const SCENES = [
        'full'    => ['n' => 1,  's' => 3.2, 'w' => 6],
        'collage' => ['n' => 7,  's' => 4.4, 'w' => 1],
        'mosaic'  => ['n' => 12, 's' => 3.6, 'w' => 1],
        'strips'  => ['n' => 3,  's' => 3.4, 'w' => 2],
        'splitV'  => ['n' => 2,  's' => 3.2, 'w' => 1],
        'splitH'  => ['n' => 2,  's' => 3.2, 'w' => 1],
        'card'    => ['n' => 1,  's' => 3.8, 'w' => 1],
        'checker' => ['n' => 6,  's' => 3.8, 'w' => 1],
        'reel'    => ['n' => 6,  's' => 5.2, 'w' => 1],
    ];

    private const MOTIONS = ['in', 'out', 'l', 'r', 'u', 'd', 'tilt'];

    private const TRANSITIONS = [
        'fade', 'slideleft', 'slideright', 'slideup', 'slidedown', 'smoothleft', 'smoothright', 'smoothup',
        'smoothdown', 'circleopen', 'circleclose', 'diagtl', 'diagbr', 'zoomin', 'radial', 'fadewhite',
        'hlslice', 'hrslice', 'squeezeh', 'squeezev', 'wipetl', 'wipebr', 'dissolve', 'horzopen', 'vertopen',
    ];

    private int $W;
    private int $H;
    private bool $portrait;
    private string $tmp;
    private string $assets;
    private string $font;
    private string $gradient;
    private ?string $glazba = null;
    /** @var callable|null */
    private $progress;

    public function __construct(
        private string $ffmpeg = '/usr/bin/ffmpeg',
        string $font = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    ) {
        $this->assets = __DIR__ . '/assets';
        $this->font = $font;
    }

    /**
     * @param array<int, array<string, mixed>> $items
     * @return float trajanje gotovog videa u sekundama
     */
    public function render(array $items, string $format, string $out, string $tmpDir, ?callable $progress = null, int $seed = 0, ?string $glazba = null): float
    {
        $this->glazba = $glazba;  // mp3 ili null = bez glazbe (tihi zvuk)
        if (count($items) < 1) {
            throw new RuntimeException('Nema Momentsa za video.');
        }
        [$this->W, $this->H] = $format === '16x9' ? [1920, 1080] : [1080, 1920];
        $this->portrait = $this->H > $this->W;
        $this->tmp = rtrim($tmpDir, '/');
        $this->progress = $progress;
        if (! is_dir($this->tmp) && ! mkdir($this->tmp, 0775, true)) {
            throw new RuntimeException('Ne mogu napraviti privremenu mapu.');
        }
        mt_srand($seed ?: random_int(1, PHP_INT_MAX));

        $this->gradient = $this->napraviGradijent();
        $plan = $this->planiraj($items);

        // cover kao u aplikaciji (neonski znak, FITMEET, slogan), ujedno dobar kadar za naslovnu sliku
        $segs = [$this->tmp . '/uvod.mp4'];
        $durs = [$this->uvod($segs[0])];
        $ukupno = count($plan) + 1;
        foreach ($plan as $i => $scena) {
            $file = sprintf('%s/seg%03d.mp4', $this->tmp, $i);
            $durs[] = $this->scena($scena, $file);
            $segs[] = $file;
            $this->javi((int) round(($i + 1) / $ukupno * 85));
        }
        $file = $this->tmp . '/outro.mp4';
        $durs[] = $this->outro($file);
        $segs[] = $file;
        $this->javi(88);

        $trajanje = $this->spoji($segs, $durs, $out);
        $this->javi(100);

        return $trajanje;
    }

    // ───────────────────────────────────────────── plan scena

    /** Svaki Moment točno jednom: video uvijek preko cijelog ekrana, slike u nasumične scene. */
    private function planiraj(array $items): array
    {
        $slike = array_values(array_filter($items, fn ($m) => empty($m['video'])));
        $videi = array_values(array_filter($items, fn ($m) => ! empty($m['video'])));
        $plan = [];
        $zadnja = null;
        $zadnjiMotion = null;
        $odVidea = 0;

        while ($slike || $videi) {
            if ($videi && (! $slike || $odVidea >= 2)) {
                $plan[] = ['tip' => 'video', 'm' => [array_shift($videi)]];
                $odVidea = 0;
                $zadnja = 'video';
                continue;
            }
            $tip = $this->izaberiScenu(count($slike), $zadnja);
            $n = self::SCENES[$tip]['n'];
            $motion = $this->izaberi(self::MOTIONS, $zadnjiMotion);
            $plan[] = ['tip' => $tip, 'm' => array_splice($slike, 0, $n), 'motion' => $motion];
            $zadnja = $tip;
            $zadnjiMotion = $motion;
            $odVidea++;
        }

        return $plan;
    }

    private function izaberiScenu(int $preostalo, ?string $ne): string
    {
        $moguce = array_filter(self::SCENES, fn ($s, $k) => $s['n'] <= $preostalo && $k !== $ne, ARRAY_FILTER_USE_BOTH);
        if (! $moguce) {
            return 'full';
        }
        $r = mt_rand() / mt_getrandmax() * array_sum(array_column($moguce, 'w'));
        foreach ($moguce as $k => $s) {
            $r -= $s['w'];
            if ($r <= 0) {
                return $k;
            }
        }

        return 'full';
    }

    private function izaberi(array $lista, $ne = null)
    {
        $v = $lista[mt_rand(0, count($lista) - 1)];
        if ($v === $ne && count($lista) > 1) {
            $v = $lista[(array_search($v, $lista, true) + 1) % count($lista)];
        }

        return $v;
    }

    private function rnd(): float
    {
        return mt_rand() / mt_getrandmax();
    }

    // ───────────────────────────────────────────── scene

    /** Renderira jednu scenu u klip, vraća trajanje klipa (s). */
    private function scena(array $s, string $file): float
    {
        $m = $s['m'];
        if ($s['tip'] === 'video') {
            $len = max(3.0, min(self::VIDEO_MAX, (float) ($m[0]['dur'] ?: 8)));
            $D = $len + self::T;
            $in = ['-t', $this->n($D), '-i', $m[0]['video']];
            $f = '[0:v]' . $this->cover($this->W, $this->H, $m[0]) . ',fps=' . self::FPS
                . ',tpad=stop_mode=clone:stop_duration=' . $this->n($D) . ',trim=duration=' . $this->n($D) . ',setpts=PTS-STARTPTS[v]';

            return $this->klip($in, $f, $m[0], $D, $file);
        }

        $D = self::SCENES[$s['tip']]['s'] + self::T;
        $N = (int) round($D * self::FPS);
        $W = $this->W;
        $H = $this->H;

        switch ($s['tip']) {
            case 'full':
                $in = ['-i', $m[0]['img']];
                $f = '[0:v]' . $this->kb($W, $H, $m[0], $s['motion'], $N, $D) . '[v]';
                break;

            case 'card':
                $in = ['-loop', '1', '-framerate', (string) self::FPS, '-t', $this->n($D), '-i', $m[0]['img'],
                    '-loop', '1', '-framerate', (string) self::FPS, '-t', $this->n($D), '-i', $m[0]['img']];
                $a = $this->n($D * 0.3);
                $b = $this->n($D * 0.75);
                // kartica raste od 38 % do pune veličine (ease-in-out), pozadina je ista slika zamućena
                $sc = "if(lt(t,$a),0.38+0.08*t/$a,if(lt(t,$b),0.46+0.54*(((t-$a)/($b-$a))*((t-$a)/($b-$a))*(3-2*(t-$a)/($b-$a))),1))";
                $f = '[0:v]' . $this->cover((int) ($W * 1.16), (int) ($H * 1.16), $m[0]) . ",boxblur=36:3,eq=brightness=-0.28,crop=$W:$H,fps=" . self::FPS . '[bg];'
                    . '[1:v]' . $this->cover($W, $H, $m[0]) . ",scale=w='trunc($W*$sc/2)*2':h='trunc($H*$sc/2)*2':eval=frame[fg];"
                    . "[bg][fg]overlay=x='(W-w)/2':y='(H-h)/2':eval=frame:shortest=1[v]";
                break;

            case 'reel':
                [$in, $f] = $this->reel($m, $D);
                break;

            case 'collage':
                [$in, $f] = $this->kolaz($m, $D);
                break;

            default:
                [$in, $f] = $this->mreza($s['tip'], $m, $D, $N, $s['motion']);
        }

        return $this->klip($in, $f, $m[0], $D, $file);
    }

    /** Mozaik, šahovnica, trake i podijeljeni ekran: pločice preko crne pozadine. */
    private function mreza(string $tip, array $m, float $D, int $N, string $motion): array
    {
        $W = $this->W;
        $H = $this->H;
        $p = $this->portrait;
        $rects = [];
        $anim = [];

        if ($tip === 'mosaic' || $tip === 'checker') {
            [$cols, $rows, $gap, $pad] = $tip === 'mosaic'
                ? ($p ? [3, 4, 4, 0] : [4, 3, 4, 0])
                : ($p ? [2, 3, 8, 8] : [3, 2, 8, 8]);
            $tw = intdiv($W - 2 * $pad - ($cols - 1) * $gap, $cols);
            $th = intdiv($H - 2 * $pad - ($rows - 1) * $gap, $rows);
            $red = $tip === 'checker' ? [0, 3, 4, 1, 2, 5] : null;
            for ($i = 0; $i < $cols * $rows; $i++) {
                $c = $i % $cols;
                $r = intdiv($i, $cols);
                $rects[] = [$pad + $c * ($tw + $gap), $pad + $r * ($th + $gap), $tw, $th];
                $kasni = $red ? array_search($i, $red, true) * 0.38 : $this->rnd() * 1.1;
                $anim[] = ['fade', $kasni];
            }
        } elseif ($tip === 'strips') {
            $gap = 6;
            for ($i = 0; $i < 3; $i++) {
                if ($p) {
                    $th = intdiv($H - 2 * $gap, 3);
                    $rects[] = [0, $i * ($th + $gap), $W, $th];
                    $anim[] = [$i === 1 ? 'desno' : 'lijevo', $i * 0.22];
                } else {
                    $tw = intdiv($W - 2 * $gap, 3);
                    $rects[] = [$i * ($tw + $gap), 0, $tw, $H];
                    $anim[] = [$i === 1 ? 'dolje' : 'gore', $i * 0.22];
                }
            }
        } else { // splitV (stupci) / splitH (redovi)
            $gap = 6;
            for ($i = 0; $i < 2; $i++) {
                if ($tip === 'splitV') {
                    $tw = intdiv($W - $gap, 2);
                    $rects[] = [$i * ($tw + $gap), 0, $tw, $H];
                    $anim[] = [$i ? 'dolje' : 'gore', $i * 0.18];
                } else {
                    $th = intdiv($H - $gap, 2);
                    $rects[] = [0, $i * ($th + $gap), $W, $th];
                    $anim[] = [$i ? 'desno' : 'lijevo', $i * 0.18];
                }
            }
        }

        $velike = in_array($tip, ['strips', 'splitV', 'splitH'], true); // velike pločice dobiju Ken Burns
        $in = [];
        $f = 'color=c=black:s=' . $W . 'x' . $H . ':r=' . self::FPS . ':d=' . $this->n($D) . '[b0];';
        foreach ($rects as $i => [$x, $y, $w, $h]) {
            if (! isset($m[$i])) {
                break;
            }
            if ($velike) {
                array_push($in, '-i', $m[$i]['img']);
                $mo = self::MOTIONS[($i + array_search($motion, self::MOTIONS, true)) % count(self::MOTIONS)];
                $f .= "[$i:v]" . $this->kb($w, $h, $m[$i], $mo === 'tilt' ? 'in' : $mo, $N, $D) . ',format=rgba';
            } else {
                array_push($in, '-loop', '1', '-framerate', (string) self::FPS, '-t', $this->n($D), '-i', $m[$i]['img']);
                $f .= "[$i:v]" . $this->cover($w, $h, $m[$i]) . ',format=rgba';
            }
            [$vrsta, $kasni] = $anim[$i];
            $k = $this->n($kasni);
            if ($vrsta === 'fade') {
                $f .= ",fade=t=in:st=$k:d=0.35:alpha=1[t$i];";
                $ox = $x;
                $oy = $y;
            } else {
                $f .= "[t$i];";
                // klizi do mjesta (ease-out), 0,6 s
                $e = "pow(1-clip((t-$k)/0.6,0,1),3)";
                $ox = match ($vrsta) { 'lijevo' => "$x-($x+w)*$e", 'desno' => "$x+(W-$x)*$e", default => (string) $x };
                $oy = match ($vrsta) { 'gore' => "$y-($y+h)*$e", 'dolje' => "$y+(H-$y)*$e", default => (string) $y };
            }
            $f .= "[b$i][t$i]overlay=x='$ox':y='$oy':eval=frame[b" . ($i + 1) . '];';
        }
        $f .= '[b' . min(count($rects), count($m)) . ']null[v]';

        return [$in, $f];
    }

    /** Kolaž: polaroidi koji padaju jedan za drugim na bež podlogu. */
    private function kolaz(array $m, float $D): array
    {
        $W = $this->W;
        $H = $this->H;
        $p = $this->portrait;
        $tw = (int) round($W * ($p ? 0.46 : 0.24));
        $th = (int) round($tw * 4 / 3);
        $okvir = max(6, (int) round($tw * 0.035));
        $in = [];
        $f = 'color=c=0xefe9dc:s=' . $W . 'x' . $H . ':r=' . self::FPS . ':d=' . $this->n($D) . '[b0];';
        foreach ($m as $i => $it) {
            $r = $this->rnd();
            if ($p) {
                $lx = (($i % 2) * 46 + ($r - 0.5) * 16 + 4) / 100 * $W;
                $ly = (intdiv($i, 2) * 22 + (fmod($r * 7, 1) - 0.5) * 10 - 4) / 100 * $H;
            } else {
                $lx = (($i % 4) * 24 + ($r - 0.5) * 8 + 2) / 100 * $W;
                $ly = (intdiv($i, 4) * 46 + (fmod($r * 7, 1) - 0.5) * 10 + 2) / 100 * $H;
            }
            $kut = $this->n(($r - 0.5) * 16 * M_PI / 180);
            $k = $this->n($i * 0.42);
            array_push($in, '-loop', '1', '-framerate', (string) self::FPS, '-t', $this->n($D), '-i', $it['img']);
            $f .= "[$i:v]" . $this->cover($tw - 2 * $okvir, $th - 2 * $okvir, $it)
                . ",pad=$tw:$th:$okvir:$okvir:white,format=rgba,rotate=$kut:c=none:ow='rotw($kut)':oh='roth($kut)'"
                . ",fade=t=in:st=$k:d=0.3:alpha=1[t$i];";
            $x = (int) round($lx);
            $y = (int) round($ly);
            $e = "pow(1-clip((t-$k)/0.65,0,1),3)";
            $f .= "[b$i][t$i]overlay=x=$x:y='$y-90*$e':eval=frame[b" . ($i + 1) . '];';
        }
        $f .= '[b' . count($m) . ']null[v]';

        return [$in, $f];
    }

    /** Traka slika koja klizi (uspravno: gore, položeno: ulijevo). */
    private function reel(array $m, float $D): array
    {
        $W = $this->W;
        $H = $this->H;
        $gap = 20;
        $in = [];
        $f = '';
        foreach ($m as $i => $it) {
            array_push($in, '-loop', '1', '-framerate', (string) self::FPS, '-t', $this->n($D), '-i', $it['img']);
            if ($this->portrait) {
                $w = (int) round($W * 0.88) & ~1;
                $h = (int) round($H * 0.34) & ~1;
                $f .= "[$i:v]" . $this->cover($w, $h, $it) . ",pad=$w:" . ($h + $gap) . ":0:0:black[r$i];";
            } else {
                $w = (int) round($W * 0.34) & ~1;
                $h = (int) round($H * 0.88) & ~1;
                $f .= "[$i:v]" . $this->cover($w, $h, $it) . ',pad=' . ($w + $gap) . ":$h:0:0:black[r$i];";
            }
        }
        $n = count($m);
        $sve = implode('', array_map(fn ($i) => "[r$i]", range(0, $n - 1)));
        $f .= $sve . ($this->portrait ? 'vstack' : 'hstack') . "=inputs={$n}[traka];";
        $f .= 'color=c=black:s=' . $W . 'x' . $H . ':r=' . self::FPS . ':d=' . $this->n($D) . '[bg];';
        $d = $this->n($D);
        $f .= $this->portrait
            ? "[bg][traka]overlay=x='(W-w)/2':y='-(h-H)*t/$d':eval=frame:shortest=1[v]"
            : "[bg][traka]overlay=x='-(w-W)*t/$d':y='(H-h)/2':eval=frame:shortest=1[v]";

        return [$in, $f];
    }

    /** Završna kartica: logo + fitmeet.fit. */
    /** Cover na početku: crno, zeleni sjaj, znak iz splasha aplikacije uđe i naraste, pa FITMEET i slogan. */
    private function uvod(string $file): float
    {
        $W = $this->W;
        $H = $this->H;
        $D = 2.8 + self::T;
        $L = (int) round($this->portrait ? $W * 0.52 : $H * 0.36) & ~1;      // znak
        $tw = (int) round($this->portrait ? $W * 0.56 : $H * 0.46) & ~1;     // FITMEET (uvod-tekst.png 430×156)
        $th = (int) round($tw * 156 / 430);
        $ly = (int) round($H / 2 - $L / 2 - ($this->portrait ? 200 : 120));
        $ty = $ly + $L + ($this->portrait ? 30 : 10);
        $sy = $ty + $th + ($this->portrait ? 20 : 5);
        $fs = $this->portrait ? 46 : 38;
        $G = $L * 2;   // zeleni sjaj iza znaka
        $txt = $this->tekstDatoteka('uvod', 'Find your people. Move together.');
        $in = [
            '-loop', '1', '-framerate', (string) self::FPS, '-t', $this->n($D), '-i', $this->assets . '/uvod-znak.png',
            '-loop', '1', '-framerate', (string) self::FPS, '-t', $this->n($D), '-i', $this->assets . '/uvod-tekst.png',
        ];
        $f = 'color=c=black:s=' . $W . 'x' . $H . ':r=' . self::FPS . ':d=' . $this->n($D) . '[bg];'
            . "[0:v]format=rgba,split[z1][z2];"
            . "[z1]scale=$G:$G,boxblur=60:2,colorchannelmixer=aa=0.45,fade=t=in:st=0.1:d=1.2:alpha=1[sjaj];"
            . "[z2]scale=w='$L*(0.78+0.22*min(t/1.1,1))':h=-2:eval=frame,fade=t=in:st=0.1:d=0.7:alpha=1[zn];"
            . "[1:v]scale=$tw:$th,format=rgba,fade=t=in:st=0.8:d=0.6:alpha=1[tx];"
            . "[bg][sjaj]overlay=x=(W-w)/2:y=" . ($ly + $L / 2 - $G / 2) . ":shortest=1[b1];"
            . "[b1][zn]overlay=x=(W-w)/2:y=$ly+($L-h)/2:shortest=1[b2];"
            . "[b2][tx]overlay=x=(W-w)/2:y=$ty:shortest=1,"
            . "drawtext=fontfile='" . $this->esc($this->font) . "':textfile='" . $this->esc($txt) . "':fontsize=$fs:fontcolor=white@0.85"
            . ":x=(w-text_w)/2:y=$sy:alpha='clip((t-1.3)/0.6,0,1)',format=yuv420p[v]";
        $this->ffmpeg(array_merge($in, ['-filter_complex', $f, '-map', '[v]', '-t', $this->n($D)], $this->videoOpcije(16), [$file]));

        return $D;
    }

    private function outro(string $file): float
    {
        $W = $this->W;
        $H = $this->H;
        $D = 3.5 + self::T;
        $L = (int) round(min($W, $H) * ($this->portrait ? 0.86 : 0.72)) & ~1;
        $ly = $this->portrait ? (int) (($H - $L) / 2 - 80) : (int) (($H - $L) / 2 - 50);
        $ty = $ly + $L + ($this->portrait ? 30 : 10);
        $fs = $this->portrait ? 64 : 52;
        $txt = $this->tekstDatoteka('outro', 'fitmeet.fit');
        $in = ['-loop', '1', '-framerate', (string) self::FPS, '-t', $this->n($D), '-i', $this->assets . '/logo-full.png'];
        $f = 'color=c=black:s=' . $W . 'x' . $H . ':r=' . self::FPS . ':d=' . $this->n($D) . '[bg];'
            . "[0:v]scale=$L:$L,format=rgba,fade=t=in:st=0.3:d=0.6:alpha=1[lg];"
            . "[bg][lg]overlay=x=(W-w)/2:y=$ly:shortest=1,"
            . "drawtext=fontfile='" . $this->esc($this->font) . "':textfile='" . $this->esc($txt) . "':fontsize=$fs:fontcolor=0x39ff14"
            . ":x=(w-text_w)/2:y=$ty:alpha='clip((t-0.9)/0.5,0,1)',format=yuv420p[v]";
        $this->ffmpeg(array_merge($in, ['-filter_complex', $f, '-map', '[v]', '-t', $this->n($D)], $this->videoOpcije(16), [$file]));

        return $D;
    }

    // ───────────────────────────────────────────── spajanje

    private function spoji(array $segs, array $durs, string $out): float
    {
        $in = [];
        foreach ($segs as $s) {
            array_push($in, '-i', $s);
        }
        $n = count($segs);
        $ukupno = array_sum($durs) - ($n - 1) * self::T;

        $f = '';
        $zadnji = '[0:v]';
        $offset = 0.0;
        $prijelaz = null;
        for ($i = 1; $i < $n; $i++) {
            $offset += $durs[$i - 1] - self::T;
            $prijelaz = $i === $n - 1 ? 'fadeblack' : ($i === 1 ? 'fade' : $this->izaberi(self::TRANSITIONS, $prijelaz));
            $f .= $zadnji . "[$i:v]xfade=transition=$prijelaz:duration=" . self::T . ':offset=' . $this->n($offset) . "[x$i];";
            $zadnji = "[x$i]";
        }

        // FitMeet znak u gornjem desnom kutu (s mekom sjenom i prozirnom tamnom podlogom), skriva se na završnoj kartici
        $zi = $n;
        $pi = $n + 1;
        $mi = $n + 2;
        $zw = $this->portrait ? 340 : 380;
        $zh = (int) round($zw * 156 / 578);   // zig.png je 578×156
        $pad = 46;                              // podloga je veća od znaka, rub se razmaže u prozirno
        array_push($in, '-loop', '1', '-i', $this->assets . '/zig.png', '-loop', '1', '-i', $this->napraviPodlogu($zw + 2 * $pad, $zh + 2 * $pad, $pad));
        $this->glazba
            ? array_push($in, '-stream_loop', '-1', '-i', $this->glazba)
            : array_push($in, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
        $mx = $this->portrait ? 36 : 44;
        $my = $this->portrait ? 150 : 36;
        $pocetak = $this->n($durs[0] - self::T * 0.5);              // znak u kutu tek nakon covera
        $kraj = $this->n($ukupno - $durs[$n - 1] + 0.2);
        $f .= "[$zi:v]scale=$zw:-1,format=rgba,split[z1][z2];[z1]colorchannelmixer=rr=0:gg=0:bb=0:aa=0.55,boxblur=6:2[sj];[sj][z2]overlay[zig];"
            . "$zadnji" . "[$pi:v]overlay=x=W-w-(" . ($mx - $pad) . "):y=" . ($my - $pad) . ":shortest=1:enable='between(t,$pocetak,$kraj)'[pod];"
            . "[pod][zig]overlay=x=W-w-$mx:y=$my:shortest=1:enable='between(t,$pocetak,$kraj)',format=yuv420p[v];"
            . "[$mi:a]atrim=0:" . $this->n($ukupno) . ',asetpts=PTS-STARTPTS,afade=t=in:d=0.4,afade=t=out:st=' . $this->n(max(0, $ukupno - 2.5)) . ':d=2.5[a]';

        $this->ffmpeg(array_merge($in, [
            '-filter_complex', $f, '-map', '[v]', '-map', '[a]', '-t', $this->n($ukupno),
            '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-r', (string) self::FPS,
            '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', $out,
        ]));

        return $ukupno;
    }

    // ───────────────────────────────────────────── pomoćne

    /** Klip scene: doda naslov eventa (s gradijentom) ako ga ima i spremi. */
    private function klip(array $in, string $f, array $m, float $D, string $file): float
    {
        $W = $this->W;
        $H = $this->H;
        $naslov = $this->cistiTekst($m['title'] ?? '');
        $f .= ";[v]fps=" . self::FPS . ",format=yuv420p,setsar=1";
        if ($naslov !== '') {
            // tamni gradijent na dnu samo kad ima naslova
            $gi = count(array_filter($in, fn ($a) => $a === '-i'));
            array_push($in, '-loop', '1', '-framerate', (string) self::FPS, '-t', $this->n($D), '-i', $this->gradient);
            $f .= "[vv];[vv][$gi:v]overlay=0:H-h:shortest=1";
            $fs = $this->portrait ? 54 : 50;
            $ds = $this->portrait ? 34 : 32;
            $dno = $this->portrait ? 430 : 80;  // uspravno: iznad sučelja Shorts/Reels
            $x = $this->portrait ? 56 : 70;
            $t1 = $this->tekstDatoteka('n' . md5($naslov), $naslov);
            $alpha = "'clip((t-0.35)/0.45,0,1)'";
            $f .= ",drawtext=fontfile='" . $this->esc($this->font) . "':textfile='" . $this->esc($t1) . "':fontsize=$fs:fontcolor=white"
                . ":x=$x:y=" . ($H - $dno - $fs - $ds - 14) . ":alpha=$alpha:shadowcolor=black@0.5:shadowx=2:shadowy=2";
            if (! empty($m['date'])) {
                $t2 = $this->tekstDatoteka('d' . md5($m['date']), $m['date']);
                $f .= ",drawtext=fontfile='" . $this->esc($this->font) . "':textfile='" . $this->esc($t2) . "':fontsize=$ds:fontcolor=white@0.65"
                    . ":x=$x:y=" . ($H - $dno - $ds) . ":alpha=$alpha";
            }
        }
        $f .= '[o]';

        $this->ffmpeg(array_merge($in, ['-filter_complex', $f, '-map', '[o]', '-t', $this->n($D), '-an'], $this->videoOpcije(17), [$file]));

        return $D;
    }

    private function videoOpcije(int $crf): array
    {
        return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', (string) $crf, '-pix_fmt', 'yuv420p', '-r', (string) self::FPS, '-video_track_timescale', '15360'];
    }

    /** Slika/video izrezan na w×h oko fokusa naslovne (kao object-fit: cover + object-position). */
    private function cover(int $w, int $h, array $m): string
    {
        $w &= ~1;
        $h &= ~1;
        $cx = $this->n((float) ($m['cx'] ?? 0.5));
        $cy = $this->n((float) ($m['cy'] ?? 0.5));

        return "scale=$w:$h:force_original_aspect_ratio=increase,crop=$w:$h:'(iw-ow)*$cx':'(ih-oh)*$cy',setsar=1";
    }

    /** Ken Burns (zoompan na 2× većoj slici da pomak ne trza). */
    private function kb(int $w, int $h, array $m, string $motion, int $N, float $D): string
    {
        $w &= ~1;
        $h &= ~1;
        $p = "(on/$N)";
        [$z, $x, $y] = match ($motion) {
            'out'   => ["1.22-0.19*$p", '(iw-iw/zoom)/2', '(ih-ih/zoom)/2'],
            'l'     => ['1.14', "(iw-iw/zoom)*(0.1+0.8*$p)", '(ih-ih/zoom)/2'],
            'r'     => ['1.14', "(iw-iw/zoom)*(0.9-0.8*$p)", '(ih-ih/zoom)/2'],
            'u'     => ['1.14', '(iw-iw/zoom)/2', "(ih-ih/zoom)*(0.1+0.8*$p)"],
            'd'     => ['1.14', '(iw-iw/zoom)/2', "(ih-ih/zoom)*(0.9-0.8*$p)"],
            default => ["1.02+0.18*$p", '(iw-iw/zoom)/2', '(ih-ih/zoom)/2'],
        };
        if ($motion === 'tilt') {
            $ow = ((int) round($w * 1.1)) & ~1;
            $oh = ((int) round($h * 1.1)) & ~1;
            $d = $this->n($D);

            return $this->cover($ow * 2, $oh * 2, $m) . ",zoompan=z='1.12-0.08*$p':x='$x':y='$y':d=$N:s={$ow}x{$oh}:fps=" . self::FPS
                . ",rotate='(-2.5+4*t/$d)*PI/180':ow=$w:oh=$h";
        }

        return $this->cover($w * 2, $h * 2, $m) . ",zoompan=z='$z':x='$x':y='$y':d=$N:s={$w}x{$h}:fps=" . self::FPS;
    }

    /** Tamni gradijent na dnu (ispod naslova), kao u slideshowu. */
    private function napraviGradijent(): string
    {
        $file = $this->tmp . '/gradijent.png';
        $gh = (int) round($this->H * ($this->portrait ? 0.55 : 0.45));
        $im = imagecreatetruecolor($this->W, $gh);
        imagealphablending($im, false);
        imagesavealpha($im, true);
        for ($y = 0; $y < $gh; $y++) {
            $a = $y / ($gh - 1);
            $a = $a * $a * 0.8;   // 0 → 0,8 crne
            imagefilledrectangle($im, 0, $y, $this->W - 1, $y, imagecolorallocatealpha($im, 0, 0, 0, (int) round(127 * (1 - $a))));
        }
        imagepng($im, $file);
        imagedestroy($im);

        return $file;
    }

    /** Meka tamna podloga iza znaka: zaobljeni pravokutnik s rubom koji prelazi u prozirno. */
    private function napraviPodlogu(int $w, int $h, int $rub): string
    {
        $file = $this->tmp . "/podloga-{$w}x{$h}.png";
        if (is_file($file)) {
            return $file;
        }
        $im = imagecreatetruecolor($w, $h);
        imagealphablending($im, false);
        imagesavealpha($im, true);
        $max = 0.42;   // najtamniji dio u sredini (0 = prozirno, 1 = crno)
        for ($y = 0; $y < $h; $y++) {
            for ($x = 0; $x < $w; $x++) {
                // udaljenost od unutarnjeg pravokutnika (0 unutra, raste prema rubu slike)
                $dx = max($rub - $x, 0, $x - ($w - 1 - $rub));
                $dy = max($rub - $y, 0, $y - ($h - 1 - $rub));
                $t = min(1, sqrt($dx * $dx + $dy * $dy) / $rub);
                $a = $max * (1 - $t * $t * (3 - 2 * $t));   // smoothstep prema prozirnom
                imagesetpixel($im, $x, $y, imagecolorallocatealpha($im, 0, 0, 0, (int) round(127 * (1 - $a))));
            }
        }
        imagepng($im, $file);
        imagedestroy($im);

        return $file;
    }

    private function cistiTekst(string $t): string
    {
        $t = preg_replace('/[^\p{L}\p{N}\p{P}\p{Zs}\p{Sc}+=<>|~^`]/u', '', $t) ?? '';
        $t = trim(preg_replace('/\s+/u', ' ', $t) ?? '');
        $max = $this->portrait ? 30 : 48;

        return mb_strlen($t) > $max ? rtrim(mb_substr($t, 0, $max - 1)) . '…' : $t;
    }

    private function tekstDatoteka(string $ime, string $tekst): string
    {
        $f = $this->tmp . '/' . $ime . '.txt';
        file_put_contents($f, $tekst);

        return $f;
    }

    private function esc(string $s): string
    {
        return str_replace(['\\', ':', "'"], ['/', '\\:', "\\'"], $s);
    }

    private function n(float $v): string
    {
        return rtrim(rtrim(number_format($v, 4, '.', ''), '0'), '.') ?: '0';
    }

    private function javi(int $posto): void
    {
        if ($this->progress) {
            ($this->progress)(min(100, max(0, $posto)));
        }
    }

    private function ffmpeg(array $args): void
    {
        $cmd = escapeshellarg($this->ffmpeg) . ' -y -hide_banner -loglevel error ' . implode(' ', array_map('escapeshellarg', $args)) . ' 2>&1';
        exec($cmd, $out, $code);
        if ($code !== 0) {
            throw new RuntimeException('ffmpeg: ' . implode("\n", array_slice($out, -6)));
        }
    }
}
