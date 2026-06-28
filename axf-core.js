/**
 * AetherX Pro — AX Framework (AXF)
 * Module  : core/axf-core.js
 * Version : 1.0.0
 * Runtime : Vanilla ES2022 — no transpilation required
 *
 * This is the AXF bootstrap contract.
 * It establishes the global AXF namespace, which all other AXJS modules
 * attach to. No module may create its own global or use window.* directly
 * outside of AXF internals.
 *
 * Public API:
 *   AXF.version          {string}  Semver version string
 *   AXF.ready(callback)  {void}    DOM-ready queue (deferred or immediate)
 *   AXF.register(name, module) {AXFModule} Module registration
 *   AXF.get(name)        {AXFModule|null} Retrieve registered module
 *   AXF.theme            {AXFThemeManager} Light/dark theme control
 *   AXF.rtl              {AXFRTLManager}   RTL/LTR direction control
 *   AXF.on(event, cb)    {void}    Subscribe to framework event
 *   AXF.off(event, cb)   {void}    Unsubscribe from framework event
 *   AXF.emit(event, data){void}    Emit framework event (internal use)
 *   AXF.config           {Object}  Runtime configuration
 *
 * Usage (Blogger template):
 *   <script src='axf-core.js'></script>
 *   <script>
 *     AXF.ready(() => {
 *       AXF.theme.init();
 *       AXF.rtl.detect();
 *     });
 *   </script>
 */

/* ─────────────────────────────────────────────────────────────────
 * IIFE — Prevents global scope pollution.
 * Exposes only the AXF namespace.
 * ───────────────────────────────────────────────────────────────── */
(function (global) {

  'use strict';

  /* ── Prevent double-initialization ─────────────────────────────── */
  if (global.AXF) {
    console.warn('[AXF] Already initialized. Skipping duplicate load.');
    return;
  }

  /* ═══════════════════════════════════════════════════════════════
   * CONSTANTS
   * ═══════════════════════════════════════════════════════════════ */
  const VERSION  = '1.0.0';
  const NS       = 'ax';                    // CSS attribute namespace
  const ATTR_THEME = `data-${NS}-theme`;    // [data-ax-theme]
  const ATTR_DIR   = `data-${NS}-dir`;      // [data-ax-dir]
  const ATTR_INIT  = `data-${NS}-init`;     // [data-ax-init] — marks boot

  const THEME_LIGHT = 'light';
  const THEME_DARK  = 'dark';
  const THEME_AUTO  = 'auto';

  const STORE_THEME_KEY = 'ax.theme';
  const STORE_DIR_KEY   = 'ax.dir';

  /* ═══════════════════════════════════════════════════════════════
   * PRIVATE STATE
   * ═══════════════════════════════════════════════════════════════ */
  const _modules    = new Map();    // Registered AXF modules
  const _readyQueue = [];           // DOM-ready callbacks
  const _events     = new Map();    // Event bus listeners
  let   _isReady    = false;        // DOM ready state
  let   _config     = {
    debug:          false,
    transitionDur:  150,            // ms — matches --ax-duration-normal
    prefersMotion:  !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  };

  /* ═══════════════════════════════════════════════════════════════
   * PRIVATE UTILITIES
   * ═══════════════════════════════════════════════════════════════ */

  /**
   * Internal logger — only outputs when debug is enabled.
   * @param {string} level  'log' | 'warn' | 'error'
   * @param {...any} args
   */
  function _log(level, ...args) {
    if (!_config.debug && level === 'log') return;
    console[level]('[AXF]', ...args);
  }

  /**
   * Safe localStorage wrapper — SSR and privacy-mode safe.
   */
  const _store = {
    get(key) {
      try { return localStorage.getItem(key); }
      catch { return null; }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); }
      catch { /* Storage unavailable */ }
    },
    remove(key) {
      try { localStorage.removeItem(key); }
      catch { /* Storage unavailable */ }
    },
  };

  /**
   * Dispatch a native DOM CustomEvent on document.
   * Allows external code to observe AXF framework events.
   */
  function _dispatchDOMEvent(name, detail = {}) {
    document.dispatchEvent(new CustomEvent(`axf:${name}`, {
      bubbles: true,
      cancelable: false,
      detail,
    }));
  }

  /* ═══════════════════════════════════════════════════════════════
   * EVENT BUS
   * Internal pub/sub — decouples modules from each other.
   * ═══════════════════════════════════════════════════════════════ */

  const _eventBus = {
    /**
     * Subscribe to a framework event.
     * @param {string} event
     * @param {Function} callback
     */
    on(event, callback) {
      if (typeof callback !== 'function') {
        throw new TypeError(`[AXF] AXF.on: callback must be a function, got ${typeof callback}`);
      }
      if (!_events.has(event)) {
        _events.set(event, new Set());
      }
      _events.get(event).add(callback);
    },

    /**
     * Unsubscribe from a framework event.
     * @param {string} event
     * @param {Function} callback
     */
    off(event, callback) {
      _events.get(event)?.delete(callback);
    },

    /**
     * Emit a framework event to all subscribers.
     * @param {string} event
     * @param {*} data
     */
    emit(event, data) {
      _log('log', `emit: ${event}`, data);
      _events.get(event)?.forEach(cb => {
        try { cb(data); }
        catch (err) { _log('error', `Event handler error [${event}]:`, err); }
      });
      _dispatchDOMEvent(event, typeof data === 'object' ? data : { value: data });
    },
  };

  /* ═══════════════════════════════════════════════════════════════
   * DOM READY QUEUE
   * Defers callbacks until DOMContentLoaded.
   * ═══════════════════════════════════════════════════════════════ */

  function _runReadyQueue() {
    _isReady = true;
    _readyQueue.forEach(cb => {
      try { cb(); }
      catch (err) { _log('error', 'Ready callback error:', err); }
    });
    _readyQueue.length = 0;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _runReadyQueue, { once: true });
  } else {
    /* DOM already parsed — run synchronously on next tick */
    Promise.resolve().then(_runReadyQueue);
  }

  /* ═══════════════════════════════════════════════════════════════
   * MODULE REGISTRY
   * A module is any object with a { name, version, init() } shape.
   * ═══════════════════════════════════════════════════════════════ */

  const _registry = {
    /**
     * Register an AXF module.
     * @param {string} name — Must match AXF naming convention (e.g. "AXJS", "AX SEO")
     * @param {Object} module — { name, version, init, destroy? }
     * @returns {Object} The registered module
     */
    register(name, module) {
      if (typeof name !== 'string' || !name.trim()) {
        throw new TypeError('[AXF] register: module name must be a non-empty string');
      }
      if (typeof module !== 'object' || module === null) {
        throw new TypeError('[AXF] register: module must be an object');
      }
      if (typeof module.init !== 'function') {
        throw new TypeError(`[AXF] register: module "${name}" must implement init()`);
      }
      if (_modules.has(name)) {
        _log('warn', `Module "${name}" is already registered. Overwriting.`);
      }

      const registered = Object.freeze({
        name,
        version: module.version ?? '0.0.0',
        init:    module.init.bind(module),
        destroy: module.destroy?.bind(module) ?? null,
        _module: module,
      });

      _modules.set(name, registered);
      _log('log', `Module registered: ${name}@${registered.version}`);
      _eventBus.emit('module:registered', { name, version: registered.version });

      return registered;
    },

    /**
     * Retrieve a registered module by name.
     * @param {string} name
     * @returns {Object|null}
     */
    get(name) {
      return _modules.get(name) ?? null;
    },

    /**
     * List all registered modules.
     * @returns {string[]} Array of module names
     */
    list() {
      return [..._modules.keys()];
    },
  };

  /* ═══════════════════════════════════════════════════════════════
   * THEME MANAGER (AXFThemeManager)
   * Controls light/dark/auto theme switching.
   * Persists to localStorage. Emits 'theme:change' events.
   * ═══════════════════════════════════════════════════════════════ */

  const _themeManager = (() => {
    let _currentTheme = THEME_AUTO;
    let _mediaQuery   = null;

    /**
     * Apply theme to document root.
     * @param {string} theme 'light' | 'dark'
     */
    function _applyTheme(theme) {
      const root = document.documentElement;
      root.setAttribute(ATTR_THEME, theme);
      root.style.colorScheme = theme;
      _log('log', `Theme applied: ${theme}`);
    }

    /**
     * Resolve effective theme from preference + system preference.
     * @returns {string} 'light' | 'dark'
     */
    function _resolveTheme() {
      if (_currentTheme === THEME_AUTO) {
        return _mediaQuery?.matches ? THEME_DARK : THEME_LIGHT;
      }
      return _currentTheme;
    }

    /**
     * Handle OS-level color scheme change.
     * Only fires when preference is THEME_AUTO.
     */
    function _onSystemChange() {
      if (_currentTheme === THEME_AUTO) {
        const resolved = _resolveTheme();
        _applyTheme(resolved);
        _eventBus.emit('theme:change', { theme: resolved, source: 'system' });
      }
    }

    return {
      /**
       * Initialize the theme manager.
       * Reads stored preference, falls back to system, applies immediately.
       * @param {Object} options
       * @param {string} [options.default='auto']   Initial preference
       * @param {boolean} [options.persist=true]    Persist to localStorage
       * @param {string} [options.storageKey]       Override storage key
       */
      init({
        default: defaultTheme = THEME_AUTO,
        persist = true,
        storageKey = STORE_THEME_KEY,
      } = {}) {
        /* Read stored preference — user's last explicit choice takes priority */
        const stored = persist ? _store.get(storageKey) : null;
        _currentTheme = (stored === THEME_LIGHT || stored === THEME_DARK || stored === THEME_AUTO)
          ? stored
          : defaultTheme;

        /* Watch system preference */
        _mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        _mediaQuery.addEventListener('change', _onSystemChange);

        /* Apply immediately (before first paint if script is in <head>) */
        _applyTheme(_resolveTheme());

        _log('log', `ThemeManager initialized: preference="${_currentTheme}"`);
        _eventBus.emit('theme:init', { theme: _resolveTheme(), preference: _currentTheme });
      },

      /**
       * Set the theme preference.
       * @param {string} theme 'light' | 'dark' | 'auto'
       * @param {boolean} [persist=true]
       */
      set(theme, persist = true) {
        if (![THEME_LIGHT, THEME_DARK, THEME_AUTO].includes(theme)) {
          throw new RangeError(`[AXF] theme.set: invalid theme "${theme}". Use "light", "dark", or "auto".`);
        }
        _currentTheme = theme;
        if (persist) _store.set(STORE_THEME_KEY, theme);

        const resolved = _resolveTheme();
        _applyTheme(resolved);
        _eventBus.emit('theme:change', { theme: resolved, preference: theme, source: 'user' });
      },

      /**
       * Toggle between light and dark, ignoring auto.
       * @param {boolean} [persist=true]
       */
      toggle(persist = true) {
        const resolved = _resolveTheme();
        this.set(resolved === THEME_DARK ? THEME_LIGHT : THEME_DARK, persist);
      },

      /**
       * Get current resolved theme ('light' or 'dark').
       * @returns {string}
       */
      get() {
        return _resolveTheme();
      },

      /**
       * Get current preference ('light', 'dark', or 'auto').
       * @returns {string}
       */
      getPreference() {
        return _currentTheme;
      },

      /**
       * Returns true if the current resolved theme is dark.
       * @returns {boolean}
       */
      isDark() {
        return _resolveTheme() === THEME_DARK;
      },

      /**
       * Subscribe to theme changes.
       * Alias for AXF.on('theme:change', callback).
       * @param {Function} callback
       */
      watch(callback) {
        _eventBus.on('theme:change', callback);
      },

      /**
       * Unsubscribe from theme changes.
       * @param {Function} callback
       */
      unwatch(callback) {
        _eventBus.off('theme:change', callback);
      },

      /**
       * Clean up event listeners.
       */
      destroy() {
        _mediaQuery?.removeEventListener('change', _onSystemChange);
        _mediaQuery = null;
      },
    };
  })();

  /* ═══════════════════════════════════════════════════════════════
   * RTL MANAGER (AXFRTLManager)
   * Detects and applies text directionality.
   * Sets dir="" on <html>, emits 'dir:change' events.
   * ═══════════════════════════════════════════════════════════════ */

  /**
   * RTL language ISO codes.
   * Source: Unicode CLDR + ISO 639.
   */
  const RTL_LANGUAGES = new Set([
    'ar', 'arc', 'dv', 'fa', 'ha', 'he', 'khw', 'ks',
    'ku', 'ps', 'sd', 'sr', 'syr', 'ug', 'ur', 'uz',
    'yi', 'ku-arab',
  ]);

  const _rtlManager = (() => {
    let _currentDir = 'ltr';

    /**
     * Apply direction to document root.
     * @param {'ltr'|'rtl'} dir
     */
    function _applyDir(dir) {
      const root = document.documentElement;
      root.setAttribute('dir', dir);
      root.setAttribute(ATTR_DIR, dir);
      _currentDir = dir;
      _log('log', `Direction applied: ${dir}`);
    }

    return {
      /**
       * Detect direction from <html lang> attribute or navigator.language.
       * Falls back to stored preference.
       * @param {Object} options
       * @param {string} [options.lang]  Override language code
       * @param {boolean} [options.persist=true]
       */
      detect({ lang, persist = true } = {}) {
        /* Priority: explicit lang → html[lang] → navigator → stored */
        const source = lang
          ?? document.documentElement.lang
          ?? navigator.language
          ?? _store.get(STORE_DIR_KEY)
          ?? 'en';

        /* Extract base language code (e.g. 'ar-SA' → 'ar') */
        const baseCode = source.toLowerCase().split(/[-_]/)[0];
        const dir = RTL_LANGUAGES.has(baseCode) ? 'rtl' : 'ltr';

        _applyDir(dir);
        if (persist) _store.set(STORE_DIR_KEY, dir);
        _eventBus.emit('dir:change', { dir, lang: source });
      },

      /**
       * Explicitly set direction.
       * @param {'ltr'|'rtl'} dir
       * @param {boolean} [persist=true]
       */
      set(dir, persist = true) {
        if (dir !== 'ltr' && dir !== 'rtl') {
          throw new RangeError(`[AXF] rtl.set: invalid direction "${dir}". Use "ltr" or "rtl".`);
        }
        _applyDir(dir);
        if (persist) _store.set(STORE_DIR_KEY, dir);
        _eventBus.emit('dir:change', { dir, source: 'user' });
      },

      /**
       * Get the current direction.
       * @returns {'ltr'|'rtl'}
       */
      get() { return _currentDir; },

      /**
       * Returns true if current direction is RTL.
       * @returns {boolean}
       */
      isRTL() { return _currentDir === 'rtl'; },

      /**
       * Subscribe to direction changes.
       * @param {Function} callback
       */
      watch(callback) {
        _eventBus.on('dir:change', callback);
      },
    };
  })();

  /* ═══════════════════════════════════════════════════════════════
   * CONFIGURATION MANAGER
   * ═══════════════════════════════════════════════════════════════ */

  const _configManager = {
    /**
     * Set one or more configuration values.
     * @param {Object} overrides
     */
    set(overrides) {
      if (typeof overrides !== 'object' || overrides === null) {
        throw new TypeError('[AXF] config.set: argument must be a plain object');
      }
      Object.assign(_config, overrides);
      _eventBus.emit('config:change', { ..._config });
    },

    /**
     * Get a configuration value by key.
     * @param {string} key
     * @returns {*}
     */
    get(key) {
      return key ? _config[key] : { ..._config };
    },
  };

  /* ═══════════════════════════════════════════════════════════════
   * AXF NAMESPACE — Public API
   * Frozen to prevent external mutation of core properties.
   * Modules attach to AXF._modules, not to AXF directly.
   * ═══════════════════════════════════════════════════════════════ */

  const AXF = Object.freeze({
    /** @type {string} Semver version */
    version: VERSION,

    /** @type {string} CSS namespace prefix */
    namespace: NS,

    /**
     * Queue a callback to run when the DOM is ready.
     * If DOM is already ready, runs on next microtask.
     * @param {Function} callback
     */
    ready(callback) {
      if (typeof callback !== 'function') {
        throw new TypeError('[AXF] ready: callback must be a function');
      }
      if (_isReady) {
        Promise.resolve().then(callback);
      } else {
        _readyQueue.push(callback);
      }
    },

    /**
     * Register a named module with the AXF module system.
     * @param {string} name
     * @param {Object} module
     * @returns {Object} Registered module descriptor
     */
    register: _registry.register.bind(_registry),

    /**
     * Retrieve a registered module by name.
     * @param {string} name
     * @returns {Object|null}
     */
    get: _registry.get.bind(_registry),

    /**
     * List all registered module names.
     * @returns {string[]}
     */
    modules: _registry.list.bind(_registry),

    /** @type {AXFThemeManager} */
    theme: _themeManager,

    /** @type {AXFRTLManager} */
    rtl: _rtlManager,

    /** @type {AXFConfigManager} */
    config: _configManager,

    /**
     * Subscribe to a framework event.
     * @param {string} event
     * @param {Function} callback
     */
    on:   _eventBus.on.bind(_eventBus),

    /**
     * Unsubscribe from a framework event.
     * @param {string} event
     * @param {Function} callback
     */
    off:  _eventBus.off.bind(_eventBus),

    /**
     * Emit a framework event.
     * Internal use only — modules emit via AXF.emit().
     * @param {string} event
     * @param {*} data
     */
    emit: _eventBus.emit.bind(_eventBus),
  });

  /* ─────────────────────────────────────────────────────────────
   * BOOTSTRAP
   * Run critical pre-paint tasks synchronously.
   * Theme must be applied before first paint to prevent FOUC.
   * ───────────────────────────────────────────────────────────── */
  (function _bootstrap() {
    /* 1. Prevent FOUC — apply stored theme immediately */
    const storedTheme = _store.get(STORE_THEME_KEY);
    if (storedTheme === THEME_DARK || storedTheme === THEME_LIGHT) {
      document.documentElement.setAttribute(ATTR_THEME, storedTheme);
      document.documentElement.style.colorScheme = storedTheme;
    }

    /* 2. Apply stored or detected direction */
    const storedDir = _store.get(STORE_DIR_KEY);
    if (storedDir === 'rtl' || storedDir === 'ltr') {
      document.documentElement.setAttribute('dir', storedDir);
    }

    /* 3. Mark AXF as initialized */
    document.documentElement.setAttribute(ATTR_INIT, VERSION);

    /* 4. Expose AXF globally */
    global.AXF = AXF;

    _log('log', `AXF v${VERSION} initialized.`);
    _eventBus.emit('axf:ready', { version: VERSION });
  })();

}(typeof globalThis !== 'undefined' ? globalThis : window));
