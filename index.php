<?php
declare(strict_types=1);

require_once __DIR__ . '/app/config/site.php';
require_once __DIR__ . '/app/lib/site_daily_totals.php';
require_once __DIR__ . '/app/lib/functions.php';
require_once __DIR__ . '/app/lib/contact_form.php';
require_once __DIR__ . '/app/lib/online_quote.php';
require_once __DIR__ . '/app/lib/quote_system.php';
require_once __DIR__ . '/app/lib/dashboard.php';

// Serve media as early as possible: no session, no bootstrap work for image requests.
$earlyPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
// Website administration has moved to the ERP. Never forward old form posts.
if ($earlyPath === '/dashboard' || starts_with($earlyPath, '/dashboard/')) {
    header('Cache-Control: no-store');
    header('X-Robots-Tag: noindex, nofollow');
    if (in_array($_SERVER['REQUEST_METHOD'] ?? 'GET', ['GET', 'HEAD'], true)) {
        header('Location: https://erp.adotind.cy/index.php?view=public_website', true, 302);
    } else {
        http_response_code(410);
        header('Content-Type: text/plain; charset=UTF-8');
        echo 'Website administration has moved to the ERP.';
    }
    exit;
}
require_once __DIR__ . '/app/lib/website_storage.php';
require_once __DIR__ . '/app/lib/neon.php';
if (!starts_with($earlyPath, '/media/')) website_storage_start('/var/www/site-tracking');
if ($earlyPath === '/online-quote/neon-request') {
    session_start();
    neon_handle_request();
}
if ($earlyPath === '/online-quote/neon-review-proof') {
    require_once __DIR__ . '/app/lib/neon_artwork_review.php';
    neon_artwork_review_proof();
}
if ($earlyPath === '/site-tracking/consent') {
    require_once __DIR__ . '/app/lib/site_tracking_consent.php';
    site_tracking_record_consent('/var/www/site-tracking', rtrim((string) ($siteConfig['base_url'] ?? ''), '/'));
}
if ($earlyPath === '/site-tracking/events') {
    require_once __DIR__ . '/app/lib/site_tracking.php';
    site_tracking_collect('/var/www/site-tracking', rtrim((string)($siteConfig['base_url'] ?? ''), '/'));
}
if (starts_with($earlyPath, '/media/')) {
    dashboard_serve_media($siteConfig, basename($earlyPath));
}

session_start();
if ($earlyPath === '/online-quote/neon-trace' || $earlyPath === '/online-quote/svg-trace' || starts_with($earlyPath, '/online-quote/svg-trace/')) {
    require_once __DIR__ . '/app/lib/quote_svg_trace.php';
    quote_svg_trace_dispatch($earlyPath);
}
if ($earlyPath === '/online-quote/measure') {
    require_once __DIR__ . '/app/lib/quote_measure_endpoint.php';
    quote_measure_upload();
}
if ($earlyPath === '/online-quote/letters3d/construction') {
    require_once __DIR__ . '/app/lib/letter3d_quote.php';
    letter3d_handle_construction($siteConfig);
}
if ($earlyPath === '/online-quote/letters3d/estimate' || $earlyPath === '/online-quote/letters3d/request') {
    require_once __DIR__ . '/app/lib/letter3d_quote.php';
    if ($earlyPath === '/online-quote/letters3d/estimate') letter3d_handle_estimate($siteConfig);
    letter3d_handle_request($siteConfig);
}
if ($earlyPath === '/online-quote/frame') {
    require_once __DIR__ . '/app/lib/frame_configurator.php';
    frame_quote_handle($siteConfig);
}
if ($earlyPath === '/online-quote/print') {
    require_once __DIR__ . '/app/lib/print_configurator.php';
    print_quote_handle($siteConfig);
}
if ($earlyPath === '/online-quote/assistant') {
    require_once __DIR__ . '/app/lib/quote_assistant.php';
    quote_assistant_handle();
}
if (($_GET['live'] ?? '') === '1') $_SESSION['report_preview'] = true;
if (($_GET['live'] ?? '') === '0') unset($_SESSION['report_preview']);

dashboard_bootstrap_storage($siteConfig);

$services = require __DIR__ . '/app/data/services.php';
$serviceLandings = require __DIR__ . '/app/data/service-landing-pages.php';
$projects = require __DIR__ . '/app/data/projects.php';
$machinery = require __DIR__ . '/app/data/machinery.php';
$mediaLibrary = dashboard_media_load($siteConfig);
$settings = dashboard_settings_load($siteConfig);

$resolveLocalLogoUrl = static function (string $url) use ($siteConfig): string {
    if ($url === '') {
        return '';
    }
    $path = $url;
    if (preg_match('#^https?://#i', $url) === 1) {
        $parts = parse_url($url);
        $siteParts = parse_url((string)($siteConfig['base_url'] ?? ''));
        $urlHost = strtolower((string)($parts['host'] ?? ''));
        $siteHost = strtolower((string)($siteParts['host'] ?? ''));
        if ($urlHost === '' || $siteHost === '' || $urlHost !== $siteHost) {
            return '';
        }
        $path = (string)($parts['path'] ?? '');
    }

    if (starts_with($path, '/media/')) {
        return dashboard_resolve_local_media_path($siteConfig, $path) !== ''
            ? '/media/' . basename($path)
            : '';
    }

    $candidatePaths = [$path];
    if (starts_with($path, '/uploads/')) {
        $candidatePaths[] = '/public' . $path;
    }
    if (starts_with($path, '/assets/')) {
        $candidatePaths[] = '/public' . $path;
    }

    foreach ($candidatePaths as $candidatePath) {
        $isAllowedPath = starts_with($candidatePath, '/public/uploads/')
            || starts_with($candidatePath, '/public/assets/');
        if (!$isAllowedPath) {
            continue;
        }
        $localPath = __DIR__ . rawurldecode($candidatePath);
        if (!is_file($localPath) || filesize($localPath) <= 0) {
            continue;
        }
        if (@getimagesize($localPath) !== false) {
            return $candidatePath;
        }
    }
    return '';
};

$resolvedLogoUrl = '';
if (!empty($settings['logo_url']) && is_string($settings['logo_url'])) {
    $resolvedLogoUrl = $resolveLocalLogoUrl($settings['logo_url']);
}
if ($resolvedLogoUrl === '') {
    for ($i = count($mediaLibrary) - 1; $i >= 0; $i--) {
        $item = $mediaLibrary[$i];
        $title = strtolower((string)($item['title'] ?? ''));
        $candidate = (string)($item['url'] ?? '');
        $resolvedCandidate = $resolveLocalLogoUrl($candidate);
        if (((($item['category'] ?? '') === 'logo') || str_contains($title, 'logo')) && $resolvedCandidate !== '') {
            $resolvedLogoUrl = $resolvedCandidate;
            break;
        }
    }
}
// Direct disk fallback: the optimized logo file generated by "Use as Company Logo".
if ($resolvedLogoUrl === '') {
    $optimizedCandidates = [
        '/media/brand-logo.webp',
        '/media/brand-logo.png',
        '/public/uploads/projects/brand-logo.webp',
        '/public/uploads/projects/brand-logo.png',
    ];
    foreach ($optimizedCandidates as $optimizedCandidate) {
        $resolvedCandidate = $resolveLocalLogoUrl($optimizedCandidate);
        if ($resolvedCandidate !== '') {
            $resolvedLogoUrl = $resolvedCandidate;
            break;
        }
    }
}
// Permanent brand logo committed to the repo (public/assets/branding/logo.*).
if ($resolvedLogoUrl === '') {
    foreach ((array)($siteConfig['static_logo_candidates'] ?? []) as $staticCandidate) {
        $resolvedCandidate = $resolveLocalLogoUrl((string)$staticCandidate);
        if ($resolvedCandidate !== '') {
            $resolvedLogoUrl = $resolvedCandidate;
            break;
        }
    }
}
// Fallback for cases where a logo was uploaded without "logo" naming/category.
if ($resolvedLogoUrl === '' && $mediaLibrary !== []) {
    for ($i = count($mediaLibrary) - 1; $i >= 0; $i--) {
        $candidate = (string)($mediaLibrary[$i]['url'] ?? '');
        $resolvedCandidate = $resolveLocalLogoUrl($candidate);
        if ($resolvedCandidate !== '') {
            $resolvedLogoUrl = $resolvedCandidate;
            break;
        }
    }
}
// Prefer the repo-local static copy of the optimized logo (Apache-served, no PHP).
$logoBasename = strtolower(basename($resolvedLogoUrl));
if ($logoBasename === 'brand-logo.png' || $logoBasename === 'brand-logo.webp') {
    $staticCopy = '/public/assets/branding/' . $logoBasename;
    if (is_file(__DIR__ . $staticCopy) && filesize(__DIR__ . $staticCopy) > 0) {
        $resolvedLogoUrl = $staticCopy;
    }
}
$siteConfig['logo_url'] = $resolvedLogoUrl;
$rawLogoSetting = is_string($settings['logo_url'] ?? null) ? (string)$settings['logo_url'] : '';
$publicMedia = array_values(array_filter(
    $mediaLibrary,
    static function (array $m) use ($siteConfig, $rawLogoSetting, $resolveLocalLogoUrl): bool {
        $title = strtolower((string)($m['title'] ?? ''));
        $filename = strtolower((string)($m['filename'] ?? ''));
        $url = (string)($m['url'] ?? '');
        if (($m['category'] ?? '') === 'logo' || str_contains($title, 'logo') || str_contains($filename, 'logo')) {
            return false;
        }
        $basename = strtolower(basename($url));
        if ($basename === 'brand-logo.png' || $basename === 'brand-logo.webp') {
            return false;
        }
        if ($url !== '' && ($url === $rawLogoSetting || $url === ($siteConfig['logo_url'] ?? ''))) {
            return false;
        }
        // Catch same file referenced with a different path format (e.g. /uploads vs /public/uploads).
        if ($url !== '' && ($siteConfig['logo_url'] ?? '') !== '' && $resolveLocalLogoUrl($url) === $siteConfig['logo_url']) {
            return false;
        }
        return true;
    }
));
$mediaByLocation = [
    'home-hero' => [],
    'home-featured' => [],
    'portfolio-gallery' => [],
    'about-hero' => [],
    'services-hero' => [],
    'contact-hero' => [],
];
foreach ($publicMedia as $item) {
    $location = dashboard_normalize_location((string)($item['location'] ?? 'portfolio-gallery'));
    $mediaByLocation[$location][] = $item;
}
$homeHeroMedia = $mediaByLocation['home-hero'] !== [] ? $mediaByLocation['home-hero'] : $publicMedia;
$homeFeaturedMedia = $mediaByLocation['home-featured'] !== [] ? $mediaByLocation['home-featured'] : $publicMedia;
$portfolioMedia = $mediaByLocation['portfolio-gallery'] !== [] ? $mediaByLocation['portfolio-gallery'] : $publicMedia;

$uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$path = '/' . trim($uriPath, '/');
if ($path === '//') {
    $path = '/';
}



$routes = [
    '/' => [
        'view' => 'home',
        'title' => 'A Dot Industry | Sign Manufacturing, CNC, Laser Cutting & Fabrication in Cyprus',
        'description' => 'A Dot Industry delivers premium signage manufacturing, CNC router services, laser cutting, large-format printing and industrial fabrication in Cyprus.',
        'schema' => 'home',
        'media' => $publicMedia,
        'hero_media' => $homeHeroMedia,
        'featured_media' => $homeFeaturedMedia,
        'breadcrumbs' => [['label' => 'Home', 'href' => '/']],
    ],
    '/about' => [
        'view' => 'about',
        'title' => 'About A Dot Industry | Industrial Manufacturing Company in Cyprus',
        'description' => 'Learn about A Dot Industry Enterprises Ltd and our manufacturing approach across signage, CNC, laser processing, printing and fabrication.',
        'hero_media' => $mediaByLocation['about-hero'],
        'breadcrumbs' => [['label' => 'Home', 'href' => '/'], ['label' => 'About', 'href' => '/about']],
    ],
    '/services' => [
        'view' => 'services',
        'title' => 'Services | A Dot Industry Manufacturing Capabilities',
        'description' => 'Explore sign manufacturing, CNC router services, laser cutting and engraving, printing, fabrication and 3D manufacturing solutions.',
        'services' => $services,
        'service_landings' => $serviceLandings,
        'hero_media' => $mediaByLocation['services-hero'],
        'breadcrumbs' => [['label' => 'Home', 'href' => '/'], ['label' => 'Services', 'href' => '/services']],
    ],
    '/portfolio' => [
        'view' => 'portfolio',
        'title' => 'Portfolio | A Dot Industry Projects',
        'description' => 'Explore project categories across signage, illuminated signs, CNC, laser cutting, printing and fabrication.',
        'projects' => $projects,
        'media' => $portfolioMedia,
        'breadcrumbs' => [['label' => 'Home', 'href' => '/'], ['label' => 'Portfolio', 'href' => '/portfolio']],
    ],
    '/machinery' => [
        'view' => 'machinery',
        'title' => 'Machinery & Technology | A Dot Industry',
        'description' => 'Overview of production machinery and technical workflows used by A Dot Industry in Cyprus.',
        'machinery' => $machinery,
        'breadcrumbs' => [['label' => 'Home', 'href' => '/'], ['label' => 'Machinery', 'href' => '/machinery']],
    ],
    '/materials' => [
        'view' => 'materials',
        'title' => 'Materials | Aluminium, Steel, Acrylic, ACP, PVC & More',
        'description' => 'Materials used in signage, CNC and fabrication workflows including aluminium, steel, acrylic, ACP, PVC, plywood, HPL and films.',
        'breadcrumbs' => [['label' => 'Home', 'href' => '/'], ['label' => 'Materials', 'href' => '/materials']],
    ],
    '/industries' => [
        'view' => 'industries',
        'title' => 'Industries Served | A Dot Industry',
        'description' => 'Manufacturing support for retail, hospitality, corporate, architecture, agencies, interior design and industrial sectors.',
        'breadcrumbs' => [['label' => 'Home', 'href' => '/'], ['label' => 'Industries', 'href' => '/industries']],
    ],
    '/contact' => [
        'view' => 'contact',
        'title' => 'Contact & Request a Quote | A Dot Industry',
        'description' => 'Request a quote for signage, CNC, laser cutting, printing and fabrication projects in Cyprus.',
        'hero_media' => $mediaByLocation['contact-hero'],
        'breadcrumbs' => [['label' => 'Home', 'href' => '/'], ['label' => 'Contact', 'href' => '/contact']],
    ],
    '/online-quote' => [
        'view' => 'online-quote',
        'title' => 'Online Quote | A Dot Industry',
        'description' => 'Online quotation for CO2 laser, fiber laser and CNC routing projects based on measured vector cutting length.',
        'quote_unlocked' => online_quote_unlocked(),
        'quote_data' => quote_active_options($siteConfig),
        'quote_result' => $path === '/online-quote' && $_SERVER['REQUEST_METHOD'] === 'GET' ? quote_preview_for_display($siteConfig) : null,
        'breadcrumbs' => [['label' => 'Home', 'href' => '/'], ['label' => 'Online Quote', 'href' => '/online-quote']],
    ],
];

if ($path === '/contact/submit') {
    handle_contact_submit($siteConfig);
}
if ($path === '/online-quote/pin') {
    handle_online_quote_pin_submit();
}
if ($path === '/online-quote/updates') {
    handle_online_quote_updates_submit($siteConfig);
}
if ($path === '/online-quote/calculate') {
    handle_online_quote_calculate($siteConfig);
}
if ($path === '/online-quote/book') {
    handle_online_quote_book($siteConfig);
}
$page = $routes[$path] ?? null;

if ($page === null && starts_with($path, '/services/')) {
    $slug = substr($path, strlen('/services/'));
    if (isset($serviceLandings[$slug])) {
        $landing = $serviceLandings[$slug];
        $page = [
            'view' => 'service-landing',
            'title' => $landing['name'] . ' in Cyprus | A Dot Industry',
            'description' => $landing['summary'],
            'landing' => $landing,
            'landing_slug' => $slug,
            'breadcrumbs' => [
                ['label' => 'Home', 'href' => '/'],
                ['label' => 'Services', 'href' => '/services'],
                ['label' => $landing['name'], 'href' => '/services/' . $slug],
            ],
        ];
    }
}

if ($page === null && starts_with($path, '/services/')) {
    $slug = substr($path, strlen('/services/'));
    foreach ($services as $service) {
        if ($service['slug'] === $slug) {
            $page = [
                'view' => 'service-detail',
                'title' => $service['name'] . ' | A Dot Industry',
                'description' => $service['summary'],
                'service' => $service,
                'service_landings' => $serviceLandings,
                'breadcrumbs' => [
                    ['label' => 'Home', 'href' => '/'],
                    ['label' => 'Services', 'href' => '/services'],
                    ['label' => $service['name'], 'href' => '/services/' . $service['slug']],
                ],
            ];
            break;
        }
    }
}

if ($page === null && starts_with($path, '/portfolio/')) {
    $slug = substr($path, strlen('/portfolio/'));
    foreach ($projects as $project) {
        if ($project['slug'] === $slug) {
            $page = [
                'view' => 'project-detail',
                'title' => $project['title'] . ' | A Dot Industry Portfolio',
                'description' => $project['description'],
                'project' => $project,
                'breadcrumbs' => [
                    ['label' => 'Home', 'href' => '/'],
                    ['label' => 'Portfolio', 'href' => '/portfolio'],
                    ['label' => $project['title'], 'href' => '/portfolio/' . $project['slug']],
                ],
            ];
            break;
        }
    }
}

if ($page === null) {
    $legacyPrefixes = ['/category/', '/tag/', '/author/', '/feed/', '/wp-admin/', '/wp-content/', '/wp-includes/'];
    foreach ($legacyPrefixes as $prefix) {
        if (starts_with($path, $prefix)) {
            redirect('/', 301);
        }
    }
    http_response_code(404);
    $page = [
        'view' => '404',
        'title' => '404 Not Found | A Dot Industry',
        'description' => 'The requested page could not be found.',
        'breadcrumbs' => [['label' => 'Home', 'href' => '/'], ['label' => '404', 'href' => current_path()]],
    ];
}

render_layout($siteConfig, $page);
if ($_SERVER['REQUEST_METHOD'] === 'GET' && !in_array($page['view'], ['404', 'dashboard'], true) && !site_daily_is_local_probe($_SERVER)) {
    site_daily_count('pages');
}
