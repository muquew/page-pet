/**
 * Hosted edition — host-side reference loader (docs/DISTRIBUTION.md).
 *
 * The engine itself contains no configuration-fetching code (its
 * privacy floor: no network beyond loading the pet pack the host
 * points it at). The hosted pattern therefore lives here, on the
 * host's side: fetch a small JSON config from a URL the host
 * controls, merge it over inline defaults, and call PagePet.init().
 *
 * Failure contract: ANY problem — offline, timeout (1.5 s), HTTP
 * error, invalid JSON, a non-object payload — falls back silently to
 * the inline defaults and the pet still starts. Rollback is equally
 * simple: edit or remove the remote JSON; the next page load picks
 * it up. Only known init-config keys are taken from the remote file.
 */
(function () {
  var DEFAULTS = { pet: 'default-cat' };
  var ALLOWED_KEYS = [
    'pet',
    'petUrl',
    'pets',
    'position',
    'scale',
    'personality',
    'enabledSkills',
    'skillFrequency',
    'skills',
    'forbiddenZones',
    'persistMemory',
    'persistStats',
    'mobile',
    'respectReducedMotion',
    'sounds',
    'live2dCoreUrl',
  ];
  var TIMEOUT_MS = 1500;

  function fetchConfig(url) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () {
      ctrl.abort();
    }, TIMEOUT_MS);
    return fetch(url, { signal: ctrl.signal, cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
          throw new Error('config is not a JSON object');
        }
        return data;
      })
      .finally(function () {
        clearTimeout(timer);
      });
  }

  function sanitize(remote) {
    var out = {};
    for (var i = 0; i < ALLOWED_KEYS.length; i++) {
      var key = ALLOWED_KEYS[i];
      if (Object.prototype.hasOwnProperty.call(remote, key)) out[key] = remote[key];
    }
    return out;
  }

  /**
   * Load `url` (may be null to skip the remote config entirely),
   * merge it over `defaults`, and start the pet. Resolves with the
   * effective config either way — it never rejects.
   */
  function load(url, defaults) {
    var base = Object.assign({}, DEFAULTS, defaults || {});
    if (!url) {
      window.PagePet.init(base);
      return Promise.resolve(base);
    }
    return fetchConfig(url)
      .then(function (remote) {
        return Object.assign({}, base, sanitize(remote));
      })
      .catch(function (err) {
        console.warn(
          '[page-pet hosted] remote config unavailable, using local defaults:',
          err && err.message ? err.message : err,
        );
        return base;
      })
      .then(function (config) {
        window.PagePet.init(config);
        return config;
      });
  }

  window.PagePetHosted = { load: load, DEFAULTS: DEFAULTS };
})();
