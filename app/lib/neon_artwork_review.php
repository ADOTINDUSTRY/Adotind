<?php
declare(strict_types=1);

function neon_artwork_review_proof(): never
{
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        header('Allow: POST');
        neon_reply(405, ['error'=>'Use the ERP artwork review.']);
    }
    $raw = file_get_contents('php://input', false, null, 0, 300001);
    if ($raw === false || strlen($raw) > 300000) neon_reply(413, ['error'=>'The traced design is too large.']);
    $input = json_decode($raw, true, 16);
    $id = $input['id'] ?? null;
    $token = $input['token'] ?? null;
    if (!is_int($id) || $id < 1 || !is_string($token) || !preg_match('/\A[a-f0-9]{64}\z/D',$token)) {
        neon_reply(403, ['error'=>'Open the ERP review again.']);
    }
    try {
        $db = neon_db();
        $lookup = $db->prepare('SELECT r.design, a.token_hash, a.token_until FROM neon_artwork_reviews a
            JOIN requests r ON r.id=a.request_id WHERE a.request_id=? AND a.approved_at IS NULL');
        $lookup->execute([$id]);
        $request = $lookup->fetch();
        $lookup->closeCursor();
        $hash = hash('sha256',$token);
        $now = time();
        if (!$request || (int)$request['token_until'] < $now || !hash_equals((string)$request['token_hash'],$hash)) {
            neon_reply(403, ['error'=>'Open the ERP review again.']);
        }
        $consume = $db->prepare('UPDATE neon_artwork_reviews SET token_hash=NULL, token_until=NULL
            WHERE request_id=? AND token_hash=? AND token_until>=? AND approved_at IS NULL');
        $consume->execute([$id,$hash,$now]);
        if (!$consume->rowCount()) neon_reply(403, ['error'=>'Open the ERP review again.']);

        $design = json_decode($request['design'],true,16,JSON_THROW_ON_ERROR);
        $delivery = ($design['delivery'] ?? 'pickup') === 'pickup' ? 'pickup' : 'delivery';
        $address = (string)($design['deliveryAddress'] ?? '');
        foreach (['delivery','deliveryAddress','finished','strokeCount','bendCount','spacerCount','standingBase'] as $field) unset($design[$field]);
        $design['artwork']['commands'] = $input['commands'] ?? [];
        $shop = neon_settings($db);
        $proof = neon_measure(json_encode($design,JSON_THROW_ON_ERROR),'approval');
        if (isset($proof['error'])) neon_reply(422, ['error'=>$proof['error']]);
        $quote = neon_prepare_quote($proof,$shop,$delivery,$address);
        neon_reply(200, $quote);
    } catch (Throwable $error) {
        error_log('Neon artwork review could not be calculated: ' . get_class($error));
        neon_reply(503, ['error'=>'The neon geometry service could not calculate this artwork. Try again.']);
    }
}
