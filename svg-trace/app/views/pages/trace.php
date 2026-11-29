<?php
/** @var array $page */
$privateTrace = !empty($page['private_trace']);
$presets = $page['presets'];
if (!$privateTrace) unset($presets['smart']);
$maxBytes = (int)$page['upload']['max_bytes'];
$maxSize = $maxBytes >= 1073741824 ? round($maxBytes / 1073741824, 1) . ' GB' : round($maxBytes / 1048576) . ' MB';
$maxPx = number_format((int)$page['upload']['max_dimension_px']);
$printMaxBytes = (int)($page['upload']['print_max_bytes'] ?? $maxBytes);
$printPartBytes = (int)($page['upload']['print_part_bytes'] ?? 4194304);
$printMaxSize = round($printMaxBytes / 1048576, 1) . ' MB';
$formats = $page['upload']['formats'];
$exts = [];
$preview = [];
foreach ($formats as [$label, $list, $browser]) {
    foreach ($list as $e) {
        $exts[] = $e;
        if ($browser) {
            $preview[] = $e;
        }
    }
}
$labels = array_column($formats, 0);
$presetJson = [];
foreach ($presets as $k => $p) {
    unset($p['label']);
    $presetJson[$k] = $p;
}
// name => [label, min, max, step, help, only-for (optional)]
$simple = [
    'colors' => ['Colours', 0, 32, 1, 'How many colours to keep. 0 = automatic.', 'color'],
    'threshold' => ['Black / white cut-off', 1, 254, 1, 'Pixels darker than this become black.', 'bw'],
    'filter_speckle' => ['Remove specks', 0, 16, 1, 'Ignore dust and noise smaller than this.'],
    'segment_length' => ['Smoothness', 3.5, 10, 0.5, 'Higher gives smoother, simpler lines.'],
    'corner_threshold' => ['Corner sharpness', 0, 180, 1, 'Lower keeps more sharp corners.'],
];
$advanced = [
    'splice_threshold' => ['Curve splitting', 0, 180, 1, 'Angle at which a curve is split.', 'shapes'],
    'path_precision' => ['Decimal places', 0, 8, 1, 'Fewer decimals give a smaller file.'],
];
$slider = static function (string $name, array $s): void { ?>
        <label class="field range"<?= isset($s[5]) ? ' data-only="' . $s[5] . '"' : '' ?>>
          <span><?= StSecurity::e($s[0]) ?> <output id="o-<?= $name ?>"></output></span>
          <input type="range" name="<?= $name ?>" min="<?= $s[1] ?>" max="<?= $s[2] ?>" step="<?= $s[3] ?>" />
          <small class="muted"><?= StSecurity::e($s[4]) ?></small>
        </label>
<?php };
?>
<section class="section-st ws<?= $privateTrace ? ' trace-studio' : '' ?>"<?= $privateTrace ? ' data-studio-mode="points" data-grid="on"' : '' ?>>
  <?php if ($privateTrace): ?>
  <header class="studio-top">
    <div class="studio-brand">
      <a class="studio-back" href="/online-quote" aria-label="Back to project list" title="Back to project list">←</a>
      <h1>A Dot <span>SVG Trace</span></h1>
    </div>
    <div class="studio-file-actions">
      <button class="btn btn-sm studio-open" type="button" data-studio-open>Open image</button>
      <button class="btn btn-sm studio-export" id="studio-export" type="button" disabled>Download SVG</button>
    </div>
    <div class="studio-view-actions">
      <button class="btn btn-sm ed-box-toggle" id="ed-grid" type="button" aria-pressed="true">Grid</button>
      <button class="btn btn-sm" type="button" data-trace-guide aria-haspopup="dialog">Help <kbd>?</kbd></button>
    </div>
  </header>
  <nav class="studio-modes" aria-label="SVG Trace tools">
    <button type="button" data-studio-mode="points" aria-current="true"><span aria-hidden="true">◇</span>Points</button>
    <button type="button" data-studio-mode="trace"><span aria-hidden="true">⌁</span>Trace</button>
    <button type="button" data-studio-mode="bitmap"><span aria-hidden="true">▧</span>Bitmap</button>
    <button type="button" data-studio-mode="compare"><span aria-hidden="true">◫</span>Compare</button>
    <button type="button" data-studio-mode="print"><span aria-hidden="true">▤</span>Print</button>
  </nav>
  <?php endif; ?>
  <div class="wrap ws-grid" id="ws"<?= $privateTrace ? ' data-convert-url="/online-quote/svg-trace/convert"' : '' ?> data-presets="<?= StSecurity::e(json_encode($presetJson)) ?>" data-max-bytes="<?= $maxBytes ?>" data-print-max-bytes="<?= $printMaxBytes ?>" data-print-part-bytes="<?= $printPartBytes ?>" data-exts="<?= StSecurity::e(json_encode($exts)) ?>" data-preview="<?= StSecurity::e(json_encode($preview)) ?>" data-labels="<?= StSecurity::e(implode(', ', $labels)) ?>">
    <aside class="ws-panel">
      <?php if ($privateTrace): ?>
      <h2 class="studio-inspector-title" id="studio-inspector-title">Trace settings</h2>
      <?php else: ?>
      <div class="ws-title-row">
        <h1 class="ws-title">Trace an image</h1>
        <button type="button" class="btn btn-sm" data-trace-guide aria-haspopup="dialog">Tools &amp; shortcuts <kbd>?</kbd></button>
      </div>
      <?php endif; ?>

      <label class="drop" id="drop" for="file">
        <input type="file" id="file" name="image" accept="<?= StSecurity::e(implode(',', array_map(static fn(string $e): string => '.' . $e, $exts))) ?>" hidden />
        <strong id="drop-label"><?= $privateTrace ? 'Drop a logo to trace or choose an image' : 'Drop an image here or click to choose' ?></strong>
        <span class="muted"><?= StSecurity::e(implode(', ', $labels)) ?></span>
        <span class="muted trace-upload-limit">Up to <?= $maxSize ?> · <?= $maxPx ?> px</span>
        <?php if ($privateTrace): ?><span class="muted print-upload-limit">Up to <?= $printMaxSize ?> · Automatic resizing for large images</span><?php endif; ?>
        <span class="progress" id="progress" hidden><span></span></span>
      </label>
      <?php if ($privateTrace): ?>
      <form class="print-controls" id="print-controls" aria-label="Print enhancement settings">
        <fieldset id="print-settings">
          <label class="field" for="print-scale">Output size
            <select id="print-scale">
              <option value="1">Original resolution</option>
              <option value="2" selected>2× resolution</option>
              <option value="3">3× resolution</option>
              <option value="4">4× resolution</option>
              <option value="width">Set print width</option>
            </select>
          </label>
          <label class="field" id="print-width-field" for="print-width" hidden>Print width (mm)
            <input type="number" id="print-width" min="1" max="3000" step="0.1" value="300" />
          </label>
          <label class="field" for="print-ppi">Print resolution (PPI)
            <input type="number" id="print-ppi" min="72" max="600" step="1" value="300" required />
          </label>
          <label class="field range" for="print-cleanup">
            <span>Noise cleanup <output id="print-cleanup-value" for="print-cleanup">45</output></span>
            <input type="range" id="print-cleanup" min="0" max="100" value="45" />
          </label>
          <label class="field range" for="print-sharpen">
            <span>Sharpen details <output id="print-sharpen-value" for="print-sharpen">40</output></span>
            <input type="range" id="print-sharpen" min="0" max="100" value="40" />
          </label>
          <label class="field" for="print-format">Download format
            <select id="print-format">
              <option value="png">PNG · lossless, keeps transparency</option>
              <option value="jpeg">JPEG · high quality, white background</option>
            </select>
          </label>
        </fieldset>
        <p class="print-size" id="print-size" aria-live="polite"></p>
        <small class="print-source-density" id="print-fit-note"></small>
        <small class="print-source-density" id="print-source-density"></small>
        <button type="submit" class="btn btn-primary ws-go" id="print-run" disabled>Enhance image</button>
        <progress id="print-progress" aria-label="Enhancing image" hidden></progress>
        <p id="print-status" role="status" aria-live="polite">Open a PNG, JPEG, or WebP to begin.</p>
      </form>
      <?php endif; ?>

      <?php if ($privateTrace): ?>
      <button type="button" id="trace-reset" class="btn btn-sm ws-go" disabled>Start over</button>
      <section class="trace-activity" id="trace-activity" aria-labelledby="trace-activity-title" hidden>
        <h2 id="trace-activity-title">Progress</h2>
        <ol id="trace-log" role="log" aria-label="Trace progress" tabindex="0"></ol>
      </section>
      <button type="button" id="edit-bitmap" class="btn ws-go" aria-controls="bitmap-tools" aria-expanded="false">Edit bitmap first</button>
      <fieldset class="bitmap-tools" id="bitmap-tools" hidden>
        <legend>Bitmap adjustments</legend>
        <label class="field">
          <span>Bitmap mode</span>
          <select id="bitmap-mode">
            <option value="auto">Auto</option>
            <option value="color">Colour layers</option>
            <option value="bw">Black &amp; white</option>
          </select>
        </label>
        <label class="field range" data-only="bw">
          <span>Black / white cut-off <output id="bitmap-cutoff-value">128</output></span>
          <input id="bitmap-cutoff" type="range" min="1" max="254" value="128" />
          <small class="muted">Adjust until thin strokes stay connected and letter holes stay open.</small>
        </label>
        <label class="field range">
          <span>Noise cleanup <output id="o-cleanup">50</output></span>
          <input type="range" name="cleanup" min="0" max="100" value="50" />
        </label>
        <label class="field range"><span>Edge sharpening <output id="o-sharpen">0</output></span>
          <input type="range" name="sharpen" min="0" max="100" value="0" />
        </label>
        <label class="field bitmap-ink" data-only="solid"><span>Ink colour</span>
          <input type="color" name="ink_color" value="#000000" />
        </label>
        <div data-only="palette">
          <label class="field"><span>Replace a colour layer</span><select name="replace_from">
            <option value="">Keep original colours</option>
          </select></label>
          <label class="field bitmap-ink"><span>Replacement colour</span><input type="color" name="replace_to" value="#1465ba" /></label>
        </div>
      </fieldset>
      <?php endif; ?>
      <details class="adv trace-options">
      <summary><?= $privateTrace ? 'Fine-Tune (Optional)' : 'Trace settings' ?></summary>
      <label class="field">
        <span>Style</span>
        <select id="preset">
          <?php foreach ($presets as $key => $p): ?>
            <option value="<?= StSecurity::e($key) ?>"<?= $privateTrace && $key === 'smart' ? ' selected' : '' ?>><?= StSecurity::e($p['label']) ?></option>
          <?php endforeach; ?>
        </select>
      </label>

      <div class="field">
        <span>Output</span>
        <div class="seg seg-out" role="group" aria-label="Output">
          <label title="Solid coloured shapes"><input type="radio" name="output" value="fill" /> Filled</label>
          <label title="Only the outline of every shape (cutting, outline neon)"><input type="radio" name="output" value="outline" /> Outlines</label>
          <label title="One single line through the middle of every stroke (neon flex, engraving)"><input type="radio" name="output" value="centerline" /> Centre lines</label>
        </div>
      </div>

      <div class="field" data-only="font" hidden>
        <span>Letter colour in your image</span>
        <div class="seg" role="group" aria-label="Letter colour">
          <label><input type="radio" name="ink" value="auto" checked /> Auto</label>
          <label><input type="radio" name="ink" value="dark" /> Dark letters</label>
          <label><input type="radio" name="ink" value="light" /> Light letters</label>
        </div>
        <small class="muted">Trace the letter edges, dots and inner holes. Adjust the black / white cut-off to recover fine strokes.</small>
      </div>

      <div class="field">
        <span>Background</span>
        <div class="seg" role="group" aria-label="Background">
          <label title="Keep the background as a shape"><input type="radio" name="remove_bg" value="0" /> Keep</label>
          <label title="Remove the background around the artwork"><input type="radio" name="remove_bg" value="1" /> Remove</label>
          <label title="Also remove background inside letters and holes"><input type="radio" name="remove_bg" value="2" /> Remove all</label>
        </div>
      </div>

      <div class="seg" role="group" aria-label="Colour mode">
        <?php if ($privateTrace): ?><label data-only="smart"><input type="radio" name="colormode" value="auto" /> Auto</label><?php endif; ?>
        <label><input type="radio" name="colormode" value="color" /> Colour</label>
        <label><input type="radio" name="colormode" value="bw" /> Black &amp; white</label>
      </div>

      <?php foreach ($simple as $name => $s) { $slider($name, $s); } ?>

        <div class="seg" role="group" aria-label="Layers" data-only="shapes">
          <label><input type="radio" name="hierarchical" value="stacked" /> Stacked</label>
          <label><input type="radio" name="hierarchical" value="cutout" /> Cut-out</label>
        </div>
        <div class="seg" role="group" aria-label="Curve type">
          <?php if ($privateTrace): ?><label data-only="smart"><input type="radio" name="mode" value="auto" /> Auto</label><?php endif; ?>
          <label><input type="radio" name="mode" value="spline" /> Curves</label>
          <label><input type="radio" name="mode" value="polygon" /> Straight</label>
          <label data-only="shapes"><input type="radio" name="mode" value="pixel" /> Pixel</label>
          <label data-only="shapes" title="Sharp corners, exact straight lines and smooth curves: best for letters and CNC cutting"><input type="radio" name="mode" value="precise" /> Precise</label>
        </div>
        <?php foreach ($advanced as $name => $s) { $slider($name, $s); } ?>
      <label class="check"><input type="checkbox" id="auto"<?= empty($page['private_trace']) ? ' checked' : '' ?> /> Trace automatically when I change a setting</label>
      <?php if (!empty($page['private_trace'])): ?>
      <button class="btn btn-sm" id="ai-trace" type="button" disabled>Redraw image with AI</button>
      <?php endif; ?>
      </details>
      <button class="btn btn-primary btn-lg ws-go" id="go" type="button" disabled>Convert to SVG</button>
      <p class="muted fine"><?= !empty($page['private_trace']) ? 'This tab remembers your work when you refresh. Download your SVG to keep a copy.' : 'Files are private and deleted automatically after 30 days.' ?></p>
    </aside>

    <div class="ws-stage">
      <?php if ($privateTrace): ?>
      <div class="studio-empty" data-studio-drop>
        <div class="studio-empty-content">
          <span class="studio-artboard-icon" aria-hidden="true">◇</span>
          <h2>Open artwork</h2>
          <p>Drop an image here, or choose a file to start tracing.</p>
          <button class="btn btn-primary" type="button" data-studio-open>Choose image</button>
          <small class="trace-upload-limit"><?= StSecurity::e(implode(', ', $labels)) ?> · Up to <?= $maxSize ?> for tracing or <?= $printMaxSize ?> for Print</small>
          <small class="print-upload-limit"><?= StSecurity::e(implode(', ', $labels)) ?> · Up to <?= $printMaxSize ?></small>
        </div>
      </div>
      <section class="print-view" id="print-view" aria-label="Original and enhanced images" hidden>
        <div class="print-preview-bar">
          <div class="ws-zoom" role="group" aria-label="Print preview zoom">
            <button type="button" id="print-zoom-out" aria-label="Zoom out" title="Zoom out">−</button>
            <output id="print-zoom-level" aria-label="Current zoom">Fit</output>
            <button type="button" id="print-zoom-in" aria-label="Zoom in" title="Zoom in">+</button>
            <button type="button" data-print-zoom="fit" aria-pressed="true">Fit</button>
            <button type="button" data-print-zoom="1" aria-pressed="false">100%</button>
            <button type="button" data-print-zoom="2" aria-pressed="false">200%</button>
          </div>
          <a class="btn btn-primary btn-sm" id="print-download" download hidden>Download image</a>
        </div>
        <div class="print-comparison">
          <figure><figcaption>Original <span class="print-original-measure"><span id="print-original-size"></span><span id="print-original-ppi"></span></span></figcaption>
            <div class="print-image-pane" tabindex="0" aria-label="Original image preview">
              <p id="print-original-unavailable" hidden>This device could not preview the original at full size. The server can still read and resize it.</p>
              <img id="print-original" alt="Original artwork" draggable="false" />
            </div>
          </figure>
          <figure><figcaption>Enhanced <span id="print-result-size"></span></figcaption>
            <div class="print-image-pane" tabindex="0" aria-label="Enhanced image preview">
              <p id="print-awaiting">Run Enhance image to see the result here.</p>
              <img id="print-result" alt="Enhanced artwork for printing" draggable="false" hidden />
            </div>
          </figure>
        </div>
      </section>
      <?php else: ?>
      <div class="ws-status" id="status" role="status" aria-live="polite">Choose an image to begin.</div>
      <?php endif; ?>
      <div class="ws-view" id="view" hidden>
        <div class="ws-bar">
          <div class="ws-tabs" role="tablist">
            <?php if (!empty($page['private_trace'])): ?><button type="button" data-show="bitmap">Bitmap preview</button><?php endif; ?>
            <button type="button" class="on" data-show="split">Side by side</button>
            <?php if (!empty($page['private_trace'])): ?><button type="button" data-show="inspect">Compare</button><?php endif; ?>
            <button type="button" data-show="overlay"><?= !empty($page['private_trace']) ? 'Wipe' : 'Compare' ?></button>
            <button type="button" data-show="vector">Vector</button>
            <button type="button" data-show="original">Original</button>
          </div>
          <div class="ws-zoom" role="group" aria-label="Zoom">
            <button type="button" data-zoom="out" title="Zoom out">−</button>
            <span id="zoom-level">Fit</span>
            <button type="button" data-zoom="in" title="Zoom in">+</button>
            <button type="button" data-zoom="fit" title="Fit to window">Fit</button>
            <button type="button" data-zoom="1" title="Actual size">100%</button>
          </div>
          <label class="check"><input type="checkbox" id="wire" /> Show lines only</label>
        </div>
        <?php if (!empty($page['private_trace'])): ?>
        <div class="preview-colours" id="preview-colours" aria-label="Preview colours">
          <label for="preview-background">Preview background</label>
          <select id="preview-background">
            <option value="auto">Auto</option>
            <option value="none">No colour (transparent)</option>
            <option value="custom">Custom colour</option>
          </select>
          <input type="color" id="preview-bg-colour" value="#263342" aria-label="Custom preview background colour" hidden />
          <div class="preview-svg-colour" id="preview-svg-colour" hidden>
            <label for="vector-colour-mode">SVG colour</label>
            <select id="vector-colour-mode">
              <option value="original">Original colours</option>
              <option value="custom">Custom colour</option>
            </select>
            <input type="color" id="preview-ink-colour" value="#000000" aria-label="Custom SVG colour" hidden />
          </div>
        </div>
        <div id="compare-tools" hidden>
          <label>Smoothness <output id="compare-level">3.5</output><input id="compare-smooth" type="range" min="3.5" max="10" step="0.5" value="3.5" /></label>
          <label>Trace opacity<input id="compare-opacity" type="range" min="0" max="100" value="90" /></label>
          <label class="check"><input id="compare-points" type="checkbox" checked /> Show points</label>
          <output id="compare-count" aria-live="polite">Awaiting trace</output>
        </div>
        <?php endif; ?>
        <div class="ws-canvas split" id="canvas">
          <figure><div class="vp"><img id="img-original" alt="Original image" draggable="false" /><?php if (!empty($page['private_trace'])): ?><svg id="compare-ink" aria-hidden="true"></svg><?php endif; ?></div><figcaption>Original</figcaption></figure>
          <figure><div class="vp"><img id="img-vector" alt="Traced SVG" draggable="false" /><?php if (!empty($page['private_trace'])): ?><img id="img-bitmap" alt="Prepared bitmap" draggable="false" /><?php endif; ?></div><figcaption id="result-caption">Vector (SVG)</figcaption></figure>
          <input type="range" id="swipe" min="0" max="100" value="50" aria-label="Compare position" />
        </div>
        <p class="muted fine ws-help">Scroll over a detail or double-click it to zoom. Drag to move.</p>
        <div class="ws-stats" id="stats"></div>
        <div class="ws-actions">
          <a class="btn btn-primary" id="download" href="#" download hidden>Download SVG</a>
          <button class="btn" id="edit" type="button" hidden title="Move, add or remove points and fix curves by hand">Edit points</button>
          <?php if ($privateTrace): ?><button class="btn" id="review-traced-points" type="button" hidden>Review traced points with AI</button><?php endif; ?>
          <span class="muted fine" id="hint">Tip: for neon signs choose Centre lines; for laser / CNC cutting choose Outlines.</span>
        </div>
      </div>
    </div>
    <?php if ($privateTrace): ?>
    <div class="studio-status" aria-label="Workspace status">
      <div class="ws-status" id="status" role="status" aria-live="polite">Choose an image to begin.</div>
      <button class="btn btn-sm" id="studio-reset" type="button" disabled>Start over</button>
    </div>
    <?php endif; ?>
  </div>
  <div class="ed" id="ed" hidden <?= $privateTrace ? 'role="region"' : 'role="dialog" aria-modal="true"' ?> aria-label="Edit points">
    <div class="ed-bar">
      <strong class="ed-title">Edit points</strong>
      <?php if (!$privateTrace): ?><button type="button" class="btn btn-sm" data-trace-guide aria-haspopup="dialog">Tools &amp; shortcuts <kbd>?</kbd></button><?php endif; ?>
      <?php if (!empty($page['private_trace'])): ?>
      <button type="button" class="btn btn-sm ed-refine-toggle" id="ed-ai" aria-expanded="false" aria-controls="ed-refine-panel">AI curve review</button>
      <?php endif; ?>
      <div class="ed-group">
        <button type="button" class="btn btn-sm" id="ed-undo" title="Undo (Ctrl / Cmd + Z)">Undo</button>
        <button type="button" class="btn btn-sm" id="ed-redo" title="Redo (Ctrl / Cmd + Shift + Z)">Redo</button>
        <button type="button" class="btn btn-sm ed-box-toggle" id="ed-free-select" aria-pressed="false" title="Switch between box and freehand selection (B)">Freehand select</button>
        <button type="button" class="btn btn-sm" id="ed-add" title="Insert a point on the selected segment (I)">Add point</button>
        <button type="button" class="btn btn-sm" id="ed-straight" title="Replace the span between two points with one straight line (S or L)">Straighten segment</button>
        <button type="button" class="btn btn-sm" id="ed-curve" title="Convert to a Bézier curve (C)">Curve</button>
        <button type="button" class="btn btn-sm" id="ed-smooth" title="Smooth the selected point (S)">Smooth</button>
        <button type="button" class="btn btn-sm" id="ed-delete" title="Remove the selected point (Delete or Backspace)">Delete point</button>
        <button type="button" class="btn btn-sm" id="ed-delete-shape" title="Remove the selected shape and all its contours (Shift + Delete)">Delete shape</button>
      </div>
      <div class="ed-group">
        <button type="button" class="btn btn-sm" id="ed-out" title="Zoom out">−</button>
        <button type="button" class="btn btn-sm" id="ed-in" title="Zoom in">+</button>
        <button type="button" class="btn btn-sm" id="ed-fit">Fit</button>
        <button type="button" class="btn btn-sm" id="ed-fit-shape" title="Fit the selected letter or shape (F)">Fit shape</button>
        <button type="button" class="btn btn-sm ed-box-toggle" id="ed-lines-only" aria-pressed="false" title="Show outlines without fill">Lines only</button>
        <button type="button" class="btn btn-sm ed-box-toggle" id="ed-show-points" aria-pressed="false" title="Keep points visible across the whole drawing">Always show points</button>
        <?php if (!$privateTrace): ?><button class="btn btn-sm ed-box-toggle" id="ed-grid" type="button" aria-pressed="true">Grid</button><?php endif; ?>
        <label class="check"><input type="checkbox" id="ed-orig" checked /> Show original</label>
      </div>
      <div class="ed-group ed-end">
        <button type="button" class="btn btn-sm" id="ed-font" title="Trace this image again using the lettering preset">Trace lettering</button>
        <button type="button" class="btn btn-sm" id="ed-download">Download edited SVG</button>
        <button type="button" class="btn btn-sm btn-primary" id="ed-apply"><?= $privateTrace ? 'Apply edits' : 'Done' ?></button>
        <button type="button" class="btn btn-sm" id="ed-cancel">Cancel</button>
      </div>
    </div>
    <div class="ed-workspace">
      <svg class="ed-svg" id="ed-svg" tabindex="0" aria-label="Curve editing canvas" xmlns="http://www.w3.org/2000/svg"></svg>
      <?php if (!empty($page['private_trace'])): ?>
      <aside class="ed-refine-panel" id="ed-refine-panel" aria-labelledby="ed-refine-title" hidden>
        <div class="ed-refine-heading">
          <h2 id="ed-refine-title">AI curve review</h2>
          <button class="btn btn-sm" type="button" id="ed-refine-close" aria-label="Close curve review" title="Close curve review">Close</button>
        </div>
        <p id="ed-refine-status" role="status" aria-live="polite" aria-atomic="true"></p>
        <section class="trace-activity" id="ed-refine-activity" aria-label="AI review activity" hidden>
          <div class="ed-refine-activity-heading"><strong>AI activity</strong><progress id="ed-refine-progress" aria-label="AI review is working" hidden></progress></div>
          <ol id="ed-refine-log" role="log" aria-label="AI review steps" tabindex="0"></ol>
        </section>
        <section id="ed-refine-review" aria-label="Suggested edits" hidden>
          <div class="ed-refine-navigation">
            <strong id="ed-refine-count" aria-live="polite" aria-atomic="true"></strong>
            <button class="btn btn-sm" type="button" id="ed-refine-prev" aria-label="Previous suggestion" title="Previous suggestion">←</button>
            <button class="btn btn-sm" type="button" id="ed-refine-next" aria-label="Next suggestion" title="Next suggestion">→</button>
          </div>
          <p id="ed-refine-reason"></p>
          <div class="ed-refine-detail">
            <svg id="ed-refine-detail" role="img" aria-label="Close-up of the proposed correction on the original artwork"></svg>
            <div class="ed-refine-switch" role="group" aria-label="Compare this correction">
              <button type="button" data-detail="original" aria-pressed="false">Original</button>
              <button type="button" data-detail="before" aria-pressed="false">Current</button>
              <button type="button" data-detail="after" aria-pressed="true">Proposed</button>
            </div>
          </div>
          <div class="ed-refine-legend" aria-label="Canvas line styles">
            <span><i aria-hidden="true"></i>Current</span>
            <span><i aria-hidden="true"></i>Proposed</span>
          </div>
          <div class="ed-refine-actions">
            <button class="btn btn-sm btn-primary" type="button" id="ed-refine-apply">Apply this</button>
            <button class="btn btn-sm" type="button" id="ed-refine-skip">Skip this</button>
            <button class="btn btn-sm" type="button" id="ed-refine-all">Apply all</button>
            <button class="btn btn-sm" type="button" id="ed-refine-watch">Watch edits</button>
            <button class="btn btn-sm" type="button" id="ed-refine-stop" hidden>Stop</button>
          </div>
        </section>
        <div class="ed-refine-fields">
          <label for="ed-refine-goal">Goal</label>
          <select id="ed-refine-goal">
            <option value="match">Match original artwork</option>
            <option value="smooth">Smooth uneven curves</option>
            <option value="reduce">Use fewer points</option>
          </select>
          <label for="ed-refine-scope">Review</label>
          <select id="ed-refine-scope">
            <option value="auto">Use current selection</option>
            <option value="drawing">Whole drawing</option>
            <option value="contour">Selected contour</option>
            <option value="point">Selected point or segment</option>
          </select>
          <label for="ed-refine-instruction">Instructions <span class="muted">(optional)</span></label>
          <textarea id="ed-refine-instruction" rows="2" maxlength="350" placeholder="Smooth the curves but keep the sharp corners."></textarea>
        </div>
        <div class="ed-refine-actions">
          <button type="button" class="btn btn-sm btn-primary" id="ed-refine-run">Ask AI</button>
          <button type="button" class="btn btn-sm" id="ed-refine-live">Recheck after each edit</button>
          <button type="button" class="btn btn-sm" id="ed-refine-live-stop" hidden>Stop rechecking</button>
          <button type="button" class="btn btn-sm" id="ed-refine-local" title="Find cleanup suggestions on this device">Quick cleanup</button>
        </div>
      </aside>
      <?php endif; ?>
    </div>
    <div class="ed-foot">
      <span id="ed-info"></span>
      <span class="muted">Click points to select them. Click empty space to clear. Middle-drag to pan.</span>
    </div>
  </div>
  <dialog id="trace-guide" class="trace-guide" aria-labelledby="trace-guide-title">
    <form method="dialog" class="trace-guide-heading">
      <h2 id="trace-guide-title">SVG Trace tools &amp; shortcuts</h2>
      <button class="btn btn-sm" autofocus>Close <kbd>Esc</kbd></button>
    </form>
    <label class="trace-guide-search" for="trace-guide-search">Find a tool or shortcut</label>
    <input type="search" id="trace-guide-search" placeholder="Search tools and shortcuts" />
    <div class="trace-guide-results" id="trace-guide-results">
      <p id="trace-guide-empty" role="status" hidden>No tools or shortcuts match your search.</p>
      <?php if ($privateTrace): ?>
      <section data-guide-section>
        <h3>Trace &amp; export</h3>
        <dl>
          <div><dt>One-Click Trace</dt><dd>Drop or choose a PNG, JPEG, or WebP to trace automatically. It detects single or multiple colours and removes a solid background when detected.</dd></div>
          <div><dt>Progress</dt><dd>See upload, preparation, tracing, SVG checks, and any errors. Your work and progress stay in the tab on refresh.</dd></div>
          <div><dt>Fine-Tune (Optional)</dt><dd>Change style, colour count, background removal, speckle removal, smoothness, corner sharpness, layers, curve type, and precision. Use Trace again or turn on automatic retracing.</dd></div>
          <div><dt>Output</dt><dd>Choose Filled shapes, Outlines for cutting, or Centre lines for neon and engraving.</dd></div>
          <div><dt>Start over</dt><dd>Cancel the current trace and clear the tab’s artwork, edits, settings, and progress.</dd></div>
          <div><dt>Download SVG</dt><dd>Save the current vector, including the point edits on the canvas. Use Apply edits to see your work in Compare.</dd></div>
        </dl>
      </section>
      <section data-guide-section>
        <h3>Prepare the bitmap</h3>
        <dl>
          <div><dt>Edit bitmap first</dt><dd>Open the original beside the prepared bitmap. Choose Auto, Colour layers, or Black &amp; white.</dd></div>
          <div><dt>Black / white cut-off</dt><dd>Adjust which tones become ink. Zoom in to check thin strokes and letter holes before tracing.</dd></div>
          <div><dt>Noise cleanup / Edge sharpening</dt><dd>Reduce speckles and JPEG artifacts or make edges crisper. Check the result against the original.</dd></div>
          <div><dt>Colour layers / Ink colour</dt><dd>Replace a detected colour in a multicolour bitmap, or set the ink for the solid-logo preset.</dd></div>
          <div><dt>Trace this bitmap</dt><dd>Generate an SVG using the bitmap adjustments you just previewed.</dd></div>
        </dl>
      </section>
      <section data-guide-section>
        <h3>Inspect the preview</h3>
        <dl>
          <div><dt>Side by side / Wipe</dt><dd>See the original and trace in separate panes or reveal them with the Wipe slider. Original and Vector show one pane.</dd></div>
          <div><dt>Compare</dt><dd>Overlay the curve on the original. Change its opacity, show anchors, and adjust Smoothness to see the points in view and the total count update at the same zoom.</dd></div>
          <div><dt>Preview background / SVG colour</dt><dd>Set a background colour or choose No colour for the preview. Pick a custom SVG ink or restore the original colours. SVG ink carries into Edit points and the download.</dd></div>
          <div><dt>Show lines only</dt><dd>Inspect outlines without fill. Edit points has its own Lines only toggle. In its filled view, closed contours have colour and open curves show their gaps.</dd></div>
          <div><dt>Preview zoom &amp; pan</dt><dd>Scroll or double-click to zoom and drag to pan the preview. Use +, −, Fit, or 100% for preset views.</dd></div>
        </dl>
      </section>
      <?php endif; ?>
      <section data-guide-section>
        <h3>Select &amp; navigate points</h3>
        <dl>
          <div><dt>Click a shape</dt><dd>Show that shape’s anchors. Click a segment to edit it.</dd></div>
          <div><dt>Click points / Click empty space</dt><dd>Click any point to add or remove it from the selection. Click empty space to clear the selection. Ctrl / Cmd + click also works.</dd></div>
          <div><dt>Left-drag / B</dt><dd>Drag a box around points by default. Click Freehand select or press B to switch between a box and a freehand lasso. Hold Shift while dragging to add another area.</dd></div>
          <div><dt>Middle-drag / Scroll</dt><dd>Middle-drag to pan without losing the selection. Scroll to zoom around the pointer.</dd></div>
          <div><dt>Grid</dt><dd>Show or hide the horizontal and vertical grid. It follows the artwork when you pan and zoom.</dd></div>
          <div><dt>Always show points</dt><dd>Show points on every letter and shape. Turn it off to see points when you select a letter. Click a point once to mark it green as reviewed.</dd></div>
          <div><dt>[ / ]</dt><dd>Select the previous or next point, including points on inner contours.</dd></div>
          <div><dt>F / 0</dt><dd>Fit the selected shape or fit all the artwork. Use Show original to see the bitmap beneath the vector.</dd></div>
          <div><dt>Esc / ?</dt><dd>Esc closes this guide or clears the selection. Press ? to open the guide.</dd></div>
        </dl>
      </section>
      <section data-guide-section>
        <h3>Edit curves &amp; shapes</h3>
        <dl>
          <div><dt>Arrow keys / Shift + arrow</dt><dd>Move all selected points and their handles 5 screen pixels. Hold Shift for a 1-pixel move. The screen distance stays fixed at any zoom.</dd></div>
          <div><dt>Drag a point or handle</dt><dd>Hover over an anchor and left-drag to move it, including in Box select. Drag a round handle to reshape its curve. Hold Alt to adjust a handle independently.</dd></div>
          <div><dt>I / Double-click a line</dt><dd>Insert a point on a selected segment or at the position where you double-click. Double-click an existing point to remove it.</dd></div>
          <div><dt>S / Straighten segment</dt><dd>Select two endpoints to replace the span with one straight line. Points in between are removed. On a closed contour, the shorter route is used for non-adjacent points. With one point, S smooths the join.</dd></div>
          <div><dt>S then V / S then H</dt><dd>Make the selected line vertical or horizontal. The first point you select stays fixed and the second point moves into alignment.</dd></div>
          <div><dt>C / L</dt><dd>Convert the selected segment to a Bézier curve or straighten it.</dd></div>
          <div><dt>Delete / Backspace</dt><dd>Remove selected points. Use Shift + Delete to remove the selected shape and its contours.</dd></div>
          <div><dt>Ctrl / Cmd + Z</dt><dd>Undo. Add Shift to redo, or use the Redo button. Ctrl + Y also redoes.</dd></div>
          <div><dt>Trace lettering / Done / Cancel</dt><dd>Retrace with the lettering preset, apply your edits, or close and discard pending edits.</dd></div>
        </dl>
      </section>
      <?php if ($privateTrace): ?>
      <section data-guide-section>
        <h3>AI &amp; cleanup</h3>
        <dl>
          <div><dt>AI curve review</dt><dd>Review selected points, a contour, or the drawing against the original. Inspect each suggested edit in close-up, then apply one, skip it, or apply all.</dd></div>
          <div><dt>Watch edits</dt><dd>Follow the checked edits on the canvas one at a time. Each edit is previewed over the bitmap before it is applied. Pause or stop whenever you like, or undo individual edits.</dd></div>
          <div><dt>Recheck after each edit</dt><dd>Send Gemini a new original-and-overlay comparison after every applied edit. Follow each correction and each review step in AI activity.</dd></div>
          <div><dt>Quick cleanup</dt><dd>Find local curve cleanup suggestions from the AI curve review panel.</dd></div>
          <div><dt>Redraw image with AI</dt><dd>Open Fine-Tune to generate a separate vector proposal. Compare it with the original before choosing Use these curves.</dd></div>
        </dl>
      </section>
      <?php endif; ?>
    </div>
  </dialog>
  <?php if (!empty($page['private_trace'])): ?>
  <dialog id="trace-ai-dialog" class="trace-ai-dialog" aria-labelledby="trace-ai-title">
    <form method="dialog" class="ai-heading"><h2 id="trace-ai-title">AI Trace</h2><button class="btn btn-sm" aria-label="Close">Close</button></form>
    <label class="field"><span id="trace-ai-label">What would you like to trace?</span>
      <textarea id="trace-ai-instruction" rows="2" maxlength="350"></textarea>
    </label>
    <div class="ai-compare">
      <figure><figcaption id="trace-ai-before-label">Original</figcaption><div id="trace-ai-before"></div></figure>
      <figure><figcaption>Proposed curves</figcaption><div id="trace-ai-after"></div></figure>
    </div>
    <p role="status" aria-live="polite" id="trace-ai-status"></p>
    <div class="ws-actions"><button type="button" class="btn" id="trace-ai-generate">Generate preview</button>
      <button type="button" class="btn btn-primary" id="trace-ai-apply" disabled>Use these curves</button></div>
  </dialog>
  <?php endif; ?>
</section>
