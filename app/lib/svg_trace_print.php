<?php
declare(strict_types=1);

function quote_svg_trace_print_stage(mixed $id, mixed $bytes): array
{
    $total = filter_var($bytes,FILTER_VALIDATE_INT,['options'=>['min_range'=>1,'max_range'=>QUOTE_PRINT_MAX_BYTES]]);
    if (!is_string($id) || !preg_match('/^[a-f0-9]{32}$/D',$id) || $total===false || session_id()==='') {
        quote_svg_trace_json(422,['error'=>'Invalid print upload. Reopen the image and try again.']);
    }
    $folder = sys_get_temp_dir() . '/adot-print-incoming';
    if (!is_dir($folder) && !@mkdir($folder,0700) && !is_dir($folder)) {
        quote_svg_trace_json(503,['error'=>'Could not start the print upload.']);
    }
    $owner = hash('sha256',session_id());
    return [$folder . '/' . $owner . '-' . $id . '-' . $total . '.part',$total,$folder,$owner];
}

function quote_svg_trace_print_part(): never
{
    [$path,$total,$folder,$owner] = quote_svg_trace_print_stage(
        $_SERVER['HTTP_X_PRINT_UPLOAD'] ?? null,$_SERVER['HTTP_X_PRINT_TOTAL'] ?? null);
    if (($_SERVER['HTTP_X_PRINT_CANCEL'] ?? '')==='1') {
        $file = @fopen($path,'r+b');
        if ($file) {
            if (flock($file,LOCK_EX)) @unlink($path);
            fclose($file);
        }
        quote_svg_trace_json(200,['received'=>0]);
    }
    $offset = filter_var($_SERVER['HTTP_X_PRINT_OFFSET'] ?? '',FILTER_VALIDATE_INT,['options'=>['min_range'=>0,'max_range'=>$total-1]]);
    if ($offset===false || $offset % QUOTE_PRINT_PART_BYTES!==0) quote_svg_trace_json(422,['error'=>'Invalid print upload offset.']);
    $length = min(QUOTE_PRINT_PART_BYTES,$total-$offset);
    if (isset($_SERVER['CONTENT_LENGTH']) && (int)$_SERVER['CONTENT_LENGTH']!==$length) {
        quote_svg_trace_json(422,['error'=>'This part of the print upload is incomplete.']);
    }
    if ($offset===0 && !is_file($path)) {
        // Expire abandoned uploads and bound the active staging space for each session.
        foreach (glob($folder . '/*.part') ?: [] as $candidate) {
            if ((int)@filemtime($candidate) >= time()-1800) continue;
            $old = @fopen($candidate,'r+b');
            if (!$old) continue;
            if (flock($old,LOCK_EX | LOCK_NB) && (int)(fstat($old)['mtime'] ?? 0) < time()-1800) @unlink($candidate);
            fclose($old);
        }
        if (count(glob($folder . '/' . $owner . '-*.part') ?: [])>=3) {
            quote_svg_trace_json(429,['error'=>'Too many print uploads are in progress. Finish or cancel another upload first.']);
        }
    }
    $file = @fopen($path,$offset===0 ? 'c+b' : 'r+b');
    if (!$file || !flock($file,LOCK_EX)) quote_svg_trace_json(409,['error'=>'This print upload has expired. Try again.']);
    $received = fstat($file)['size'] ?? 0;
    if ($received === $offset) {
        $body = fopen('php://input','rb');
        fseek($file,$offset);
        $copied = stream_copy_to_stream($body,$file,$length+1);
        fclose($body);
        if ($copied!==$length) {
            ftruncate($file,$offset);
            fclose($file);
            quote_svg_trace_json(422,['error'=>'This part of the print upload is incomplete.']);
        }
        fflush($file);
        $received += $length;
    } elseif ($received < $offset+$length) {
        fclose($file);
        quote_svg_trace_json(409,['error'=>'A part of the print upload is missing. Try again.']);
    }
    fclose($file);
    quote_svg_trace_json(200,['received'=>$received]);
}

function quote_svg_trace_enhance(string $root): never
{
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
    $staged = $dir . '/source';
    $metadata = $dir . '/dimensions.json';
    register_shutdown_function(static function () use ($output,$errors,$staged,$metadata,$dir): void {
        foreach ([$output,$errors,$staged,$metadata] as $file) if (is_file($file)) unlink($file);
        rmdir($dir);
    });
    if (isset($_POST['upload_id'])) {
        [$path,$total] = quote_svg_trace_print_stage($_POST['upload_id'],$_POST['upload_size'] ?? null);
        $file = @fopen($path,'r+b');
        if (!$file || !flock($file,LOCK_EX)) quote_svg_trace_json(409,['error'=>'This print upload has expired. Try again.']);
        $complete = (fstat($file)['size'] ?? 0)===$total && rename($path,$staged);
        fclose($file);
        if (!$complete) quote_svg_trace_json(409,['error'=>'The print upload did not finish. Try again.']);
        $source = $staged;
        quote_svg_trace_raster_size($source,true);
    } else {
        [$source] = quote_svg_trace_raster_upload(true);
    }
    $null = PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null';
    $command = [$python,$root . '/app/lib/print_enhance.py',$source,$output,$scale,(string)$width,
        (string)$ppi,(string)$cleanup,(string)$sharpen,$format,'--metadata',$metadata];
    $process = proc_open($command,[0=>['file',$null,'r'],1=>['file',$null,'w'],2=>['file',$errors,'w']],$pipes);
    if (!is_resource($process)) quote_svg_trace_json(503,['error'=>'Print enhancement could not start.']);
    $deadline = microtime(true) + 48;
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
    $dimensions = is_file($metadata) ? json_decode((string)file_get_contents($metadata),true) : null;
    header('X-Print-Source-Width: ' . (int)($dimensions['width'] ?? 0));
    header('X-Print-Source-Height: ' . (int)($dimensions['height'] ?? 0));
    header('X-Print-PPI: ' . (int)($dimensions['ppi'] ?? $ppi));
    header('Content-Type: image/' . $format);
    header('Content-Length: ' . filesize($output));
    readfile($output);
    exit;
}
