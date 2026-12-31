import { loadingIndicatorMarkup } from '../src/ui/loading-indicator.js';

export function practiceStart() {
  return {
    name: 'praticos-start',
    transformIndexHtml(html) {
      if (process.env.NB_VARIANT !== 'praticos') return html;
      const loading = loadingIndicatorMarkup('Carregando o PRÁTICOS…', { showAnchor: true });
      // Native preparation already applies the title before Vite runs.
      return html.replace(/<p>Carregando o (?:Energético|PRÁTICOS)…<\/p>/, `
        <div class="chat-progress" id="practice-start">
          <style>
            #practice-start{position:fixed;inset:0;display:grid;place-items:center;background:#abb4b6;font:700 16px system-ui;color:#07566b}
            #practice-start .app-loading{display:grid;justify-items:center;gap:14px;width:min(82vw,390px);padding:20px;box-sizing:border-box;background:white;border-radius:22px}
            #practice-start .app-loading__anchor{font-size:48px}
            #practice-start .app-loading__percentage{display:inline-block;border:1px solid;padding:4px 12px;border-radius:10px;background:#e7f3f6}
          </style>
          ${loading}
        </div>`);
    },
  };
}
