// Génère les visuels du Chrome Web Store (captures 1280×800 EN/FR + tuiles promo)
// à partir des captures brutes de img/. Usage : node store-assets/generate.mjs
// Pour refaire une capture, remplacer le fichier dans img/ (même nom, 1280×800) et relancer.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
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
    file: 'Tuello-recorder.jpg',
    en: { tag: 'HTTP mocks', title: 'Mock any API in two clicks', points: ['Record real XHR & fetch responses', 'Edit the JSON, replay it instantly', 'Different mocks per request body'] },
    fr: { tag: 'Mocks HTTP', title: 'Mockez n’importe quelle API en 2 clics', points: ['Enregistrez les vraies réponses XHR et fetch', 'Modifiez le JSON, rejouez instantanément', 'Des mocks différents selon le body'] }
  },
  {
    file: 'Tuello-replay.jpg',
    en: { tag: 'Record & replay', title: 'Replay your test scenarios', points: ['Clicks, inputs, scroll and iframes', 'Visual comparison catches UI regressions', 'HTTP mocks synced during replay'] },
    fr: { tag: 'Enregistrer & rejouer', title: 'Rejouez vos scénarios de test', points: ['Clics, saisies, scroll et iframes', 'La comparaison visuelle détecte les régressions', 'Mocks HTTP synchronisés pendant le rejeu'] }
  },
  {
    file: 'Tuello-tracking.jpg',
    en: { tag: 'Tracking', title: 'Check your analytics tags', points: ['Watch HTTP requests and their payload', 'Track tags, attributes or text', 'Regular expressions supported'] },
    fr: { tag: 'Suivi', title: 'Vérifiez vos tags analytics', points: ['Surveillez les requêtes HTTP et leur contenu', 'Suivez balises, attributs ou textes', 'Expressions régulières supportées'] }
  },
  {
    file: 'Tuello-search-elements.jpg',
    en: { tag: 'Search', title: 'Find any element on the page', points: ['CSS selectors or XPath', 'Highlight and count matches', 'Display any attribute, like aria-label'] },
    fr: { tag: 'Recherche', title: 'Trouvez n’importe quel élément', points: ['Sélecteurs CSS ou XPath', 'Surlignage et comptage des résultats', 'Affichez un attribut, comme aria-label'] }
  },
  {
    file: 'Tuello-json-formater.jpg',
    en: { tag: 'JSON tools', title: 'Format & validate JSON', points: ['Beautify with precise error location', 'Interactive JSON viewer for API streams', 'JSON5 support'] },
    fr: { tag: 'Outils JSON', title: 'Formatez et validez le JSON', points: ['Mise en forme avec erreurs localisées', 'Visualiseur JSON interactif des flux API', 'Support du JSON5'] }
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
  return `<!doctype html><meta charset="utf-8"><style>${css}
    body { display: grid; grid-template-columns: 430px 1fr; gap: 48px; align-items: center; padding: 0 56px 0 64px; }
    .brand { font-size: 22px; margin-bottom: 40px; }
    .tag { font-size: 17px; }
    h1 { font-size: 46px; line-height: 1.1; margin: 20px 0 30px; letter-spacing: -.01em; text-wrap: balance; }
    ul { list-style: none; padding: 0; display: grid; gap: 16px; font-size: 21px; line-height: 1.35; color: #dbe8ee; }
    li { display: flex; gap: 12px; }
    li::before { content: "✓"; color: #e89b3f; font-weight: 800; }
    .shot { border-radius: 16px; overflow: hidden; box-shadow: 0 30px 80px rgb(0 0 0 / .45), 0 0 0 1px rgb(255 255 255 / .08); background: #fff; }
    .shot img { display: block; width: 100%; }
  </style>
  <div>
    <div class="brand"><img src="${logo}" alt="">TUELLO</div>
    <span class="tag">${t.tag}</span>
    <h1>${t.title}</h1>
    <ul>${t.points.map((p) => `<li>${p}</li>`).join('')}</ul>
  </div>
  <div class="shot"><img src="${img(s.file)}" alt=""></div>`;
}

const promo = {
  en: 'Mock APIs · Record & replay tests · Visual regression',
  fr: 'Mocks d’API · Enregistrement & rejeu · Régression visuelle'
};

function tileHtml(lang, w, h) {
  const big = w > 1000;
  return `<!doctype html><meta charset="utf-8"><style>${css}
    body { display: flex; ${big ? 'gap: 56px; padding: 0 96px;' : 'flex-direction: column; justify-content: center; gap: 14px; padding: 0 32px;'} align-items: ${big ? 'center' : 'flex-start'}; }
    .brand { font-size: ${big ? 64 : 34}px; }
    .brand img { width: ${big ? 140 : 72}px; height: ${big ? 140 : 72}px; }
    p { font-size: ${big ? 30 : 17}px; color: #dbe8ee; line-height: 1.35; font-weight: 600; }
    ${big ? '.text { display: grid; gap: 22px; } .tag { font-size: 22px; justify-self: start; }' : ''}
  </style>
  ${
    big
      ? `<div class="brand"><img src="${logo}" alt=""></div><div class="text"><div class="brand">TUELLO</div><p>${promo[lang]}</p><span class="tag">${lang === 'fr' ? 'Pour devs front & QA' : 'For front-end devs & QA'}</span></div>`
      : `<div class="brand"><img src="${logo}" alt="">TUELLO</div><p>${promo[lang].split(' · ').join('<br>')}</p>`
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
  slides.forEach((s, i) => render(slideHtml(s, s[lang]), `${lang}/screenshot-${i + 1}.png`, 1280, 800));
  render(tileHtml(lang, 440, 280), `${lang}/promo-small-440x280.png`, 440, 280);
  render(tileHtml(lang, 1400, 560), `${lang}/promo-marquee-1400x560.png`, 1400, 560);
}
