import type { CDPSession, Locator, Page, Route } from 'playwright-core';
import type { ElementInfo, InteractionRecord, ProfileDef, ScenarioStepResult } from '../core/types.ts';
import type { Deadline } from '../core/budget.ts';
import { log, samePage, sleep } from '../core/util.ts';
import { detectBankStacks, getSelectorsForRole, loadSelectorsBank, recordLearnedSelector } from './selectorsBank.ts';

export interface RecorderStep {
  type: 'navigate' | 'setViewport' | 'click' | 'change' | 'keyDown' | 'keyUp';
  url?: string;
  width?: number;
  height?: number;
  deviceScaleFactor?: number;
  isMobile?: boolean;
  hasTouch?: boolean;
  selectors?: string[][];
  value?: string;
  key?: string;
}

/**
 * Executa a matriz completa de interações na página, registrando cada etapa,
 * listeners do elemento via CDP, navegação interceptada (HTTP 204) e gerando
 * passos para o DevTools Recorder.
 */
export async function runScenarios(opts: {
  page: Page;
  cdp: CDPSession;
  profile: ProfileDef;
  auditedUrl: string;
  overrides?: Record<string, string>;
  deadline: Deadline;
  screenshotDir?: string;
  templateSlug: string;
}): Promise<{
  steps: ScenarioStepResult[];
  recorderSteps: RecorderStep[];
  navigationLog: Array<{ at: string; type: string; url: string; action: string }>;
}> {
  const { page, cdp, profile, auditedUrl, overrides = {}, deadline, screenshotDir, templateSlug } = opts;
  const steps: ScenarioStepResult[] = [];
  const navigationLog: Array<{ at: string; type: string; url: string; action: string }> = [];
  const recorderSteps: RecorderStep[] = [
    {
      type: 'setViewport',
      width: profile.viewport.width,
      height: profile.viewport.height,
      deviceScaleFactor: profile.deviceScaleFactor,
      isMobile: profile.isMobile,
      hasTouch: profile.hasTouch,
    },
    { type: 'navigate', url: auditedUrl },
  ];

  // Guarda de Navegação (C7): intercepta navegações de documento disparadas por cliques e retorna 204
  // para que o navegador permaneça na URL auditada, pinte o próximo frame e registre o INP completo.
  let guardActive = false;
  let lastNavAttempt: { target: string } | null = null;
  let currentActionLabel = '';

  const navHandler = async (route: Route) => {
    const req = route.request();
    if (guardActive && req.isNavigationRequest() && req.frame() === page.mainFrame()) {
      const target = req.url();
      if (!samePage(target, auditedUrl)) {
        lastNavAttempt = { target };
        navigationLog.push({ at: new Date().toISOString(), type: 'document_blocked_204', url: target, action: currentActionLabel });
        await route.fulfill({ status: 204, body: '' }).catch(() => {});
        return;
      }
    }
    await route.continue().catch(() => {});
  };
  await page.route('**/*', navHandler);

  // Fecha popups/abas externas imediatamente, registrando o ocorrido
  const popupHandler = async (popup: Page) => {
    const u = popup.url();
    navigationLog.push({ at: new Date().toISOString(), type: 'popup_closed', url: u, action: currentActionLabel });
    await popup.close().catch(() => {});
  };
  page.on('popup', popupHandler);

  async function getSnapshotInteractions(): Promise<InteractionRecord[]> {
    const all: InteractionRecord[] = [];
    for (const frame of page.frames()) {
      try {
        const snap = await frame.evaluate(() => (window as any).__CWV_PROBE__?.snapshot?.() || null);
        if (snap?.interactions?.length) all.push(...snap.interactions);
      } catch {}
    }
    return all;
  }

  async function describeLocator(loc: Locator): Promise<ElementInfo | undefined> {
    try {
      return await loc.evaluate((el) => (window as any).__CWV_PROBE__?.describeElement?.(el));
    } catch { return undefined; }
  }

  async function getListenersCdp(loc: Locator) {
    try {
      const handle = await loc.elementHandle({ timeout: 1500 });
      if (!handle) return undefined;
      const box = await handle.boundingBox();
      if (!box) { await handle.dispose(); return undefined; }
      const node = await cdp.send('DOM.getNodeForLocation', {
        x: Math.round(box.x + box.width / 2),
        y: Math.round(box.y + box.height / 2),
      }).catch(() => null);
      await handle.dispose();
      if (!node?.backendNodeId) return undefined;
      const resolved = await cdp.send('DOM.resolveNode', { backendNodeId: node.backendNodeId }).catch(() => null);
      if (!resolved?.object?.objectId) return undefined;
      const res = await cdp.send('DOMDebugger.getEventListeners', { objectId: resolved.object.objectId, depth: 1 }).catch(() => null);
      if (!res?.listeners) return undefined;
      return res.listeners.slice(0, 12).map((l: any) => ({
        type: l.type,
        scriptId: String(l.scriptId || ''),
        lineNumber: l.lineNumber ?? 0,
        columnNumber: l.columnNumber ?? 0,
        passive: Boolean(l.passive),
        once: Boolean(l.once),
      }));
    } catch { return undefined; }
  }

  async function tapOrClick(loc: Locator) {
    await loc.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' })).catch(() => {});
    await sleep(220);
    if (profile.hasTouch) {
      try { await loc.tap({ timeout: 4000 }); return; } catch {}
    }
    try {
      await loc.click({ timeout: 3500 });
      return;
    } catch {
      const box = await loc.boundingBox().catch(() => null);
      if (!box) throw new Error('Elemento sem boundingBox visível');
      const cx = Math.round(box.x + box.width / 2);
      const cy = Math.round(box.y + box.height / 2);
      if (profile.hasTouch) await page.touchscreen.tap(cx, cy);
      else await page.mouse.click(cx, cy);
    }
  }

  async function runAction(
    scenario: string,
    scenarioLabel: string,
    stepName: string,
    findFn: () => Promise<Locator | null>,
    actFn: (loc: Locator) => Promise<void>,
    options: { guardNav?: boolean; recType?: 'click' | 'change'; recValue?: string } = {},
  ): Promise<ScenarioStepResult> {
    if (deadline.passed()) {
      const r: ScenarioStepResult = { scenario, scenarioLabel, step: stepName, status: 'pulado_orcamento', t0: 0, t1: 0, interactions: [], worstMs: 0 };
      steps.push(r);
      return r;
    }

    currentActionLabel = `${scenario}:${stepName}`;
    lastNavAttempt = null;
    const loc = await findFn().catch(() => null);
    if (!loc) {
      const r: ScenarioStepResult = { scenario, scenarioLabel, step: stepName, status: 'nao_encontrado', t0: 0, t1: 0, interactions: [], worstMs: 0 };
      steps.push(r);
      return r;
    }

    const elemInfo = await describeLocator(loc);
    const listeners = await getListenersCdp(loc);
    const beforeIds = new Set((await getSnapshotInteractions()).map((i) => `${i.frameUrl}#${i.interactionId}`));

    // Captura recorte visual do elemento destacado ANTES da interação (sem afetar o INP)
    let screenshotPath: string | undefined;
    if (screenshotDir && profile.phases.screenshots) {
      try {
        await loc.evaluate((el) => {
          el.scrollIntoView({ block: 'center', inline: 'nearest' });
          (el as any).__cwvPrevOutline = (el as HTMLElement).style.outline;
          (el as any).__cwvPrevOffset = (el as HTMLElement).style.outlineOffset;
          (el as HTMLElement).style.outline = '3px solid #f16333';
          (el as HTMLElement).style.outlineOffset = '2px';
        }).catch(() => {});
        await sleep(120);
        const box = await loc.boundingBox().catch(() => null);
        const file = `${screenshotDir}/${templateSlug}_${profile.id}_${scenario}_${stepName}.jpg`;
        if (box && box.width > 0 && box.height > 0) {
          const clipW = Math.min(profile.viewport.width, profile.isMobile ? 412 : 760);
          const clipH = profile.isMobile ? 260 : 320;
          const cx = box.x + box.width / 2;
          const cy = box.y + box.height / 2;
          const x = Math.max(0, Math.min(profile.viewport.width - clipW, Math.round(cx - clipW / 2)));
          const y = Math.max(0, Math.min(profile.viewport.height - clipH, Math.round(cy - clipH / 2)));
          await page.screenshot({ path: file, type: 'jpeg', quality: 80, animations: 'disabled', timeout: 5000, clip: { x, y, width: clipW, height: clipH } }).catch(() => {});
        } else {
          await page.screenshot({ path: file, type: 'jpeg', quality: 80, animations: 'disabled', timeout: 5000, fullPage: false }).catch(() => {});
        }
        await loc.evaluate((el) => {
          (el as HTMLElement).style.outline = (el as any).__cwvPrevOutline || '';
          (el as HTMLElement).style.outlineOffset = (el as any).__cwvPrevOffset || '';
        }).catch(() => {});
        screenshotPath = file;
      } catch {}
    }

    const t0 = await page.evaluate(() => performance.now()).catch(() => 0);

    guardActive = Boolean(options.guardNav);
    let failed: string | undefined;
    try {
      await actFn(loc);
      await sleep(450);
    } catch (e: any) {
      failed = e?.message?.slice(0, 140) || 'Erro na interação';
    } finally {
      guardActive = false;
    }

    // Se houve navegação SPA (mudou a URL real), registra e força retorno para a URL auditada
    let spaRouteChange = false;
    const currentUrl = page.url();
    if (!samePage(currentUrl, auditedUrl)) {
      spaRouteChange = true;
      navigationLog.push({ at: new Date().toISOString(), type: 'spa_route_change_reverted', url: currentUrl, action: currentActionLabel });
    }

    const t1 = await page.evaluate(() => performance.now()).catch(() => t0 + 450);
    const afterAll = await getSnapshotInteractions();
    const newInteractions = afterAll.filter((i) => !beforeIds.has(`${i.frameUrl}#${i.interactionId}`));
    const worstMs = newInteractions.reduce((m, i) => Math.max(m, i.duration), 0);

    if (elemInfo?.selector) {
      recorderSteps.push({
        type: options.recType || 'click',
        selectors: [[elemInfo.selector], ...(elemInfo.xpath ? [[`xpath/${elemInfo.xpath}`]] : [])],
        ...(options.recValue ? { value: options.recValue } : {}),
      });
    }

    if (spaRouteChange) {
      await page.goto(auditedUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => {});
      await sleep(600);
    }

    const res: ScenarioStepResult = {
      scenario,
      scenarioLabel,
      step: stepName,
      status: failed && !newInteractions.length ? 'falhou' : 'executado',
      detail: failed,
      selector: elemInfo?.selector,
      element: elemInfo,
      t0,
      t1,
      triggeredNavigation: Boolean(lastNavAttempt || spaRouteChange),
      navigationTarget: lastNavAttempt?.target || (spaRouteChange ? currentUrl : undefined),
      spaRouteChange,
      interactions: newInteractions,
      worstMs,
      listeners,
      screenshot: screenshotPath,
    };
    steps.push(res);
    return res;
  }

  async function firstVisible(selectors: string[], searchFrames = false): Promise<Locator | null> {
    const roots: Array<{ locator: (s: string) => Locator }> = [page];
    if (searchFrames) {
      for (const f of page.frames()) {
        if (f !== page.mainFrame()) roots.push(f);
      }
    }
    for (const sel of selectors) {
      if (!sel) continue;
      for (const root of roots) {
        try {
          const l = root.locator(sel).first();
          if (await l.isVisible({ timeout: 450 })) return l;
          if ((await l.count()) > 0) {
            await l.scrollIntoViewIfNeeded({ timeout: 800 }).catch(() => {});
            if (await l.isVisible({ timeout: 500 })) return l;
          }
        } catch {}
      }
    }
    return null;
  }

  async function firstVisibleText(pattern: RegExp, roleHint?: 'button' | 'link'): Promise<Locator | null> {
    try {
      const base = roleHint ? page.getByRole(roleHint, { name: pattern }) : page.locator('button, a, [role="button"]').filter({ hasText: pattern });
      const count = await base.count();
      for (let i = 0; i < Math.min(count, 6); i++) {
        const item = base.nth(i);
        if (await item.isVisible({ timeout: 300 }).catch(() => false)) return item;
      }
    } catch {}
    return null;
  }

  // Carrega o Banco de Seletores filtrado pela stack detectada no DOM
  const bank = loadSelectorsBank();
  const domSignals = await page.evaluate(() => ({
    hasNextData: Boolean((window as any).__NEXT_DATA__ || document.querySelector('script[src*="/_next/"], link[href*="/_next/"], [data-slot]')),
    hasReact: Boolean(document.querySelector('[data-reactroot], [data-reactid]') || Object.keys(window).some((k) => k.startsWith('__REACT'))),
    hasWordPress: Boolean(document.querySelector('link[href*="wp-content"], script[src*="wp-includes"]')),
    hasWooCommerce: Boolean(document.querySelector('link[href*="woocommerce"], body.woocommerce')),
    hasElementor: Boolean(document.querySelector('[class*="elementor-"]')),
    hasVtex: Boolean((window as any).vtex || (window as any).__RUNTIME__),
    hasShopify: Boolean((window as any).Shopify),
    hasVue: Boolean((window as any).__VUE__ || (window as any).__NUXT__),
  })).catch(() => ({}));
  const stackKeys = detectBankStacks(domSignals);
  const primaryStack = stackKeys[0] || 'global';
  const selFor = (role: string) => getSelectorsForRole(bank, stackKeys, role);

  // ── 0. Disponibilidade inicial pós-load ──────────────────────────────────────────────────────────
  await runAction(
    'post_load',
    'Disponibilidade inicial após carregamento',
    'toque_neutro_inicial',
    async () => page.locator('main, h1, body').first(),
    async (loc) => {
      const box = await loc.boundingBox().catch(() => null);
      if (box) {
        const x = Math.min(profile.viewport.width - 10, Math.max(10, Math.round(box.x + 20)));
        const y = Math.min(profile.viewport.height - 10, Math.max(10, Math.round(box.y + 20)));
        if (profile.hasTouch) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
      }
    },
  );

  // ── 1. Modal de Consentimento LGPD ───────────────────────────────────────────────────────────────
  await runAction(
    'lgpd',
    'Modal de Consentimento LGPD',
    'aceitar_cookies',
    async () => {
      if (overrides.consentimento) return firstVisible([overrides.consentimento]);
      return (await firstVisible(selFor('lgpd'))) || (await firstVisibleText(/aceitar todos|aceitar cookies|concordo|permitir todos|accept all|allow all|agree|got it/i, 'button'));
    },
    tapOrClick,
  );

  // ── 2. Menu: abrir, desdobrar item, fechar ───────────────────────────────────────────────────────
  const menuOpen = await runAction(
    'menu',
    'Menu de Navegação',
    'abrir_menu',
    async () => {
      if (overrides.menu) return firstVisible([overrides.menu]);
      return (await firstVisible(selFor('menu_open'))) || (await firstVisibleText(/toggle menu|abrir menu|menu|navegação/i, 'button'));
    },
    tapOrClick,
  );

  if (menuOpen.status === 'executado') {
    if (menuOpen.selector) recordLearnedSelector(bank, primaryStack, 'menu_open', menuOpen.selector, auditedUrl);
    await sleep(350);
    await runAction(
      'menu',
      'Menu de Navegação',
      'desdobrar_subitem',
      async () => firstVisible(selFor('menu_sub')),
      tapOrClick,
    );
    await runAction(
      'menu',
      'Menu de Navegação',
      'fechar_menu',
      async () => (await firstVisible([...selFor('menu_close'), overrides.menu || ''])) || (await firstVisibleText(/^(close|fechar)$/i, 'button')) || (menuOpen.selector ? firstVisible([menuOpen.selector]) : null),
      tapOrClick,
    );
    // Garante que nenhum drawer/modal de menu fique aberto bloqueando os próximos cenários
    await page.keyboard.press('Escape').catch(() => {});
    await sleep(300);
  }

  // ── 3. Botões Flutuantes (Notificação + Chat, inclusive em iframes) ─────────────────────────────
  await runAction(
    'chat',
    'Balão Flutuante (Notificação Chat)',
    'fechar_notificacao_chat',
    async () => firstVisible(selFor('chat_notification_close'), true),
    tapOrClick,
  );
  const chatStep = await runAction(
    'chat',
    'Botão Flutuante (Chat)',
    'abrir_chat',
    async () => firstVisible(selFor('chat'), true),
    tapOrClick,
  );
  if (chatStep.status === 'executado') {
    await page.keyboard.press('Escape').catch(() => {});
    await sleep(250);
  }

  // ── 4. Vídeos: Play e Pause ──────────────────────────────────────────────────────────────────────
  const videoPlay = await runAction(
    'video',
    'Vídeo (Play / Pause)',
    'play_video',
    async () => firstVisible(selFor('video_play')),
    tapOrClick,
  );
  if (videoPlay.status === 'executado') {
    await sleep(600);
    await runAction(
      'video',
      'Vídeo (Play / Pause)',
      'pause_video',
      async () => firstVisible(selFor('video_pause')),
      tapOrClick,
    );
  }

  // ── 5. Caixa de Busca (ativar + digitar + clicar no botão) ───────────────────────────────────────
  const searchInputSelectors = selFor('search_input');

  const searchInput = await runAction(
    'busca',
    'Caixa de Busca',
    'ativar_e_digitar',
    async () => {
      if (overrides.busca) return firstVisible([overrides.busca]);
      const inp = await firstVisible(searchInputSelectors);
      if (inp) return inp;
      const trigger = await firstVisible([
        'button[aria-label*="busca" i]',
        'button[aria-label*="pesquisa" i]',
        'button[aria-label*="search" i]',
        'button:has(svg.lucide-search)',
      ]);
      if (trigger) {
        await tapOrClick(trigger);
        await sleep(350);
      }
      return await firstVisible(searchInputSelectors);
    },
    async (loc) => {
      await tapOrClick(loc);
      await loc.pressSequentially('teste', { delay: 65 });
    },
    { recType: 'change', recValue: 'teste' },
  );

  if (searchInput.status === 'executado') {
    if (searchInput.selector) recordLearnedSelector(bank, primaryStack, 'search_input', searchInput.selector, auditedUrl);
    await runAction(
      'busca',
      'Caixa de Busca',
      'clicar_buscar',
      async () => (await firstVisible(selFor('search_submit'))) || (await firstVisibleText(/^(search|buscar|pesquisar)$/i, 'button')),
      tapOrClick,
      { guardNav: true },
    );
  }

  // ── 6. Accordions: abrir e fechar ────────────────────────────────────────────────────────────────
  const accOpen = await runAction(
    'accordion',
    'Accordions / FAQs',
    'abrir_accordion',
    async () => firstVisible(selFor('accordion_open')),
    tapOrClick,
  );
  if (accOpen.status === 'executado' && accOpen.selector) {
    await runAction(
      'accordion',
      'Accordions / FAQs',
      'fechar_accordion',
      async () => firstVisible([...selFor('accordion_close'), accOpen.selector!]),
      tapOrClick,
    );
  }

  // ── 7. Fluxo E-commerce (Comprar / Carrinho / Qtd / CEP / Frete) ─────────────────────────────────
  const buySel = overrides.comprar;
  const buy = await runAction(
    'ecommerce',
    'E-commerce / Carrinho',
    'comprar_ou_adicionar',
    async () => (buySel ? firstVisible([buySel]) : null) || (await firstVisibleText(/comprar|adicionar ao carrinho|adicionar à sacola|add to cart|buy now/i, 'button')),
    tapOrClick,
    { guardNav: true },
  );

  if (buy.status === 'executado') {
    await runAction(
      'ecommerce',
      'E-commerce / Carrinho',
      'abrir_carrinho',
      async () => firstVisible(['a[href*="cart" i], a[href*="carrinho" i], button[aria-label*="carrinho" i], button[aria-label*="cart" i], [class*="minicart" i] button']),
      tapOrClick,
      { guardNav: true },
    );
    await runAction(
      'ecommerce',
      'E-commerce / Carrinho',
      'alterar_quantidade',
      async () => firstVisible(['button[aria-label*="aumentar" i], button[aria-label*="mais" i], button[class*="plus" i], button[class*="qty-up" i], input[name*="qty" i], input[name*="quantity" i]']),
      tapOrClick,
    );
  }

  const cepStep = await runAction(
    'ecommerce',
    'E-commerce / Carrinho',
    'digitar_cep',
    async () => (overrides.cep ? firstVisible([overrides.cep]) : null) || firstVisible(['input[name*="cep" i], input[id*="cep" i], input[placeholder*="cep" i], input[name*="zip" i], input[name*="postal" i]']),
    async (loc) => {
      await tapOrClick(loc);
      await loc.fill('01310100');
    },
    { recType: 'change', recValue: '01310100' },
  );
  if (cepStep.status === 'executado') {
    await runAction(
      'ecommerce',
      'E-commerce / Carrinho',
      'calcular_frete',
      async () => firstVisibleText(/calcular frete|calcular|simular frete|ok/i, 'button'),
      tapOrClick,
    );
  }

  // ── 8. Links no corpo da página (até 5 links distintos) ─────────────────────────────────────────
  const bodyLinks: string[] = await page.evaluate(() => {
    const scope = document.querySelector('main') || document.body;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const a of Array.from(scope.querySelectorAll('a[href]'))) {
      const href = a.getAttribute('href') || '';
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) continue;
      if (a.closest('header, nav, footer')) continue;
      const r = a.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) continue;
      const abs = (a as HTMLAnchorElement).href;
      if (seen.has(abs)) continue;
      seen.add(abs);
      const sel = (window as any).__CWV_PROBE__?.describeElement?.(a)?.selector;
      if (sel) out.push(sel);
      if (out.length >= 5) break;
    }
    return out;
  }).catch(() => []);

  for (let i = 0; i < 5; i++) {
    const sel = bodyLinks[i];
    await runAction(
      'links_corpo',
      'Links no Corpo da Página (5 links)',
      `link_${i + 1}`,
      async () => (sel ? firstVisible([sel]) : null),
      tapOrClick,
      { guardNav: true },
    );
  }

  // ── 9. Varredura Exploratória (1ª e 2ª dobras — até 30 elementos interativos) ───────────────────
  const alreadyTested = new Set(steps.map((s) => s.selector).filter(Boolean));
  const foldTargets: string[] = await page.evaluate((maxY) => {
    window.scrollTo({ top: 0, behavior: 'instant' as any });
    const seen = new Set<string>();
    const out: string[] = [];
    const candidates = Array.from(document.querySelectorAll('button, [role="button"], a[href], summary, label[for], input:not([type="hidden"]), select, [tabindex="0"]'));
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 12) continue;
      const absTop = r.top + (window.scrollY || 0);
      if (absTop < 0 || absTop > maxY) continue;
      const href = el.getAttribute('href') || '';
      if (href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none') continue;
      const sel = (window as any).__CWV_PROBE__?.describeElement?.(el)?.selector;
      if (!sel || seen.has(sel)) continue;
      seen.add(sel);
      out.push(sel);
      if (out.length >= 35) break;
    }
    return out;
  }, profile.viewport.height * 2).catch(() => []);

  let foldCount = 0;
  for (const sel of foldTargets) {
    if (foldCount >= 30 || deadline.passed()) break;
    if (alreadyTested.has(sel)) continue;
    alreadyTested.add(sel);
    foldCount++;
    const stepRes = await runAction(
      'exploratory_fold',
      'Varredura 1ª e 2ª Dobras (30 elementos)',
      `elemento_${foldCount}`,
      async () => firstVisible([sel]),
      tapOrClick,
      { guardNav: true },
    );
    if (stepRes.status === 'executado') {
      await page.keyboard.press('Escape').catch(() => {});
    }
  }

  // Re-checagem tardia para widgets de chat/notificação carregados via GTM após scroll/interações
  if (chatStep.status === 'nao_encontrado' && !deadline.passed()) {
    await sleep(800);
    await runAction(
      'chat',
      'Balão Flutuante (Notificação Chat - tardio)',
      'fechar_notificacao_chat',
      async () => firstVisible(selFor('chat_notification_close'), true),
      tapOrClick,
    );
    const lateChat = await runAction(
      'chat',
      'Botão Flutuante (Chat - tardio)',
      'abrir_chat',
      async () => firstVisible(selFor('chat'), true),
      tapOrClick,
    );
    if (lateChat.status === 'executado') {
      await page.keyboard.press('Escape').catch(() => {});
    }
  }

  page.off('popup', popupHandler);
  await page.unroute('**/*', navHandler).catch(() => {});
  log.info(`  Cenários concluídos (${steps.filter((s) => s.status === 'executado').length}/${steps.length} executados)`);

  return { steps, recorderSteps, navigationLog };
}
