/**
 * Listener des post message provenant de contentscript
 */
import { ScreenshotAnnotation } from '../../src/app/spy-http/models/ScreenshotAnnotation';
import { ImageType } from '../../src/app/spy-http/models/UserAction';
import { UserAction } from './models/UserAction';
import { convertElementToBase64, findImageHover } from './utils/imageRecorder';
import { buildSelector } from './utils/cssSelector';
import { extractLabel, findClickableAncestor } from './utils/labelSelector';
import { describeTarget } from './utils/targetDescriptor';
import * as lightbox from './utils/lightbox';
import { showToast } from './utils/toast';
import { recordHttpUserActionListener } from './utils/recordUserActionListener';
import { recordConsoleLogListener } from './utils/recordConsoleLogListener';
import { recordHttpSettledListener } from './utils/recordHttpSettledListener';
import { addcss } from './utils/utils';
import { addFrameOffsetListener, removeFrameOffsetListener, resolveTopPageCoordinates } from './utils/frameOffset';
import { captureAssertion } from './utils/playwrightCapture';
import { formatShortcut, getPlatform } from './utils/platform';
import { destroyRecordMenu, handleRecordMenuKey, isRecordMenuOpen, openRecordMenu, RecordMenuActionId, RecordMenuItem, setRecordMenuArmedNotice, showRecordMenuHint } from './utils/recordMenu';
import { destroyAnnotator, isAnnotating, openAnnotator } from './utils/screenshotAnnotator';

interface KeyboardShortcut {
  key: string;
  code: string;
}

/** Actions du menu qui s'appliquent à l'élément du clic suivant */
type ArmedMode = 'label' | 'image' | 'assertText' | 'assertVisible';

/** État du menu d'actions partagé entre toutes les frames de l'onglet (relayé par le service worker) */
interface RecordMenuState {
  open?: boolean;
  armed?: ArmedMode | null;
}

/** Événement adressé à la frame top-level, qui porte le menu */
export type RecordMenuEvent = { type: 'open'; x: number; y: number } | { type: 'openHere' } | { type: 'key'; key: string; code: string; altKey: boolean; shiftKey: boolean };

let frame;
let screenshotKeyboardShortcut: KeyboardShortcut;
let captureImageKeyboardShortcut: KeyboardShortcut;
let commentKeyboardShortcut: KeyboardShortcut;

/** Lettre du raccourci d'ouverture du menu d'actions : ⌥⇧M / Alt+Maj+M */
const MENU_KEY = 'M';
/** Touche physique portant la lettre M sur la disposition de clavier courante (Semicolon en AZERTY) */
let menuKeyCode = 'KeyM';
/** Durée d'affichage de l'astuce au démarrage d'un enregistrement */
const MENU_HINT_DURATION_MS = 6000;

let recording = false;
let messages: Record<string, string> = {};
let armedMode: ArmedMode | null = null;
/** Le menu est ouvert dans la frame top-level : les frames filles lui relaient le clavier */
let menuOpenInTop = false;
/** Dernière position connue du curseur, dans le viewport de cette frame */
let lastPointer: { x: number; y: number } | null = null;

function t(key: string, fallback: string): string {
  return messages[key] || fallback;
}

/**
 * Normalise un raccourci stocké : on accepte l'objet { key, code } comme la simple
 * lettre (anciens enregistrements), sinon on retombe sur la valeur par défaut.
 */
function toShortcut(stored: any, fallback: KeyboardShortcut): KeyboardShortcut {
  if (stored && typeof stored === 'object' && stored.key) {
    return { key: stored.key, code: stored.code ?? `Key${String(stored.key).toUpperCase()}` };
  }
  if (typeof stored === 'string' && stored.length > 0) {
    return { key: stored, code: `Key${stored.toUpperCase()}` };
  }
  return fallback;
}

/**
 * @param recordingStart true quand l'appel suit le démarrage de l'enregistrement par
 * l'utilisateur (et non le chargement d'une page en cours d'enregistrement) : on lui
 * rappelle alors comment ouvrir le menu d'actions.
 */
export function launchUIRecorderHandler(recordingStart = false) {
  chrome.storage.local.get(['uiRecordActivated', 'tuelloKeyboardShortcut', 'messages'], (results: Record<string, any>) => {
    if (results.uiRecordActivated) {
      const shortcuts = results.tuelloKeyboardShortcut;
      screenshotKeyboardShortcut = toShortcut(shortcuts?.screenshot, { key: 'S', code: 'KeyS' });
      captureImageKeyboardShortcut = toShortcut(shortcuts?.captureImage, { key: 'I', code: 'KeyI' });
      commentKeyboardShortcut = toShortcut(shortcuts?.comment, { key: 'C', code: 'KeyC' });
      messages = results.messages?.default ?? {};
      resolveMenuKeyCode();
      // on previent background qu'on a démarré le recording
      chrome.runtime.sendMessage(
        {
          action: 'LOAD_UI_RECORDERS',
          value: true
        },
        () => {}
      );

      // On active le recorder http
      httpRecordUI(true);

      // si on est en devtools, on valorise l'index de l'iframe ou -1 si on est en top
      if (window['TuelloFrameIndex'] !== undefined) {
        frame = {
          frameIndex: window['TuelloFrameIndex']
        };
      }

      if (window.self === window.top) {
        chrome.runtime.sendMessage(
          {
            action: 'RECORD_WINDOW_SIZE'
          },
          () => {}
        );
      }
      // on crée un event de scroll si l'utilisateur n'est pas en haut de la page
      if ((window as any).scrollX !== 0 || (window as any).scrollY !== 0) {
        chrome.runtime.sendMessage(
          {
            action: 'RECORD_USER_ACTION',
            value: {
              scrollX: (window as any).scrollX,
              scrollY: (window as any).scrollY,
              type: 'scroll',
              frame
            }
          },
          () => {}
        );
      }
      addListeners();
      recording = true;
      if (window.self === window.top) {
        // Nouvelle page : un mode armé d'une page précédente ne survit pas à la navigation,
        // on en informe les iframes restées en place.
        broadcastMenuState({ open: false, armed: null });
        if (recordingStart) {
          showRecordMenuHint(menuHintHtml(), MENU_HINT_DURATION_MS);
        }
      }
    } else {
      removeListeners();
      // Spy fait connaître sa décision à httpmanager.js : tant qu'il ne l'a pas fait, celui-ci
      // lui garde en file les requêtes du document (fenêtre de boot). Seul ce message est
      // envoyé — pas httpRecordUI(false) : `source` limite son effet à Spy, sans toucher à un
      // enregistrement Recorder HTTP en cours.
      // Cible '*' : exécuté dans toutes les frames, y compris d'origine opaque (sandbox,
      // about:blank) où `window.location.origin` vaut "null" et ferait lever postMessage.
      window.postMessage({ type: 'RECORD_HTTP_ACTIVATED', value: false, source: 'spy' }, '*');
    }
  });
}

// permet d'activer le recording d'ui pour la partie http (et les logs console, même cycle de vie)
function httpRecordUI(activation: boolean) {
  window.postMessage(
    {
      type: 'RECORD_HTTP_ACTIVATED',
      value: activation,
      // Distingue cette activation de celle, indépendante, de la fonctionnalité Recorder HTTP
      // (/recorder) : les deux partagent le même hook d'interception côté httpmanager.ts, qui
      // combine les deux sources plutôt que de laisser la dernière écraser l'autre.
      source: 'spy'
    },
    // '*' : même raison que ci-dessus, l'enregistrement s'arrêtait net dans une frame sandboxée
    '*'
  );
  window.postMessage(
    {
      type: 'RECORD_CONSOLE_LOG_ACTIVATED',
      value: activation
    },
    '*'
  );
  window.postMessage(
    {
      type: 'AUTO_SCREENSHOT_ON_HTTP_ACTIVATED',
      value: activation
    },
    '*'
  );
  if (activation) {
    window.addEventListener('message', recordHttpUserActionListener);
    window.addEventListener('message', recordConsoleLogListener);
    window.addEventListener('message', recordHttpSettledListener);
  } else {
    window.removeEventListener('message', recordHttpUserActionListener);
    window.removeEventListener('message', recordConsoleLogListener);
    window.removeEventListener('message', recordHttpSettledListener);
  }
}

function removeListeners() {
  recording = false;
  armedMode = null;
  menuOpenInTop = false;
  destroyRecordMenu();
  destroyAnnotator();
  for (const type of MENU_KEY_EVENTS) {
    window.removeEventListener(type, menuKeyGuard, true);
  }
  for (const type of ARMED_POINTER_EVENTS) {
    window.removeEventListener(type, armedPointerGuard, true);
  }
  window.removeEventListener('mousemove', pointerTracker, true);
  window.removeEventListener('contextmenu', pointerTracker, true);
  document.removeEventListener('keydown', keyboardListener);
  document.removeEventListener('click', labelListener, true);
  document.removeEventListener('click', listener, true);
  document.removeEventListener('scroll', listener);
  document.removeEventListener('input', listener);
  // document.removeEventListener('change', listener); // select
  document.removeEventListener('mousedown', mousedownListener);
  window.removeEventListener('resize', resizeListener);
  removeFrameOffsetListener();
}

function addListeners() {
  // remove listeners pour etre sur qu'il y en ai pas deux
  removeListeners();

  // Un ancêtre (frame intermédiaire ou top) doit pouvoir répondre à une demande de
  // conversion de coordonnées même s'il n'est pas lui-même la cible du clic (voir
  // mousedownListener / frameOffset.ts).
  addFrameOffsetListener();

  // Menu d'actions : posés sur `window` en phase de capture, ces écouteurs passent avant
  // ceux de la page et de l'enregistreur (sur `document`) et peuvent donc les priver d'un
  // événement qui ne leur est pas destiné.
  for (const type of MENU_KEY_EVENTS) {
    window.addEventListener(type, menuKeyGuard, true);
  }
  for (const type of ARMED_POINTER_EVENTS) {
    window.addEventListener(type, armedPointerGuard, true);
  }
  window.addEventListener('mousemove', pointerTracker, { capture: true, passive: true });
  window.addEventListener('contextmenu', pointerTracker, { capture: true, passive: true });

  document.addEventListener('keydown', keyboardListener);
  // En capture : Maj+clic doit être intercepté avant que la page (et le listener
  // de clic ci-dessous) ne le traite, cf. labelListener.
  document.addEventListener('click', labelListener, true);
  // En capture également : fait enregistrer l'action avant que la page ne traite le clic
  // (changement de DOM, navigation...). La capture "avant" elle-même démarre dès le mousedown
  // (voir mousedownListener), pas ici : le masquage avant capture est asynchrone, donc même en
  // capture ce listener s'exécuterait toujours trop tard pour déclencher la capture lui-même.
  document.addEventListener('click', listener, true);
  document.addEventListener('scroll', listener);
  document.addEventListener('input', listener);
  // document.addEventListener('change', listener); // select
  document.addEventListener('mousedown', mousedownListener);
  window.addEventListener('resize', resizeListener);
}

/** Clic sur un <label> : champ qui va recevoir le second clic, déclenché par le navigateur */
let labelClick: { control: HTMLElement; x: number; y: number } | null = null;

/**
 * Le navigateur prolonge un clic sur un <label> par un clic sur son champ, aux mêmes
 * coordonnées. Le rejeu du premier déclenche déjà le second : enregistrer les deux
 * basculait deux fois une case à cocher, qui revenait à son état de départ.
 */
function isClickForwardedByLabel(e: MouseEvent): boolean {
  const target = e.target as HTMLElement;
  const forwarded = labelClick !== null && labelClick.control === target && labelClick.x === e.clientX && labelClick.y === e.clientY;
  const control = target.closest?.('label')?.control;
  labelClick = !forwarded && control && control !== target ? { control, x: e.clientX, y: e.clientY } : null;
  return forwarded;
}

function listener(e) {
  // Ordre important : le suivi des libellés doit voir passer tous les clics
  if (e.type === 'click' && isClickForwardedByLabel(e)) {
    return;
  }
  // Clic au clavier ou par script : sans coordonnées. Un vrai clic au bord de la page a
  // lui aussi x ou y à 0, mais compte au moins un appui (detail).
  const withoutPosition = e.type === 'click' && !e.detail && (e.x === 0 || e.y === 0);
  if (e.shiftKey && e.altKey) {
    recordImage(false);
  } else if (!withoutPosition) {
    const useraction = new UserAction(e);
    useraction.frame = frame;
    chrome.runtime.sendMessage(
      {
        action: 'RECORD_USER_ACTION',
        value: useraction
      },
      () => {}
    );
  }
}

/** Champs où Maj+clic sert à sélectionner du texte */
function isEditable(element: HTMLElement): boolean {
  if (!element) {
    return false;
  }
  const tag = element.tagName?.toLowerCase();
  if (tag === 'textarea' || element.isContentEditable) {
    return true;
  }
  if (tag !== 'input') {
    return false;
  }
  const type = (element as HTMLInputElement).type?.toLowerCase();
  return !['button', 'submit', 'reset', 'checkbox', 'radio', 'image', 'file'].includes(type);
}

/**
 * Maj+clic : enregistre l'élément par son libellé plutôt que par ses coordonnées.
 *
 * Intercepté en capture pour couper net le clic d'origine : la page ne doit pas le
 * traiter tout de suite (Maj+clic ouvre un lien dans une nouvelle fenêtre, et
 * certaines applications ont leur propre comportement pour cette combinaison).
 * Une fois l'action enregistrée, on rejoue un clic simple pour que le parcours de
 * l'utilisateur se poursuive normalement — ce clic programmatique n'a pas de
 * coordonnées, `listener` ne l'enregistre donc pas en double.
 */
function labelListener(e: MouseEvent) {
  if (!e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) {
    return;
  }

  const target = e.target as HTMLElement;
  // Dans un champ de saisie, Maj+clic étend la sélection de texte : l'intercepter
  // priverait l'utilisateur de ce geste sans rien apporter (on saisit un champ, on
  // ne le désigne pas par son libellé).
  if (isEditable(target)) {
    return;
  }

  if (!findLabel(target)) {
    showToast(t('mmn.record-menu.no-label', 'Tuello: no label on this element'));
    return;
  }

  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();

  recordByLabel(target);
}

/** Le texte de la cible exacte est plus discriminant que celui de son conteneur : le <span> du chiffre, pas l'ensemble du contenu du bouton */
function findLabel(target: HTMLElement): string {
  return extractLabel(target) || extractLabel(findClickableAncestor(target));
}

/**
 * Enregistre l'élément par son libellé puis rejoue un clic simple dessus, pour que le
 * parcours de l'utilisateur se poursuive (Maj+clic, ou clic visé depuis le menu d'actions).
 */
function recordByLabel(target: HTMLElement) {
  const clickable = findClickableAncestor(target);
  const label = findLabel(target);
  if (!label) {
    showToast(t('mmn.record-menu.no-label', 'Tuello: no label on this element'));
    return;
  }

  const action = new UserAction(null);
  action.type = 'recordByLabel';
  action.label = label;
  action.labelTag = target?.tagName ? target.tagName.toLowerCase() : undefined;
  action.hrefLocation = window.location.href;
  action.frame = frame;

  chrome.runtime.sendMessage(
    {
      action: 'RECORD_BY_LABEL_ACTION',
      value: action
    },
    () => {
      showToast(t('mmn.record-menu.label.done', 'Tuello: label « {{label}} » recorded').replace('{{label}}', label));
      (clickable ?? target)?.click();
    }
  );
}

/** @param annotations tracés à joindre à la capture, sans jamais y figurer */
function takeScreenshot(annotations?: ScreenshotAnnotation[]) {
  chrome.runtime.sendMessage(
    {
      action: 'SCREENSHOT_ACTION',
      annotations
    },
    (added) => {
      void chrome.runtime.lastError;
      lightbox.open(added ? { content: 'Capture OK', autocCloseMs: 800 } : { content: 'Capture KO', autocCloseMs: 2500 });
    }
  );
}

function keyboardListener(e) {
  if (e.altKey && e.shiftKey && (e.key === screenshotKeyboardShortcut.key || e.code === screenshotKeyboardShortcut.code)) {
    takeScreenshot();
  } else if (e.altKey && e.shiftKey && (e.key === commentKeyboardShortcut.key || e.code === commentKeyboardShortcut.code)) {
    openCommentForm();
  } else if (e.altKey && e.shiftKey && (e.key === captureImageKeyboardShortcut.key || e.code === captureImageKeyboardShortcut.code)) {
    recordImage(true);
  } else if (e.key === 'Enter' && e.target.tagName && e.target.tagName.toLowerCase() === 'input') {
    const action = new UserAction(null);
    action.type = 'enterKey';
    // getBoundingClientRect : method returns the size of an element and its position relative to the viewport.
    const rect = (e.target as any).getBoundingClientRect();
    action.x = Math.ceil(rect.left + window.scrollX);
    action.y = Math.ceil(rect.top + window.scrollY);
    action.selector = buildSelector(e.target as Element);
    action.target = describeTarget(e.target as Element);
    action.frame = frame;
    chrome.runtime.sendMessage(
      {
        action: 'RECORD_USER_ACTION',
        value: action
      },
      () => {}
    );
  }
}

/** Cadre ou pinceau sur la page, puis capture d'écran à laquelle les tracés sont joints */
function annotateScreenshot() {
  openAnnotator({
    texts: {
      hint: t('mmn.record-menu.annotate.hint', 'Draw on the page, or click an element to frame it'),
      rect: t('mmn.record-menu.annotate.rect', 'Frame'),
      brush: t('mmn.record-menu.annotate.brush', 'Brush'),
      undo: t('mmn.record-menu.annotate.undo', 'Undo'),
      move: t('mmn.record-menu.annotate.move', 'Move the bar to the top / bottom'),
      cancel: t('mmn.record-menu.annotate.cancel', 'Cancel (Esc)'),
      validate: t('mmn.record-menu.annotate.validate', 'Capture (Enter)')
    },
    onValidate: (annotations) => afterRepaint(() => takeScreenshot(annotations)),
    onCancel: () => showToast(t('mmn.record-menu.armed.cancelled', 'Tuello: cancelled'))
  });
}

/** Formulaire de commentaire ouvert (ou en cours d'ouverture) : le raccourci n'en ouvre pas un second */
let commentFormOpen = false;

function openCommentForm() {
  if (commentFormOpen) {
    return;
  }
  commentFormOpen = true;
  chrome.runtime.sendMessage(
    {
      action: 'PAUSE_OTHER_ACTIONS_FOR_COMMENT_ACTION',
      value: true
    },
    () => {}
  );
  chrome.storage.local.get(['messages'], (results: Record<string, any>) => {
    let placeholder = 'Add comment';
    let submitButton = 'Submit';

    if (results.messages) {
      const msgs = results.messages.default;
      placeholder = msgs?.['mmn.record.placeholder'] || placeholder;
      submitButton = msgs?.['mmn.record.button.submit'] || submitButton;
    }
    addcss(chrome.runtime.getURL('comment.css'));
    const formElt = document.createElement('form');
    formElt.id = 'comment';
    formElt.name = 'comment';

    const formInputFieldset = document.createElement('fieldset');
    const formTextarea = document.createElement('textarea');
    formTextarea.placeholder = placeholder;
    formTextarea.name = 'inputComment';
    formTextarea.setAttribute('required', '');
    formInputFieldset.appendChild(formTextarea);
    formElt.appendChild(formInputFieldset);

    const formButtonFieldset = document.createElement('fieldset');
    const formButton = document.createElement('button');
    formButton.type = 'submit';
    formButton.innerText = submitButton;
    formButtonFieldset.appendChild(formButton);
    formElt.appendChild(formButtonFieldset);

    const box = lightbox.open({ content: formElt });
    const finish = (comment?: string) => {
      window.removeEventListener('keydown', onKeydown, true);
      box.close();
      commentFormOpen = false;
      const resume = () => chrome.runtime.sendMessage({ action: 'PAUSE_OTHER_ACTIONS_FOR_COMMENT_ACTION', value: false }, () => chrome.runtime.lastError);
      if (comment) {
        chrome.runtime.sendMessage({ action: 'COMMENT_ACTION', value: comment }, () => {
          void chrome.runtime.lastError;
          resume();
        });
      } else {
        resume();
      }
    };
    // Échap annule : sans sortie possible, l'enregistrement restait en pause
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        swallow(event);
        finish();
      }
    };
    window.addEventListener('keydown', onKeydown, true);
    formElt.onsubmit = (event) => {
      event.preventDefault();
      finish(formTextarea.value.trim());
    };
  });
}

// ---------------------------------------------------------------------------
// Menu d'actions (⌥⇧M / Alt+Maj+M)
// ---------------------------------------------------------------------------

const MENU_KEY_EVENTS = ['keydown', 'keypress', 'keyup'];
/** Un clic « visé » est entièrement confisqué : la page ne doit voir aucun de ses événements */
const ARMED_POINTER_EVENTS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick'];

const MENU_ICONS: Record<RecordMenuActionId | 'playwright', string> = {
  screenshot: '<circle cx="12" cy="13" r="3.2"/><path d="M9 3 7.17 5H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2h-3.17L15 3H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z"/>',
  annotate: '<path d="M7 14c-1.66 0-3 1.34-3 3 0 1.31-1.16 2-2 2 .92 1.22 2.49 2 4 2 2.21 0 4-1.79 4-4 0-1.66-1.34-3-3-3zm13.71-9.37-1.34-1.34a.996.996 0 0 0-1.41 0L9 12.25 11.75 15l8.96-8.96a.996.996 0 0 0 0-1.41z"/>',
  comment: '<path d="M21.99 4c0-1.1-.89-2-1.99-2H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h14l4 4-.01-18zM18 14H6v-2h12v2zm0-3H6V9h12v2zm0-3H6V6h12v2z"/>',
  label: '<path d="M2.5 4v3h5v12h3V7h5V4h-13zm19 5h-9v3h3v7h3v-7h3V9z"/>',
  image: '<path d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"/>',
  assertText: '<path d="M12.45 16h2.09L9.43 3H7.57L2.46 16h2.09l1.12-3h5.64l1.14 3zm-6.02-5L8.5 5.48 10.57 11H6.43zm15.16.59-8.09 8.09L9.83 16l-1.41 1.41 5.09 5.09L23 13l-1.41-1.41z"/>',
  assertVisible: '<path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/>',
  playwright:
    '<path d="M19 3h-4.18C14.4 1.84 13.3 1 12 1s-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm-2 14-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z"/>',
  testStart: '<path d="M14.4 6 14 4H5v17h2v-7h5.6l.4 2h7V6z"/>'
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function modifierLabels() {
  return { alt: t('mmn.spy-http.tabs.shortcuts.key.alt', 'Alt'), shift: t('mmn.spy-http.tabs.shortcuts.key.shift', 'Shift') };
}

/** « ⌥ + ⇧ + S » sur macOS, « Alt + Maj + S » ailleurs */
function shortcutText(letter: string): string {
  return formatShortcut(['alt', 'shift', letter.toUpperCase()], modifierLabels(), getPlatform());
}

/** Même raccourci, en touches <kbd> pour les bandeaux */
function shortcutKbd(letter: string): string {
  const labels = getPlatform() === 'mac' ? { alt: '⌥', shift: '⇧' } : modifierLabels();
  return [labels.alt, labels.shift, letter.toUpperCase()].map((key) => `<kbd>${escapeHtml(key)}</kbd>`).join('');
}

function menuHintHtml(): string {
  const [before, after = ''] = t('mmn.record-menu.hint', 'Tuello is recording: press {{shortcut}} to open the actions menu').split('{{shortcut}}');
  return `${escapeHtml(before)}${shortcutKbd(MENU_KEY)}${escapeHtml(after)}`;
}

function buildMenuItems(): RecordMenuItem[] {
  const nextClick = t('mmn.record-menu.next-click', 'then click the element');
  return [
    {
      id: 'screenshot',
      label: t('mmn.spy-http.tabs.shortcuts.screenshot', 'Screenshot'),
      detail: shortcutText(screenshotKeyboardShortcut.key),
      icon: MENU_ICONS.screenshot
    },
    { id: 'annotate', label: t('mmn.record-menu.annotate', 'Annotated screenshot'), detail: t('mmn.record-menu.annotate.detail', 'frame or brush'), icon: MENU_ICONS.annotate },
    {
      id: 'comment',
      label: t('mmn.spy-http.tabs.shortcuts.add.comment', 'Add comment'),
      detail: shortcutText(commentKeyboardShortcut.key),
      icon: MENU_ICONS.comment
    },
    { id: 'label', label: t('mmn.record-menu.label', 'Record by label'), detail: nextClick, icon: MENU_ICONS.label },
    { id: 'image', label: t('mmn.record-menu.image', 'Record by image'), detail: nextClick, icon: MENU_ICONS.image },
    {
      label: t('mmn.record-menu.playwright', 'Playwright test'),
      detail: t('mmn.record-menu.playwright.detail', 'checks, test start'),
      icon: MENU_ICONS.playwright,
      children: [
        { id: 'assertText', label: t('mmn.record-menu.assert-text', 'Check a text'), detail: nextClick, icon: MENU_ICONS.assertText },
        { id: 'assertVisible', label: t('mmn.record-menu.assert-visible', 'Check an element is visible'), detail: nextClick, icon: MENU_ICONS.assertVisible },
        { id: 'testStart', label: t('mmn.record-menu.test-start', 'The test starts here'), detail: t('mmn.record-menu.test-start.detail', 'Playwright export'), icon: MENU_ICONS.testStart }
      ]
    }
  ];
}

function armedNoticeHtml(mode: ArmedMode): string {
  const texts: Record<ArmedMode, string> = {
    label: t('mmn.record-menu.armed.label', 'Next click: record by label'),
    image: t('mmn.record-menu.armed.image', 'Next click: record by image'),
    assertText: t('mmn.record-menu.armed.assert-text', 'Next click: check the text of the element'),
    assertVisible: t('mmn.record-menu.armed.assert-visible', 'Next click: check the element is visible')
  };
  return `${escapeHtml(texts[mode])} <small>· ${escapeHtml(t('mmn.record-menu.armed.cancel', 'Esc to cancel'))}</small>`;
}

/**
 * Sur macOS, ⌥ change le caractère produit (⌥⇧M donne « Â ») : on reconnaît donc la touche
 * physique. Celle qui porte le M dépend de la disposition (Semicolon en AZERTY) : l'API
 * Keyboard la donne quand elle est disponible (refusée dans certaines iframes).
 */
function resolveMenuKeyCode() {
  try {
    const keyboard = (navigator as any).keyboard;
    keyboard
      ?.getLayoutMap?.()
      .then((layout: Map<string, string>) => {
        for (const [code, key] of layout) {
          if (key.toLowerCase() === MENU_KEY.toLowerCase()) {
            menuKeyCode = code;
            return;
          }
        }
      })
      .catch(() => {});
  } catch {
    // disposition inconnue : on garde KeyM
  }
}

function isMenuShortcut(e: { key: string; code: string; altKey: boolean; shiftKey: boolean; ctrlKey?: boolean; metaKey?: boolean }): boolean {
  return !!e.altKey && !!e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === menuKeyCode || e.key?.toUpperCase() === MENU_KEY);
}

function swallow(e: Event) {
  if (e.cancelable) {
    e.preventDefault();
  }
  e.stopImmediatePropagation();
}

function pointerTracker(e: MouseEvent) {
  lastPointer = { x: e.clientX, y: e.clientY };
}

/** Diffuse l'état du menu à toutes les frames de l'onglet, y compris celle-ci (appliqué tout de suite) */
function broadcastMenuState(state: RecordMenuState) {
  applyRecordMenuState(state);
  chrome.runtime.sendMessage({ action: 'RECORD_MENU_SYNC', value: state }, () => chrome.runtime.lastError);
}

/** État reçu du service worker (message RECORD_MENU_STATE), dans chaque frame */
export function applyRecordMenuState(state: RecordMenuState) {
  if (!recording || !state) {
    return;
  }
  if (state.open !== undefined) {
    menuOpenInTop = state.open;
  }
  if (state.armed !== undefined) {
    armedMode = state.armed;
    if (window.self === window.top) {
      setRecordMenuArmedNotice(armedMode ? armedNoticeHtml(armedMode) : null);
    }
  }
}

/**
 * Événement adressé au menu (message RECORD_MENU_EVENT) : ouverture demandée par une iframe
 * ou par le menu contextuel, touche relayée par une iframe qui a le focus.
 */
export function handleRecordMenuEvent(event: RecordMenuEvent) {
  if (!recording || !event) {
    return;
  }
  if (event.type === 'openHere') {
    requestMenuOpen();
  } else if (event.type === 'open' && window.self === window.top) {
    // Coordonnées de page de la frame top-level -> viewport
    openMenuAt(event.x - window.scrollX, event.y - window.scrollY);
  } else if (event.type === 'key' && window.self === window.top) {
    handleRecordMenuKey(event);
  }
}

/** Ouvre le menu sous le curseur : directement dans la frame top-level, sinon en lui demandant */
function requestMenuOpen() {
  const pointer = lastPointer ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  if (window.self === window.top) {
    openMenuAt(pointer.x, pointer.y);
    return;
  }
  resolveTopPageCoordinates(pointer.x + window.scrollX, pointer.y + window.scrollY).then(({ x, y }) => {
    chrome.runtime.sendMessage({ action: 'RECORD_MENU_TO_TOP', value: { type: 'open', x, y } }, () => chrome.runtime.lastError);
  });
}

function openMenuAt(x: number, y: number) {
  if (isAnnotating()) {
    return;
  }
  // Ouvrir le menu annule un clic visé en attente
  broadcastMenuState({ open: true, armed: null });
  openRecordMenu({
    x,
    y,
    items: buildMenuItems(),
    texts: {
      title: 'Tuello',
      subtitle: t('mmn.record-menu.subtitle', 'Point to an action'),
      footer: t('mmn.record-menu.footer', 'Move toward an action and click · 1 to 6 · Esc to close'),
      groupFooter: t('mmn.record-menu.group-footer', 'Move toward an action and click · 1 to 3 · Esc to go back')
    },
    onSelect: runMenuAction,
    onClose: () => broadcastMenuState({ open: false }),
    isToggleKey: isMenuShortcut
  });
}

/** Attend que la page soit repeinte sans le menu avant d'agir (capture d'écran) */
function afterRepaint(callback: () => void) {
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(callback, 30)));
}

function runMenuAction(id: RecordMenuActionId) {
  switch (id) {
    case 'screenshot':
      afterRepaint(() => takeScreenshot());
      break;
    case 'annotate':
      annotateScreenshot();
      break;
    case 'comment':
      openCommentForm();
      break;
    case 'testStart':
      chrome.runtime.sendMessage({ action: 'RECORD_MENU_TEST_START' }, (added) => {
        void chrome.runtime.lastError;
        showToast(added ? t('mmn.spy-http.menu.test-start.done', 'Tuello: test start marked') : t('mmn.spy-http.menu.not-recording', 'Tuello: no recording in progress'));
      });
      break;
    default:
      broadcastMenuState({ armed: id });
  }
}

function runArmedAction(mode: ArmedMode, target: HTMLElement) {
  switch (mode) {
    case 'label':
      recordByLabel(target);
      break;
    case 'image':
      // findImageHover : l'élément survolé est celui qu'on vient de cliquer
      recordImage(true);
      break;
    default: {
      const assertion = captureAssertion(mode === 'assertText' ? 'text' : 'visible', target);
      if (!assertion) {
        showToast(t('mmn.spy-http.menu.assert.empty', 'Tuello: no text to check here'));
        return;
      }
      chrome.runtime.sendMessage({ action: 'RECORD_ASSERTION_ACTION', value: assertion }, () => {
        showToast(t('mmn.spy-http.menu.assert.done', 'Tuello: check recorded'));
      });
    }
  }
}

/**
 * Clavier, dans chaque frame : ouverture du menu, relais des touches vers la frame top-level
 * quand le menu y est ouvert mais que le focus est ici, Échap pour annuler un clic visé.
 */
function menuKeyGuard(e: KeyboardEvent) {
  if (!e.isTrusted) {
    return;
  }
  // Menu ou outil d'annotation ouvert dans cette même frame : il intercepte lui-même le clavier
  if (window.self === window.top && (isRecordMenuOpen() || isAnnotating())) {
    return;
  }
  if (menuOpenInTop && window.self !== window.top) {
    swallow(e);
    if (e.type === 'keydown') {
      const value: RecordMenuEvent = { type: 'key', key: e.key, code: e.code, altKey: e.altKey, shiftKey: e.shiftKey };
      chrome.runtime.sendMessage({ action: 'RECORD_MENU_TO_TOP', value }, () => chrome.runtime.lastError);
    }
    return;
  }
  if (isMenuShortcut(e)) {
    // Toutes les phases de la touche (keypress, keyup) : ni caractère saisi, ni action enregistrée
    swallow(e);
    if (e.type === 'keydown' && !e.repeat) {
      requestMenuOpen();
    }
    return;
  }
  if (armedMode && e.key === 'Escape') {
    swallow(e);
    if (e.type === 'keydown') {
      broadcastMenuState({ armed: null });
      showToast(t('mmn.record-menu.armed.cancelled', 'Tuello: cancelled'));
    }
  }
}

/**
 * Clic visé (mode armé), dans chaque frame : le clic est confisqué à la page et à
 * l'enregistreur, l'action choisie dans le menu s'applique à l'élément cliqué.
 */
function armedPointerGuard(e: MouseEvent) {
  if (!armedMode || !e.isTrusted || e.button !== 0) {
    return;
  }
  swallow(e);
  if (e.type !== 'click') {
    return;
  }
  const mode = armedMode;
  // Désarmé avant d'agir : le clic rejoué par « par libellé » / « par image » doit passer
  broadcastMenuState({ armed: null });
  runArmedAction(mode, e.target as HTMLElement);
}

function mousedownListener(e) {
  // Maj+clic est enregistré par libellé (labelListener) : pas de capture à préparer
  if (e.shiftKey && !e.altKey) {
    return;
  }

  // Démarre la capture "avant" dès maintenant, avant que le click qui suit ne laisse la page
  // réagir : attendre l'événement 'click' pour la déclencher était trop tard (masquage et capture asynchrones, cf. prepareClickScreenshot côté background).
  //
  // e.pageX/e.pageY sont relatifs au document de CE frame : dans une iframe, ça ignore son
  // propre décalage dans la page hôte (header, menu...). La capture, elle, est un
  // screenshot plein-onglet (chrome.tabs.captureVisibleTab) dont la géométrie est celle du
  // frame top-level : on convertit donc avant d'envoyer, sans quoi le repère dessiné plus
  // tard sur l'image (voir drawScreenshotWithMarker) apparaît décalé en haut à gauche du
  // clic réel.
  resolveTopPageCoordinates(e.pageX, e.pageY).then(({ x, y }) => {
    chrome.runtime.sendMessage(
      {
        action: 'PREPARE_CLICK_SCREENSHOT',
        value: { x, y }
      },
      () => {}
    );
  });
}

function resizeListener() {
  const useraction = new UserAction(null);
  useraction.type = 'resize';
  useraction.hrefLocation = window.location.href;
  useraction.frame = frame;
  chrome.runtime.sendMessage(
    {
      action: 'RECORD_USER_ACTION',
      value: useraction
    },
    () => {}
  );
}

function recordImage(withClick: boolean) {
  // if (elt && elt.length > 0 && elt[elt.length - 1].nodeName.toLowerCase() === 'img') {
  const elt = findImageHover();
  if (elt) {
    // const elt = document.querySelectorAll( ":hover" );
    document.getElementById('cover-spin')?.style?.setProperty('display', 'block', 'important');

    // Record by img
    // L'élément est par définition survolé (findImageHover) : on force la capture d'un
    // rendu au repos, sinon la référence porte les couleurs du :hover et ne correspond
    // à rien au rejeu.
    convertElementToBase64(elt as HTMLElement, true)
      .then((base64Img) => {
        const action = new UserAction(null);
        action.type = 'recordByImg';
        action.value = base64Img;
        action.frame = frame;
        ((action.clientHeight = elt.clientHeight), (action.clientWidth = elt.clientWidth));
        action.imageType = elt instanceof HTMLImageElement ? ImageType.IMG : ImageType.BACKGROUND;
        chrome.runtime.sendMessage(
          {
            action: 'RECORD_BY_IMAGE_ACTION',
            value: action
          },
          (response) => {
            lightbox.open({ content: 'Capture Img OK', autocCloseMs: 800 });
          }
        );
        document.getElementById('cover-spin')?.style?.setProperty('display', 'none', 'important');
        // TODO : voir pour enlever ce settimeout
        if (withClick) {
          setTimeout(() => {
            elt.click();
          }, 200);
        }
      })
      .catch((error) => {
        document.getElementById('cover-spin')?.style?.setProperty('display', 'none', 'important');
        // Sans retour visuel, l'utilisateur croit avoir enregistré l'image alors qu'aucune action n'a été créée
        console.warn('Tuello: capture image impossible', error);
        lightbox.open({ content: 'Capture Img KO : ' + (error?.message || 'image non exploitable'), autocCloseMs: 2500 });
      });
  }
}
