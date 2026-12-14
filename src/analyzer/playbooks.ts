import type { StackDetection } from '../core/types.ts';

export function stepsByStack(metric: 'INP' | 'LCP' | 'CLS' | 'TTFB' | 'FCP' | 'GERAL', stack: StackDetection[]): string[] {
  const names = new Set(stack.map((s) => s.name));
  const steps: string[] = [];

  if (metric === 'INP') {
    if (names.has('WordPress') || names.has('Elementor') || names.has('WooCommerce')) {
      steps.push(
        '[WordPress/Elementor] Desativar animações de entrada JS em massa no Elementor e substituir mega-menus baseados em jQuery por CSS/toggle leve.',
        '[WordPress] Usar WP Rocket / Perfmatters para adiar scripts não críticos (delay JS) apenas fora da primeira interação do usuário, mantendo menu e busca imediatos.',
      );
    }
    if (names.has('VTEX IO') || names.has('VTEX')) {
      steps.push(
        '[VTEX] Quebrar renderização de vitrines e minicart em blocos menores com hydration sob demanda; evitar re-render global do OrderForm em cada clique de quantidade/CEP.',
        '[VTEX] Mover tags pesadas do Google Tag Manager para disparo após window.load ou server-side GTM para liberar a main thread no clique de Comprar.',
      );
    }
    if (names.has('Shopify')) {
      steps.push(
        '[Shopify] Auditar apps injetados via Theme App Extensions que anexam listeners globais em document/body; remover apps redundantes no cart drawer.',
        '[Shopify] Adotar renderização otimista no botão Adicionar ao Carrinho antes de aguardar resposta de /cart/add.js.',
      );
    }
    if (names.has('Next.js') || names.has('React')) {
      steps.push(
        '[Next.js/React] Envolver atualizações pesadas de estado (filtros, busca, carrinho) em startTransition e memoizar listas grandes.',
        '[Next.js/React] Aplicar dynamic import (ssr: false ou lazy) em modais, chat e widgets abaixo da dobra para reduzir o custo de hidratação inicial.',
      );
    }
    if (names.has('Google Tag Manager')) {
      steps.push('[GTM] Auditar triggers de "All Clicks" / "Just Links" e mover listeners de analytics para requestIdleCallback ou Web Worker (Partytown/sGTM).');
    }
    if (!steps.length) {
      steps.push(
        'Dividir tarefas longas (> 50 ms) do handler usando `scheduler.yield()` ou `setTimeout(0)` após atualizar o feedback visual imediato (spinner/estado ativo).',
        'Eliminar leituras síncronas de layout (offsetHeight, getBoundingClientRect) logo após escritas no DOM para zerar `forcedStyleAndLayoutDuration`.',
        'Converter listeners de scroll/touch para `{ passive: true }` e delegar eventos sem varrer grandes árvores do DOM.',
      );
    }
  } else if (metric === 'LCP') {
    if (names.has('WordPress') || names.has('Elementor')) {
      steps.push(
        '[WordPress] Remover `loading="lazy"` da imagem hero/LCP e aplicar `fetchpriority="high"` + preload no `<head>`.',
        '[WordPress/CDN] Gerar Critical CSS por template e servir imagens em AVIF/WebP com `srcset` adequado ao viewport Mobile (412px, DPR 1,75).',
      );
    }
    if (names.has('Next.js')) {
      steps.push('[Next.js] Adicionar propriedade `priority` (ou `preload`) no componente `<Image>` do elemento LCP e garantir que não haja `loading="lazy"`.');
    }
    if (names.has('Cloudflare')) {
      steps.push('[Cloudflare] Habilitar Early Hints (103), Polish/Cloudflare Images (AVIF/WebP) e Cache Everything para HTML anônimo quando aplicável.');
    }
    if (!steps.length) {
      steps.push(
        'Garantir que o recurso LCP esteja no HTML inicial (sem depender de JS para ser descoberto), com `fetchpriority="high"` e sem `loading="lazy"`.',
        'Remover scripts e CSS `renderBlockingStatus === "blocking"` não essenciais da dobra inicial; usar `defer`/`media` condicional.',
        'Garantir `font-display: swap` nas webfonts e `crossorigin` explícito em `<link rel="preload" as="font">`.',
      );
    }
  } else if (metric === 'CLS') {
    steps.push(
      'Definir explicitamente atributos `width` e `height` (ou `aspect-ratio` em CSS) em todas as imagens, vídeos, iframes e banners.',
      'Reservar espaço mínimo (`min-height`) para áreas dinâmicas injetadas após o load (banners LGPD no topo, barras de frete, vitrines assíncronas).',
      'Para modais de consentimento LGPD, renderizar como `position: fixed` sobreposto (overlay) ou no rodapé fixo, nunca empurrando o conteúdo principal.',
      'Usar `size-adjust` + `font-display: swap` (ou fallback métrico) para evitar salto de texto na troca da webfont.',
    );
  } else if (metric === 'TTFB') {
    if (names.has('Cloudflare') || names.has('AWS CloudFront') || names.has('Fastly / Varnish')) {
      steps.push(`[CDN] Revisar política de cache de borda (Cache-Control / s-maxage / stale-while-revalidate) para servir HTML em cache (HIT) para usuários anônimos.`);
    }
    steps.push(
      'Reduzir cadeia de redirecionamentos iniciais (HTTP→HTTPS, non-www→www) para no máximo 1 salto.',
      'Otimizar queries lentas de backend/CMS no SSR e habilitar compressão Brotli + HTTP/2 ou HTTP/3.',
    );
  }
  return steps;
}
