// Génère les visuels du Chrome Web Store (captures 1280×800 EN/FR + tuiles promo)
// à partir des captures brutes de img/. Usage : node store-assets/generate.mjs
// Pour refaire une capture, remplacer le fichier dans img/ (même nom, 1280×800) et relancer.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'store-assets', 'out');
const tmp = join(tmpdir(), 'tuello-store-assets');
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const img = (f) => pathToFileURL(join(root, 'img', f)).href;
const logo = pathToFileURL(join(root, 'chrome/assets/logos/tuello-128x128.png')).href;

const slides = [
  {
    file: 'store-1-mocks.png',
    en: { tag: 'HTTP mocks', title: 'Mock any API in two clicks', points: ['Record real XHR & fetch responses', 'Edit the JSON, the page updates instantly', 'Different mocks per request body'] },
    fr: { tag: 'Mocks HTTP', title: 'Mockez n’importe quelle API en 2 clics', points: ['Enregistrez les vraies réponses XHR et fetch', 'Modifiez le JSON, la page suit instantanément', 'Des mocks différents selon le body'] }
  },
  {
    file: 'store-2-replay.png',
    en: { tag: 'Record & replay', title: 'Record once, replay forever', points: ['Clicks, inputs, scroll and iframes', 'HTTP mocks synced during replay', 'Visual comparison catches UI regressions'] },
    fr: { tag: 'Enregistrer & rejouer', title: 'Enregistrez une fois, rejouez à l’infini', points: ['Clics, saisies, scroll et iframes', 'Mocks HTTP synchronisés pendant le rejeu', 'La comparaison visuelle détecte les régressions'] }
  },
  {
    file: 'store-3-report.png',
    layout: 'side',
    en: { tag: 'Reports', title: 'Shareable test reports', points: ['Actions, HTTP requests and console logs', 'Visual comparison: reference, actual, diff', 'One self-contained HTML file'] },
    fr: { tag: 'Rapports', title: 'Des rapports de test à partager', points: ['Actions, requêtes HTTP et logs console', 'Comparaison visuelle : référence, réel, différence', 'Un seul fichier HTML autonome'] }
  },
  {
    file: 'store-4-mosaic.png',
    en: { tag: 'Mosaic', title: 'All your environments at a glance', points: ['Sites as visual tiles, by category', 'Import your bookmarks in one click', 'Auto-play a scenario when a site opens'] },
    fr: { tag: 'Mosaïque', title: 'Tous vos environnements d’un coup d’œil', points: ['Vos sites en tuiles, par catégorie', 'Import de vos favoris en un clic', 'Un scénario joué à l’ouverture du site'] }
  },
  {
    file: 'store-5-inspect.png',
    en: { tag: 'Search', title: 'Find any element on the page', points: ['By tag, attribute, text or CSS selector', 'Highlighted live as the page changes', 'Show any attribute value, like an id'] },
    fr: { tag: 'Recherche', title: 'Trouvez n’importe quel élément', points: ['Par balise, attribut, texte ou sélecteur CSS', 'Surlignés en direct quand la page change', 'Affichez la valeur d’un attribut, comme un id'] }
  }
];

const css = `
  * { box-sizing: border-box; margin: 0; }
  html, body { width: 100%; height: 100%; }
  body {
    font-family: -apple-system, "SF Pro Display", "Segoe UI", Roboto, sans-serif;
    color: #fff;
    background: radial-gradient(120% 140% at 0% 0%, #2c6680 0%, #173f55 55%, #0f2c3d 100%);
    overflow: hidden;
  }
  .tag { display: inline-block; padding: 6px 14px; border-radius: 999px; background: #e89b3f; color: #1b1b1b; font-weight: 700; letter-spacing: .02em; }
  .brand { display: flex; align-items: center; gap: 12px; font-weight: 800; letter-spacing: .28em; }
  .brand img { width: 48px; height: 48px; }
`;

function slideHtml(s, t) {
  // Capture en hauteur : texte à gauche, image à droite sur toute la hauteur
  if (s.layout === 'side') {
    return `<!doctype html><meta charset="utf-8"><style>${css}
    body { display: grid; grid-template-columns: 1fr auto; gap: 56px; align-items: center; padding: 40px 72px 0 64px; }
    .brand { font-size: 22px; margin-bottom: 36px; }
    .tag { font-size: 17px; }
    h1 { font-size: 48px; line-height: 1.1; margin: 18px 0 30px; letter-spacing: -.01em; text-wrap: balance; }
    ul { list-style: none; padding: 0; display: grid; gap: 14px; font-size: 22px; line-height: 1.35; color: #dbe8ee; }
    li { display: flex; gap: 12px; }
    li::before { content: "✓"; color: #e89b3f; font-weight: 800; }
    .shot { align-self: end; }
    .shot img { display: block; height: 740px; border-radius: 14px 14px 0 0;
      box-shadow: 0 30px 80px rgb(0 0 0 / .45), 0 0 0 1px rgb(255 255 255 / .1); }
  </style>
  <div>
    <div class="brand"><img src="${logo}" alt="">TUELLO</div>
    <span class="tag">${t.tag}</span>
    <h1>${t.title}</h1>
    <ul>${t.points.map((p) => `<li>${p}</li>`).join('')}</ul>
  </div>
  <div class="shot"><img src="${img(s.file)}" alt=""></div>`;
  }
  return `<!doctype html><meta charset="utf-8"><style>${css}
    body { display: flex; flex-direction: column; gap: 26px; padding: 40px 56px 0; }
    header { display: flex; align-items: flex-end; justify-content: space-between; gap: 40px; }
    .brand { font-size: 18px; margin-bottom: 14px; }
    .brand img { width: 36px; height: 36px; }
    .tag { font-size: 15px; }
    h1 { font-size: 42px; line-height: 1.1; margin-top: 12px; letter-spacing: -.01em; text-wrap: balance; max-width: 640px; }
    ul { list-style: none; padding: 0; display: grid; gap: 8px; font-size: 19px; line-height: 1.3; color: #dbe8ee; flex: none; }
    li { display: flex; gap: 10px; white-space: nowrap; }
    li::before { content: "✓"; color: #e89b3f; font-weight: 800; }
    .shot { flex: 1; min-height: 0; display: flex; justify-content: center; align-items: flex-start; }
    .shot img { display: block; max-width: 100%; max-height: 100%; border-radius: 14px 14px 0 0;
      box-shadow: 0 30px 80px rgb(0 0 0 / .45), 0 0 0 1px rgb(255 255 255 / .1); }
  </style>
  <header>
    <div>
      <div class="brand"><img src="${logo}" alt="">TUELLO</div>
      <span class="tag">${t.tag}</span>
      <h1>${t.title}</h1>
    </div>
    <ul>${t.points.map((p) => `<li>${p}</li>`).join('')}</ul>
  </header>
  <div class="shot"><img src="${img(s.file)}" alt=""></div>`;
}

const promo = {
  en: { features: ['API mocks', 'Record & replay', 'Visual reports', 'Mosaic', 'Element search'], audience: 'For front-end devs & QA teams' },
  fr: { features: ['Mocks d’API', 'Enregistrement & rejeu', 'Rapports visuels', 'Mosaïque', 'Recherche d’éléments'], audience: 'Pour les devs front et les équipes de recette' }
};

function tileHtml(lang, w, h) {
  const big = w > 1000;
  const { features, audience } = promo[lang];
  const chips = features.map((f) => `<span class="chip">${f}</span>`).join('');
  return `<!doctype html><meta charset="utf-8"><style>${css}
    body { display: flex; align-items: center; ${big ? 'gap: 64px; padding: 0 90px;' : 'flex-direction: column; justify-content: center; align-items: flex-start; gap: 16px; padding: 0 26px;'} }
    .brand { font-size: ${big ? 64 : 30}px; }
    .brand img { width: ${big ? 150 : 56}px; height: ${big ? 150 : 56}px; }
    .chips { display: flex; flex-wrap: wrap; gap: ${big ? 12 : 7}px; }
    .chip { padding: ${big ? '9px 18px' : '4px 10px'}; border-radius: 999px; font-size: ${big ? 24 : 14}px; font-weight: 600;
      color: #fff; background: rgb(255 255 255 / .12); box-shadow: inset 0 0 0 1px rgb(255 255 255 / .22); }
    .text { display: grid; gap: 26px; }
    .tag { font-size: 22px; justify-self: start; }
  </style>
  ${
    big
      ? `<div class="brand"><img src="${logo}" alt=""></div><div class="text"><div class="brand">TUELLO</div><div class="chips">${chips}</div><span class="tag">${audience}</span></div>`
      : `<div class="brand"><img src="${logo}" alt="">TUELLO</div><div class="chips">${chips}</div>`
  }`;
}

function render(html, file, w, h) {
  const htmlFile = join(tmp, file.replace(/[\\/]/g, '_') + '.html');
  writeFileSync(htmlFile, html);
  const target = join(out, file);
  mkdirSync(dirname(target), { recursive: true });
  execFileSync(CHROME, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--allow-file-access-from-files', `--window-size=${w},${h}`, `--screenshot=${target}`, pathToFileURL(htmlFile).href], {
    stdio: 'ignore'
  });
  console.log('✓', file);
}

rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
for (const lang of ['en', 'fr']) {
  slides.forEach((s, i) => {
    // Capture pas encore prise : on la saute plutôt que de générer une image vide
    if (!existsSync(join(root, 'img', s.file))) return console.log('…', `img/${s.file} manquante, ignorée`);
    render(slideHtml(s, s[lang]), `${lang}/screenshot-${i + 1}.png`, 1280, 800);
  });
  render(tileHtml(lang, 440, 280), `${lang}/promo-small-440x280.png`, 440, 280);
  render(tileHtml(lang, 1400, 560), `${lang}/promo-marquee-1400x560.png`, 1400, 560);
}
