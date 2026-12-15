<?php
/**
 * Plugin Name: Library Sync Catalog
 * Description: Displays the library application catalog with live availability.
 * Version: 1.0.0
 * Requires at least: 6.0
 * Requires PHP: 7.4
 * Author: Library Project
 */

if (!defined('ABSPATH')) {
    exit;
}

add_filter('allowed_http_origins', function ($origins) {
    if (!defined('LIBRARY_APP_ORIGIN') || !is_string(LIBRARY_APP_ORIGIN)) {
        return $origins;
    }

    $origin = untrailingslashit(esc_url_raw(LIBRARY_APP_ORIGIN));
    $parts = wp_parse_url($origin);
    if (
        is_array($parts) &&
        isset($parts['scheme'], $parts['host']) &&
        in_array($parts['scheme'], array('http', 'https'), true)
    ) {
        $origins[] = $origin;
    }

    return array_values(array_unique($origins));
});

function library_sync_catalog_shortcode($attributes)
{
    $attributes = shortcode_atts(
        array(
            'api_url' => 'http://localhost:3000/api/books',
            'limit' => 20,
        ),
        $attributes,
        'library_catalog'
    );

    $api_url = esc_url_raw($attributes['api_url']);
    $parts = wp_parse_url($api_url);
    if (
        !is_array($parts) ||
        empty($parts['host']) ||
        !isset($parts['scheme']) ||
        !in_array($parts['scheme'], array('http', 'https'), true)
    ) {
        return '<p class="library-sync-error">Налаштуйте коректну адресу API каталогу.</p>';
    }

    $instance_id = wp_unique_id('library-sync-catalog-');
    $limit = max(1, min(50, absint($attributes['limit'])));

    wp_enqueue_style(
        'library-sync-catalog',
        plugins_url('library-sync-catalog.css', __FILE__),
        array(),
        '1.0.0'
    );
    wp_enqueue_script(
        'library-sync-catalog',
        plugins_url('library-sync-catalog.js', __FILE__),
        array(),
        '1.0.0',
        true
    );

    return sprintf(
        '<section id="%1$s" class="library-sync-catalog" data-api-url="%2$s" data-limit="%3$d" aria-label="Каталог бібліотеки">
            <h2>Каталог бібліотеки</h2>
            <p class="library-sync-status" role="status" aria-live="polite">Завантажуємо каталог…</p>
            <div class="library-sync-grid"></div>
        </section>',
        esc_attr($instance_id),
        esc_url($api_url),
        $limit
    );
}

add_shortcode('library_catalog', 'library_sync_catalog_shortcode');
