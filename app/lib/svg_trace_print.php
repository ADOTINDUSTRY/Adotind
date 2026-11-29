<?php
declare(strict_types=1);

function quote_svg_trace_enhance(string $root): never
{
    [$source] = quote_svg_trace_raster_upload(true);
    $scale = $_POST['scale'] ?? '';
    $format = $_POST['format'] ?? '';
    $integer = static fn (string $key, int $min, int $max): int|false =>
        filter_var($_POST[$key] ?? '', FILTER_VALIDATE_INT, ['options'=>['min_range'=>$min,'max_range'=>$max]]);
    $ppi = $integer('ppi',72,600);
    $cleanup = $integer('cleanup',0,100);
    $sharpen = $integer('sharpen',0,100);
    $width = $scale === 'width' ? filter_var($_POST['width_mm'] ?? '', FILTER_VALIDATE_FLOAT) : 0;
    if (!in_array($scale,['1','2','3','4','width'],true) || !in_array($format,['png','jpeg'],true) ||
        $ppi === false || $cleanup === false || $sharpen === false ||
        ($scale === 'width' && ($width === false || !is_finite($width) || $width < 1 || $width > 3000))) {
        quote_svg_trace_json(422,['error'=>'Check the print size and enhancement settings.']);
    }
    $python = getenv('SVGTRACE_PYTHON');
    if (!$python || !function_exists('proc_open')) quote_svg_trace_json(503,['error'=>'Print enhancement is unavailable on this server.']);
    $lock = fopen(sys_get_temp_dir() . '/adot-svg-print.lock', 'c');
    if (!$lock || !flock($lock,LOCK_EX | LOCK_NB)) {
        header('Retry-After: 5');
        quote_svg_trace_json(503,['error'=>'Another print image is processing. Try Enhance image again shortly.']);
    }
    $dir = sys_get_temp_dir() . '/adot-print-' . bin2hex(random_bytes(16));
    if (!mkdir($dir,0700)) quote_svg_trace_json(503,['error'=>'Print enhancement could not start.']);
    $output = $dir . '/image.' . $format;
    $errors = $dir . '/errors';
    register_shutdown_function(static function () use ($output,$errors,$dir): void {
        foreach ([$output,$errors] as $file) if (is_file($file)) unlink($file);
        rmdir($dir);
    });
    $null = PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null';
    $command = [$python,$root . '/app/lib/print_enhance.py',$source,$output,$scale,(string)$width,
        (string)$ppi,(string)$cleanup,(string)$sharpen,$format];
    $process = proc_open($command,[0=>['file',$null,'r'],1=>['file',$null,'w'],2=>['file',$errors,'w']],$pipes);
    if (!is_resource($process)) quote_svg_trace_json(503,['error'=>'Print enhancement could not start.']);
    $deadline = microtime(true) + 35;
    do {
        $status = proc_get_status($process);
        if (!$status['running']) break;
        usleep(25000);
    } while (microtime(true) < $deadline);
    if ($status['running']) proc_terminate($process,9);
    $exit = proc_close($process);
    if ($status['running']) quote_svg_trace_json(504,['error'=>'This image took too long. Try a smaller output size.']);
    if ($exit !== 0 && $status['exitcode'] !== 0) {
        $message = trim((string)file_get_contents($errors,false,null,0,256));
        if (str_starts_with($message,'print: ')) quote_svg_trace_json(422,['error'=>substr($message,7)]);
        error_log('SVG Trace Print Enhance failed: ' . $message);
        quote_svg_trace_json(422,['error'=>'Could not process this image. Try a still PNG or JPEG.']);
    }
    clearstatcache(true,$output);
    if (!is_file($output) || !filesize($output)) quote_svg_trace_json(500,['error'=>'No print image was produced. Try again.']);
    header('Content-Type: image/' . $format);
    header('Content-Length: ' . filesize($output));
    readfile($output);
    exit;
}
