<?php
/**
 * Plugin Name:       Page Pet
 * Plugin URI:        https://github.com/muquew/page-pet
 * Description:       Adds a page pet to your site: it roams the viewport, stands on page elements, reacts to clicks and casts skills. One setting page, no code changes to your theme.
 * Version:           0.9.0
 * Author:            muquew
 * License:           MIT
 * License URI:       https://opensource.org/licenses/MIT
 * Text Domain:       page-pet
 */

if (!defined('ABSPATH')) {
    exit;
}

define('PAGE_PET_VERSION', '0.9.0');

/** Pets bundled with the plugin (kept in sync by scripts/build-wordpress.mjs). */
function page_pet_bundled_pets() {
    return array(
        'default-cat' => 'Default Cat',
        'vector-cat'  => 'Vector Cat',
        'puppet-cat'  => 'Puppet Cat',
    );
}

/** Personality presets the engine understands. */
function page_pet_personalities() {
    return array(
        'calm'    => 'Calm',
        'lively'  => 'Lively',
        'curious' => 'Curious',
        'lazy'    => 'Lazy',
    );
}

function page_pet_default_options() {
    return array(
        'enabled'     => 0,
        'source'      => 'bundled',
        'cdn_url'     => 'https://cdn.jsdelivr.net/npm/page-pet@0.9.0/dist/page-pet.slim.min.js',
        'pet'         => 'default-cat',
        'personality' => 'calm',
        'scale'       => '1',
    );
}

function page_pet_options() {
    $options = get_option('page_pet_options', array());
    return array_merge(page_pet_default_options(), is_array($options) ? $options : array());
}

function page_pet_sanitize_options($input) {
    $defaults = page_pet_default_options();
    $clean = $defaults;
    if (!is_array($input)) {
        return $clean;
    }
    $clean['enabled'] = empty($input['enabled']) ? 0 : 1;
    $clean['source'] = isset($input['source']) && 'cdn' === $input['source'] ? 'cdn' : 'bundled';
    $clean['cdn_url'] = isset($input['cdn_url']) ? esc_url_raw($input['cdn_url']) : $defaults['cdn_url'];
    $pets = page_pet_bundled_pets();
    $clean['pet'] = isset($input['pet']) && isset($pets[$input['pet']])
        ? sanitize_key($input['pet'])
        : $defaults['pet'];
    $personalities = page_pet_personalities();
    $clean['personality'] = isset($input['personality']) && isset($personalities[$input['personality']])
        ? sanitize_key($input['personality'])
        : $defaults['personality'];
    $scales = array('0.8', '1', '1.25', '1.5');
    $clean['scale'] = isset($input['scale']) && in_array((string) $input['scale'], $scales, true)
        ? (string) $input['scale']
        : $defaults['scale'];
    return $clean;
}

add_action('admin_init', function () {
    register_setting('page_pet_settings', 'page_pet_options', array(
        'sanitize_callback' => 'page_pet_sanitize_options',
    ));
});

add_action('admin_menu', function () {
    add_options_page(
        'Page Pet',
        'Page Pet',
        'manage_options',
        'page-pet',
        'page_pet_render_settings_page'
    );
});

function page_pet_render_settings_page() {
    if (!current_user_can('manage_options')) {
        return;
    }
    $options = page_pet_options();
    ?>
    <div class="wrap">
        <h1>Page Pet</h1>
        <form method="post" action="options.php">
            <?php settings_fields('page_pet_settings'); ?>
            <table class="form-table" role="presentation">
                <tr>
                    <th scope="row">Site-wide pet</th>
                    <td>
                        <label>
                            <input type="checkbox" name="page_pet_options[enabled]" value="1" <?php checked(1, $options['enabled']); ?> />
                            Show the pet on every page
                        </label>
                        <p class="description">Or place it per page/post with the <code>[pagepet]</code> shortcode.</p>
                    </td>
                </tr>
                <tr>
                    <th scope="row">Script source</th>
                    <td>
                        <label>
                            <input type="radio" name="page_pet_options[source]" value="bundled" <?php checked('bundled', $options['source']); ?> />
                            Bundled with this plugin (offline-friendly)
                        </label><br />
                        <label>
                            <input type="radio" name="page_pet_options[source]" value="cdn" <?php checked('cdn', $options['source']); ?> />
                            CDN URL:
                        </label>
                        <input type="url" class="regular-text" name="page_pet_options[cdn_url]" value="<?php echo esc_attr($options['cdn_url']); ?>" />
                        <p class="description">Pet packs always load from the plugin folder; only the engine script can come from a CDN.</p>
                    </td>
                </tr>
                <tr>
                    <th scope="row"><label for="page-pet-pet">Pet</label></th>
                    <td>
                        <select id="page-pet-pet" name="page_pet_options[pet]">
                            <?php foreach (page_pet_bundled_pets() as $id => $label) : ?>
                                <option value="<?php echo esc_attr($id); ?>" <?php selected($options['pet'], $id); ?>><?php echo esc_html($label); ?></option>
                            <?php endforeach; ?>
                        </select>
                    </td>
                </tr>
                <tr>
                    <th scope="row"><label for="page-pet-personality">Personality</label></th>
                    <td>
                        <select id="page-pet-personality" name="page_pet_options[personality]">
                            <?php foreach (page_pet_personalities() as $id => $label) : ?>
                                <option value="<?php echo esc_attr($id); ?>" <?php selected($options['personality'], $id); ?>><?php echo esc_html($label); ?></option>
                            <?php endforeach; ?>
                        </select>
                    </td>
                </tr>
                <tr>
                    <th scope="row"><label for="page-pet-scale">Scale</label></th>
                    <td>
                        <select id="page-pet-scale" name="page_pet_options[scale]">
                            <?php foreach (array('0.8', '1', '1.25', '1.5') as $scale) : ?>
                                <option value="<?php echo esc_attr($scale); ?>" <?php selected($options['scale'], $scale); ?>><?php echo esc_html($scale); ?>&times;</option>
                            <?php endforeach; ?>
                        </select>
                    </td>
                </tr>
            </table>
            <?php submit_button(); ?>
        </form>
    </div>
    <?php
}

/** The URL the engine script should be loaded from. */
function page_pet_script_url($options) {
    if ('cdn' === $options['source'] && !empty($options['cdn_url'])) {
        return $options['cdn_url'];
    }
    return plugins_url('assets/page-pet.slim.min.js', __FILE__);
}

/** Enqueue the engine (once) and start a pet with the given config. */
function page_pet_enqueue_pet($config) {
    $options = page_pet_options();
    wp_enqueue_script('page-pet', page_pet_script_url($options), array(), PAGE_PET_VERSION, true);
    $init = 'window.PagePet&&PagePet.init(' . wp_json_encode($config) . ');';
    wp_add_inline_script('page-pet', $init, 'after');
}

add_action('wp_enqueue_scripts', function () {
    $options = page_pet_options();
    if (empty($options['enabled'])) {
        return;
    }
    page_pet_enqueue_pet(array(
        'pet'         => $options['pet'],
        'petUrl'      => plugins_url('assets/pets/' . $options['pet'], __FILE__),
        'personality' => $options['personality'],
        'scale'       => (float) $options['scale'],
    ));
});

/**
 * [pagepet pet="default-cat" personality="lively" scale="1.25"]
 *
 * Starts the pet on pages where the site-wide toggle is off. When the
 * site-wide pet is already running, the engine ignores the second
 * init call, so the shortcode is a safe no-op there.
 */
add_shortcode('pagepet', function ($atts) {
    $options = page_pet_options();
    $atts = shortcode_atts(array(
        'pet'         => $options['pet'],
        'personality' => $options['personality'],
        'scale'       => $options['scale'],
    ), is_array($atts) ? $atts : array(), 'pagepet');
    $pets = page_pet_bundled_pets();
    $pet = isset($pets[$atts['pet']]) ? $atts['pet'] : $options['pet'];
    $personalities = page_pet_personalities();
    $personality = isset($personalities[$atts['personality']])
        ? $atts['personality']
        : $options['personality'];
    page_pet_enqueue_pet(array(
        'pet'         => $pet,
        'petUrl'      => plugins_url('assets/pets/' . $pet, __FILE__),
        'personality' => $personality,
        'scale'       => (float) $atts['scale'],
    ));
    return '';
});
