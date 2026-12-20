/**
 * Mémoire de formulaires, côté page : lit les champs visibles de la frame, puis les
 * restitue comme le ferait un utilisateur (focus, saisie, change, blur, champ par champ).
 *
 * Deux règles :
 * - ne jamais écrire dans un champ dont on n'est pas sûr : un champ introuvable est compté
 *   comme tel, jamais remplacé par le champ qui se trouve à sa place ;
 * - ne jamais valider le formulaire : aucun bouton n'est cliqué, la touche Entrée n'est
 *   jamais envoyée.
 *
 * Le stockage et l'orchestration entre frames sont dans background/formMemoryStore.ts.
 */
import { FormCaptureResult, FormFieldIdentity, FormFieldKind, FormFieldRecord, FormFillResult } from '../../../src/app/core/form-memory/form-memory.models';
import { isGeneratedId } from './cssSelector';
import { normalizeLabel } from './labelSelector';
import { isVisible } from './targetDescriptor';

/** Un champ dépendant (ville chargée après le code postal) est attendu tant que le remplissage progresse */
const STALLED_TIMEOUT_MS = 4000;
const FILL_TIMEOUT_MS = 20000;
const POLL_MS = 150;
/** Délai laissé à la page pour réagir à la dernière saisie, avant de vérifier qu'elle n'a rien effacé */
const SETTLE_MS = 500;
const VERIFY_ROUNDS = 2;
/** Ouverture d'une liste non native, et propositions d'une saisie assistée */
const OPTIONS_TIMEOUT_MS = 1500;
/** Essais avant de renoncer à un champ qui refuse la valeur */
const MAX_ATTEMPTS = 2;
const MAX_LABEL_LENGTH = 120;
const FLASH_MS = 900;
/** Durée d'appui d'un clic */
const PRESS_MS = 40;

const NATIVE_FIELDS = 'input, textarea, select';
const CUSTOM_CHECKS = '[role="checkbox"], [role="switch"], [role="radio"]';
const CUSTOM_COMBOBOXES = '[role="combobox"], button[aria-haspopup="listbox"]';
const FIELD_SELECTOR = `${NATIVE_FIELDS}, ${CUSTOM_CHECKS}, ${CUSTOM_COMBOBOXES}, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]`;

const IGNORED_INPUT_TYPES = ['password', 'file', 'hidden', 'submit', 'button', 'reset', 'image'];
/** Types dont la valeur ne se tape pas au clavier caractère par caractère */
const PICKER_INPUT_TYPES = ['date', 'time', 'datetime-local', 'month', 'week', 'color', 'range'];
/** Liste non native sans choix : son texte est une invite (Material, Radix, PrimeNG) */
const PLACEHOLDER_SELECTOR = '[data-placeholder], .mat-mdc-select-empty, .p-placeholder';

interface Field {
  element: HTMLElement;
  kind: FormFieldKind;
  identity: FormFieldIdentity;
  /** Identité sous forme comparable */
  key: string;
}

type Outcome = 'done' | 'wait' | 'failed';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(read: () => T | null | undefined | false, timeoutMs: number): Promise<T | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) {
      return value;
    }
    if (Date.now() >= deadline) {
      return null;
    }
    await sleep(50);
  }
}

/* ---------- Recensement des champs ---------- */

/** Document et shadow roots ouverts (composants web) */
function collectRoots(root: Document | ShadowRoot = document): (Document | ShadowRoot)[] {
  const roots = [root];
  root.querySelectorAll('*').forEach((element) => {
    if (element.shadowRoot) {
      roots.push(...collectRoots(element.shadowRoot));
    }
  });
  return roots;
}

function isPassword(element: Element): boolean {
  // « Afficher le mot de passe » passe le champ en type="text"
  return element instanceof HTMLInputElement && (element.type === 'password' || /\b(current|new)-password\b/.test(element.autocomplete));
}

function fieldKind(element: HTMLElement): FormFieldKind | null {
  if (element instanceof HTMLSelectElement) {
    return 'select';
  }
  if (element instanceof HTMLTextAreaElement) {
    return element.readOnly ? null : 'text';
  }
  if (element instanceof HTMLInputElement) {
    if (element.type === 'checkbox') {
      return 'check';
    }
    if (element.type === 'radio') {
      return 'radio';
    }
    if (IGNORED_INPUT_TYPES.includes(element.type) || isPassword(element)) {
      return null;
    }
    if (element.readOnly) {
      return element.matches(CUSTOM_COMBOBOXES) ? 'combobox' : null;
    }
    return 'text';
  }
  const role = element.getAttribute('role');
  if (role === 'checkbox' || role === 'switch') {
    return 'check';
  }
  if (role === 'radio') {
    return 'radio';
  }
  return element.matches(CUSTOM_COMBOBOXES) ? 'combobox' : 'editable';
}

function isUsable(element: HTMLElement, kind: FormFieldKind): boolean {
  if (element.matches(':disabled, [aria-disabled="true"], [aria-hidden="true"]')) {
    return false;
  }
  if (isVisible(element)) {
    return true;
  }
  // Case redessinée par la page : l'élément natif est masqué, son libellé est visible
  const labels = kind === 'check' || kind === 'radio' ? (element as HTMLInputElement).labels : null;
  return !!labels && Array.from(labels).some((label) => isVisible(label));
}

/** Texte d'un libellé, sans les champs qu'il entoure ni les décorations (astérisque, icône) */
function labelText(label: Element): string {
  const clone = label.cloneNode(true) as Element;
  clone.querySelectorAll('input, select, textarea, button, [aria-hidden="true"], [role="listbox"], [role="combobox"]').forEach((child) => child.remove());
  return normalizeLabel(clone.textContent);
}

/** Texte affiché, sans l'espace de largeur nulle qui réserve la hauteur d'une liste vide (MUI) */
function displayedText(element: HTMLElement): string {
  return normalizeLabel((element instanceof HTMLInputElement ? element.value : element.innerText)?.replace(/\u200b/g, ''));
}

function identityLabel(element: HTMLElement, kind: FormFieldKind): string {
  const root = element.getRootNode() as Document | ShadowRoot;
  const labelledBy = (element.getAttribute('aria-labelledby') || '')
    .split(/\s+/)
    .map((id) => (id ? root.getElementById?.(id) : null))
    // Certaines listes se désignent aussi par leur valeur affichée, qui change
    .filter((label) => !!label && !element.contains(label))
    .map((label) => labelText(label))
    .join(' ');
  if (labelledBy.trim()) {
    return normalizeLabel(labelledBy);
  }
  const ariaLabel = normalizeLabel(element.getAttribute('aria-label'));
  if (ariaLabel && !(kind === 'combobox' && ariaLabel === displayedText(element))) {
    return ariaLabel;
  }
  const labels = (element as HTMLInputElement).labels;
  if (labels?.length) {
    return normalizeLabel(Array.from(labels).map(labelText).join(' '));
  }
  // Case ou bouton radio non natif : son libellé est son contenu
  return (kind === 'check' || kind === 'radio') && !(element instanceof HTMLInputElement) ? labelText(element) : '';
}

/** Noms et identifiants numérotés dans l'ordre d'affichage : `ng.form6` (ngModel), `«r1»` (React), `mui-12` */
const GENERATED_NAME = /^(ng\.form\d|«|mui-\d)/;

function stable(value: string | null): string | undefined {
  return value && !isGeneratedId(value) && !GENERATED_NAME.test(value) ? value : undefined;
}

function identify(element: HTMLElement, kind: FormFieldKind): FormFieldIdentity {
  const checkable = kind === 'check' || kind === 'radio';
  return {
    tag: element.tagName.toLowerCase(),
    type: element instanceof HTMLInputElement ? element.type : undefined,
    id: stable(element.id),
    name: stable(element.getAttribute('name')),
    control: element.getAttribute('formcontrolname') || element.getAttribute('data-testid') || undefined,
    label: identityLabel(element, kind).slice(0, MAX_LABEL_LENGTH) || undefined,
    placeholder: normalizeLabel(element.getAttribute('placeholder')) || undefined,
    option: checkable ? element.getAttribute('value') || undefined : undefined
  };
}

function identityKey(kind: FormFieldKind, identity: FormFieldIdentity): string {
  const { tag, type, id, name, control, label, placeholder, option } = identity;
  return JSON.stringify([kind, tag, type, id, name, control, label, placeholder, option].map((part) => part ?? null));
}

/** Champs utilisables de la frame, dans l'ordre de la page */
function collectFields(roots: (Document | ShadowRoot)[] = collectRoots()): Field[] {
  const fields: Field[] = [];
  for (const root of roots) {
    root.querySelectorAll<HTMLElement>(FIELD_SELECTOR).forEach((element) => {
      const kind = fieldKind(element);
      if (!kind || !isUsable(element, kind)) {
        return;
      }
      const identity = identify(element, kind);
      fields.push({ element, kind, identity, key: identityKey(kind, identity) });
    });
  }
  return fields;
}

/* ---------- Mémorisation ---------- */

function isChecked(element: HTMLElement): boolean {
  return element instanceof HTMLInputElement ? element.checked : element.getAttribute('aria-checked') === 'true';
}

/** État d'un champ, ou null s'il n'y a rien à retenir */
function readState(element: HTMLElement, kind: FormFieldKind): Partial<FormFieldRecord> | null {
  switch (kind) {
    case 'check': {
      const checked = isChecked(element);
      return { checked, blank: !checked || undefined };
    }
    case 'radio':
      // Cocher le bon bouton décoche les autres
      return isChecked(element) ? { checked: true } : null;
    case 'select': {
      const options = Array.from((element as HTMLSelectElement).selectedOptions).map((option) => ({ value: option.value, text: normalizeLabel(option.text) }));
      return { options, blank: options.every((option) => !option.value) || undefined };
    }
    case 'combobox': {
      const value = displayedText(element);
      const empty = !value || element.matches(PLACEHOLDER_SELECTOR) || !!element.querySelector(PLACEHOLDER_SELECTOR);
      return empty ? null : { value };
    }
    case 'editable': {
      const value = element.innerText.replace(/\n$/, '');
      return { value, blank: !value.trim() || undefined };
    }
    default: {
      const value = (element as HTMLInputElement).value;
      return { value, blank: !value || undefined };
    }
  }
}

/** Repère visuel sans toucher aux styles de la page : rien à remettre en état ensuite */
function flash(element: HTMLElement): void {
  const target = isVisible(element) ? element : (element as HTMLInputElement).labels?.[0];
  const on = { outline: '3px solid rgb(209, 37, 102)', outlineOffset: '2px' };
  const off = { outline: '3px solid transparent', outlineOffset: '2px' };
  target?.animate([on, off, on, off], { duration: FLASH_MS });
}

export function captureForm(): FormCaptureResult {
  const roots = collectRoots();
  const fields = collectFields(roots);
  const records: FormFieldRecord[] = [];
  for (const { element, kind, identity, key } of fields) {
    const state = readState(element, kind);
    if (!state) {
      continue;
    }
    const twins = fields.filter((field) => field.key === key);
    records.push({ kind, identity, rank: twins.findIndex((field) => field.element === element), total: twins.length, ...state });
    if (!state.blank) {
      flash(element);
    }
  }
  const passwordSkipped = roots.some((root) => Array.from(root.querySelectorAll('input')).some((input) => isPassword(input) && !!input.value && isVisible(input)));
  return { fields: records, passwordSkipped };
}

/* ---------- Recherche d'un champ mémorisé ---------- */

const STRONG_CRITERIA = ['control', 'id', 'name'] as const;
const CRITERIA = [...STRONG_CRITERIA, 'label', 'placeholder'] as const;

function findField(record: FormFieldRecord, fields: Field[], claimed: Set<HTMLElement>): HTMLElement | null {
  const key = identityKey(record.kind, record.identity);
  const twins = fields.filter((field) => field.key === key);
  const anonymous = !CRITERIA.some((criterion) => record.identity[criterion]) && !record.identity.option;
  // Sans rien pour le désigner, un champ n'est reconnu que si la page en compte autant
  const exact = !anonymous || twins.length === record.total ? twins[record.rank]?.element : null;
  if (exact) {
    return claimed.has(exact) ? null : exact;
  }
  if (record.total > 1) {
    return null;
  }
  // La page a un peu changé (libellé reformulé, identifiant ajouté) : un seul critère suffit
  // s'il désigne un champ unique et qu'aucun critère fort ne le contredit
  const compatible = fields.filter(
    ({ element, kind, identity }) =>
      kind === record.kind && !claimed.has(element) && identity.option === record.identity.option && STRONG_CRITERIA.every((criterion) => !identity[criterion] || !record.identity[criterion] || identity[criterion] === record.identity[criterion])
  );
  for (const criterion of CRITERIA) {
    const wanted = record.identity[criterion];
    const matching = wanted ? compatible.filter(({ identity }) => identity[criterion] === wanted) : [];
    if (matching.length === 1) {
      return matching[0].element;
    }
  }
  return null;
}

/* ---------- Restitution ---------- */

/** Un masque de saisie peut remettre en forme la valeur (espaces, séparateurs) */
function sameText(actual: string, wanted: string): boolean {
  const strip = (text: string) => text.replace(/[\s\u00a0\u202f.,/()-]/g, '');
  return actual === wanted || (!!strip(wanted) && strip(actual) === strip(wanted));
}

function hasState(element: HTMLElement, record: FormFieldRecord): boolean {
  switch (record.kind) {
    case 'check':
    case 'radio':
      return isChecked(element) === record.checked;
    case 'select': {
      const selected = Array.from((element as HTMLSelectElement).selectedOptions);
      return selected.length === record.options.length && selected.every((option, index) => normalizeLabel(option.text) === record.options[index].text);
    }
    case 'combobox':
      return displayedText(element) === record.value;
    case 'editable':
      return element.innerText.trim() === record.value.trim();
    default:
      return sameText((element as HTMLInputElement).value, record.value);
  }
}

function emit(element: HTMLElement, type: 'input' | 'change'): void {
  element.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
}

function emitKey(element: HTMLElement, type: 'keydown' | 'keyup', key: string, keyCode = 0): void {
  element.dispatchEvent(new KeyboardEvent(type, { key, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true } as KeyboardEventInit));
}

/**
 * Focus ou blur. Chrome n'émet pas les événements quand la page n'a pas le focus du
 * navigateur (clic dans le panneau) : ils sont alors envoyés à sa place, car beaucoup de
 * formulaires ne valident un champ qu'au blur.
 */
function moveFocus(element: HTMLElement, type: 'focus' | 'blur'): void {
  let seen = false;
  const listener = () => (seen = true);
  element.addEventListener(type, listener, { capture: true, once: true });
  element[type]();
  element.removeEventListener(type, listener, { capture: true });
  if (!seen) {
    element.dispatchEvent(new FocusEvent(type, { composed: true }));
    element.dispatchEvent(new FocusEvent(type === 'focus' ? 'focusin' : 'focusout', { bubbles: true, composed: true }));
  }
}

/** Setter natif : React ignore une écriture directe sur `element.value` */
function setNativeValue(element: HTMLElement, value: string): void {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
  emit(element, 'input');
}

/** Saisie par l'éditeur du navigateur : mêmes événements (beforeinput, input) qu'au clavier */
function typeText(text: string): void {
  if (text) {
    document.execCommand('insertText', false, text);
  } else {
    document.execCommand('delete');
  }
}

function optionsIn(list: Element): HTMLElement[] {
  return Array.from(list.querySelectorAll<HTMLElement>('[role="option"]')).filter((option) => isVisible(option) && option.getAttribute('aria-disabled') !== 'true');
}

/** Options de la liste ouverte par ce champ */
function openOptions(element: HTMLElement): HTMLElement[] {
  const root = element.getRootNode() as Document | ShadowRoot;
  const ids = `${element.getAttribute('aria-controls') || ''} ${element.getAttribute('aria-owns') || ''}`.trim();
  for (const id of ids ? ids.split(/\s+/) : []) {
    const list = root.getElementById?.(id) ?? document.getElementById(id);
    const options = list ? optionsIn(list) : [];
    if (options.length) {
      return options;
    }
  }
  // Lien absent : acceptable seulement si une unique liste est ouverte
  const lists = Array.from(document.querySelectorAll('[role="listbox"]')).filter((list) => isVisible(list) && optionsIn(list).length > 0);
  return lists.length === 1 ? optionsIn(lists[0]) : [];
}

/**
 * Clic complet à la souris : selon les composants, c'est pointerdown, mousedown, pointerup ou
 * click qui compte. La pause entre l'appui et le relâchement leur laisse le temps de réagir :
 * Radix et MUI prennent sinon le relâchement sur une option pour la fin du clic d'ouverture.
 */
async function press(element: HTMLElement): Promise<void> {
  element.scrollIntoView({ block: 'nearest' });
  const rect = element.getBoundingClientRect();
  const clientX = rect.left + rect.width / 2;
  const clientY = rect.top + rect.height / 2;
  // Le gestionnaire est souvent posé sur un enfant (mat-select) : on vise ce qui est affiché
  const atPoint = (element.getRootNode() as Document | ShadowRoot).elementFromPoint?.(clientX, clientY);
  const target = atPoint && element.contains(atPoint) ? atPoint : element;
  const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX, clientY, button: 0 };
  const pointer = { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true };
  target.dispatchEvent(new PointerEvent('pointermove', pointer));
  target.dispatchEvent(new MouseEvent('mousemove', init));
  target.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
  target.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1, detail: 1 }));
  await sleep(PRESS_MS);
  target.dispatchEvent(new PointerEvent('pointerup', pointer));
  target.dispatchEvent(new MouseEvent('mouseup', { ...init, detail: 1 }));
  target.dispatchEvent(new MouseEvent('click', { ...init, detail: 1 }));
}

async function fillText(element: HTMLInputElement | HTMLTextAreaElement, record: FormFieldRecord): Promise<Outcome> {
  const value = record.value;
  let changed = false;
  const onChange = () => (changed = true);
  element.addEventListener('change', onChange, { capture: true });

  moveFocus(element, 'focus');
  if (PICKER_INPUT_TYPES.includes(element.type)) {
    setNativeValue(element, value);
  } else {
    const key = value.slice(-1) || 'Backspace';
    emitKey(element, 'keydown', key);
    element.select();
    typeText(value);
    if (!sameText(element.value, value)) {
      setNativeValue(element, value);
    }
    emitKey(element, 'keyup', key);
  }

  // Saisie assistée : la valeur n'est retenue par la page que si sa proposition est choisie
  if (value && element.matches('[role="combobox"], [aria-autocomplete="list"], [aria-autocomplete="both"]')) {
    const proposal = await waitFor(() => openOptions(element).find((option) => displayedText(option) === normalizeLabel(value)), OPTIONS_TIMEOUT_MS);
    if (proposal) {
      await press(proposal);
      await sleep(POLL_MS);
    }
  }

  moveFocus(element, 'blur');
  if (!changed) {
    emit(element, 'change');
  }
  element.removeEventListener('change', onChange, { capture: true });
  return sameText(element.value, value) ? 'done' : 'failed';
}

function fillSelect(element: HTMLSelectElement, record: FormFieldRecord): Outcome {
  const options = Array.from(element.options);
  // Le libellé d'abord : la valeur est parfois un simple rang (Angular : « 3: Object »)
  const wanted = record.options.map(
    ({ value, text }) =>
      options.find((option) => option.value === value && normalizeLabel(option.text) === text) ??
      options.find((option) => normalizeLabel(option.text) === text) ??
      (/^\d+: /.test(value) ? undefined : options.find((option) => value && option.value === value))
  );
  if (wanted.some((option) => !option || option.disabled)) {
    // Options pas encore chargées
    return record.blank ? 'failed' : 'wait';
  }
  moveFocus(element, 'focus');
  if (element.multiple) {
    options.forEach((option) => (option.selected = wanted.includes(option)));
  } else {
    element.selectedIndex = options.indexOf(wanted[0]);
  }
  emit(element, 'input');
  emit(element, 'change');
  moveFocus(element, 'blur');
  return 'done';
}

const isExpanded = (element: HTMLElement) => element.getAttribute('aria-expanded') === 'true';

async function closeCombobox(element: HTMLElement): Promise<void> {
  // Tab avant Échap : Échap fermerait aussi la boîte de dialogue qui contient le formulaire
  for (const [key, code] of [
    ['Tab', 9],
    ['Escape', 27]
  ] as [string, number][]) {
    if (!isExpanded(element)) {
      return;
    }
    emitKey(element, 'keydown', key, code);
    await waitFor(() => !isExpanded(element), 400);
  }
}

async function fillCombobox(element: HTMLElement, record: FormFieldRecord): Promise<Outcome> {
  moveFocus(element, 'focus');
  if (!isExpanded(element)) {
    await press(element);
  }

  const wanted = record.value;
  const single = await waitFor(() => openOptions(element).find((option) => displayedText(option) === wanted), OPTIONS_TIMEOUT_MS);
  const options = openOptions(element);
  const multiple = !!options[0]?.closest('[role="listbox"]')?.matches('[aria-multiselectable="true"]');
  let found = !!single;
  if (multiple) {
    const texts = single ? [wanted] : wanted.split(/,\s*/);
    found = texts.every((text) => options.some((option) => displayedText(option) === text));
    if (found) {
      for (const option of options) {
        if ((option.getAttribute('aria-selected') === 'true') !== texts.includes(displayedText(option))) {
          await press(option);
          await sleep(30);
        }
      }
    }
  } else if (single) {
    await press(single);
  }

  // Une liste à choix unique se ferme d'elle-même
  if (found && !multiple) {
    await waitFor(() => !isExpanded(element), 600);
  }
  await closeCombobox(element);
  moveFocus(element, 'blur');
  return found && (await waitFor(() => hasState(element, record), 600)) ? 'done' : 'failed';
}

function fillEditable(element: HTMLElement, record: FormFieldRecord): Outcome {
  moveFocus(element, 'focus');
  const range = document.createRange();
  range.selectNodeContents(element);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  typeText(record.value);
  moveFocus(element, 'blur');
  return hasState(element, record) ? 'done' : 'failed';
}

async function applyRecord(element: HTMLElement, record: FormFieldRecord): Promise<Outcome> {
  if (hasState(element, record)) {
    return 'done';
  }
  switch (record.kind) {
    case 'check':
    case 'radio':
      moveFocus(element, 'focus');
      element.click();
      // Un composant non natif ne met à jour aria-checked qu'à son prochain rendu
      await waitFor(() => hasState(element, record), 300);
      moveFocus(element, 'blur');
      return hasState(element, record) ? 'done' : 'failed';
    case 'select':
      return fillSelect(element as HTMLSelectElement, record);
    case 'combobox':
      return fillCombobox(element, record);
    case 'editable':
      return fillEditable(element, record);
    default:
      return fillText(element as HTMLInputElement, record);
  }
}

export async function fillForm(records: FormFieldRecord[]): Promise<FormFillResult> {
  const start = Date.now();
  let lastProgress = start;
  let pending = [...records];
  const filled = new Map<FormFieldRecord, HTMLElement>();
  const claimed = new Set<HTMLElement>();
  const attempts = new Map<FormFieldRecord, number>();

  const inTime = () => Date.now() - start < FILL_TIMEOUT_MS;
  do {
    const roots = collectRoots();
    let progress = false;
    for (const record of pending) {
      if (!inTime()) {
        break;
      }
      // Relu à chaque champ : le précédent a pu en faire apparaître ou disparaître
      const element = findField(record, collectFields(roots), claimed);
      if (!element) {
        continue;
      }
      const outcome = await applyRecord(element, record);
      if (outcome === 'done') {
        claimed.add(element);
        filled.set(record, element);
        progress = true;
      } else if (outcome === 'failed') {
        attempts.set(record, (attempts.get(record) ?? 0) + 1);
      }
    }
    pending = pending.filter((record) => !filled.has(record) && (attempts.get(record) ?? 0) < MAX_ATTEMPTS);
    if (progress) {
      lastProgress = Date.now();
    }
    if (pending.some((record) => !record.blank)) {
      await sleep(POLL_MS);
    }
  } while (pending.some((record) => !record.blank) && inTime() && Date.now() - lastProgress < STALLED_TIMEOUT_MS);

  // La page a pu réinitialiser un champ en réaction à une saisie ultérieure
  for (let round = 0; round < VERIFY_ROUNDS; round++) {
    await sleep(SETTLE_MS);
    let repaired = false;
    for (const [record, element] of filled) {
      const current = element.isConnected ? element : findField(record, collectFields(), new Set());
      if (current && !hasState(current, record)) {
        repaired = true;
        await applyRecord(current, record);
        filled.set(record, current);
      }
    }
    if (!repaired) {
      break;
    }
  }

  const expected = records.filter((record) => !record.blank);
  const done = expected.filter((record) => {
    const element = filled.get(record);
    // Retiré de la page depuis (étape suivante affichée) : il avait bien été rempli
    return !!element && (!element.isConnected || hasState(element, record));
  });
  const missing = expected.filter((record) => !done.includes(record));
  if (missing.length) {
    // Le toast n'en donne que le nombre ; les valeurs, elles, n'ont rien à faire dans la console
    console.warn(
      'Tuello : champs non remplis',
      missing.map(({ kind, identity }) => ({ kind, ...identity }))
    );
  }
  return { filled: done.length, missing: missing.length };
}
