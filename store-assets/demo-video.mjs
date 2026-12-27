// Tourne la vidéo de démo du Chrome Web Store : Chromium (Playwright) avec l'extension buildée,
// scénario joué sur le Tuello Playground (demo/) servi en local, enregistré en .webm.
//
// Prérequis : npm run build && npm install --no-save playwright && npx playwright install chromium
// Usage     : node store-assets/demo-video.mjs [en|fr]   → store-assets/out/video/demo-<lang>.webm
//
// SHOTS=1   : au lieu de filmer, prend les captures brutes de la fiche (img/store-*.png), à passer
//             ensuite dans generate.mjs.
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
// OUT_DIR : tourner ailleurs, pour relire la vidéo avant de remplacer la précédente
const SHOTS = !!process.env.SHOTS;
const outDir = process.env.OUT_DIR ?? (SHOTS ? join(root, 'img') : join(root, 'store-assets', 'out', 'video'));
const lang = process.argv[2] === 'fr' ? 'fr' : 'en';

// 16:9, assez petit pour que le panneau (largeur fixe en px) reste lisible une fois la vidéo en plein écran
const VIEWPORT = { width: 1440, height: 810 };

const CAPTIONS = {
  intro: { en: 'Tuello — the toolkit for front-end developers & QA', fr: 'Tuello — la boîte à outils des devs front et des QA' },
  record: { en: 'Record the real API responses', fr: 'Enregistrez les vraies réponses de l’API' },
  edit: { en: 'Edit the JSON…', fr: 'Modifiez le JSON…' },
  mock: { en: '…turn mocks on: the page uses your data', fr: '…activez les mocks : la page utilise vos données' },
  jsonErrors: { en: 'Paste broken JSON: every error, right where it is', fr: 'Collez un JSON cassé : chaque erreur est localisée' },
  jsonFullscreen: { en: 'Go full screen, jump from one error to the next', fr: 'En plein écran, passez d’une erreur à l’autre' },
  jsonRepair: { en: 'Repair it in one click', fr: 'Réparez-le en un clic' },
  jsonConvert: { en: '“Format” turns a JavaScript object into JSON', fr: '« Formater » convertit un objet JavaScript en JSON' },
  track: { en: 'Track analytics calls as you click', fr: 'Suivez les appels analytics à chaque clic' },
  search: { en: 'Find any element on the page: attribute, text, tag, CSS', fr: 'Trouvez n’importe quel élément : attribut, texte, balise, CSS' },
  formSave: { en: 'Fill in a form once, Alt+Shift+E remembers it', fr: 'Remplissez un formulaire, Alt+Maj+E le mémorise' },
  formFill: { en: 'Next time, Alt+Shift+F fills it in for you', fr: 'La fois suivante, Alt+Maj+F le remplit pour vous' },
  spyRecord: { en: 'Record a user journey', fr: 'Enregistrez un parcours utilisateur' },
  menu: { en: 'Alt+Shift+M: every recording action under your cursor', fr: 'Alt+Maj+M : toutes les actions sous votre curseur' },
  annotate: { en: 'Annotate a screenshot: frame or brush', fr: 'Annotez une capture : cadre ou pinceau' },
  assert: { en: 'Add a check, ready for Playwright', fr: 'Ajoutez une vérification, prête pour Playwright' },
  speed: { en: 'Pick the replay speed', fr: 'Choisissez la vitesse de rejeu' },
  spyStop: { en: 'Every step is captured', fr: 'Chaque étape est capturée' },
  release: { en: 'A new release ships…', fr: 'Une nouvelle version est livrée…' },
  replay: { en: 'Replay the journey in one click', fr: 'Rejouez le parcours en un clic' },
  diff: { en: 'Visual regressions caught automatically', fr: 'Les régressions visuelles sont détectées' },
  report: { en: 'Share a self-contained HTML report', fr: 'Partagez un rapport HTML autonome' },
  mosaic: { en: 'All your environments at a glance', fr: 'Tous vos environnements d’un coup d’œil' }
};

/** Sous-titres affichés plus haut, pour ne pas masquer ce qui occupe le bas de l'écran */
const CAPTION_BOTTOM = {
  annotate: '96px', // barre d'outils d'annotation
  jsonFullscreen: '190px', // barre d'erreur du formateur
  jsonRepair: '190px',
  formSave: '84px', // message de résultat de Tuello
  formFill: '84px'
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
  if (SHOTS) {
    return;
  }
  currentCaption = key;
  await page.evaluate(
    ([text, bottom, onTop]) => {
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
      el.style.bottom = bottom;
      // Le panneau en plein écran couvre la page : à z-index égal, le dernier du DOM passe devant
      el.style.zIndex = onTop ? '2147483647' : '2147483646';
      if (onTop) {
        document.documentElement.append(el);
      }
      el.style.opacity = text ? '1' : '0';
    },
    [key ? CAPTIONS[key][lang] : '', CAPTION_BOTTOM[key] ?? '32px', !!key?.startsWith('json')]
  );
}

/**
 * Curseur dessiné dans la page : Playwright n'en filme aucun, or le menu circulaire se pilote à la
 * souris. Injecté dans chaque frame (panneau compris), en popover pour passer au-dessus de l'UI de Tuello.
 */
function installCursor() {
  let cursor = null;
  const hide = () => cursor && (cursor.style.opacity = '0');
  window.__hideDemoCursor = hide;
  window.addEventListener(
    'mousemove',
    (e) => {
      // Entrée dans une iframe, qui dessine son propre curseur
      if (e.target instanceof HTMLIFrameElement) {
        hide();
        return;
      }
      if (!cursor?.isConnected) {
        cursor = document.createElement('div');
        cursor.id = 'tuello-demo-cursor';
        cursor.popover = 'manual';
        cursor.style.cssText = 'position:fixed;inset:0 auto auto 0;margin:0;padding:0;border:0;background:none;overflow:visible;width:26px;height:26px;pointer-events:none;opacity:0;transition:transform .12s ease-out';
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '26');
        svg.setAttribute('height', '26');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', 'M3 1.5v18l4.8-4.4 3 7 3.2-1.4-3-6.8h6.6z');
        path.setAttribute('fill', '#111');
        path.setAttribute('stroke', '#fff');
        path.setAttribute('stroke-width', '1.6');
        svg.append(path);
        cursor.append(svg);
        document.documentElement.append(cursor);
        cursor.showPopover();
      }
      cursor.style.transform = `translate(${e.clientX - 3}px, ${e.clientY - 2}px)`;
      cursor.style.opacity = '1';
    },
    true
  );
  document.addEventListener('mouseleave', hide, true);
}

/** Déplacement visible du curseur jusqu'à un point de la fenêtre. */
let mouseAt = { x: VIEWPORT.width / 2, y: VIEWPORT.height / 2 };
async function glide(page, x, y, ms = 450) {
  const from = mouseAt;
  const steps = Math.max(4, Math.round(ms / 25));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const eased = t * t * (3 - 2 * t);
    await page.mouse.move(from.x + (x - from.x) * eased, from.y + (y - from.y) * eased);
    await pause(page, 12);
  }
  mouseAt = { x, y };
}

/** Amène le curseur sur l'élément, puis clique. */
async function tap(page, locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  await glide(page, box.x + box.width / 2, box.y + box.height / 2);
  await pause(page, 150);
  await page.mouse.click(mouseAt.x, mouseAt.y);
}

/** Ni sous-titre ni curseur sur une capture de référence : ils ressortiraient dans la comparaison. */
async function clearStage(page) {
  await caption(page, null);
  await page.evaluate(() => window.__hideDemoCursor?.());
  await pause(page, 500);
}

/** Capture brute de la fiche, sans curseur ; le cadrage est rétabli ensuite. Sans effet pendant un tournage. */
const SHOT_SIZE = { width: 1276, height: 567 };
async function shoot(page, name, prepare) {
  if (!SHOTS) {
    return;
  }
  await page.setViewportSize(SHOT_SIZE);
  await pause(page, 600);
  await prepare?.();
  for (const frame of page.frames()) {
    await frame.evaluate(() => window.__hideDemoCursor?.()).catch(() => {});
  }
  await pause(page, 1500);
  await mkdir(outDir, { recursive: true });
  await page.screenshot({ path: join(outDir, `${name}.png`) });
  console.log(`Capture : ${name}`);
  await page.setViewportSize(VIEWPORT);
  await pause(page, 600);
}

/** Menu circulaire d'enregistrement (chrome/src/utils/recordMenu.ts), ouvert sous le curseur. */
async function openRecordMenu(page) {
  await focusPage(page);
  await page.keyboard.press('Alt+Shift+KeyM');
  await page.locator('#tuello-record-menu .item').first().waitFor();
  await pause(page, 700);
}

/** Vise une entrée du menu : la première est en haut, puis dans le sens des aiguilles d'une montre. */
async function pointAt(page, center, index, count) {
  const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
  await glide(page, center.x + Math.cos(angle) * 100, center.y + Math.sin(angle) * 100, 260);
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
  await tap(page, panel.locator('#guide-recorder-record button'));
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
  await tap(page, panel.locator('#guide-recorder-mock button'));
  await pause(page, 900);
  panel = await reload(sw, page);
  const firstCard = page.locator('#product-grid li').first();
  await pause(page, 800);
  await scrollTo(page, '#products');
  await shoot(page, 'store-1-mocks', async () => {
    for (const path of ['', '/response', '/response/products', '/response/products/0']) {
      await expand(panel, page, `${base}${path}`);
    }
    await scrollTo(page, '#product-grid');
  });
  await highlight(firstCard);
  const text = await firstCard.textContent();
  if (!text.includes('Tuello Mascara') || !text.includes('0.99')) {
    throw new Error(`Le mock ne s'est pas appliqué : ${text}`);
  }
  await pause(page, 3000);
  // Mocks coupés : le rejeu ne les applique pas, le total du panier vérifié (sceneReplay) serait différent
  await tap(page, panel.locator('#guide-recorder-mock button'));
  await pause(page, 300);
  return panel;
}

/** Trois oublis : un guillemet, l'accolade fermante de « customer » et une virgule */
const BROKEN_JSON = `{
  "order": 209,
  "status: "shipped",
  "customer": {
    "name": "Ada Lovelace",
    "email": "ada@example.com",
  "items": [
    { "sku": "MSC-01", "price": 9.99, "qty": 1 },
    { "sku": "LIP-04", "price": 12.99 "qty": 2 }
  ],
  "total": 35.97
}`;

const JS_OBJECT = `{
  // copied from the code
  sku: 'MSC-01',
  price: 9.99,
  tags: ['beauty', 'new',],
}`;

/** Collage dans l'éditeur, sans passer par le presse-papiers du poste. */
async function pasteInto(editor, text) {
  await editor.click();
  await editor.evaluate((el, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, text);
}

async function sceneJson(sw, page, panel) {
  await caption(page, 'jsonErrors');
  await goTo(panel, page, 'json-formatter');
  const editor = panel.locator('#jsonEditorContainer .cm-content');
  const bar = panel.locator('mmn-json-problem-bar');
  const button = (icon) => panel.locator(`mmn-json-formatter button:has(mat-icon:text-is("${icon}"))`);
  const json = () => editor.evaluate((el) => JSON.parse(el.innerText));

  await pasteInto(editor, BROKEN_JSON);
  await bar.waitFor();
  await pause(page, 2800);

  await caption(page, 'jsonFullscreen');
  await tap(page, button('fullscreen'));
  await pause(page, 1500);
  for (let i = 0; i < 2; i++) {
    await tap(page, button('chevron_right'));
    await pause(page, 1900);
  }

  await caption(page, 'jsonRepair');
  await tap(page, button('build'));
  await bar.waitFor({ state: 'detached' });
  const repaired = await json();
  if (repaired.status !== 'shipped' || repaired.items?.length !== 2) {
    throw new Error(`JSON mal réparé : ${JSON.stringify(repaired)}`);
  }
  await pause(page, 2600);
  await tap(page, button('fullscreen_exit'));
  await pause(page, 900);

  await caption(page, 'jsonConvert');
  await tap(page, button('delete'));
  await pause(page, 400);
  await pasteInto(editor, JS_OBJECT);
  await pause(page, 1800);
  await tap(page, button('view_timeline'));
  await bar.waitFor({ state: 'detached' });
  if ((await json()).sku !== 'MSC-01') {
    throw new Error('Objet JavaScript non converti');
  }
  await pause(page, 2600);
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

async function pickOption(page, panel, select, index) {
  await tap(page, select);
  const option = panel.locator('mat-option').nth(index);
  await option.waitFor();
  await pause(page, 500);
  await tap(page, option);
  await pause(page, 400);
}

async function sceneSearch(sw, page, panel) {
  await page.evaluate(() => window.scrollTo(0, 0));
  panel = await reload(sw, page);
  await caption(page, 'search');
  await goTo(panel, page, 'search');
  await scrollTo(page, '#products');
  const type = panel.locator('.search-type mat-select');
  const input = panel.locator('#search-input');

  // Types proposés : balise, attribut, texte, sélecteur CSS
  if (SHOTS) {
    await pickOption(page, panel, type, 3);
    await typeInto(page, input, '.product-card');
    // Attribut dont la valeur est affichée, obligatoire pour un sélecteur
    await typeInto(page, panel.locator('#search-attribute'), 'data-product-id');
    await tap(page, panel.locator('#guide-search-add'));
    await tap(page, panel.locator('#guide-search-toggle button'));
    await page.locator('[id^="tuello-search-"]').first().waitFor();
    await tap(page, panel.locator('.toolbar-action:has(mat-icon:text("close"))').first());
    await shoot(page, 'store-5-inspect', () => scrollTo(page, '#products'));
    await sw.evaluate(() => chrome.storage.local.set({ searchElementsActivated: false, tuelloElements: [] }));
    return openPanel(sw, page);
  }
  await pickOption(page, panel, type, 1);
  await typeInto(page, input, 'data-track');
  await tap(page, panel.locator('#guide-search-add'));
  await pause(page, 700);
  await tap(page, panel.locator('#guide-search-toggle button'));
  await page.locator('[id^="tuello-search-"]').first().waitFor();
  await pause(page, 1600);

  await pickOption(page, panel, type, 2);
  await typeInto(page, input, 'In stock');
  await tap(page, panel.locator('#guide-search-add'));
  await pause(page, 2000);

  // Panneau fermé : les cadres restent sur la page, et de nouveaux apparaissent au défilement
  await tap(page, panel.locator('.toolbar-action:has(mat-icon:text("close"))').first());
  await pause(page, 900);
  await page.mouse.wheel(0, 420);
  await pause(page, 2200);
  const found = await page.locator('[id^="tuello-search-"]').count();
  if (found < 8) {
    throw new Error(`Recherche d'éléments incomplète : ${found} cadres`);
  }
  await sw.evaluate(() => chrome.storage.local.set({ searchElementsActivated: false, tuelloElements: [] }));
  await pause(page, 400);
  return openPanel(sw, page);
}

/**
 * Raccourci de l'extension (chrome.commands) : les touches simulées par Playwright n'atteignent pas
 * le navigateur, on déclenche donc la commande elle-même. Attend le message de résultat de Tuello.
 */
async function runCommand(sw, page, command, resultKey) {
  const messages = JSON.parse(await readFile(join(root, 'src', 'assets', 'i18n', `${lang}.json`), 'utf8'));
  await sw.evaluate(async (name) => {
    const [tab] = await chrome.tabs.query({ active: true });
    chrome.commands.onCommand.dispatch(name, tab);
  }, command);
  const toast = page.locator('#tuello-toast');
  await toast.filter({ hasText: messages[resultKey].split('{{')[0].trim() }).waitFor({ timeout: 15000 });
  return Number(/\d+/.exec(await toast.textContent())?.[0]);
}

const FORM_FIELDS = 5;

async function sceneForm(sw, page) {
  const field = (id) => page.locator(`#checkout-form #${id}`);
  // goto() et non reload(), qui restaurerait les champs déjà saisis
  const openForm = async () => {
    await page.goto(url);
    await page.locator('#product-grid li').first().waitFor();
    await scrollTo(page, '#checkout-form', 'center');
  };

  await caption(page, 'formSave');
  await openForm();
  for (const [id, text] of [
    ['name', 'Grace Hopper'],
    ['email', 'grace@example.com'],
    ['address', '1 Compiler Avenue']
  ]) {
    await tap(page, field(id));
    await page.keyboard.type(text, { delay: 45 });
  }
  await tap(page, field('shipping'));
  await field('shipping').selectOption('express');
  await pause(page, 400);
  await tap(page, field('gift'));
  await pause(page, 600);
  const saved = await runCommand(sw, page, 'SAVE_FORM', 'mmn.form-memory.saved');
  await pause(page, 2600);

  await caption(page, 'formFill');
  await openForm();
  await pause(page, 1200);
  const filled = await runCommand(sw, page, 'FILL_FORM', 'mmn.form-memory.filled');
  if (saved !== FORM_FIELDS || filled !== FORM_FIELDS || (await field('name').inputValue()) !== 'Grace Hopper' || !(await field('gift').isChecked())) {
    throw new Error(`Mémoire de formulaire : ${saved} champs mémorisés, ${filled} remplis`);
  }
  await pause(page, 3000);
  // Le parcours enregistré ensuite part d'un formulaire vide, que reload() restaurerait
  await page.evaluate(() => document.getElementById('checkout-form').reset());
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

  // Menu circulaire : on survole ses 6 entrées, puis on choisit la capture annotée
  await caption(page, 'menu');
  const menuCenter = { x: 760, y: 400 };
  await glide(page, menuCenter.x, menuCenter.y, 600);
  await openRecordMenu(page);
  await pause(page, 700);
  for (const index of [0, 1, 2, 3, 4, 5, 0, 1]) {
    await pointAt(page, menuCenter, index, 6);
    await pause(page, index === 0 ? 450 : 600);
  }
  await page.mouse.click(mouseAt.x, mouseAt.y);

  // Cadre d'un clic, trait au pinceau. La capture sert aussi de référence au rejeu : les tracés
  // n'y figurent pas, ils ne sont dessinés que dans le rapport.
  const annotator = page.locator('#tuello-screenshot-annotator');
  await annotator.waitFor({ state: 'attached' });
  await caption(page, 'annotate');
  await pause(page, 900);
  await tap(page, page.locator('#hero-promo strong'));
  await pause(page, 900);
  await tap(page, annotator.locator('button[data-action=brush]'));
  await pause(page, 400);
  // Bouton entouré à main levée
  const cta = await page.locator('#shop-now').boundingBox();
  const around = (i) => {
    const angle = -2.2 + (i * 2.1 * Math.PI) / 36;
    const radius = 1 + i / 500;
    return [cta.x + cta.width / 2 + Math.cos(angle) * (cta.width / 2 + 28) * radius, cta.y + cta.height / 2 + Math.sin(angle) * (cta.height / 2 + 16) * radius];
  };
  await glide(page, ...around(0));
  await page.mouse.down();
  for (let i = 1; i <= 36; i++) {
    await page.mouse.move(...around(i));
    await pause(page, 18);
  }
  await page.mouse.up();
  mouseAt = { x: around(36)[0], y: around(36)[1] };
  await pause(page, 1300);
  await clearStage(page);
  await page.keyboard.press('Enter');
  await pause(page, 1800);
  await caption(page, 'spyRecord');

  const addButtons = page.locator('#product-grid li button');
  await scrollTo(page, '#products');
  await addButtons.nth(0).click();
  await pause(page, 700);
  await addButtons.nth(3).click();
  await pause(page, 700);
  await page.locator('#cart-link').click();
  await pause(page, 1200);

  // Sous-menu « Test Playwright » → « Vérifier un texte » → clic sur le total du panier
  await caption(page, 'assert');
  const totalBox = await page.locator('#cart-total').boundingBox();
  const assertCenter = { x: Math.max(totalBox.x + 60, 260), y: Math.min(Math.max(totalBox.y, 220), 520) };
  await glide(page, assertCenter.x, assertCenter.y);
  await openRecordMenu(page);
  await pointAt(page, assertCenter, 5, 6);
  await pause(page, 600);
  await page.mouse.click(mouseAt.x, mouseAt.y);
  await pause(page, 900);
  await pointAt(page, assertCenter, 0, 3);
  await pause(page, 700);
  await page.mouse.click(mouseAt.x, mouseAt.y);
  await pause(page, 900);
  await tap(page, page.locator('#cart-total'));
  await pause(page, 1600);
  await caption(page, 'spyRecord');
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

  await caption(page, 'speed');
  await pickOption(page, panel, panel.locator('.compaction mat-select'), 2);
  await pause(page, 2000);

  await shoot(page, 'store-2-replay', () => scrollTo(page, '#products'));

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
  // (ou rouvre le panneau sur l'action en pause, si une cible est introuvable)
  const results = panel.locator('button:has(mat-icon:text("code"))');
  const paused = panel.locator('mat-list-item:not(:first-child) mmn-action.selected'); // la 1re action l'est toujours
  await results.or(paused).first().waitFor({ timeout: 45000 });
  if (await paused.count()) {
    const index = await panel.locator('mmn-action').evaluateAll((els) => els.findIndex((e) => e.classList.contains('selected')));
    throw new Error(`Rejeu en pause sur l'action ${index} : ${await paused.first().innerText()}`);
  }
  await caption(page, 'diff');
  console.log('Différence visuelle :', (await panel.locator('td.mat-column-misMatchPercentage').first().textContent())?.trim());
  await pause(page, 1800);
  await panel.locator('table img').last().click();
  await pause(page, 3500);
  await page.mouse.click(VIEWPORT.width / 2, VIEWPORT.height - 20);
  await pause(page, 1200);
  return openPanel(sw, page);
}

/**
 * Capture étroite, agrandie dans le visuel final : prise en densité 3, dans un navigateur à part (avec
 * l'extension, cette densité fausse la taille du panneau).
 */
async function shootReport(reportPath) {
  const browser = await chromium.launch();
  try {
    const report = await browser.newPage({ viewport: { width: 315, height: 590 }, deviceScaleFactor: 3 });
    await report.goto(pathToFileURL(reportPath).href);
    await report
      .getByRole('heading', { name: /visual comparison|comparaison visuelle/i })
      .first()
      .evaluate((el) => {
        el.style.scrollMarginTop = '14px';
        el.scrollIntoView({ block: 'start', behavior: 'instant' });
      });
    await pause(report, 1500);
    await report.screenshot({ path: join(outDir, 'store-3-report.png') });
    console.log('Capture : store-3-report');
  } finally {
    await browser.close();
  }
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
  if (SHOTS) {
    await shootReport(reportPath);
  }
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
  await sw.evaluate((c) => chrome.storage.local.set(c), { mosaicConfig: config, ...(SHOTS ? { darkMode: true } : {}) });
  const extensionId = new URL(sw.url()).host;
  await page.goto(`chrome-extension://${extensionId}/mosaic/mosaic.html`);
  await page.getByText('Demo shops').first().waitFor();
  await caption(page, 'mosaic');
  await pause(page, 2000);
  await shoot(page, 'store-4-mosaic');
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
const workDir = join(tmpdir(), `tuello-demo-video-${lang}-${Date.now()}`);

const context = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  viewport: VIEWPORT,
  locale: lang === 'fr' ? 'fr-FR' : 'en-US',
  acceptDownloads: true,
  args: [`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`],
  ...(SHOTS ? { colorScheme: 'dark' } : { recordVideo: { dir: join(workDir, 'video'), size: VIEWPORT } })
});

try {
  await hideBrandedProducts(context);
  await context.addInitScript(installCursor);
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
  // Mise au point : SKIP=mocks,json,track,search,form,replay saute les scènes nommées
  const skip = (process.env.SKIP ?? (SHOTS ? 'json,track,form' : '')).split(',');
  if (!skip.includes('mocks')) {
    panel = await sceneMocks(sw, page, panel);
    step('mocks');
  }
  if (!skip.includes('json')) {
    panel = await sceneJson(sw, page, panel);
    step('formateur JSON');
  }
  if (!skip.includes('track')) {
    panel = await sceneTrack(sw, page, panel);
    step('track');
  }
  if (!skip.includes('search')) {
    panel = await sceneSearch(sw, page, panel);
    step('recherche');
  }
  if (!skip.includes('form')) {
    await sceneForm(sw, page);
    step('formulaire');
  }
  if (!skip.includes('replay')) {
    panel = await sceneReplay(sw, page, panel);
    step('rejeu');
    await sceneReport(sw, page, panel, workDir);
    step('rapport');
  }
  await sceneMosaic(sw, page);
  step('mosaïque');
  if (SHOTS) {
    await context.close();
  } else {
    await outro(page);
    step('fin');

    const video = page.video();
    await context.close();
    await mkdir(outDir, { recursive: true });
    const target = join(outDir, `demo-${lang}.webm`);
    await rename(await video.path(), target);
    console.log(`Vidéo : ${target}`);
    exportMp4(target);
  }
} catch (e) {
  await mkdir(outDir, { recursive: true });
  await context
    .pages()[0]
    ?.screenshot({ path: join(outDir, `error-${lang}.png`) })
    .catch(() => {});
  await context.close();
  throw e;
} finally {
  server.close();
  await rm(workDir, { recursive: true, force: true });
}
