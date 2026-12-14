<?php
declare(strict_types=1);

function neon_font_library(): array
{
    static $library;
    return $library ??= json_decode(file_get_contents(dirname(__DIR__) . '/data/neon-library.json'), true, 16, JSON_THROW_ON_ERROR);
}

function neon_color_palette(): array
{
    static $palette;
    return $palette ??= json_decode(file_get_contents(dirname(__DIR__) . '/data/neon-colors.json'), true, 8, JSON_THROW_ON_ERROR);
}

// Publish the same specimens and identifiers used by the deployed editor into
// the ERP's shared store. Already-submitted requests keep their original proofs.
function neon_publish_library(PDO $db): void
{
    $library = neon_font_library();
    $db->exec('BEGIN IMMEDIATE');
    try {
        $db->exec('CREATE TABLE IF NOT EXISTS font_library (id INTEGER PRIMARY KEY CHECK(id=1), edition TEXT NOT NULL, catalog TEXT NOT NULL)');
        $previous = $db->query('SELECT catalog FROM font_library WHERE id=1')->fetchColumn();
        $put = $db->prepare('INSERT INTO font_library(id,edition,catalog) VALUES(1,?,?)
            ON CONFLICT(id) DO UPDATE SET edition=excluded.edition,catalog=excluded.catalog WHERE edition<>excluded.edition');
        $put->execute([$library['edition'], json_encode($library['fonts'], JSON_THROW_ON_ERROR)]);
        if ($put->rowCount()) {
            // Offer these two requested styles on their first release. Future
            // catalogue editions leave the ERP's saved font choices alone.
            $known = $previous === false ? [] : array_column(json_decode($previous, true, 16, JSON_THROW_ON_ERROR), 'id');
            $newStyles = array_diff(['metro-tube', 'coastline-script'], $known);
            $db->exec('UPDATE shop SET revision=revision+1 WHERE id=1');
            if ($newStyles) {
                $settings = json_decode($db->query('SELECT settings FROM shop WHERE id=1')->fetchColumn(), true, 16, JSON_THROW_ON_ERROR);
                if (isset($settings['fonts']) && is_array($settings['fonts'])) {
                    $enabled = array_values(array_unique(array_merge($settings['fonts'], $newStyles)));
                    $db->prepare("UPDATE shop SET settings=json_set(settings,'$.fonts',json(?)) WHERE id=1")
                        ->execute([json_encode($enabled, JSON_THROW_ON_ERROR)]);
                }
            }
        }
        $db->exec('COMMIT');
    } catch (Throwable $e) {
        $db->exec('ROLLBACK');
        throw $e;
    }
}

function neon_db(): PDO
{
    static $db;
    if ($db instanceof PDO) return $db;
    $db = new PDO('sqlite:/var/www/site-tracking/neon-shop.sqlite', null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $db->exec('PRAGMA busy_timeout=5000');
    if ((int)$db->query('PRAGMA user_version')->fetchColumn() < 3) {
        $db->exec('BEGIN IMMEDIATE');
        try {
            $db->exec("CREATE TABLE IF NOT EXISTS shop (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, settings TEXT NOT NULL);
                INSERT OR IGNORE INTO shop VALUES (1,1,'{}');
                CREATE TABLE IF NOT EXISTS requests (
                    id INTEGER PRIMARY KEY, received TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    request_key TEXT NOT NULL UNIQUE, reviewed INTEGER NOT NULL DEFAULT 0,
                    name TEXT NOT NULL, email TEXT NOT NULL, message TEXT NOT NULL,
                    design TEXT NOT NULL, width_mm REAL NOT NULL, height_mm REAL NOT NULL, tube_length_mm REAL NOT NULL,
                    warnings TEXT NOT NULL, estimated_cents INTEGER, retail_breakdown TEXT, settings_revision INTEGER NOT NULL,
                    svg TEXT NOT NULL, dxf TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS request_cut_plans (
                    request_id INTEGER PRIMARY KEY REFERENCES requests(id),
                    cut_ready INTEGER NOT NULL CHECK(cut_ready IN(0,1)),
                    plan TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS neon_artwork_reviews (
                    request_id INTEGER PRIMARY KEY REFERENCES requests(id),
                    reference BLOB, reference_mime TEXT,
                    revision INTEGER NOT NULL DEFAULT 1,
                    draft TEXT, approved_at TEXT, approved_by TEXT,
                    token_hash TEXT, token_until INTEGER
                );
                PRAGMA user_version=3");
            $db->exec('COMMIT');
        } catch (Throwable $e) {
            $db->exec('ROLLBACK');
            throw $e;
        }
    }
    return $db;
}

function neon_settings(PDO $db): array
{
    $row = $db->query('SELECT revision,settings FROM shop WHERE id=1')->fetch();
    $values = json_decode($row['settings'], true, 16, JSON_THROW_ON_ERROR);
    unset($values['rateDraft']);
    $values['minWidth'] = max(100, (int)($values['minWidth'] ?? 100));
    $library = neon_font_library();
    $available = array_column($library['fonts'], 'id');
    $enabled = array_values(array_intersect($values['fonts'] ?? $available, $available));
    return ['revision'=>(int)$row['revision'], 'edition'=>$library['edition'], 'fonts'=>$enabled] + $values + [
        'colors'=>array_keys(neon_color_palette()),
        'minWidth'=>100, 'mmPerCharacter'=>100, 'maxWidth'=>3000, 'rates'=>null,
    ];
}

function neon_public_rates(): array
{
    if (!is_dir('/var/www/site-tracking')) return [];
    try {
        return neon_settings(neon_db());
    } catch (Throwable $e) {
        error_log('Neon shop settings unavailable: ' . get_class($e));
        return ['revision'=>0,'rates'=>null];
    }
}

function neon_reply(int $status, array $data): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_THROW_ON_ERROR);
    exit;
}

function neon_measure(string $design, string $intent = 'production', array $fontOverrides = [], array $fontDisabled = []): array
{
    if (strlen($design) > 262144) throw new InvalidArgumentException('Design is too large.');
    $payload = json_encode(['design'=>json_decode($design, true, 16, JSON_THROW_ON_ERROR), 'fontOverrides'=>$fontOverrides, 'fontDisabled'=>$fontDisabled], JSON_THROW_ON_ERROR);
    if (strlen($payload) > 5000000) throw new InvalidArgumentException('Font data is too large.');
    $command = ['/usr/bin/timeout','8','/usr/local/bin/node','--max-old-space-size=96',dirname(__DIR__) . '/cli/neon-measure.cjs',$intent];
    $proc = proc_open($command, [0=>['pipe','r'],1=>['pipe','w'],2=>['file','/dev/null','a']], $pipes);
    if (!is_resource($proc)) throw new RuntimeException('Geometry service unavailable');
    for ($offset=0, $length=strlen($payload); $offset<$length;) {
        $written = fwrite($pipes[0], substr($payload, $offset));
        if ($written === false || $written === 0) throw new RuntimeException('Geometry service unavailable');
        $offset += $written;
    }
    fclose($pipes[0]);
    $json = stream_get_contents($pipes[1], 12000000);
    fclose($pipes[1]);
    if (proc_close($proc) !== 0 || !$json) throw new RuntimeException('Geometry service unavailable');
    return json_decode($json, true, 12, JSON_THROW_ON_ERROR);
}

function neon_prepare_quote(array $proof, array $shop, string $delivery, string $address): array
{
    $spec = $proof['design'];
    $finished = $proof['finished'];
    $tier = $finished['tier'];
    $rates = $shop['rates'];
    $area = $finished['areaMm2'];
    $acrylicRate = $area > 0 ? ($rates['acrylic'.$tier] ?? null) : 0;
    $deliveryFee = $delivery === 'delivery' ? ($rates['delivery'.$tier] ?? null) : 0;
    $breakdown = null;
    // The separate 8 mm base does not have a configured rate.
    if (!$proof['reviewOnly'] && $spec['mount'] !== 'freestanding' && $rates !== null && $acrylicRate !== null && $deliveryFee !== null) {
        $breakdown = [
            'perMetre'=>$rates['perMetre'], 'base'=>$rates['base'],
            'tube'=>(int)round(round($proof['lengthMm']) * $rates['perMetre'] / 1000),
            'backing'=>(int)round($area*$acrylicRate/1000000), 'mount'=>$rates[$spec['mount']],
            'delivery'=>$deliveryFee, 'acrylicRate'=>$acrylicRate,
            'strokes'=>$proof['strokeCount'] * ($rates['perStroke'] ?? 0),
            'bends'=>$proof['bendCount'] * ($rates['perBend'] ?? 0),
            'spacers'=>$proof['spacerCount'] * ($rates['perSpacer'] ?? 0),
        ];
    }
    $estimate = $breakdown === null ? null : array_sum(array_intersect_key($breakdown,
        array_flip(['base','tube','backing','mount','delivery','strokes','bends','spacers'])));
    $spec['finished'] = $finished;
    foreach (['strokeCount','bendCount','spacerCount'] as $field) $spec[$field] = $proof[$field];
    if ($proof['standingBase'] !== null) {
        $spec['standingBase'] = [
            'widthMm'=>$proof['standingBase']['widthMm'], 'depthMm'=>$proof['standingBase']['depthMm'],
            'thicknessMm'=>8, 'material'=>'clear acrylic',
        ];
    }
    $spec['delivery'] = $delivery === 'delivery' ? 'delivery'.$tier : 'pickup';
    if ($delivery === 'delivery') $spec['deliveryAddress'] = trim($address);
    return ['design'=>$spec,'cents'=>$estimate,'breakdown'=>$breakdown,
        'width'=>$proof['widthMm'],'height'=>$proof['heightMm'],'length'=>$proof['lengthMm'],
        'warnings'=>$proof['warnings'],'svg'=>$proof['svg'],'dxf'=>$proof['dxf'],'shopRevision'=>$shop['revision']];
}

function neon_artwork_reference(mixed $value): array
{
    if ($value === null || $value === '') return [null,null];
    if (!is_string($value) || strlen($value) > 1800000 ||
        !preg_match('/\Adata:(image\/(?:png|webp));base64,([A-Za-z0-9+\/=]+)\z/D', $value, $match)) {
        throw new InvalidArgumentException('The reference image could not be saved. Please trace it again.');
    }
    $body = base64_decode($match[2], true);
    $size = $body === false ? false : @getimagesizefromstring($body);
    if (!$size || ($size['mime'] ?? '') !== $match[1] || max($size[0],$size[1]) > 1400) {
        throw new InvalidArgumentException('The reference image could not be saved. Please trace it again.');
    }
    return [$body,$match[1]];
}

function neon_handle_request(): never
{
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') { header('Allow: POST'); neon_reply(405, ['error'=>'Send your design from the editor.']); }
    if (!online_quote_unlocked() || !is_string($_POST['csrf_token'] ?? null) || !csrf_valid($_POST['csrf_token'])) {
        neon_reply(403, ['error'=>'Reopen the private editor before submitting.']);
    }
    foreach (['design','request_id','customer_name','email','message'] as $field) {
        if (!is_string($_POST[$field] ?? null)) neon_reply(422, ['error'=>'Complete the design and contact form.']);
    }
    $design = $_POST['design'];
    $intent = $_POST['intent'] ?? 'production';
    if (!in_array($intent, ['production','review'], true)) neon_reply(422, ['error'=>'Choose a valid request type.']);
    $delivery = $_POST['delivery'] ?? 'pickup';
    if (!in_array($delivery, ['pickup','delivery'], true)) neon_reply(422, ['error'=>'Choose pickup or the delivery option.']);
    $address = $_POST['delivery_address'] ?? '';
    if (!is_string($address) || strlen($address) > 2000 || ($delivery === 'delivery' && trim($address) === '')) {
        neon_reply(422, ['error'=>'Enter a delivery address.']);
    }
    $name = trim($_POST['customer_name']);
    $email = trim($_POST['email']);
    $message = trim($_POST['message']);
    if (strlen($design) > 262144 || !preg_match('/^[a-f0-9]{32}$/D', $_POST['request_id'])
        || $name === '' || strlen($name)>240 || strlen($email)>254 || !filter_var($email,FILTER_VALIDATE_EMAIL) || strlen($message)>4000) {
        neon_reply(422, ['error'=>'Check your name, email and design before sending.']);
    }
    $key = hash_hmac('sha256', $_POST['request_id'], csrf_token());
    try {
        $db = neon_db();
    } catch (Throwable $e) {
        neon_reply(503, ['error'=>'Design requests are temporarily unavailable. Save your design and try again.']);
    }
    $existing = $db->prepare('SELECT r.id, p.cut_ready, a.request_id AS artwork, a.approved_at FROM requests r
        LEFT JOIN request_cut_plans p ON p.request_id=r.id
        LEFT JOIN neon_artwork_reviews a ON a.request_id=r.id WHERE r.request_key=?');
    $existing->execute([$key]);
    $saved = $existing->fetch();
    $existing->closeCursor();
    if ($saved) neon_reply(200, ['reference'=>'N-' . $saved['id'], 'reviewOnly'=>(string)$saved['cut_ready'] === '0' || ($saved['artwork'] && !$saved['approved_at'])]);
    try {
        $shop = neon_settings($db);
        if ($shop['edition'] !== ($_POST['edition'] ?? '') || (string)$shop['revision'] !== ($_POST['revision'] ?? '')) {
            neon_reply(409, ['error'=>'The designer or shop settings changed. Save your design, reload and review it before sending.']);
        }
        $proof = neon_measure($design, $intent, is_array($shop['fontOverrides'] ?? null) ? $shop['fontOverrides'] : [], is_array($shop['fontDisabled'] ?? null) ? $shop['fontDisabled'] : []);
        if (isset($proof['error'])) neon_reply(422, ['error'=>$proof['error']]);
        $spec = $proof['design'];
        $isArtwork = isset($spec['artwork']);
        if (!$isArtwork && strlen($design) > 8192) neon_reply(422, ['error'=>'The lettering design is too large.']);
        try {
            [$reference,$referenceMime] = $isArtwork ? neon_artwork_reference($_POST['reference_image'] ?? null) : [null,null];
        } catch (InvalidArgumentException $error) {
            neon_reply(422, ['error'=>$error->getMessage()]);
        }
        $lineCounts = array_map(static fn($line) => preg_match_all('/[^\s]/u', $line), explode("\n",$spec['text']));
        $requiredWidth = max($shop['minWidth'], max($lineCounts) * $shop['mmPerCharacter']);
        if (!$isArtwork && $spec['widthMm'] < $requiredWidth) neon_reply(422, ['error'=>"This lettering needs at least $requiredWidth mm. Increase the width or shorten the longest line."]);
        $db->exec('BEGIN IMMEDIATE');
        $shop = neon_settings($db);
        if ($shop['edition'] !== ($_POST['edition'] ?? '') || (string)$shop['revision'] !== ($_POST['revision'] ?? '') ||
            !in_array($spec['font'], $shop['fonts'], true) || array_diff(array_filter($spec['lineFonts']), $shop['fonts']) || !in_array($spec['color'], $shop['colors'], true)
            || array_diff(array_filter($spec['lineColors']), $shop['colors'])
            || $spec['widthMm'] < $shop['minWidth'] || $spec['widthMm'] > $shop['maxWidth']) {
            $db->exec('ROLLBACK');
            neon_reply(409, ['error'=>'Shop options or pricing changed. Download your design, then reload and review it before sending.']);
        }
        $quote = neon_prepare_quote($proof, $shop, $delivery, $address);
        $insert = $db->prepare('INSERT INTO requests(request_key,name,email,message,design,width_mm,height_mm,tube_length_mm,warnings,estimated_cents,retail_breakdown,settings_revision,svg,dxf)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(request_key) DO NOTHING');
        $insert->execute([$key,$name,$email,$message,json_encode($quote['design'], JSON_THROW_ON_ERROR),$quote['width'],$quote['height'],
            $quote['length'],json_encode($quote['warnings'], JSON_THROW_ON_ERROR),$quote['cents'],
            $quote['breakdown'] === null ? null : json_encode($quote['breakdown'], JSON_THROW_ON_ERROR),$quote['shopRevision'],$quote['svg'],$quote['dxf']]);
        $fresh = $insert->rowCount();
        if ($fresh && $isArtwork) {
            $put = $db->prepare('INSERT INTO neon_artwork_reviews(request_id,reference,reference_mime) VALUES (?,?,?)');
            $put->bindValue(1,(int)$db->lastInsertId(),PDO::PARAM_INT);
            $put->bindValue(2,$reference,$reference === null ? PDO::PARAM_NULL : PDO::PARAM_LOB);
            $put->bindValue(3,$referenceMime);
            $put->execute();
        }
        $existing->execute([$key]);
        $saved = $existing->fetch();
        $existing->closeCursor();
        $id = (int)$saved['id'];
        $reviewOnly = $fresh ? $proof['reviewOnly'] : ((string)$saved['cut_ready'] === '0' || ($saved['artwork'] && !$saved['approved_at']));
        $db->exec('COMMIT');
    } catch (Throwable $e) {
        // The connection is released at the end of the request. SQLite rolls back any open transaction.
        error_log('Neon quote request could not be prepared: ' . get_class($e));
        neon_reply(503, ['error'=>'We could not save your request. Your design is still here. Please try again.']);
    }
    if ($fresh) site_daily_count('inquiry');
    neon_reply(200, ['reference'=>'N-' . $id, 'reviewOnly'=>$reviewOnly]);
}
