<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="csrf-token" content="<?= e($csrf) ?>">
  <title>A Dot SVG Trace | A Dot Industry</title>
  <link rel="stylesheet" href="/online-quote/svg-trace/assets/app.css">
  <script defer src="/online-quote/svg-trace/assets/ai.js"></script>
  <script defer src="/online-quote/svg-trace/assets/tab-draft.js"></script>
  <script defer src="/online-quote/svg-trace/assets/trace.js"></script>
  <script defer src="/online-quote/svg-trace/assets/refine-geometry.js"></script>
  <script defer src="/online-quote/svg-trace/assets/review-reference.js"></script>
  <script defer src="/online-quote/svg-trace/assets/point-review.js"></script>
  <script defer src="/online-quote/svg-trace/assets/editor.js"></script>
  <script defer src="/online-quote/svg-trace/assets/print-metadata.js"></script>
  <script defer src="/online-quote/svg-trace/assets/print-enhance.js"></script>
</head>
<body>
  <main><?php require $root . '/app/views/pages/trace.php'; ?></main>
</body>
</html>
