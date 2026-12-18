/**
 * Annotation de l'écran pendant l'enregistrement : cadre ou pinceau, pour signaler un élément
 * de la page. Les tracés sont rendus à l'appelant sous forme vectorielle : ils ne figurent ni
 * dans la page, ni sur la capture (voir ScreenshotAnnotation).
 *
 * Comme le menu d'actions (recordMenu.ts), l'outil vit dans la frame top-level, isolé dans un
 * Shadow DOM, et confisque tous les événements au niveau `window` en phase de capture : ni la
 * page ni l'enregistreur ne voient ce que fait l'utilisateur. Le défilement est bloqué, les
 * tracés étant relatifs à ce qui est visible à l'écran.
 */
import { ScreenshotAnnotation } from '../../../src/app/spy-http/models/ScreenshotAnnotation';

export interface AnnotatorTexts {
  hint: string;
  rect: string;
  brush: string;
  undo: string;
  move: string;
  cancel: string;
  validate: string;
}

export interface OpenAnnotatorOptions {
  texts: AnnotatorTexts;
  onValidate: (annotations: ScreenshotAnnotation[]) => void;
  onCancel: () => void;
}

type Tool = 'rect' | 'brush';

interface Point {
  x: number;
  y: number;
}

const HOST_ID = 'tuello-screenshot-annotator';
const SVG_NS = 'http://www.w3.org/2000/svg';
/** En deçà, le geste est un clic et non un tracé */
const DRAG_THRESHOLD_PX = 5;
/** Distance minimale entre deux points du pinceau : allège l'enregistrement */
const BRUSH_STEP_PX = 3;
/** Marge autour de l'élément encadré d'un simple clic */
const ELEMENT_PADDING_PX = 4;

const MOUSE_EVENTS = ['mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout', 'click', 'dblclick', 'auxclick', 'contextmenu', 'pointerover', 'pointerout', 'wheel', 'touchstart', 'touchmove', 'touchend'];
const DRAW_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'];
const KEY_EVENTS = ['keydown', 'keypress', 'keyup'];

const ICONS: Record<string, string> = {
  rect: '<path d="M4 5v14h16V5H4zm14 12H6V7h12v10z"/>',
  brush: '<path d="M7 14c-1.66 0-3 1.34-3 3 0 1.31-1.16 2-2 2 .92 1.22 2.49 2 4 2 2.21 0 4-1.79 4-4 0-1.66-1.34-3-3-3zm13.71-9.37-1.34-1.34a.996.996 0 0 0-1.41 0L9 12.25 11.75 15l8.96-8.96a.996.996 0 0 0 0-1.41z"/>',
  undo: '<path d="M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z"/>',
  move: '<path d="M16 17.01V10h-2v7.01h-3L15 21l4-3.99h-3zM9 3 5 6.99h3V14h2V6.99h3L9 3z"/>'
};

const STYLE = `
:host { all: initial; }
.surface { position: fixed; inset: 0; pointer-events: auto; cursor: crosshair; touch-action: none; box-shadow: inset 0 0 0 3px rgba(255, 182, 30, 0.9); }
svg.drawing { position: fixed; left: 0; top: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.drawing * { fill: none; stroke-linecap: round; stroke-linejoin: round; }
.halo { stroke: rgba(255, 255, 255, 0.85); stroke-width: 7; }
.line { stroke: #e02424; stroke-width: 4; }
.bar {
  position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%); box-sizing: border-box; width: max-content; max-width: 96vw;
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px; padding: 8px 12px; border-radius: 14px; pointer-events: auto; cursor: default;
  background: rgba(18, 48, 60, 0.96); color: #ffffff; font: 500 13px/1.3 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35), inset 0 0 0 1px rgba(255, 255, 255, 0.1); user-select: none;
}
.bar.top { bottom: auto; top: 20px; }
.bar.drawing-in-progress { opacity: 0.25; }
.hint { color: #a9cdd8; font-size: 12px; margin: 0 6px; }
button {
  display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 10px; border: 0; border-radius: 8px; cursor: pointer;
  background: rgba(255, 255, 255, 0.1); color: #e8f3f6; font: inherit; white-space: nowrap;
}
button:hover { background: rgba(255, 255, 255, 0.2); }
button[aria-pressed='true'], button.primary { background: #ffb61e; color: #1a2b31; }
button.primary { font-weight: 700; }
button:disabled { opacity: 0.4; cursor: default; }
button svg { width: 18px; height: 18px; fill: currentColor; }
`;

let host: HTMLDivElement | null = null;
let root: ShadowRoot | null = null;
let options: OpenAnnotatorOptions | null = null;
let drawingEl: SVGSVGElement | null = null;
let barEl: HTMLElement | null = null;

let tool: Tool = 'rect';
/** Tracés terminés, en fractions de la fenêtre */
let annotations: ScreenshotAnnotation[] = [];
/** Geste en cours, en pixels de la fenêtre */
let stroke: Point[] | null = null;

export function isAnnotating(): boolean {
  return !!host;
}

export function openAnnotator(params: OpenAnnotatorOptions): void {
  destroyAnnotator();
  if (!document.documentElement) {
    return;
  }
  // Ouvert depuis une iframe, le menu lui laisse le focus : les touches Entrée et Échap
  // partiraient dans l'iframe au lieu d'arriver ici.
  if (document.activeElement instanceof HTMLIFrameElement) {
    document.activeElement.blur();
    window.focus();
  }

  options = params;
  annotations = [];
  stroke = null;
  tool = 'rect';

  host = document.createElement('div');
  host.id = HOST_ID;
  const style = host.style;
  style.setProperty('all', 'initial', 'important');
  style.setProperty('position', 'fixed', 'important');
  style.setProperty('inset', '0', 'important');
  style.setProperty('z-index', '2147483647', 'important');
  style.setProperty('display', 'block', 'important');

  root = host.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = STYLE;
  root.appendChild(styleEl);

  const surface = document.createElement('div');
  surface.className = 'surface';
  root.appendChild(surface);

  drawingEl = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  drawingEl.setAttribute('class', 'drawing');
  root.appendChild(drawingEl);

  barEl = buildBar(params.texts);
  root.appendChild(barEl);
  document.documentElement.appendChild(host);
  setPanelVisible(false);

  for (const type of [...MOUSE_EVENTS, ...DRAW_EVENTS, ...KEY_EVENTS]) {
    // passive: false : sans quoi le défilement à la molette ne pourrait pas être bloqué
    window.addEventListener(type, guard, { capture: true, passive: false });
  }
  window.addEventListener('resize', resizeListener);
  refresh();
}

/** Referme l'outil sans rien enregistrer ni prévenir l'appelant */
export function destroyAnnotator(): void {
  if (!host) {
    return;
  }
  for (const type of [...MOUSE_EVENTS, ...DRAW_EVENTS, ...KEY_EVENTS]) {
    window.removeEventListener(type, guard, true);
  }
  window.removeEventListener('resize', resizeListener);
  setPanelVisible(true);
  host.remove();
  host = null;
  root = null;
  options = null;
  drawingEl = null;
  barEl = null;
  annotations = [];
  stroke = null;
}

/** Le panneau Tuello, s'il est ouvert, masquerait une partie de la page absente de la capture */
function setPanelVisible(visible: boolean): void {
  const panel = document.getElementById('iframeTuello');
  if (visible) {
    panel?.style.removeProperty('visibility');
  } else {
    panel?.style.setProperty('visibility', 'hidden', 'important');
  }
}

/** Les captures automatiques (appel HTTP stabilisé) peuvent survenir pendant l'annotation */
export function setAnnotatorHiddenForCapture(hidden: boolean): void {
  host?.style.setProperty('visibility', hidden ? 'hidden' : 'visible', 'important');
}

function buildBar(texts: AnnotatorTexts): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'bar';
  bar.setAttribute('role', 'toolbar');

  const addButton = (action: string, label: string, iconOnly = false) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = action;
    button.title = label;
    button.setAttribute('aria-label', label);
    if (ICONS[action]) {
      button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[action]}</svg>`;
    }
    if (!iconOnly) {
      button.append(label);
    }
    bar.appendChild(button);
    return button;
  };

  addButton('rect', texts.rect);
  addButton('brush', texts.brush);
  addButton('undo', texts.undo, true);
  addButton('move', texts.move, true);
  const hint = document.createElement('span');
  hint.className = 'hint';
  hint.textContent = texts.hint;
  bar.appendChild(hint);
  addButton('cancel', texts.cancel);
  addButton('validate', texts.validate).classList.add('primary');
  return bar;
}

function runAction(action: string): void {
  switch (action) {
    case 'rect':
    case 'brush':
      tool = action;
      break;
    case 'undo':
      annotations.pop();
      break;
    case 'move':
      // La barre peut recouvrir l'élément à signaler
      barEl?.classList.toggle('top');
      break;
    case 'cancel': {
      const callback = options?.onCancel;
      destroyAnnotator();
      callback?.();
      return;
    }
    case 'validate': {
      if (!annotations.length) {
        return;
      }
      const callback = options?.onValidate;
      const result = annotations;
      destroyAnnotator();
      callback?.(result);
      return;
    }
  }
  refresh();
}

function guard(e: Event): void {
  if (e.cancelable) {
    e.preventDefault();
  }
  e.stopImmediatePropagation();
  if (!e.isTrusted) {
    return;
  }

  if (e.type === 'keydown') {
    onKeyDown(e as KeyboardEvent);
  } else if (e.type === 'click') {
    const action = buttonAction(e);
    if (action) {
      runAction(action);
    }
  } else if (DRAW_EVENTS.includes(e.type)) {
    onPointer(e as PointerEvent);
  }
}

/** Action du bouton visé : l'événement étant intercepté sur `window`, sa cible est l'hôte du Shadow DOM */
function buttonAction(e: Event): string | undefined {
  const button = e.composedPath().find((node) => node instanceof HTMLButtonElement) as HTMLButtonElement | undefined;
  return button && !button.disabled ? button.dataset.action : undefined;
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.repeat) {
    return;
  }
  if (e.key === 'Escape') {
    runAction('cancel');
  } else if (e.key === 'Enter') {
    runAction('validate');
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    runAction('undo');
  }
}

function onPointer(e: PointerEvent): void {
  const point = { x: clamp(e.clientX, window.innerWidth), y: clamp(e.clientY, window.innerHeight) };

  if (e.type === 'pointerdown') {
    if (e.isPrimary && e.button === 0 && !(barEl && e.composedPath().includes(barEl))) {
      stroke = [point];
    }
    return;
  }
  if (!stroke || !e.isPrimary) {
    return;
  }
  if (e.type === 'pointercancel') {
    stroke = null;
    refresh();
    return;
  }

  // Bouton relâché hors de la fenêtre : le pointerup n'est jamais arrivé
  const released = e.type === 'pointerup' || (e.buttons & 1) === 0;
  if (tool === 'rect') {
    stroke = [stroke[0], point];
  } else {
    const last = stroke[stroke.length - 1];
    if (Math.hypot(point.x - last.x, point.y - last.y) >= BRUSH_STEP_PX) {
      stroke.push(point);
    }
  }
  if (released) {
    finishStroke();
  }
  refresh();
}

function finishStroke(): void {
  const points = stroke ?? [];
  stroke = null;
  const start = points[0];
  if (!start) {
    return;
  }
  const isDrag = points.some((p) => Math.hypot(p.x - start.x, p.y - start.y) >= DRAG_THRESHOLD_PX);

  if (tool === 'brush') {
    if (isDrag) {
      annotations.push({ type: 'brush', points: points.map((p): [number, number] => [ratio(p.x, window.innerWidth), ratio(p.y, window.innerHeight)]) });
    }
    return;
  }
  const box = isDrag ? boxOf(start, points[points.length - 1]) : elementBox(start);
  if (box) {
    annotations.push({
      type: 'rect',
      x: ratio(box.x, window.innerWidth),
      y: ratio(box.y, window.innerHeight),
      width: ratio(box.width, window.innerWidth),
      height: ratio(box.height, window.innerHeight)
    });
  }
}

function boxOf(a: Point, b: Point) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** Simple clic avec l'outil cadre : encadre l'élément de la page situé sous le curseur */
function elementBox(point: Point) {
  const element = document.elementsFromPoint(point.x, point.y).find((el) => el !== host);
  // Le contenu d'une iframe n'est pas accessible : l'encadrer en entier ne désignerait rien
  if (!element || element === document.body || element === document.documentElement || element instanceof HTMLIFrameElement) {
    return null;
  }
  const rect = element.getBoundingClientRect();
  return boxOf(
    { x: clamp(rect.left - ELEMENT_PADDING_PX, window.innerWidth), y: clamp(rect.top - ELEMENT_PADDING_PX, window.innerHeight) },
    { x: clamp(rect.right + ELEMENT_PADDING_PX, window.innerWidth), y: clamp(rect.bottom + ELEMENT_PADDING_PX, window.innerHeight) }
  );
}

function clamp(value: number, max: number): number {
  return Math.min(Math.max(value, 0), max);
}

/** Quatre décimales : précis au quart de pixel près, sans alourdir l'enregistrement */
function ratio(value: number, size: number): number {
  return Math.round((value / size) * 10000) / 10000;
}

/** La page se réorganise : les tracés ne désignent plus les bons éléments */
function resizeListener(): void {
  annotations = [];
  stroke = null;
  refresh();
}

function refresh(): void {
  if (!root || !drawingEl) {
    return;
  }
  drawingEl.innerHTML = '';
  const width = window.innerWidth;
  const height = window.innerHeight;
  for (const annotation of annotations) {
    if (annotation.type === 'rect') {
      drawRect({ x: annotation.x * width, y: annotation.y * height, width: annotation.width * width, height: annotation.height * height });
    } else {
      drawLine(annotation.points.map(([x, y]) => ({ x: x * width, y: y * height })));
    }
  }
  if (stroke && stroke.length > 1) {
    if (tool === 'rect') {
      drawRect(boxOf(stroke[0], stroke[1]));
    } else {
      drawLine(stroke);
    }
  }

  barEl?.classList.toggle('drawing-in-progress', !!stroke && stroke.length > 1);
  root.querySelectorAll<HTMLButtonElement>('button').forEach((button) => {
    const action = button.dataset.action;
    if (action === 'rect' || action === 'brush') {
      button.setAttribute('aria-pressed', String(action === tool));
    } else if (action === 'undo' || action === 'validate') {
      button.disabled = !annotations.length;
    }
  });
}

function drawRect(box: { x: number; y: number; width: number; height: number }): void {
  appendShape('rect', { x: box.x, y: box.y, width: box.width, height: box.height, rx: 4 });
}

function drawLine(points: Point[]): void {
  appendShape('polyline', { points: points.map((p) => `${p.x},${p.y}`).join(' ') });
}

/** Trait rouge sur liseré blanc : visible quel que soit le fond de la page */
function appendShape(tag: string, attributes: Record<string, string | number>): void {
  for (const className of ['halo', 'line']) {
    const shape = document.createElementNS(SVG_NS, tag);
    shape.setAttribute('class', className);
    Object.keys(attributes).forEach((name) => shape.setAttribute(name, String(attributes[name])));
    drawingEl?.appendChild(shape);
  }
}
