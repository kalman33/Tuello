/**
 * Menu circulaire des actions d'enregistrement (⌥⇧M sur macOS, Alt+Maj+M ailleurs).
 *
 * Affiché uniquement dans la frame top-level : c'est elle que Tuello masque avant chaque
 * capture (message PREPARE_REPORT_CAPTURE), et un seul menu doit exister quelle que soit la frame qui a reçu
 * le raccourci. La logique d'enregistrement (ce que fait chaque action, le mode « armé »
 * partagé entre frames) vit dans uirecorder.ts : ce module ne gère que l'affichage et la
 * sélection.
 *
 * Il ne doit jamais interférer avec l'enregistrement :
 * - il est isolé dans un Shadow DOM (aucun style de la page ne l'atteint, et inversement) ;
 * - tant qu'il est ouvert, un voile transparent couvre la page et tous les événements de
 *   pointeur et de clavier sont interceptés au niveau `window`, en phase de capture : ni la
 *   page ni les écouteurs de l'enregistreur (posés sur `document`) ne les reçoivent.
 */

export type RecordMenuActionId = 'screenshot' | 'annotate' | 'comment' | 'label' | 'image' | 'assertText' | 'assertVisible' | 'testStart';

interface RecordMenuEntry {
  /** Libellé affiché au centre du menu au survol */
  label: string;
  /** Précision affichée sous le libellé (raccourci direct, « puis cliquez l'élément »...) */
  detail: string;
  /** Contenu SVG (viewBox 24×24) */
  icon: string;
}

export interface RecordMenuAction extends RecordMenuEntry {
  id: RecordMenuActionId;
}

/** Entrée qui ouvre un sous-menu à la place du menu, au même endroit */
export interface RecordMenuGroup extends RecordMenuEntry {
  children: RecordMenuAction[];
}

export type RecordMenuItem = RecordMenuAction | RecordMenuGroup;

export interface RecordMenuTexts {
  title: string;
  subtitle: string;
  footer: string;
  /** Pied du sous-menu : Échap y ramène au menu principal */
  groupFooter: string;
}

const HOST_ID = 'tuello-record-menu';
/** Rayon du cercle sur lequel sont posées les actions */
const RADIUS = 104;
/** En deçà, le curseur est au centre : aucune action visée */
const DEAD_ZONE = 34;
/** Distance minimale entre le centre du menu et le bord de la fenêtre */
const EDGE_MARGIN = 150;
const POINTER_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu'];
const KEY_EVENTS = ['keydown', 'keypress', 'keyup'] as const;

const STYLE = `
:host { all: initial; }
.backdrop {
  position: fixed; inset: 0; pointer-events: auto; cursor: default;
  background: radial-gradient(circle at var(--x) var(--y), rgba(8, 28, 36, 0.22), rgba(8, 28, 36, 0) 340px);
  opacity: 0; transition: opacity 0.14s ease-out;
}
.open .backdrop { opacity: 1; }
.menu { position: fixed; left: var(--x); top: var(--y); width: 0; height: 0; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.ring {
  position: absolute; left: -142px; top: -142px; width: 284px; height: 284px; border-radius: 50%;
  background: radial-gradient(circle, rgba(24, 62, 76, 0.94) 0 60px, rgba(18, 48, 60, 0.9) 61px 100%);
  backdrop-filter: blur(8px);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.38), inset 0 0 0 1px rgba(255, 255, 255, 0.09);
  transform: scale(0.55); opacity: 0;
  transition: transform 0.18s cubic-bezier(0.2, 0.9, 0.3, 1.25), opacity 0.12s ease-out;
}
.open .ring { transform: scale(1); opacity: 1; }
.item {
  position: absolute; left: 0; top: 0; width: 52px; height: 52px; margin: -26px 0 0 -26px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: linear-gradient(160deg, #2a7189, #1f586c); color: #e8f3f6;
  box-shadow: 0 3px 8px rgba(0, 0, 0, 0.32), inset 0 0 0 1px rgba(255, 255, 255, 0.14);
  transform: translate(0, 0) scale(0.3); opacity: 0;
  transition: transform 0.22s cubic-bezier(0.2, 0.9, 0.3, 1.3) var(--delay), opacity 0.16s ease-out var(--delay), background 0.12s, color 0.12s, box-shadow 0.12s;
}
.open .item { transform: translate(var(--tx), var(--ty)) scale(1); opacity: 1; }
.open .item.active {
  transform: translate(var(--tx), var(--ty)) scale(1.17);
  background: linear-gradient(160deg, #ffc84a, #ffb61e); color: #1a2b31;
  box-shadow: 0 0 0 5px rgba(255, 182, 30, 0.25), 0 6px 16px rgba(0, 0, 0, 0.36);
}
.item svg { width: 24px; height: 24px; fill: currentColor; }
.key {
  position: absolute; right: -3px; bottom: -3px; min-width: 17px; height: 17px; padding: 0 3px; box-sizing: border-box;
  border-radius: 9px; background: #0d2730; color: #a9cdd8; font: 700 10px/17px system-ui, sans-serif; text-align: center;
  box-shadow: 0 0 0 2px rgba(18, 48, 60, 1);
}
.item.active .key { background: #1a2b31; color: #ffc84a; }
.center {
  position: absolute; left: -60px; top: -60px; width: 120px; height: 120px; border-radius: 50%; box-sizing: border-box; padding: 10px;
  display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center;
  opacity: 0; transition: opacity 0.16s ease-out 0.05s;
}
.open .center { opacity: 1; }
.label { color: #ffffff; font: 600 13px/1.25 system-ui, sans-serif; }
.detail { color: #a9cdd8; font: 400 10.5px/1.3 system-ui, sans-serif; margin-top: 5px; }
.center.idle .label { color: #ffb61e; letter-spacing: 0.04em; }
.pointer {
  position: absolute; left: -4px; top: -4px; width: 8px; height: 8px; border-radius: 50%;
  background: #ffb61e; box-shadow: 0 0 8px rgba(255, 182, 30, 0.8);
  transform: rotate(var(--a)) translate(66px); opacity: 0; transition: opacity 0.1s;
}
.pointer.visible { opacity: 1; }
.footer {
  position: absolute; left: -180px; width: 360px; top: 150px; text-align: center;
  color: #ffffff; font: 500 11px/1.4 system-ui, sans-serif; text-shadow: 0 1px 3px rgba(0, 0, 0, 0.7);
  opacity: 0; transition: opacity 0.2s ease-out 0.1s;
}
.open .footer { opacity: 0.9; }
.notice {
  position: fixed; top: 14px; left: 50%; transform: translate(-50%, -8px); max-width: 80vw;
  display: flex; align-items: center; gap: 10px; padding: 9px 16px; border-radius: 22px;
  background: rgba(18, 48, 60, 0.95); color: #ffffff; font: 500 13px/1.35 system-ui, sans-serif;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3), inset 0 0 0 1px rgba(255, 255, 255, 0.1);
  white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity 0.18s, transform 0.18s;
}
.notice.visible { opacity: 1; transform: translate(-50%, 0); }
.notice .dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: #ffb61e; }
.notice.armed .dot { animation: pulse 1.1s ease-in-out infinite; }
.notice kbd {
  display: inline-block; padding: 1px 6px; margin: 0 1px; border-radius: 4px; background: #0d2730; color: #ffc84a;
  font: 700 12px/1.4 system-ui, sans-serif; box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.12);
}
.notice small { color: #a9cdd8; font-size: 11.5px; }
@keyframes pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(255, 182, 30, 0.7); } 50% { box-shadow: 0 0 0 6px rgba(255, 182, 30, 0); } }
@media (prefers-reduced-motion: reduce) {
  .ring, .item, .center, .footer, .backdrop, .notice { transition: none; }
  .notice.armed .dot { animation: none; }
}
`;

// La miniature de navigation peut démarrer avant la création du bandeau.
let hiddenForCapture = false;
let host: HTMLDivElement | null = null;
let root: ShadowRoot | null = null;
let container: HTMLDivElement | null = null;
let noticeEl: HTMLDivElement | null = null;

let items: RecordMenuItem[] = [];
/** Entrées du menu principal, à rétablir en quittant un sous-menu */
let rootItems: RecordMenuItem[] = [];
/** Sous-menu affiché, null dans le menu principal */
let openGroup: RecordMenuGroup | null = null;
let itemEls: HTMLElement[] = [];
let centerEl: HTMLElement | null = null;
let pointerEl: HTMLElement | null = null;
let texts: RecordMenuTexts = { title: 'Tuello', subtitle: '', footer: '', groupFooter: '' };
let onSelect: ((id: RecordMenuActionId) => void) | null = null;
let onClose: (() => void) | null = null;
let isToggleKey: (e: { key: string; code: string; altKey: boolean; shiftKey: boolean }) => boolean = () => false;

let menuOpen = false;
let center = { x: 0, y: 0 };
let hovered = -1;

let armedNotice: string | null = null;
let hintNotice: string | null = null;
let hintTimeoutId: ReturnType<typeof setTimeout> | null = null;

function ensureHost(): boolean {
  if (host?.isConnected && root) {
    return true;
  }
  const parent = document.documentElement;
  if (!parent) {
    return false;
  }
  host = document.createElement('div');
  host.id = HOST_ID;
  const style = host.style;
  style.setProperty('all', 'initial', 'important');
  style.setProperty('position', 'fixed', 'important');
  style.setProperty('inset', '0', 'important');
  style.setProperty('z-index', '2147483647', 'important');
  style.setProperty('pointer-events', 'none', 'important');
  style.setProperty('display', hiddenForCapture ? 'none' : 'block', 'important');
  root = host.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = STYLE;
  root.appendChild(styleEl);
  container = document.createElement('div');
  root.appendChild(container);
  noticeEl = document.createElement('div');
  noticeEl.className = 'notice';
  root.appendChild(noticeEl);
  parent.appendChild(host);
  return true;
}

function svg(content: string): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${content}</svg>`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function render(): void {
  if (!container) {
    return;
  }
  container.innerHTML = '';
  container.classList.remove('open');
  container.style.setProperty('--x', `${center.x}px`);
  container.style.setProperty('--y', `${center.y}px`);

  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  container.appendChild(backdrop);

  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  container.appendChild(menu);

  const ring = document.createElement('div');
  ring.className = 'ring';
  menu.appendChild(ring);

  pointerEl = document.createElement('div');
  pointerEl.className = 'pointer';
  menu.appendChild(pointerEl);

  itemEls = items.map((item, index) => {
    const angle = itemAngle(index);
    const el = document.createElement('div');
    el.className = 'item';
    el.setAttribute('role', 'menuitem');
    el.setAttribute('aria-label', item.label);
    el.style.setProperty('--tx', `${Math.round(Math.cos(angle) * RADIUS)}px`);
    el.style.setProperty('--ty', `${Math.round(Math.sin(angle) * RADIUS)}px`);
    el.style.setProperty('--delay', `${index * 18}ms`);
    el.innerHTML = `${svg(item.icon)}<span class="key">${index + 1}</span>`;
    menu.appendChild(el);
    return el;
  });

  centerEl = document.createElement('div');
  centerEl.className = 'center';
  menu.appendChild(centerEl);

  const footer = document.createElement('div');
  footer.className = 'footer';
  footer.textContent = openGroup ? texts.groupFooter : texts.footer;
  menu.appendChild(footer);

  updateCenter();
  // Laisse le navigateur peindre l'état initial pour que l'animation d'ouverture joue
  requestAnimationFrame(() => requestAnimationFrame(() => container?.classList.add('open')));
}

/** Première action en haut, puis dans le sens des aiguilles d'une montre */
function itemAngle(index: number): number {
  return -Math.PI / 2 + (index * 2 * Math.PI) / items.length;
}

function updateCenter(): void {
  if (!centerEl) {
    return;
  }
  const item = items[hovered];
  centerEl.classList.toggle('idle', !item);
  centerEl.innerHTML = item
    ? `<div class="label">${escapeHtml(item.label)}</div><div class="detail">${escapeHtml(item.detail)}</div>`
    : `<div class="label">${escapeHtml(openGroup?.label ?? texts.title)}</div><div class="detail">${escapeHtml(texts.subtitle)}</div>`;
  itemEls.forEach((el, index) => el.classList.toggle('active', index === hovered));
}

function setHovered(index: number): void {
  if (index === hovered) {
    return;
  }
  hovered = index;
  updateCenter();
}

function hoverFromPoint(clientX: number, clientY: number): void {
  const dx = clientX - center.x;
  const dy = clientY - center.y;
  if (Math.hypot(dx, dy) < DEAD_ZONE) {
    pointerEl?.classList.remove('visible');
    setHovered(-1);
    return;
  }
  // Sélection par direction (menu « à gestes ») : inutile de viser précisément l'icône,
  // il suffit de glisser le curseur vers elle, aussi loin qu'on veut.
  const angle = Math.atan2(dy, dx);
  pointerEl?.style.setProperty('--a', `${angle}rad`);
  pointerEl?.classList.add('visible');
  const step = (2 * Math.PI) / items.length;
  const normalized = (angle + Math.PI / 2 + step / 2 + 4 * Math.PI) % (2 * Math.PI);
  setHovered(Math.floor(normalized / step) % items.length);
}

function select(index: number): void {
  const item = items[index];
  if (item && 'children' in item) {
    showGroup(item);
    return;
  }
  const handler = onSelect;
  closeRecordMenu();
  if (item && 'id' in item && handler) {
    handler(item.id);
  }
}

/** Affiche un sous-menu à la place du menu, ou le menu principal (null) */
function showGroup(group: RecordMenuGroup | null): void {
  openGroup = group;
  items = group ? group.children : rootItems;
  hovered = -1;
  render();
}

/** Quitte le sous-menu, ou ferme le menu principal */
function back(): void {
  if (openGroup) {
    showGroup(null);
  } else {
    closeRecordMenu();
  }
}

/** Neutralise l'événement : ni la page ni les écouteurs de l'enregistreur ne le verront */
function swallow(e: Event): void {
  if (e.cancelable) {
    e.preventDefault();
  }
  e.stopImmediatePropagation();
}

function pointerGuard(e: Event): void {
  swallow(e);
  const mouse = e as MouseEvent;
  if (e.type === 'contextmenu') {
    back();
    // detail > 1 : le second clic d'un double-clic choisirait à l'aveugle dans le sous-menu
  } else if (e.type === 'click' && mouse.button === 0 && mouse.detail <= 1) {
    hoverFromPoint(mouse.clientX, mouse.clientY);
    if (hovered >= 0) {
      select(hovered);
    } else {
      back();
    }
  }
}

function moveListener(e: MouseEvent): void {
  hoverFromPoint(e.clientX, e.clientY);
}

function keyGuard(e: KeyboardEvent): void {
  swallow(e);
  if (e.type === 'keydown') {
    handleRecordMenuKey(e);
  }
}

function blurListener(): void {
  closeRecordMenu();
}

function addGuards(): void {
  for (const type of POINTER_EVENTS) {
    window.addEventListener(type, pointerGuard, true);
  }
  for (const type of KEY_EVENTS) {
    window.addEventListener(type, keyGuard, true);
  }
  window.addEventListener('mousemove', moveListener, true);
  window.addEventListener('blur', blurListener);
}

function removeGuards(): void {
  for (const type of POINTER_EVENTS) {
    window.removeEventListener(type, pointerGuard, true);
  }
  for (const type of KEY_EVENTS) {
    window.removeEventListener(type, keyGuard, true);
  }
  window.removeEventListener('mousemove', moveListener, true);
  window.removeEventListener('blur', blurListener);
}

export interface OpenRecordMenuOptions {
  /** Position du curseur, en coordonnées du viewport de la frame top-level */
  x: number;
  y: number;
  items: RecordMenuItem[];
  texts: RecordMenuTexts;
  onSelect: (id: RecordMenuActionId) => void;
  onClose?: () => void;
  /** Le raccourci d'ouverture referme le menu s'il est déjà ouvert */
  isToggleKey?: (e: { key: string; code: string; altKey: boolean; shiftKey: boolean }) => boolean;
}

export function openRecordMenu(options: OpenRecordMenuOptions): void {
  if (!ensureHost()) {
    return;
  }
  if (menuOpen) {
    closeRecordMenu();
  }
  items = options.items;
  rootItems = options.items;
  openGroup = null;
  texts = options.texts;
  onSelect = options.onSelect;
  onClose = options.onClose ?? null;
  isToggleKey = options.isToggleKey ?? (() => false);
  hovered = -1;
  const width = window.innerWidth;
  const height = window.innerHeight;
  center = {
    x: Math.round(Math.min(Math.max(options.x, Math.min(EDGE_MARGIN, width / 2)), Math.max(width - EDGE_MARGIN, width / 2))),
    y: Math.round(Math.min(Math.max(options.y, Math.min(EDGE_MARGIN, height / 2)), Math.max(height - EDGE_MARGIN - 30, height / 2)))
  };
  menuOpen = true;
  render();
  addGuards();
  updateNotice();
}

export function closeRecordMenu(): void {
  if (!menuOpen) {
    return;
  }
  menuOpen = false;
  removeGuards();
  if (container) {
    container.classList.remove('open');
    container.innerHTML = '';
  }
  itemEls = [];
  centerEl = null;
  pointerEl = null;
  onSelect = null;
  const callback = onClose;
  onClose = null;
  updateNotice();
  callback?.();
}

export function isRecordMenuOpen(): boolean {
  return menuOpen;
}

/**
 * Touche reçue pendant que le menu est ouvert, directement ou relayée depuis une iframe qui
 * avait le focus (le menu, lui, est toujours dans la frame top-level).
 */
export function handleRecordMenuKey(e: { key: string; code: string; altKey: boolean; shiftKey: boolean }): void {
  if (!menuOpen) {
    return;
  }
  if (isToggleKey(e)) {
    closeRecordMenu();
    return;
  }
  if (e.key === 'Escape') {
    back();
    return;
  }
  // `code` plutôt que `key` : sur un clavier AZERTY les chiffres demandent Maj
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1] ?? (/^[1-9]$/.test(e.key) ? e.key : undefined);
  if (digit) {
    const index = Number(digit) - 1;
    if (index < items.length) {
      select(index);
    }
    return;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    if (hovered >= 0) {
      select(hovered);
    }
    return;
  }
  if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
    setHovered((hovered + 1 + items.length) % items.length);
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
    setHovered(hovered <= 0 ? items.length - 1 : hovered - 1);
  }
}

function updateNotice(): void {
  if (!noticeEl) {
    return;
  }
  // Le menu ouvert se suffit à lui-même ; le mode armé prime sur l'astuce de démarrage
  const html = menuOpen ? null : (armedNotice ?? hintNotice);
  noticeEl.classList.toggle('armed', !!armedNotice);
  if (html) {
    noticeEl.innerHTML = `<span class="dot"></span><span>${html}</span>`;
  }
  noticeEl.classList.toggle('visible', !!html);
}

/**
 * Bandeau du mode armé (« Prochain clic : ... »), ou null pour le retirer.
 * @param html contenu déjà échappé par l'appelant (peut contenir des <kbd>)
 */
export function setRecordMenuArmedNotice(html: string | null): void {
  if (html && !ensureHost()) {
    return;
  }
  armedNotice = html;
  updateNotice();
}

/** Astuce affichée au démarrage de l'enregistrement. `html` est déjà échappé par l'appelant. */
export function showRecordMenuHint(html: string, durationMs: number): void {
  if (!ensureHost()) {
    return;
  }
  hintNotice = html;
  updateNotice();
  if (hintTimeoutId) {
    clearTimeout(hintTimeoutId);
  }
  hintTimeoutId = setTimeout(() => {
    hintNotice = null;
    hintTimeoutId = null;
    updateNotice();
  }, durationMs);
}

/**
 * Masque tout l'affichage (menu, bandeau) le temps d'une capture d'écran, sans fermer le
 * menu. Indique si une peinture est nécessaire avant la capture.
 */
export function setRecordMenuHiddenForCapture(hidden: boolean): boolean {
  hiddenForCapture = hidden;
  host?.style.setProperty('display', hidden ? 'none' : 'block', 'important');
  return menuOpen || !!armedNotice || !!hintNotice;
}

/** Fin d'enregistrement : plus aucune trace du menu dans la page */
export function destroyRecordMenu(): void {
  closeRecordMenu();
  armedNotice = null;
  hintNotice = null;
  if (hintTimeoutId) {
    clearTimeout(hintTimeoutId);
    hintTimeoutId = null;
  }
  host?.remove();
  host = null;
  root = null;
  container = null;
  noticeEl = null;
}
