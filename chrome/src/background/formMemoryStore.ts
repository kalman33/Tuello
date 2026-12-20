import { FORM_MEMORY_KEY, FormCaptureResult, FormFieldRecord, FormFillResult, FormFrameRecord, FormMemory, formMemoryKey, rememberForm } from '../../../src/app/core/form-memory/form-memory.models';
import { formatShortcut, ModifierLabels, TuelloPlatform } from '../utils/platform';
import { interpolate, loadMessages } from './mosaicMenu';
import { setTabStar, setToolbarIcon } from './toolbarIcon';

/**
 * Mémoire de formulaires : raccourcis, menu contextuel, étoile de l'icône et stockage.
 * La lecture et la saisie des champs sont faites dans chaque frame (utils/formMemory.ts).
 */

const SAVE_COMMAND = 'SAVE_FORM';
const FILL_COMMAND = 'FILL_FORM';
const MENU_COMMANDS: Record<string, string> = { tuelloFormSave: SAVE_COMMAND, tuelloFormFill: FILL_COMMAND };

const RESULT_TOAST_MS = 3500;
/** Remplacé par le résultat : borne seulement un remplissage qui n'aboutirait pas */
const PROGRESS_TOAST_MS = 60000;

/** Onglets occupés : un raccourci répété ne doit pas lancer deux saisies concurrentes */
const busyTabs = new Set<number>();

/** Écritures sérialisées : chacune relit la mémoire avant de la modifier */
let writeQueue: Promise<unknown> = Promise.resolve();

async function loadMemory(): Promise<FormMemory> {
  return (await chrome.storage.local.get<Record<string, any>>([FORM_MEMORY_KEY]))[FORM_MEMORY_KEY] ?? {};
}

function updateMemory(update: (memory: FormMemory) => FormMemory): Promise<void> {
  const write = writeQueue.then(async () => chrome.storage.local.set({ [FORM_MEMORY_KEY]: update(await loadMemory()) }));
  writeQueue = write.catch(() => undefined);
  return write;
}

function isWebUrl(url: string | undefined): boolean {
  return /^(https?|file):/.test(url ?? '');
}

/* ---------- Échanges avec la page ---------- */

/** undefined si la frame ne répond pas (page rechargée, content script absent) */
function sendToFrame<T>(tabId: number, frameId: number, message: object): Promise<T | undefined> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, message, { frameId }, (response) => resolve(chrome.runtime.lastError ? undefined : response));
  });
}

function toast(tabId: number, value: string, durationMs = RESULT_TOAST_MS): Promise<unknown> {
  return sendToFrame(tabId, 0, { action: 'SHOW_TOAST', value, durationMs });
}

/** Frames web de l'onglet, page principale en tête ('' pour clé), iframes homonymes numérotées */
async function listFrames(tabId: number): Promise<{ frameId: number; key: string }[]> {
  const frames = ((await chrome.webNavigation.getAllFrames({ tabId })) ?? []).filter((frame) => frame.frameId === 0 || isWebUrl(frame.url));
  const counts = new Map<string, number>();
  return frames
    .sort((a, b) => a.frameId - b.frameId)
    .map(({ frameId, url }) => {
      if (frameId === 0) {
        return { frameId, key: '' };
      }
      const key = formMemoryKey(url);
      const rank = counts.get(key) ?? 0;
      counts.set(key, rank + 1);
      return { frameId, key: `${key}|${rank}` };
    });
}

const countFilled = (fields: FormFieldRecord[]) => fields.filter((field) => !field.blank).length;

async function saveForm(tabId: number, url: string, title: string, msgs?: Record<string, string>): Promise<string> {
  const frames: FormFrameRecord[] = [];
  let passwordSkipped = false;
  for (const { frameId, key } of await listFrames(tabId)) {
    const result = await sendToFrame<FormCaptureResult>(tabId, frameId, { action: 'FORM_MEMORY_CAPTURE' });
    passwordSkipped = passwordSkipped || !!result?.passwordSkipped;
    if (result?.fields.length) {
      frames.push({ key, fields: result.fields });
    }
  }

  const count = frames.reduce((total, frame) => total + countFilled(frame.fields), 0);
  const passwordText = passwordSkipped ? ` ${msgs?.['mmn.form-memory.password'] || '(password not saved)'}` : '';
  if (!count) {
    // Rien de renseigné : ne pas écraser une valorisation utile par un formulaire vide
    return (msgs?.['mmn.form-memory.empty'] || 'Tuello: no filled field to remember') + passwordText;
  }
  const now = Date.now();
  const key = formMemoryKey(url);
  await updateMemory((memory) => rememberForm(memory, { key, url, title, savedAt: now, usedAt: now, count, frames }));
  return interpolate(msgs?.['mmn.form-memory.saved'] || 'Tuello: fields remembered: {{count}}', { count: String(count) }) + passwordText;
}

async function fillForm(tabId: number, url: string, msgs?: Record<string, string>): Promise<string> {
  const key = formMemoryKey(url);
  const entry = (await loadMemory())[key];
  if (!entry) {
    return msgs?.['mmn.form-memory.unknown'] || 'Tuello: no form remembered for this page';
  }
  if ((await chrome.storage.local.get<Record<string, any>>(['uiRecordActivated'])).uiRecordActivated) {
    // Les événements de la saisie automatique seraient enregistrés comme des actions, sans position valable
    return msgs?.['mmn.form-memory.recording'] || 'Tuello: filling is unavailable while recording';
  }

  toast(tabId, msgs?.['mmn.form-memory.filling'] || 'Tuello: filling in…', PROGRESS_TOAST_MS);
  // Un appel d'API régulier empêche la mise en veille du service worker pendant la saisie
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  let filled = 0;
  let missing = 0;
  try {
    const frames = await listFrames(tabId);
    for (const { key: frameKey, fields } of entry.frames) {
      const frame = frames.find((candidate) => candidate.key === frameKey);
      const result = frame && (await sendToFrame<FormFillResult>(tabId, frame.frameId, { action: 'FORM_MEMORY_FILL', value: fields }));
      filled += result?.filled ?? 0;
      missing += result?.missing ?? countFilled(fields);
    }
  } finally {
    clearInterval(keepAlive);
  }

  // Oublié entre-temps depuis les paramètres : ne pas le faire réapparaître
  await updateMemory((memory) => (memory[key] ? rememberForm(memory, { ...memory[key], usedAt: Date.now() }) : memory));
  const params = { filled: String(filled), missing: String(missing) };
  return missing ? interpolate(msgs?.['mmn.form-memory.filled.partial'] || 'Tuello: fields filled: {{filled}}, not filled: {{missing}}', params) : interpolate(msgs?.['mmn.form-memory.filled'] || 'Tuello: fields filled: {{filled}}', params);
}

async function runCommand(command: string, tab: chrome.tabs.Tab | undefined): Promise<void> {
  const tabId = tab?.id;
  if (tabId === undefined || !isWebUrl(tab.url) || busyTabs.has(tabId)) {
    return;
  }
  busyTabs.add(tabId);
  try {
    if ((await chrome.storage.local.get<Record<string, any>>(['disabled'])).disabled) {
      return;
    }
    const msgs = await loadMessages();
    const text = command === SAVE_COMMAND ? await saveForm(tabId, tab.url, tab.title ?? '', msgs) : await fillForm(tabId, tab.url, msgs);
    await toast(tabId, text);
  } finally {
    busyTabs.delete(tabId);
  }
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === SAVE_COMMAND || command === FILL_COMMAND) {
    runCommand(command, tab).catch(console.error);
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const command = MENU_COMMANDS[String(info.menuItemId)];
  if (command) {
    runCommand(command, tab).catch(console.error);
  }
});

/* ---------- Menu contextuel ---------- */

/** Entrées du menu contextuel, avec le raccourci réellement attribué par Chrome (modifiable, voire absent) */
export async function buildFormMenuItems(msgs: Record<string, string> | undefined, translated: Partial<ModifierLabels>, platform: TuelloPlatform): Promise<{ id: string; title: string }[]> {
  const commands = await chrome.commands.getAll();
  const withShortcut = (title: string, name: string) => {
    const shortcut = commands.find((command) => command.name === name)?.shortcut;
    const key = /^(?:Alt\+Shift\+|⌥⇧)(\w)$/.exec(shortcut ?? '')?.[1];
    const label = key ? formatShortcut(['alt', 'shift', key], translated, platform) : shortcut;
    return label ? `${title} : ${label}` : title;
  };
  return [
    { id: 'tuelloFormFill', title: withShortcut(msgs?.['mmn.form-memory.menu.fill'] || 'Fill the form', FILL_COMMAND) },
    { id: 'tuelloFormSave', title: withShortcut(msgs?.['mmn.form-memory.menu.save'] || 'Remember the form', SAVE_COMMAND) }
  ];
}

/* ---------- Étoile de l'icône ---------- */

/** Signale sur l'icône de Tuello qu'un formulaire est mémorisé pour la page affichée */
export async function updateFormStar(tabId: number, url: string): Promise<void> {
  try {
    const known = isWebUrl(url) && !!(await loadMemory())[formMemoryKey(url)];
    const title = known ? `Tuello · ${(await loadMessages())?.['mmn.form-memory.badge'] || 'form remembered for this page'}` : 'Tuello';
    await Promise.all([setTabStar(tabId, known), chrome.action.setTitle({ tabId, title })]);
  } catch {
    // Onglet fermé entre-temps
  }
}

function updateAllFormStars(): void {
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        updateFormStar(tab.id, tab.url ?? '');
      }
    }
  });
}

/** Change l'état affiché par l'icône de Tuello (enregistrement, rejeu, désactivé, normal) */
export function updateToolbarIcon(file: string): void {
  setToolbarIcon(file, updateAllFormStars).catch(console.error);
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes[FORM_MEMORY_KEY]) {
    updateAllFormStars();
  }
});
