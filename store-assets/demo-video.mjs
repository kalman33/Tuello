// Tourne la vidéo de démo du Chrome Web Store : Chromium (Playwright) avec l'extension buildée,
// scénario joué sur le Tuello Playground (demo/) servi en local, enregistré en .webm.
//
// Prérequis : npm run build && npm install --no-save playwright && npx playwright install chromium
// Usage     : node store-assets/demo-video.mjs [en|fr]   → store-assets/out/video/demo-<lang>.webm
//
// Le panneau Tuello est une iframe injectée dans la page : il est filmé avec elle, mais disparaît
// à chaque rechargement. openPanel() le rouvre comme le fait la popup (ACTIVATE puis 'toggle').

import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extensionDir = join(root, 'dist', 'tuello');
const demoDir = join(root, 'demo');
const outDir = join(root, 'store-assets', 'out', 'video');
const lang = process.argv[2] === 'fr' ? 'fr' : 'en';

// 16:9, assez petit pour que le panneau (largeur fixe en px) reste lisible une fois la vidéo en plein écran
const VIEWPORT = { width: 1440, height: 810 };

const CAPTIONS = {
  intro: { en: 'Tuello — the toolkit for front-end developers & QA', fr: 'Tuello — la boîte à outils des devs front et des QA' },
  record: { en: 'Record the real API responses', fr: 'Enregistrez les vraies réponses de l’API' },
  edit: { en: 'Edit the JSON…', fr: 'Modifiez le JSON…' },
  mock: { en: '…turn mocks on: the page uses your data', fr: '…activez les mocks : la page utilise vos données' },
  track: { en: 'Track analytics calls as you click', fr: 'Suivez les appels analytics à chaque clic' },
  spyRecord: { en: 'Record a user journey', fr: 'Enregistrez un parcours utilisateur' },
  spyStop: { en: 'Every step is captured', fr: 'Chaque étape est capturée' },
  release: { en: 'A new release ships…', fr: 'Une nouvelle version est livrée…' },
  replay: { en: 'Replay the journey in one click', fr: 'Rejouez le parcours en un clic' },
  diff: { en: 'Visual regressions caught automatically', fr: 'Les régressions visuelles sont détectées' },
  report: { en: 'Share a self-contained HTML report', fr: 'Partagez un rapport HTML autonome' },
  mosaic: { en: 'All your environments at a glance', fr: 'Tous vos environnements d’un coup d’œil' }
};

const OUTRO = {
  title: { en: 'Mock. Record. Replay. Compare.', fr: 'Mockez. Enregistrez. Rejouez. Comparez.' },
  sub: { en: 'Free on the Chrome Web Store', fr: 'Gratuit sur le Chrome Web Store' }
};

/* ---------- Serveur statique du Playground ---------- */

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

function serveDemo() {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = join(demoDir, path.endsWith('/') ? `${path}index.html` : path);
    if (!file.startsWith(demoDir)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

/**
 * Le catalogue dummyjson contient des parfums de marque (logos bien visibles) : on les remplace
 * par des produits sans marque, au niveau réseau, donc de façon transparente pour Tuello.
 */
async function hideBrandedProducts(context) {
  await context.route(/dummyjson\.com\/products\?limit=8/, async (route) => {
    const original = await route.fetch();
    const data = await original.json();
    const groceries = await (await fetch('https://dummyjson.com/products/category/groceries?limit=8&select=title,price,thumbnail,rating,stock,category')).json();
    const kept = data.products.filter((p) => p.category !== 'fragrances');
    const unbranded = groceries.products.filter((p) => !/food/i.test(p.title));
    data.products = [...kept, ...unbranded].slice(0, 8);
    await route.fulfill({ response: original, json: data });
  });
}

/* ---------- Mise en scène ---------- */

const pause = (page, ms) => page.waitForTimeout(ms);

/** Bandeau de sous-titre en bas à gauche de la page (réinjecté après chaque rechargement). */
let currentCaption = null;
async function caption(page, key) {
  currentCaption = key;
  await page.evaluate(
    (text) => {
      let el = document.getElementById('tuello-demo-caption');
      if (!el) {
        el = document.createElement('div');
        el.id = 'tuello-demo-caption';
        el.style.cssText =
          'position:fixed;left:32px;bottom:32px;z-index:2147483646;max-width:780px;padding:14px 22px;border-radius:12px;' +
          'background:rgba(15,44,61,.92);color:#fff;font:600 26px/1.3 -apple-system,"Segoe UI",Roboto,sans-serif;' +
          'box-shadow:0 8px 30px rgba(0,0,0,.25);transition:opacity .35s;opacity:0;pointer-events:none';
        document.body.appendChild(el);
      }
      el.textContent = text;
      el.style.opacity = text ? '1' : '0';
    },
    key ? CAPTIONS[key][lang] : ''
  );
}

/**
 * Ouvre le panneau Tuello sur l'onglet courant et renvoie son frame. Sans effet s'il est déjà
 * ouvert : 'toggle' seulement si l'iframe n'existe pas encore, 'open' sinon.
 */
async function openPanel(sw, page) {
  await page.waitForLoadState('load');
  const exists = await page.evaluate(() => !!document.getElementById('iframeTuello'));
  await sw.evaluate(
    async (show) => {
      const [tab] = await chrome.tabs.query({ active: true });
      const send = (message) => new Promise((ok) => chrome.tabs.sendMessage(tab.id, message, { frameId: 0 }, () => ok(chrome.runtime.lastError)));
      // Le content script peut ne pas encore écouter juste après le chargement
      for (let i = 0; i < 20 && (await send({ action: 'ACTIVATE' })); i++) {
        await new Promise((ok) => setTimeout(ok, 250));
      }
      await send(show);
    },
    exists ? 'open' : 'toggle'
  );
  const panel = page.frameLocator('#iframeTuello');
  await panel.locator('.nav-icon').waitFor();
  return panel;
}

async function reload(sw, page) {
  await page.reload();
  await page.locator('#product-grid li').first().waitFor();
  return openPanel(sw, page);
}

/** Navigation dans le menu latéral du panneau. */
async function goTo(panel, page, route) {
  const link = panel.locator(`a[href="/${route}"]`);
  // Juste après l'ouverture du panneau, le premier clic sur le menu peut se perdre
  for (let i = 0; i < 3 && !(await link.isVisible()); i++) {
    await panel.locator('.nav-icon').click();
    await link.waitFor({ timeout: 2000 }).catch(() => {});
  }
  await pause(page, 500);
  await panel.locator(`a[href="/${route}"]`).click();
  await pause(page, 1000);
}

/** Les raccourcis clavier doivent atteindre la page, pas l'iframe du panneau. */
async function focusPage(page) {
  await page.evaluate(() => {
    document.getElementById('iframeTuello')?.blur();
    window.focus();
  });
}

async function scrollTo(page, selector, block = 'start') {
  await page.evaluate(([s, b]) => document.querySelector(s).scrollIntoView({ behavior: 'smooth', block: b }), [selector, block]);
  await pause(page, 1000);
}

async function typeInto(page, locator, text) {
  await locator.click();
  await page.keyboard.type(text, { delay: 55 });
}

/** Nœud de l'éditeur JSON (vanilla-jsoneditor) par son chemin JSON pointer. */
const node = (panel, path) => panel.locator(`[data-path="${encodeURIComponent(path)}"]`).first();

async function expand(panel, page, path) {
  await node(panel, path).locator('.jse-expand').first().click();
  await pause(page, 350);
}

/** Remplace une valeur de l'éditeur (double-clic, saisie, Entrée). */
async function editValue(panel, page, path, value) {
  const target = node(panel, path).locator('.jse-value').first();
  await target.scrollIntoViewIfNeeded();
  await target.dblclick();
  await pause(page, 300);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(String(value), { delay: 90 });
  await pause(page, 300);
  await page.keyboard.press('Enter');
  await pause(page, 600);
}

/** Met un élément de la page en évidence (halo orange Tuello). */
async function highlight(locator) {
  await locator.evaluate((el) => {
    el.style.transition = 'box-shadow .4s';
    el.style.boxShadow = '0 0 0 4px #e89b3f, 0 10px 30px rgba(232,155,63,.35)';
  });
}

/* ---------- Scènes ---------- */

async function sceneMocks(sw, page, panel) {
  await caption(page, 'record');
  await pause(page, 1200);
  await panel.locator('#guide-recorder-record').click();
  await pause(page, 900);
  panel = await reload(sw, page);
  await pause(page, 1800);

  // Index de l'enregistrement /products (l'ordre d'arrivée des requêtes varie)
  const keys = await panel.locator('[data-path]').evaluateAll((els) => els.map((e) => [decodeURIComponent(e.dataset.path), e.textContent]));
  const products = keys.find(([p, text]) => /^\/\d+$/.test(p) && text.includes('/products'));
  if (!products) {
    throw new Error('Enregistrement /products introuvable');
  }
  const base = products[0];

  await caption(page, 'edit');
  await expand(panel, page, base);
  await expand(panel, page, `${base}/response`);
  await expand(panel, page, `${base}/response/products`);
  await expand(panel, page, `${base}/response/products/0`);
  await pause(page, 600);
  await editValue(panel, page, `${base}/response/products/0/title`, 'Tuello Mascara');
  await editValue(panel, page, `${base}/response/products/0/price`, 0.99);
  await pause(page, 800);

  await caption(page, 'mock');
  await panel.locator('#guide-recorder-mock').click();
  await pause(page, 900);
  panel = await reload(sw, page);
  const firstCard = page.locator('#product-grid li').first();
  await pause(page, 800);
  await scrollTo(page, '#products');
  await highlight(firstCard);
  const text = await firstCard.textContent();
  if (!text.includes('Tuello Mascara') || !text.includes('0.99')) {
    throw new Error(`Le mock ne s'est pas appliqué : ${text}`);
  }
  await pause(page, 3000);
  return panel;
}

async function sceneTrack(sw, page, panel) {
  await caption(page, 'track');
  await goTo(panel, page, 'track');
  await typeInto(page, panel.locator('#track-input'), 'analytics');
  await typeInto(page, panel.locator('#track-data-display'), 'event');
  await panel.locator('mat-radio-button[value=querystring] input').check();
  await pause(page, 400);
  await panel.locator('#guide-track-toggle button').click();
  await pause(page, 1000);
  const addButtons = page.locator('#product-grid li button');
  await addButtons.nth(1).click();
  await pause(page, 1200);
  await addButtons.nth(2).click();
  await pause(page, 1500);
  // Le détail de la dernière requête : on voit la valeur de « event »
  await panel.locator('mmn-track-detail').last().hover();
  await pause(page, 2500);
  await panel.locator('#guide-track-toggle button').click();
  await pause(page, 500);
  return panel;
}

async function sceneReplay(sw, page, panel) {
  // Page propre (sans les pastilles du Track) pour la capture de référence
  await page.evaluate(() => window.scrollTo(0, 0));
  panel = await reload(sw, page);
  await caption(page, 'spyRecord');
  await goTo(panel, page, 'spy');
  await pause(page, 600);
  await panel.locator('#guide-spy-record').click();
  await pause(page, 1200);
  // Capture de référence (Alt+Maj+S), comparée au rejeu : sans sous-titre, sinon il ressort dans le diff
  await caption(page, null);
  await pause(page, 500);
  await focusPage(page);
  await page.keyboard.press('Alt+Shift+KeyS');
  await pause(page, 1500);
  await caption(page, 'spyRecord');

  const addButtons = page.locator('#product-grid li button');
  await scrollTo(page, '#products');
  await addButtons.nth(0).click();
  await pause(page, 700);
  await addButtons.nth(3).click();
  await pause(page, 700);
  await page.locator('#cart-link').click();
  await pause(page, 1000);
  await typeInto(page, page.locator('#name'), 'Ada Lovelace');
  await typeInto(page, page.locator('#email'), 'ada@example.com');
  await typeInto(page, page.locator('#address'), '12 Analytical Street');
  await page.locator('#place-order').click();
  await pause(page, 1800);
  await page.locator('#order-dialog-close').click();
  await pause(page, 600);

  await caption(page, 'spyStop');
  panel = await openPanel(sw, page);
  await pause(page, 800);
  await panel.locator('button:has(mat-icon:text("stop"))').click();
  await pause(page, 2200);
  const actions = await panel.locator('mmn-action').count();
  if (actions < 8) {
    throw new Error(`Enregistrement incomplet : ${actions} actions`);
  }

  // Bascule « release v2 » du footer, faite à la vue de tous (hors enregistrement)
  await caption(page, 'release');
  await panel.locator('.toolbar-action:has(mat-icon:text("close"))').first().click();
  await pause(page, 600);
  await scrollTo(page, '#release-toggle', 'center');
  await page.locator('#release-toggle').check();
  await pause(page, 900);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await pause(page, 1500);

  await caption(page, 'replay');
  panel = await openPanel(sw, page);
  await pause(page, 600);
  const replayStart = page.waitForEvent('load');
  await panel.locator('#guide-spy-play').click();
  // Le rejeu recharge la page puis refait la capture : sous-titre masqué jusqu'à ce qu'elle soit prise
  currentCaption = null;
  await replayStart;
  await pause(page, 5000);
  await caption(page, 'replay');
  // Fin du rejeu : Tuello affiche lui-même les résultats de la comparaison
  await panel.locator('button:has(mat-icon:text("code"))').waitFor({ timeout: 60000 });
  await caption(page, 'diff');
  console.log('Différence visuelle :', (await panel.locator('td.mat-column-misMatchPercentage').first().textContent())?.trim());
  await pause(page, 1800);
  await panel.locator('table img').last().click();
  await pause(page, 3500);
  await page.mouse.click(VIEWPORT.width / 2, VIEWPORT.height - 20);
  await pause(page, 1200);
  return openPanel(sw, page);
}

async function sceneReport(sw, page, panel, workDir) {
  await caption(page, 'report');
  await panel.locator('button:has(mat-icon:text("code"))').first().click();
  await pause(page, 1500);
  await panel.locator('button:has(mat-icon:text("code"))').filter({ visible: true }).last().click();
  await pause(page, 900);
  await typeInto(page, panel.locator('mat-dialog-container input').first(), 'QA team');
  await pause(page, 500);
  const download = page.waitForEvent('download');
  await panel.locator('mat-dialog-container button').last().click();
  const reportPath = join(workDir, 'report.html');
  await (await download).saveAs(reportPath);
  await pause(page, 600);

  await page.goto(pathToFileURL(reportPath).href);
  await caption(page, 'report');
  await pause(page, 2200);
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 450);
    await pause(page, 1100);
  }
  await pause(page, 1000);
}

async function sceneMosaic(sw, page) {
  const config = JSON.parse(await readFile(join(root, 'store-assets', 'mosaic-demo.json'), 'utf8'));
  await sw.evaluate((c) => chrome.storage.local.set({ mosaicConfig: c }), config);
  const extensionId = new URL(sw.url()).host;
  await page.goto(`chrome-extension://${extensionId}/mosaic/mosaic.html`);
  await page.getByText('Demo shops').first().waitFor();
  await caption(page, 'mosaic');
  await pause(page, 2000);
  await page.getByText('Demo shops').first().click();
  await pause(page, 2500);
  await typeInto(page, page.locator('input').first(), 'lumen');
  await pause(page, 2500);
}

async function outro(page) {
  await caption(page, null);
  const logo = (await readFile(join(root, 'chrome/assets/logos/tuello-128x128.png'))).toString('base64');
  await page.setContent(`
    <body style="margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:22px;
      font-family:-apple-system,'SF Pro Display','Segoe UI',Roboto,sans-serif;color:#fff;
      background:radial-gradient(120% 140% at 0% 0%,#2c6680 0%,#173f55 55%,#0f2c3d 100%)">
      <img src="data:image/png;base64,${logo}" style="width:112px;height:112px">
      <div style="font-size:64px;font-weight:800;letter-spacing:.3em;margin-right:-.3em">TUELLO</div>
      <div style="font-size:34px;font-weight:600">${OUTRO.title[lang]}</div>
      <div style="margin-top:12px;padding:10px 22px;border-radius:999px;background:#e89b3f;color:#1b1b1b;font-size:24px;font-weight:700">${OUTRO.sub[lang]}</div>
    </body>`);
  await pause(page, 4000);
}

/**
 * MP4 H.264 pour YouTube, si ffmpeg est installé : on coupe le début (page encore blanche,
 * produits en chargement) et on place l'index en tête du fichier pour la lecture en streaming.
 */
const TRIM_START_S = 1.2;
function exportMp4(webm) {
  const mp4 = webm.replace(/\.webm$/, '.mp4');
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(TRIM_START_S), '-i', webm, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4], { stdio: 'inherit' });
    console.log(`MP4   : ${mp4}`);
  } catch (e) {
    console.warn(e.code === 'ENOENT' ? 'ffmpeg absent : MP4 non généré (brew install ffmpeg)' : `Export MP4 en échec : ${e.message}`);
  }
}

/* ---------- Tournage ---------- */

const server = await serveDemo();
const url = `http://127.0.0.1:${server.address().port}/`;
const workDir = join(tmpdir(), `tuello-demo-video-${Date.now()}`);

const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  viewport: VIEWPORT,
  locale: lang === 'fr' ? 'fr-FR' : 'en-US',
  acceptDownloads: true,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  recordVideo: { dir: join(workDir, 'video'), size: VIEWPORT }
});

try {
  await hideBrandedProducts(context);
  let [sw] = context.serviceWorkers();
  sw ??= await context.waitForEvent('serviceworker');
  // Pas d'écran d'accueil ni de visite guidée, langue de l'interface Tuello
  await sw.evaluate(
    (language) =>
      chrome.storage.local.set({
        language,
        tuelloGuideTourState: { welcomeShown: true, neverShowAgain: true, completedTours: [], currentTour: null, currentStepIndex: 0 }
      }),
    lang
  );

  const page = context.pages()[0] ?? (await context.newPage());
  // Les rechargements (y compris ceux du rejeu) effacent le sous-titre : on le remet à chaque chargement
  page.on('load', () => caption(page, currentCaption).catch(() => {}));
  await page.goto(url);
  await page.locator('#product-grid li').first().waitFor();
  await caption(page, 'intro');
  await pause(page, 2500);
  let panel = await openPanel(sw, page);
  await pause(page, 1500);

  const t0 = Date.now();
  const step = (name) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${name}`);
  panel = await sceneMocks(sw, page, panel);
  step('mocks');
  panel = await sceneTrack(sw, page, panel);
  step('track');
  panel = await sceneReplay(sw, page, panel);
  step('rejeu');
  await sceneReport(sw, page, panel, workDir);
  step('rapport');
  await sceneMosaic(sw, page);
  step('mosaïque');
  await outro(page);
  step('fin');

  const video = page.video();
  await context.close();
  await mkdir(outDir, { recursive: true });
  const target = join(outDir, `demo-${lang}.webm`);
  await rename(await video.path(), target);
  console.log(`Vidéo : ${target}`);
  exportMp4(target);
} catch (e) {
  await mkdir(outDir, { recursive: true });
  await context
    .pages()[0]
    ?.screenshot({ path: join(outDir, 'error.png') })
    .catch(() => {});
  await context.close();
  throw e;
} finally {
  server.close();
  await rm(workDir, { recursive: true, force: true });
}
