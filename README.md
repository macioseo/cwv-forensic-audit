# CWV Forensic Audit Suite

Suíte automatizada e determinística para **auditoria forense de Core Web Vitals (LCP, INP, CLS, FCP, TTFB)** sem dependência de LLMs externas, idealizada e mantida por **José SEO Ayres** ([maciota.com.br](https://maciota.com.br) · `maciotaseo@gmail.com`).

## Por que "Suíte de Auditoria Forense"?
Diferente de ferramentas que apenas exibem notas agregadas, esta suíte combina **dados de campo oficiais (CrUX API + CrUX History de 40 semanas)** com **coleta instrumentada em laboratório via Chrome DevTools Protocol (CDP)**, entregando evidências reproduzíveis para **C-Level** e **Time de Desenvolvimento**.

## Principais Recursos
- **Emulação Fiel ao PSI / Lighthouse:**
  - **Mobile:** Motorola Moto G Power (`412×823`, DPR `1.75`, toque real), rede **Slow 4G aplicado** (`562,5 ms` RTT, `1.474,56 kbps` down / `675 kbps` up) e **CPU 4x / 6x calibrada** automaticamente pelo `benchmarkIndex` do host.
  - **Desktop:** Perfil PSI (`1350×940`, CPU 1x) + Desktop intermediário **Intel Core i5-10400** sob Slow 4G.
- **Rigor de Medição (W3C / CrUX / `nucliweb/webperf-snippets`):**
  - `TTFB` descontando `activationStart`.
  - `CLS` por **Session Windows** oficiais (gap ≤ 1s, janela ≤ 5s, ignorando `hadRecentInput`) com rolagem progressiva até o rodapé.
  - `LCP` em 4 subpartes + detecção explícita de restrições **TAO/CORS** (`Timing-Allow-Origin`).
  - `INP` forense (`durationThreshold: 16 ms`) com **Long Animation Frames (LoAF)**, captura de elemento HTML, seletor CSS, posição `(X, Y)`, **altura em px do topo**, listeners via `DOMDebugger.getEventListeners` e classificação preventiva a partir de **`>= 100 ms`**.
- **Roteiro de Interações + Guarda de Navegação:**
  - Testa pós-load, LGPD, menu (abrir/subitem/fechar), chat flutuante (inclusive em iframes), vídeo, busca (digitação + submit), accordions, e-commerce (carrinho/CEP/frete), 5 links no corpo e varredura exploratória de até **30 elementos nas 2 primeiras dobras**.
  - Intercepta navegações (`HTTP 204`) para medir o INP completo sem sair da URL auditada.
- **Entregáveis Gerados:**
  - Relatório **DOCX** em duas camadas (Executiva C-Level + Técnica com storytelling).
  - **Slides C-Level** (PNG transparente 2x para encaixar em templates de apresentação).
  - **Cards Visuais** estilo `corewebvitals.io` e `cruxvis.withgoogle.com` + Dashboard HTML offline.
  - **7 Planilhas CSV** datadas (UTF-8 com BOM, padrão Excel PT-BR) + histórico cumulativo.
  - **Tickets Jira** em Markdown e CSV + **Kit Chrome DevTools** (`.trace.json.gz`, `.recorder.json`, snippets JS e prompts para o Modo IA nativo do DevTools).

## Como Usar
```powershell
npm install
copy .env.example .env   # Adicione sua CRUX_API_KEY
npm run audit            # Modo interativo (basta colar as URLs)
```

## Créditos, Referências e Agradecimentos
Este projeto existe graças ao trabalho aberto e generoso da comunidade de Web Performance:
- [`googlechrome/web-vitals`](https://github.com/googlechrome/web-vitals) (Apache-2.0) — base oficial de medição e atribuição de CWV.
- [`nucliweb/webperf-snippets`](https://github.com/nucliweb/webperf-snippets) (MIT) — inspiração e rigor técnico em snippets de WebPerf, TAO/CORS, fonts, imagens e CLS.
- [`@paulirish/trace_engine`](https://www.npmjs.com/package/@paulirish/trace_engine) (BSD-3-Clause) — motor oficial de análise de traces do Chrome DevTools.
- [`third-party-web`](https://github.com/patrickhulce/third-party-web) (Apache-2.0) — base de identificação de scripts de terceiros.
