<?php
declare(strict_types=1);

const QUOTE_TRACE_URL = '/online-quote/svg-trace';
const QUOTE_TRACE_MAX_BYTES = 8 * 1024 * 1024;
const QUOTE_TRACE_MAX_SIDE = 4096;
const QUOTE_PRINT_MAX_BYTES = 200 * 1024 * 1024;
const QUOTE_PRINT_MAX_SIDE = 65535;
const QUOTE_PRINT_MAX_PIXELS = 256_000_000;
const QUOTE_PRINT_PART_BYTES = 4 * 1024 * 1024;

function quote_svg_trace_root(): string
{
    return is_dir('/opt/adot-svg-trace') ? '/opt/adot-svg-trace' : dirname(__DIR__, 2) . '/svg-trace';
}

function quote_svg_trace_json(int $status, array $data): never
{
    if (!empty($GLOBALS['quote_trace_stream'])) {
        quote_svg_trace_event(['result'=>$data,'status'=>$status]);
        $GLOBALS['quote_trace_stream'] = false;
        exit;
    }
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function quote_svg_trace_event(array $event): void
{
    if (empty($GLOBALS['quote_trace_stream'])) return;
    echo json_encode($event, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE), "\n";
    flush();
}

function quote_svg_trace_start_stream(): void
{
    if (($_SERVER['HTTP_X_TRACE_PROGRESS'] ?? '') !== '1') return;
    $GLOBALS['quote_trace_stream'] = true;
    header('Content-Type: application/x-ndjson; charset=utf-8');
    header('X-Accel-Buffering: no');
    while (ob_get_level()>0 && ob_end_flush()) {}
    // Send an initial record large enough for proxies that buffer small writes.
    echo str_repeat(' ',4096), "\n";
    $reserve = str_repeat(' ',65536);
    register_shutdown_function(static function () use (&$reserve): void {
        $reserve = '';
        if (empty($GLOBALS['quote_trace_stream']) || connection_aborted()) return;
        $error=error_get_last();
        $message = str_contains($error['message'] ?? '', 'Allowed memory size')
            ? 'This artwork exceeded the tracing memory limit. Try Auto or more noise cleanup.'
            : 'The server stopped during this step. Try again with Auto or a smaller image.';
        quote_svg_trace_event(['result'=>['error'=>$message],'status'=>500]);
    });
}

function quote_svg_trace_dispatch(string $path): never
{
    header('Cache-Control: private, no-store');
    header('X-Robots-Tag: noindex, nofollow');
    header('X-Content-Type-Options: nosniff');
    $neonTrace = $path === '/online-quote/neon-trace';
    $convert = $neonTrace || $path === QUOTE_TRACE_URL . '/convert';
    $ai = $path === QUOTE_TRACE_URL . '/ai';
    $enhance = $path === QUOTE_TRACE_URL . '/enhance';
    $enhancePart = $path === QUOTE_TRACE_URL . '/enhance-part';
    if (!online_quote_unlocked()) {
        if ($convert || $ai || $enhance || $enhancePart) quote_svg_trace_json(403, ['error'=>'Open Online Quote and enter the testing PIN to use SVG Trace.']);
        redirect('/online-quote?project=svgtrace', 303);
    }
    if (!isset(quote_project_catalog()[$neonTrace ? 'neon' : 'svgtrace'])) quote_svg_trace_json(404, ['error'=>'Image tracing is unavailable.']);
    $root = quote_svg_trace_root();
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($convert || $ai || $enhance || $enhancePart) {
        if ($method !== 'POST') {
            header('Allow: POST');
            quote_svg_trace_json(405, ['error'=>'Use a logo upload to trace.']);
        }
        if (!csrf_valid($_SERVER['HTTP_X_CSRF_TOKEN'] ?? null)) quote_svg_trace_json(403, ['error'=>'Reload the editor and try again.']);
        if ($ai) {
            require_once __DIR__ . '/svg_trace_ai.php';
            svg_trace_ai_handle();
        }
        session_write_close();
        if ($enhance || $enhancePart) {
            require_once __DIR__ . '/svg_trace_print.php';
            if ($enhancePart) quote_svg_trace_print_part();
            quote_svg_trace_enhance($root);
        }
        require_once $root . '/app/lib/conversion.php';
        quote_svg_trace_upload($neonTrace);
    }
    if (!in_array($method, ['GET', 'HEAD'], true)) {
        header('Allow: GET, HEAD');
        quote_svg_trace_json(405, ['error'=>'Open the editor to continue.']);
    }
    $assets = ['app.css'=>'text/css', 'trace.js'=>'application/javascript', 'editor.js'=>'application/javascript', 'ai.js'=>'application/javascript',
        'refine-geometry.js'=>'application/javascript', 'review-reference.js'=>'application/javascript',
        'point-review.js'=>'application/javascript', 'tab-draft.js'=>'application/javascript',
        'print-enhance.js'=>'application/javascript', 'print-metadata.js'=>'application/javascript'];
    foreach ($assets as $name => $type) {
        if ($path === QUOTE_TRACE_URL . '/assets/' . $name) {
            session_write_close();
            header('Content-Type: ' . $type . '; charset=utf-8');
            if ($method === 'GET') readfile($root . '/public/assets/' . $name);
            exit;
        }
    }
    if (rtrim($path, '/') !== QUOTE_TRACE_URL) quote_svg_trace_json(404, ['error'=>'Page unavailable.']);
    require_once $root . '/app/lib/security.php';
    require_once $root . '/app/lib/engine.php';
    $page = ['private_trace'=>true, 'presets'=>StEngine::PRESETS, 'upload'=>[
        'max_bytes'=>QUOTE_TRACE_MAX_BYTES, 'max_dimension_px'=>QUOTE_TRACE_MAX_SIDE,
        'print_max_bytes'=>QUOTE_PRINT_MAX_BYTES,
        'print_part_bytes'=>QUOTE_PRINT_PART_BYTES,
        'formats'=>[['PNG',['png'],true], ['JPEG',['jpg','jpeg'],true], ['WebP',['webp'],true]],
    ]];
    $csrf = csrf_token();
    session_write_close();
    require __DIR__ . '/../views/pages/svg-trace.php';
    exit;
}

function quote_svg_trace_raster_upload(bool $printing = false): array
{
    $maxBytes = $printing ? QUOTE_PRINT_MAX_BYTES : QUOTE_TRACE_MAX_BYTES;
    $file = $_FILES['image'] ?? [];
    if (in_array($file['error'] ?? null,[UPLOAD_ERR_INI_SIZE,UPLOAD_ERR_FORM_SIZE],true) || ($file['size'] ?? 0) > $maxBytes ||
        (!$file && (int)($_SERVER['CONTENT_LENGTH'] ?? 0) > $maxBytes + 1048576)) {
        quote_svg_trace_json(413, ['error'=>'Choose an image up to ' . ($maxBytes / 1048576) . ' MB.']);
    }
    if (($file['error'] ?? null) !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name'])) {
        quote_svg_trace_json(422, ['error'=>'Choose a PNG, JPEG or WebP image.']);
    }
    $source = $file['tmp_name'];
    return [$source, quote_svg_trace_raster_size($source,$printing)];
}

function quote_svg_trace_raster_size(string $source, bool $printing): array
{
    $size = @getimagesize($source);
    if (!$size || !in_array($size[2], [IMAGETYPE_PNG, IMAGETYPE_JPEG, IMAGETYPE_WEBP], true)) {
        quote_svg_trace_json(422, ['error'=>'The uploaded image must be a valid PNG, JPEG or WebP.']);
    }
    $maxSide = $printing ? QUOTE_PRINT_MAX_SIDE : QUOTE_TRACE_MAX_SIDE;
    if (max($size[0], $size[1]) > $maxSide || ($printing && $size[0] * $size[1] > QUOTE_PRINT_MAX_PIXELS)) {
        $limit = $printing ? '65,535 pixels on its longest side and 256 megapixels' : '4,096 pixels on its longest side';
        quote_svg_trace_json(422, ['error'=>'The source image is limited to ' . $limit . '.']);
    }
    return $size;
}

function quote_svg_trace_upload(bool $neonTrace = false): never
{
    [$source, $size] = quote_svg_trace_raster_upload();
    $lock = fopen(sys_get_temp_dir() . '/adot-quote-svg-trace.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        header('Retry-After: 5');
        quote_svg_trace_json(503, ['error'=>'Another logo is being traced. Press Convert again in a moment.']);
    }
    $dir = sys_get_temp_dir() . '/adot-trace-' . bin2hex(random_bytes(16));
    if (!mkdir($dir, 0700)) quote_svg_trace_json(503, ['error'=>'The tracer could not start. Please try again.']);
    $png = $dir . '/prepared.png';
    $svg = $dir . '/trace.svg';
    register_shutdown_function(static function () use ($dir, $png, $svg) {
        foreach ([$png, $svg] as $file) if (is_file($file)) unlink($file);
        rmdir($dir);
    });
    try {
        $started = hrtime(true);
        $settings = StEngine::normaliseSettings($neonTrace ? ['preset'=>'neon','filter_speckle'=>6] : $_POST);
        quote_svg_trace_start_stream();
        quote_svg_trace_event(['step'=>sprintf('File accepted · %s × %s px',$size[0],$size[1])]);
        quote_svg_trace_event(['step'=>'Preparing bitmap and cleaning edges']);
        $prep = StPrep::prepare($source, $png, $settings);
        if (!$prep) quote_svg_trace_json(422, ['error'=>'Could not read the artwork. Try exporting it as PNG.']);
        if (!$neonTrace && ($_POST['intent'] ?? '')==='bitmap') {
            quote_svg_trace_event(['step'=>'Building bitmap preview']);
            quote_svg_trace_bitmap($png,$prep['settings'] ?? $settings,$prep);
        }
        quote_svg_trace_event(['step'=>'Tracing shapes and fitting curves']);
        $result = StConversion::tracePrepared($png, $svg, $prep, $settings, 35, 768, StConfig::load(),
            static fn(string $step) => quote_svg_trace_event(['step'=>$step]));
        if (!$result['ok']) {
            error_log('SVG trace engine: ' . substr($result['log'], 0, 400));
            quote_svg_trace_json(422, ['error'=>$result['timed_out']
                ? 'Tracing took too long. Try a smaller crop or more noise cleanup.'
                : 'Could not trace this logo with those settings. Try fewer colours or a smaller image.']);
        }
        if (filesize($svg) > 8 * 1024 * 1024) quote_svg_trace_json(422, ['error'=>'This result is too large to edit. Choose fewer colours or increase Remove specks.']);
        quote_svg_trace_event(['step'=>'Optimizing and checking the SVG']);
        $art = StConversion::readSvg($svg, $prep, $settings);
        if (!$art || !str_contains($art, '<path')) quote_svg_trace_json(422, ['error'=>'No curves were found. Adjust the background or threshold and convert again.']);
        quote_svg_trace_json(200, ['svg'=>$art, 'width'=>$prep['source_width'], 'height'=>$prep['source_height'],
            'mode'=>$prep['settings']['colormode'], 'scale'=>$prep['scale'],
            'bitmap_engine'=>$prep['bitmap_engine'] ?? 'gd',
            'duration_ms'=>(int)((hrtime(true) - $started) / 1e6)]);
    } catch (Throwable $error) {
        error_log('SVG trace failed: ' . $error->getMessage());
        quote_svg_trace_json(500, ['error'=>'The tracer could not finish. Please retry with a smaller logo.']);
    }
}

/** Display the same prepared pixels that feed the tracer, including ink and transparency. */
function quote_svg_trace_bitmap(string $png,array $settings,array $prep): never
{
    $image=imagecreatefrompng($png);
    if (!$image) quote_svg_trace_json(422,['error'=>'Could not open the prepared bitmap.']);
    if ($settings['colormode']==='bw') {
        $ink=$settings['preset']==='solid' ? hexdec(substr($settings['ink_color'] ?? '#000000',1)) : 0;
        $palette=imagecreate(imagesx($image),imagesy($image));
        for ($i=0;$i<256;$i++) imagecolorallocate($palette,$i,$i,$i);
        imagecopy($palette,$image,0,0,0,0,imagesx($image),imagesy($image));
        for ($i=0;$i<256;$i++) {
            imagecolorset($palette,$i,($ink>>16)&255,($ink>>8)&255,$ink&255,(int)round($i*127/255));
        }
        $image=$palette;
    } elseif ($prep['key']!==null) {
        imagecolortransparent($image,hexdec(substr($prep['key'],1)));
    }
    if (!empty($GLOBALS['quote_trace_stream'])) {
        ob_start();
        $ok=imagepng($image,null,3);
        $bytes=ob_get_clean();
        if (!$ok || !$bytes) quote_svg_trace_json(500,['error'=>'Could not encode the bitmap preview.']);
        quote_svg_trace_json(200,['bitmap'=>base64_encode($bytes),'mode'=>$settings['colormode'],
            'palette'=>$prep['palette'] ?? []]);
    }
    header('Content-Type: image/png');
    header('X-Trace-Bitmap-Engine: '.($prep['bitmap_engine'] ?? 'gd'));
    header('X-Trace-Mode: '.$settings['colormode']);
    header('X-Trace-Palette: '.implode(',',$prep['palette'] ?? []));
    imagepng($image,null,3);
    exit;
}
