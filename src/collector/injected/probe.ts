import fs from 'node:fs';
import path from 'node:path';

let cachedWebVitalsIife: string | null = null;

export function getWebVitalsIife(): string {
  if (cachedWebVitalsIife) return cachedWebVitalsIife;
  const p = path.resolve('node_modules/web-vitals/dist/web-vitals.attribution.iife.js');
  cachedWebVitalsIife = fs.readFileSync(p, 'utf8');
  return cachedWebVitalsIife;
}

/**
 * Script injetado antes de qualquer script da página (`addInitScript`).
 * Baseado em googlechrome/web-vitals (v6 attribution) e nucliweb/webperf-snippets (MIT).
 * Coleta LCP (4 subparts), CLS (Session Windows + sources), INP (durationThreshold: 16 + LoAF),
 * FCP, TTFB (com activationStart), posição exata do elemento e altura em px do topo.
 */
export function buildInitProbeScript(): string {
  const wvCode = getWebVitalsIife();
  return `${wvCode}
;(function() {
  if (window.__CWV_PROBE__) return;

  const state = {
    frameUrl: location.href,
    lcp: null,
    cls: null,
    fcp: null,
    ttfb: null,
    inpLatest: null,
    interactions: [],
    loafs: [],
    layoutShifts: [],
    shiftPhase: 'load',
    spaNavigations: [],
  };

  function getCssSelector(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) {
      try { if (document.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + CSS.escape(el.id); } catch {}
    }
    for (const attr of ['data-testid', 'data-test', 'data-cy', 'data-qa', 'aria-label', 'name']) {
      const val = el.getAttribute(attr);
      if (val && val.length < 60) {
        const sel = el.tagName.toLowerCase() + '[' + attr + '="' + val.replace(/"/g, '\\\\"') + '"]';
        try { if (document.querySelectorAll(sel).length === 1) return sel; } catch {}
      }
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 6) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        part += '#' + CSS.escape(cur.id);
        parts.unshift(part);
        break;
      }
      const cls = Array.from(cur.classList || []).filter(c => c && !/^[a-z0-9_-]{12,}$/i.test(c) && !/\\d{4,}/.test(c)).slice(0, 2);
      if (cls.length) part += '.' + cls.map(c => CSS.escape(c)).join('.');
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(s => s.tagName === cur.tagName);
        if (siblings.length > 1) part += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
      }
      parts.unshift(part);
      cur = parent;
    }
    return parts.join(' > ');
  }

  function getXPath(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id) return '//*[@id="' + el.id.replace(/"/g, '') + '"]';
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      let idx = 1;
      let sib = cur.previousElementSibling;
      while (sib) { if (sib.tagName === cur.tagName) idx++; sib = sib.previousElementSibling; }
      parts.unshift(cur.tagName.toLowerCase() + '[' + idx + ']');
      cur = cur.parentElement;
    }
    return '/' + parts.join('/');
  }

  function getRegion(el) {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const tag = cur.tagName.toLowerCase();
      const role = (cur.getAttribute('role') || '').toLowerCase();
      const style = getComputedStyle(cur);
      if (style.position === 'fixed') return 'floating';
      if (role === 'dialog' || cur.getAttribute('aria-modal') === 'true') return 'modal';
      if (tag === 'header' || role === 'banner') return 'header';
      if (tag === 'nav' || role === 'navigation') return 'nav';
      if (tag === 'main' || role === 'main') return 'main';
      if (tag === 'aside' || role === 'complementary') return 'aside';
      if (tag === 'footer' || role === 'contentinfo') return 'footer';
      cur = cur.parentElement;
    }
    return 'body';
  }

  function describeElement(el) {
    if (!el || el.nodeType !== 1) return { tag: 'unknown', selector: '', xpath: '', detached: true };
    try {
      const rect = el.getBoundingClientRect();
      const scrollY = window.scrollY || window.pageYOffset || 0;
      const docHeight = Math.max(document.documentElement.scrollHeight || 0, document.body ? document.body.scrollHeight : 0, 1);
      const topPx = Math.round(rect.top + scrollY);
      const style = getComputedStyle(el);
      const txt = (el.innerText || el.textContent || el.getAttribute('aria-label') || el.getAttribute('alt') || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id || undefined,
        classes: Array.from(el.classList || []).slice(0, 6).join(' ') || undefined,
        name: el.getAttribute('name') || undefined,
        role: el.getAttribute('role') || undefined,
        ariaLabel: el.getAttribute('aria-label') || undefined,
        text: txt || undefined,
        selector: getCssSelector(el),
        xpath: getXPath(el),
        outerHTML: (el.outerHTML || '').replace(/\\s+/g, ' ').slice(0, 220),
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
        topPx,
        topPct: Math.round((topPx / docHeight) * 1000) / 10,
        scrollY: Math.round(scrollY),
        docHeight: Math.round(docHeight),
        region: getRegion(el),
        position: style.position || 'static',
        frameUrl: location.href,
        detached: !el.isConnected,
      };
    } catch {
      return { tag: el.tagName ? el.tagName.toLowerCase() : 'unknown', selector: '', xpath: '', detached: true };
    }
  }

  // Observador LoAF (Long Animation Frames)
  if ('PerformanceObserver' in window) {
    try {
      const loafObs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          state.loafs.push({
            startTime: Math.round(e.startTime * 10) / 10,
            duration: Math.round(e.duration * 10) / 10,
            blockingDuration: Math.round((e.blockingDuration || 0) * 10) / 10,
            renderStart: Math.round((e.renderStart || 0) * 10) / 10,
            styleAndLayoutStart: Math.round((e.styleAndLayoutStart || 0) * 10) / 10,
            firstUIEventTimestamp: Math.round((e.firstUIEventTimestamp || 0) * 10) / 10,
            scripts: (e.scripts || []).map(s => ({
              invoker: s.invoker || '',
              invokerType: s.invokerType || '',
              sourceURL: s.sourceURL || '',
              sourceFunctionName: s.sourceFunctionName || '',
              sourceCharPosition: s.sourceCharPosition ?? -1,
              duration: Math.round((s.duration || 0) * 10) / 10,
              executionStart: Math.round((s.executionStart || 0) * 10) / 10,
              forcedStyleAndLayoutDuration: Math.round((s.forcedStyleAndLayoutDuration || 0) * 10) / 10,
              pauseDuration: Math.round((s.pauseDuration || 0) * 10) / 10,
            }))
          });
          if (state.loafs.length > 400) state.loafs.shift();
        }
      });
      loafObs.observe({ type: 'long-animation-frame', buffered: true });
    } catch {}

    // Observador individual de Layout Shifts (inclui hadRecentInput para diagnóstico)
    try {
      const lsObs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          state.layoutShifts.push({
            startTime: Math.round(e.startTime * 10) / 10,
            value: Math.round(e.value * 10000) / 10000,
            hadRecentInput: Boolean(e.hadRecentInput),
            phase: state.shiftPhase,
            sources: (e.sources || []).slice(0, 5).map(src => ({
              element: src.node ? describeElement(src.node) : undefined,
              previousRect: src.previousRect ? { x: Math.round(src.previousRect.x), y: Math.round(src.previousRect.y), width: Math.round(src.previousRect.width), height: Math.round(src.previousRect.height) } : null,
              currentRect: src.currentRect ? { x: Math.round(src.currentRect.x), y: Math.round(src.currentRect.y), width: Math.round(src.currentRect.width), height: Math.round(src.currentRect.height) } : null,
              deltaY: src.previousRect && src.currentRect ? Math.round(src.currentRect.y - src.previousRect.y) : 0,
            }))
          });
        }
      });
      lsObs.observe({ type: 'layout-shift', buffered: true });
    } catch {}

    // Observador de TODAS as interações via Event Timing (durationThreshold: 16ms)
    const interactionMap = new Map();
    try {
      const evObs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (!e.interactionId) continue;
          let rec = interactionMap.get(e.interactionId);
          if (!rec) {
            rec = {
              interactionId: e.interactionId,
              frameUrl: location.href,
              startTime: e.startTime,
              duration: e.duration,
              inputDelay: Math.max(0, e.processingStart - e.startTime),
              processingDuration: Math.max(0, e.processingEnd - e.processingStart),
              presentationDelay: Math.max(0, (e.startTime + e.duration) - e.processingEnd),
              eventTypes: [e.name],
              element: e.target ? describeElement(e.target) : undefined,
              rounded8ms: true,
              _maxEnd: e.startTime + e.duration,
              _minProcStart: e.processingStart,
              _maxProcEnd: e.processingEnd,
            };
            interactionMap.set(e.interactionId, rec);
            state.interactions.push(rec);
          } else {
            if (!rec.eventTypes.includes(e.name)) rec.eventTypes.push(e.name);
            rec.startTime = Math.min(rec.startTime, e.startTime);
            rec._minProcStart = Math.min(rec._minProcStart, e.processingStart);
            rec._maxProcEnd = Math.max(rec._maxProcEnd, e.processingEnd);
            rec._maxEnd = Math.max(rec._maxEnd, e.startTime + e.duration);
            rec.duration = Math.round((rec._maxEnd - rec.startTime) * 10) / 10;
            rec.inputDelay = Math.round(Math.max(0, rec._minProcStart - rec.startTime) * 10) / 10;
            rec.processingDuration = Math.round(Math.max(0, rec._maxProcEnd - rec._minProcStart) * 10) / 10;
            rec.presentationDelay = Math.round(Math.max(0, rec._maxEnd - rec._maxProcEnd) * 10) / 10;
            if (!rec.element && e.target) rec.element = describeElement(e.target);
          }
        }
      });
      evObs.observe({ type: 'event', buffered: true, durationThreshold: 16 });
    } catch {}
  }

  // Rastreamento SPA (pushState / replaceState)
  const origPush = history.pushState;
  const origReplace = history.replaceState;
  history.pushState = function(...args) {
    const r = origPush.apply(this, args);
    state.spaNavigations.push({ type: 'pushState', url: location.href, at: performance.now() });
    return r;
  };
  history.replaceState = function(...args) {
    const r = origReplace.apply(this, args);
    state.spaNavigations.push({ type: 'replaceState', url: location.href, at: performance.now() });
    return r;
  };

  // Hooks web-vitals v6 attribution
  if (typeof webVitals !== 'undefined') {
    webVitals.onTTFB((m) => {
      state.ttfb = { value: Math.round(m.value), rating: m.rating, attribution: { waitingDuration: m.attribution?.waitingDuration, dnsDuration: m.attribution?.dnsDuration, connectionDuration: m.attribution?.connectionDuration, requestDuration: m.attribution?.requestDuration } };
    }, { reportAllChanges: true });

    webVitals.onFCP((m) => {
      state.fcp = { value: Math.round(m.value), rating: m.rating };
    }, { reportAllChanges: true });

    webVitals.onLCP((m) => {
      const el = m.attribution?.lcpEntry?.element || null;
      state.lcp = {
        value: Math.round(m.value),
        rating: m.rating,
        url: m.attribution?.url || '',
        target: m.attribution?.target || '',
        element: el ? describeElement(el) : undefined,
        subparts: {
          ttfb: Math.round(m.attribution?.timeToFirstByte || 0),
          loadDelay: Math.round(m.attribution?.resourceLoadDelay || 0),
          loadDuration: Math.round(m.attribution?.resourceLoadDuration || 0),
          renderDelay: Math.round(m.attribution?.elementRenderDelay || 0),
        }
      };
    }, { reportAllChanges: true });

    webVitals.onCLS((m) => {
      state.cls = {
        value: Math.round(m.value * 10000) / 10000,
        rating: m.rating,
        largestShiftTarget: m.attribution?.largestShiftTarget || '',
        largestShiftValue: m.attribution?.largestShiftValue || 0,
        loadState: m.attribution?.loadState || '',
      };
    }, { reportAllChanges: true });

    webVitals.onINP((m) => {
      state.inpLatest = {
        value: Math.round(m.value),
        rating: m.rating,
        target: m.attribution?.interactionTarget || '',
        type: m.attribution?.interactionType || '',
        inputDelay: Math.round(m.attribution?.inputDelay || 0),
        processingDuration: Math.round(m.attribution?.processingDuration || 0),
        presentationDelay: Math.round(m.attribution?.presentationDelay || 0),
        loadState: m.attribution?.loadState || '',
        totalScriptDuration: m.attribution?.totalScriptDuration,
        totalStyleAndLayoutDuration: m.attribution?.totalStyleAndLayoutDuration,
      };
    }, { reportAllChanges: true, durationThreshold: 16, includeProcessedEventEntries: true });
  }

  window.__CWV_PROBE__ = {
    state,
    describeElement,
    setShiftPhase(p) { state.shiftPhase = p; },
    snapshot() {
      return {
        frameUrl: location.href,
        lcp: state.lcp,
        cls: state.cls,
        fcp: state.fcp,
        ttfb: state.ttfb,
        inpLatest: state.inpLatest,
        interactions: state.interactions.map(it => {
          const end = it.startTime + it.duration;
          const loafs = state.loafs.filter(l => l.startTime <= end && (l.startTime + l.duration) >= it.startTime);
          return {
            interactionId: it.interactionId,
            frameUrl: it.frameUrl,
            startTime: Math.round(it.startTime * 10) / 10,
            duration: Math.round(it.duration * 10) / 10,
            inputDelay: Math.round(it.inputDelay * 10) / 10,
            processingDuration: Math.round(it.processingDuration * 10) / 10,
            presentationDelay: Math.round(it.presentationDelay * 10) / 10,
            eventTypes: it.eventTypes,
            element: it.element,
            loafs,
            rounded8ms: true,
          };
        }),
        loafs: state.loafs,
        layoutShifts: state.layoutShifts,
        spaNavigations: state.spaNavigations,
      };
    }
  };
})();`;
}

/**
 * Auditorias de recursos, fontes, imagens e resource hints adaptadas de nucliweb/webperf-snippets (MIT).
 * Inclui detecção explícita de TAO/CORS e TTFB com activationStart.
 */
export const WEBPERF_AUDIT_FN = `(() => {
  const nav = performance.getEntriesByType('navigation')[0];
  const actStart = nav ? (nav.activationStart || 0) : 0;
  const ttfbStrict = nav ? Math.max(0, Math.round(nav.responseStart - actStart)) : null;

  const resources = performance.getEntriesByType('resource');
  const origin = location.origin;

  const renderBlocking = resources
    .filter(r => r.renderBlockingStatus === 'blocking')
    .map(r => {
      const crossOrigin = !r.name.startsWith(origin);
      const taoRestricted = crossOrigin && r.requestStart === 0 && r.transferSize === 0;
      return {
        url: r.name,
        initiatorType: r.initiatorType,
        durationMs: Math.round(r.duration),
        transferSizeKb: taoRestricted ? null : Math.round((r.transferSize || 0) / 1024 * 10) / 10,
        taoRestricted,
      };
    });

  // Resource Hints (nucliweb/webperf-snippets)
  const preloads = Array.from(document.querySelectorAll('link[rel="preload"]')).map(link => {
    const href = link.href;
    const asAttr = link.getAttribute('as') || '';
    const crossorigin = link.hasAttribute('crossorigin');
    const used = resources.some(r => r.name === href);
    const matchingScript = document.querySelector('script[src="' + link.getAttribute('href') + '"], script[src="' + href + '"]');
    const isAsyncOrDefer = matchingScript ? (matchingScript.hasAttribute('async') || matchingScript.hasAttribute('defer')) : false;
    return {
      href,
      as: asAttr,
      crossorigin,
      used,
      missingCrossoriginOnFont: asAttr === 'font' && !crossorigin,
      preloadOnAsyncDefer: asAttr === 'script' && isAsyncOrDefer,
    };
  });

  // Webfonts (document.fonts)
  const fonts = [];
  if (document.fonts) {
    document.fonts.forEach(f => {
      fonts.push({ family: f.family, weight: f.weight, style: f.style, status: f.status });
    });
  }

  // Imagens (lazy + fetchpriority=high, oversized considerando DPR, sem width/height)
  const dpr = window.devicePixelRatio || 1;
  const images = Array.from(document.querySelectorAll('img')).slice(0, 80).map(img => {
    const rect = img.getBoundingClientRect();
    const loading = img.getAttribute('loading') || '';
    const fetchpriority = img.getAttribute('fetchpriority') || '';
    const hasDims = img.hasAttribute('width') && img.hasAttribute('height');
    const aboveFold = rect.top < window.innerHeight && rect.width > 0 && rect.height > 0;
    const oversized = img.naturalWidth > 0 && rect.width > 0 && img.naturalWidth > (rect.width * dpr * 1.5);
    return {
      src: (img.currentSrc || img.src || '').slice(0, 180),
      loading,
      fetchpriority,
      hasDims,
      aboveFold,
      conflictLazyHigh: loading === 'lazy' && fetchpriority === 'high',
      aboveFoldLazy: aboveFold && loading === 'lazy',
      oversized,
      rendered: Math.round(rect.width) + 'x' + Math.round(rect.height),
      natural: img.naturalWidth + 'x' + img.naturalHeight,
    };
  });

  // TAO summary
  const crossOriginResources = resources.filter(r => !r.name.startsWith(origin));
  const taoRestrictedCount = crossOriginResources.filter(r => r.requestStart === 0 && r.transferSize === 0).length;

  // Sinais de Stack no cliente
  const metaGenerator = document.querySelector('meta[name="generator"]')?.getAttribute('content') || '';
  const clientSignals = {
    metaGenerator,
    hasNextData: Boolean(window.__NEXT_DATA__ || document.querySelector('script[src*="/_next/"], link[href*="/_next/"]')),
    hasNuxt: Boolean(window.__NUXT__ || window.$nuxt),
    hasShopify: Boolean(window.Shopify),
    hasVtex: Boolean(window.vtex || window.__RUNTIME__ || document.querySelector('meta[name*="vtex"]')),
    hasWordPress: Boolean(document.querySelector('link[href*="wp-content"], script[src*="wp-includes"]')),
    hasWooCommerce: Boolean(document.querySelector('link[href*="woocommerce"], script[src*="woocommerce"], body.woocommerce')),
    hasElementor: Boolean(document.querySelector('[class*="elementor-"], link[href*="elementor"]')),
    hasMagento: Boolean(window.require?.s?.contexts?._?.config?.baseUrl?.includes('mage') || document.querySelector('script[type="text/x-magento-init"]')),
    hasGtm: Boolean(window.google_tag_manager || document.querySelector('script[src*="googletagmanager.com"]')),
    hasOneTrust: Boolean(window.OneTrust || document.querySelector('#onetrust-banner-sdk')),
    hasCookiebot: Boolean(window.Cookiebot || document.querySelector('#CybotCookiebotDialog')),
    hasAdopt: Boolean(window.adopt || document.querySelector('[src*="goadopt.io"]')),
    hasReact: Boolean(document.querySelector('[data-reactroot], [data-reactid]') || Object.keys(window).some(k => k.startsWith('__REACT'))),
    hasVue: Boolean(window.__VUE__ || document.querySelector('[data-v-app]')),
    hasJquery: Boolean(window.jQuery || window.$?.fn?.jquery),
  };

  return {
    ttfbStrict,
    navType: nav ? nav.type : 'navigate',
    totalResources: resources.length,
    crossOriginCount: crossOriginResources.length,
    taoRestrictedCount,
    renderBlocking,
    preloads,
    fontsLoaded: fonts.filter(f => f.status === 'loaded').length,
    fontsUnloaded: fonts.filter(f => f.status === 'unloaded').length,
    fonts: fonts.slice(0, 30),
    imagesIssues: {
      conflictLazyHigh: images.filter(i => i.conflictLazyHigh),
      aboveFoldLazy: images.filter(i => i.aboveFoldLazy),
      missingDims: images.filter(i => !i.hasDims && i.aboveFold).slice(0, 15),
      oversized: images.filter(i => i.oversized).slice(0, 15),
    },
    clientSignals,
  };
})()`;
