import { Action } from '../../../src/app/spy-http/models/Action';
import { ActionType } from '../../../src/app/spy-http/models/ActionType';
import { ComparisonResult } from '../models/ComparisonResult';
import { IFrame } from '../models/IFrame';
import { interpolate, loadMessages } from './mosaicMenu';
import { captureVisibleTabWithRetry, getFrameIdFromSrc, getTabWindow } from './uiRecorderHandler';
import { UserAction } from '../models/UserAction';
import { decodeImage, encodePng } from '../utils/imageCodec';
import { comparePngImages } from '../utils/imageCompare';
import { buildResizeOnCurrentScreen } from '../utils/windowPlacement';

/** Timeout par défaut pour les actions en ms */
const ACTION_TIMEOUT_MS = 30000;

/** Délai d'attente avant capture screenshot pour s'assurer du rendu complet */
const SCREENSHOT_RENDER_DELAY_MS = 300;

/** Dimensions minimales et maximales pour la fenêtre */
const MIN_WINDOW_SIZE = 100;
const MAX_WINDOW_SIZE = 10000;

/** Bornes d'affichage du commentaire pendant le rejeu (ms) */
const MIN_COMMENT_DISPLAY_MS = 2000;
const MAX_COMMENT_DISPLAY_MS = 10000;

/**
 * Rejeu accéléré : délai minimum avant une action. La cible peut être affichée avant
 * que l'application n'y ait branché ses gestionnaires (fin de rendu, animation).
 */
const FAST_REPLAY_MIN_DELAY_MS = 250;

/**
 * Attente supplémentaire de la cible, une fois le délai enregistré écoulé. Une page plus
 * lente qu'à l'enregistrement (premier chargement sans cache, appels HTTP non bouchonnés)
 * n'a pas toujours affiché le bouton à temps : le clic partait dans le vide et le rejeu
 * suivant, page en cache, réussissait. Une cible déjà affichée ne retarde rien.
 */
const TARGET_GRACE_MS = 5000;

/** Rejeu accéléré : intervalle entre deux recherches de l'iframe d'une action (en cours de chargement) */
const FRAME_POLL_MS = 100;

/**
 * Chrome met le service worker en veille après 30 s sans appel d'API, et un simple setTimeout
 * n'en est pas un : un délai enregistré plus long (ou une pause) faisait disparaître le rejeu.
 */
const KEEP_ALIVE_INTERVAL_MS = 20000;

/** Issue de l'envoi d'une action à la page (voir deliverUserAction) */
type DeliveryStatus = 'played' | 'failed' | 'unreachable';

/**
 * Actions après lesquelles une navigation complète peut suivre. Le player se met en
 * pause sur onBeforeNavigate : si celle-ci démarre après coup (submit lent), une action
 * accélérée serait déjà partie dans l'ancienne page et perdue à son déchargement.
 */
const MAY_NAVIGATE_TYPES = ['enterKey', 'recordByImg', 'reload'];

/** Types d'`<input>` dont le clic peut soumettre un formulaire */
const SUBMITTING_INPUT_TYPES = ['submit', 'image', 'button', 'reset'];

/**
 * L'action peut-elle attendre sa cible côté page ? Il faut de quoi la reconnaître :
 * - clic : une description qui désigne l'élément (testId, rôle, libellé, texte ou à défaut
 *   sélecteur CSS ; mêmes critères que matchesTarget, non importé ici car module DOM) ;
 * - saisie, Entrée : le sélecteur CSS du champ ;
 * - Maj+clic : le libellé ; image : l'image enregistrée ;
 * - scroll : rien (les scrolls successifs sont fusionnés et leurs délais additionnés :
 *   c'est l'action dont le délai enregistré est le plus long).
 * Une action dans une iframe s'accélère comme les autres : l'attente de la cible tourne
 * dans la frame qui la joue, et le player attend que l'iframe soit chargée (handleUserAction).
 *
 * @returns la raison du refus, ou null si l'action peut attendre sa cible
 */
function notAccelerableReason(action: Action): string | null {
  const userAction = action.userAction;
  if (!userAction) {
    return `type d'action non géré (${action.actionType})`;
  }
  switch (action.actionType) {
    case ActionType.EVENT:
      if (userAction.type === 'click') {
        const target = userAction.target;
        return target?.testId || target?.label || target?.placeholder || target?.role || target?.text || target?.selector ? null : 'cible du clic sans description exploitable (ni testId, ni rôle et nom, ni libellé, ni texte, ni sélecteur)';
      }
      // Scroll : rien à reconnaître, la page attend seulement de pouvoir atteindre la position
      if (userAction.type === 'scroll') {
        return null;
      }
      if (userAction.type === 'input' || userAction.type === 'enterKey') {
        return userAction.selector ? null : 'champ sans sélecteur CSS';
      }
      return `type d'action non géré (${userAction.type})`;
    case ActionType.RECORD_BY_LABEL:
      return userAction.label ? null : 'libellé absent';
    case ActionType.RECORD_BY_IMAGE:
      return userAction.value ? null : 'image absente';
    default:
      return `type d'action non géré (${action.actionType})`;
  }
}

/** Un clic sur un champ de saisie sert à le focaliser : il ne déclenche pas de navigation */
function isFieldClick(previous: Action): boolean {
  const target = previous.userAction?.type === 'click' ? previous.userAction.target : undefined;
  if (!target) {
    return false;
  }
  return target.tag === 'textarea' || target.tag === 'select' || (target.tag === 'input' && !SUBMITTING_INPUT_TYPES.includes(target.inputType));
}

/**
 * L'action précédente a-t-elle pu déclencher une navigation complète ? Dans le doute, oui.
 *
 * @returns la raison (navigation possible), ou null si la page n'a pas changé
 */
function navigationReason(previous: Action, next: Action): string | null {
  // Enregistrement qui note le document de chaque action : on sait si la page a été
  // chargée entre les deux. Un changement de route d'une SPA (Angular...) garde le même
  // document et peut donc être accéléré, quel que soit le type de l'action précédente.
  const previousDocument = previous.userAction?.documentId;
  const nextDocument = next.userAction?.documentId;
  if (previousDocument && nextDocument) {
    return previousDocument !== nextDocument ? "page rechargée entre les deux actions à l'enregistrement (document différent)" : null;
  }

  // Enregistrement plus ancien : on devine d'après le type d'action et l'URL
  const legacy = ' (enregistrement sans identifiant de document : à réenregistrer)';
  if (previous.actionType === ActionType.NAVIGATE) {
    return 'action précédente de type navigation';
  }
  if (MAY_NAVIGATE_TYPES.includes(previous.userAction?.type)) {
    return `action précédente de type ${previous.userAction.type}${legacy}`;
  }
  const previousHref = previous.userAction?.hrefLocation;
  if (!previousHref) {
    return null;
  }
  // Un changement d'URL entre les deux actions signale une navigation (ou un changement
  // de route d'une SPA, écarté aussi par prudence)
  const nextHref = next.userAction?.hrefLocation;
  if (nextHref) {
    return nextHref !== previousHref ? `URL différente entre les deux actions${legacy}` : null;
  }
  // L'action suivante ne porte pas d'URL (saisie, Entrée, image) : seul un clic sur un
  // champ garantit que la page n'a pas changé entre les deux
  return isFieldClick(previous) ? null : `action sans URL après un clic${legacy}`;
}

/** Frame où l'action a été enregistrée (0 = page principale) */
function frameOf(action: Action): number {
  return action.userAction?.frame?.frameId ?? 0;
}

/**
 * Action à laquelle comparer `next` pour savoir si sa page a été rechargée : la précédente,
 * ou, si celle-ci a été jouée dans une autre frame (page principale ↔ iframe), la dernière
 * action de la même frame. Deux frames ont toujours des documents différents : comparer
 * leurs documentId ferait croire à un rechargement à chaque passage de l'une à l'autre.
 *
 * @returns l'action de référence, ou la raison du refus si aucune n'est sûre
 */
function referenceAction(actions: Action[], index: number): Action | string {
  const previous = actions[index - 1];
  const next = actions[index];
  if (!previous.userAction || frameOf(previous) === frameOf(next)) {
    return previous;
  }
  for (let i = index - 1; i >= 0; i--) {
    const candidate = actions[i];
    // Une navigation de la page principale recrée aussi ses iframes
    if (candidate.actionType === ActionType.NAVIGATE) {
      return 'navigation de la page depuis la dernière action de cette frame';
    }
    if (candidate.userAction && frameOf(candidate) === frameOf(next)) {
      return candidate;
    }
  }
  return 'première action dans cette frame';
}

/**
 * Une action peut être accélérée si la page sait reconnaître sa cible et que l'action
 * précédente ne peut pas déclencher de navigation. Sinon, le délai enregistré est
 * conservé tel quel.
 *
 * @param index rang de l'action à jouer dans `actions`
 * @returns la raison du refus, ou null si l'action peut être accélérée
 */
function fastReplayRefusal(actions: Action[], index: number, delay: number): string | null {
  const next = actions[index];
  if (index < 1 || !next) {
    return 'première action du rejeu';
  }
  if (delay <= FAST_REPLAY_MIN_DELAY_MS) {
    return `délai enregistré déjà court (${delay} ms)`;
  }
  const notAccelerable = notAccelerableReason(next);
  if (notAccelerable) {
    return notAccelerable;
  }
  const reference = referenceAction(actions, index);
  return typeof reference === 'string' ? reference : navigationReason(reference, next);
}

/** Options de rejeu */
export interface PlayerOptions {
  /**
   * Rejeu silencieux (scénario lancé depuis la mosaïque) : à la fin comme en cas
   * d'échec d'une action, le panneau Tuello ne doit pas s'ouvrir — l'utilisateur a
   * juste demandé l'ouverture d'un site. Le nettoyage passe par ce callback, à la
   * place du message ACTIONS_RESULTS qui rouvre le panneau et l'écran de comparaison.
   */
  onFinished?: () => void;
}

/** Résultat d'une action */
interface ActionResult {
  success: boolean;
  actionIndex: number;
  actionType: string;
  error?: string;
}

/** Capture prise pendant le rejeu, en attente de comparaison avec sa référence */
interface PendingCapture {
  action: Action;
  actionIndex: number;
  image: string;
}

export class Player {
  yieldActions: Generator<Action>;
  initialActions: Action[];
  timeoutId: ReturnType<typeof setTimeout> | null = null;
  pauseCurrentAction = false;
  chromeTabId: number;
  count = 0;
  comparisonResults: ComparisonResult[] = [];
  actionResults: ActionResult[] = [];
  /** Captures du rejeu, comparées une fois toutes les actions jouées */
  private captures: PendingCapture[] = [];
  /** Toutes les actions ont été jouées : il ne reste qu'à comparer et à rendre les résultats */
  private finished = false;
  /** La page navigue pendant la comparaison : les résultats attendent qu'elle puisse les recevoir */
  private navigatingAfterEnd = false;
  /** Les résultats sont prêts et attendent la fin de cette navigation */
  private resultsHeld = false;
  private isDestroyed = false;
  private onFinished?: () => void;
  /** Réglage « Rejeu accéléré », lu à la création du player */
  private fastReplay = false;
  /** Attente maximale de la cible transmise avec la prochaine action */
  private nextMaxWaitMs: number | undefined;
  /** L'attente de la prochaine action suit son délai enregistré (et non un rejeu accéléré) */
  private nextWaitIsGrace = false;
  /**
   * Rejeu accéléré : délai avant lequel un clic n'accepte que sa cible à la position
   * enregistrée. Retrouvée ailleurs dans la page, elle ne part qu'une fois le délai
   * enregistré écoulé (voir TargetWait côté page).
   */
  private nextRelocateAfterMs: number | undefined;
  /** Une action est partie vers la page et n'a pas encore répondu */
  private actionInFlight = false;
  /** Une navigation a démarré pendant l'action en cours : la page qui l'exécutait a disparu */
  private interruptedByNavigation = false;
  /** Début du rejeu, pour la durée affichée par le panneau à la fin */
  private startedAt = Date.now();
  private keepAliveId: ReturnType<typeof setInterval> | null = setInterval(() => chrome.runtime.getPlatformInfo(), KEEP_ALIVE_INTERVAL_MS);
  /** Rejeu sans retour visuel de Tuello (scénario lancé depuis la mosaïque) */
  readonly silent: boolean;

  constructor(actions: Action[], chromeTabId: number, senderResponse: (response?: any) => void, options?: PlayerOptions) {
    this.initialActions = actions;
    this.chromeTabId = chromeTabId;
    this.yieldActions = this.iterateGenerator(actions);
    this.onFinished = options?.onFinished;
    this.silent = !!options?.onFinished;
    // Lecture asynchrone sans risque : la première action garde toujours son délai
    // enregistré (startTimeout), le réglage n'est consulté qu'à partir de la deuxième.
    chrome.storage.local.get(['fastReplay'], (results) => {
      this.fastReplay = !chrome.runtime.lastError && !!results?.fastReplay;
      this.logFastReplay('activé');
    });
  }

  /**
   * Mode verbeux, rejeu accéléré uniquement : trace dans la console de la page les
   * décisions du player, invisibles sinon (il tourne dans le service worker).
   */
  private logFastReplay(message: string): void {
    if (!this.fastReplay) {
      return;
    }
    chrome.tabs.sendMessage(this.chromeTabId, { action: 'LOG_FAST_REPLAY', value: `- Rejeu accéléré - ${message}` }, { frameId: 0 }, () => chrome.runtime.lastError);
  }

  /** Libellé d'une action pour les logs : son rang dans la liste (à partir de 1) et son type */
  private describeAction(index: number): string {
    const action = this.initialActions[index];
    return `action ${index + 1} (${action?.userAction?.type ?? action?.actionType})`;
  }

  /** Termine un rejeu silencieux (fin normale ou action en échec) */
  finishSilently(): void {
    this.destroy();
    this.onFinished?.();
  }

  /**
   * Nettoie les ressources du player
   */
  destroy(): void {
    // Arrêt ou nouveau rejeu pendant la comparaison
    if (this.finished && !this.isDestroyed && !this.silent) {
      this.sendToContent({ action: 'HIDE_REPLAY_LOADER' });
    }
    this.isDestroyed = true;
    this.stopKeepAlive();
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
  }

  private stopKeepAlive(): void {
    if (this.keepAliveId) {
      clearInterval(this.keepAliveId);
      this.keepAliveId = null;
    }
  }

  /**
   * Pause demandée par le début d'une navigation de l'onglet rejoué. Une action en cours
   * à ce moment-là est perdue avec sa page : treatAction la rejoue à la reprise.
   */
  pauseForNavigation(): void {
    if (this.finished) {
      this.navigatingAfterEnd = true;
      return;
    }
    if (this.actionInFlight) {
      this.interruptedByNavigation = true;
    }
    this.launchAction('PAUSE');
  }

  /**
   * Attente de la cible après le délai de l'action, pour les actions qui savent la reconnaître.
   * Délai compacté : l'action part plus tôt qu'à l'enregistrement, avec les mêmes précautions
   * que le rejeu accéléré. Le temps retiré par le compactage reste disponible pour l'attente.
   */
  private setTargetWait(action: Action | undefined): void {
    const removedMs = Math.max((action?.recordedDelay ?? 0) - (action?.delay ?? 0), 0);
    const canWait = !!action && !notAccelerableReason(action);
    this.nextWaitIsGrace = !(canWait && removedMs > 0);
    this.nextRelocateAfterMs = this.nextWaitIsGrace ? undefined : removedMs;
    this.nextMaxWaitMs = canWait ? removedMs + TARGET_GRACE_MS : undefined;
  }

  private startTimeout(): void {
    // Une action encore en cours planifiera elle-même la suite : un second minuteur
    // ferait partir deux actions et en sauterait une.
    if (this.isDestroyed || this.actionInFlight) return;
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }

    // Reprise (lancement, fin de navigation, PLAY après PAUSE) : toujours le délai enregistré
    const currentAction = this.initialActions[this.count];
    if (!currentAction) {
      // La dernière action a déclenché la navigation qui vient de finir : il ne reste qu'à
      // conclure. Sans cela, le rejeu restait indéfiniment « en cours ».
      this.timeoutId = setTimeout(() => this.treatAction(), 0);
      return;
    }
    this.setTargetWait(currentAction);
    if (this.count > 0) {
      this.logFastReplay(`${this.describeAction(this.count)} : délai enregistré conservé (${currentAction.delay} ms), reprise après une navigation ou une pause`);
    }
    // Action sans délai (fichier importé) : jouée tout de suite, le rejeu restait sinon bloqué
    this.timeoutId = setTimeout(() => this.treatAction(), currentAction.delay ?? 0);
  }

  async treatAction(): Promise<void> {
    if (this.isDestroyed) return;

    const action = this.yieldActions.next();
    const currentIndex = this.count;
    this.count++;

    const userAction = action.value?.userAction ?? null;
    const maxWaitMs = this.nextMaxWaitMs;
    const graceWait = this.nextWaitIsGrace;
    const relocateAfterMs = this.nextRelocateAfterMs;
    this.nextMaxWaitMs = undefined;
    this.nextRelocateAfterMs = undefined;

    if (action.done) {
      this.cleanup();
      await this.finish();
      return;
    }

    this.actionInFlight = true;
    this.interruptedByNavigation = false;

    let actionSuccess = true;
    let actionError: string | undefined;

    try {
      if (action.value.actionType === 'NAVIGATE') {
        actionSuccess = await this.handleNavigate(userAction);
      } else if (action.value.actionType === 'SCREENSHOT') {
        actionSuccess = await this.captureScreenshot(action.value, currentIndex);
      } else if (action.value.actionType === 'COMMENT') {
        actionSuccess = await this.showComment(action.value);
      } else if (action.value.actionType === 'TEST_START') {
        // Simple repère pour l'export Playwright : rien à rejouer. Sans ce cas, il partait
        // dans handleUserAction sans userAction et le rejeu échouait sur cette étape.
        actionSuccess = true;
      } else {
        actionSuccess = await this.handleUserAction(userAction, maxWaitMs, graceWait, relocateAfterMs);
      }
    } catch (error) {
      actionSuccess = false;
      actionError = error instanceof Error ? error.message : String(error);
      console.warn(`Erreur action ${action.value.actionType}:`, error);
    }
    this.actionInFlight = false;

    if (this.isDestroyed) return;

    // La page a été déchargée avant d'avoir joué l'action (clic parti pendant un
    // chargement, attente de cible coupée par une navigation) : on la rejoue dans la
    // nouvelle page au lieu de passer à la suivante.
    if (this.interruptedByNavigation && !actionSuccess && action.value.actionType !== ActionType.NAVIGATE) {
      this.interruptedByNavigation = false;
      this.count = currentIndex;
      this.yieldActions = this.iterateGenerator(this.initialActions.slice(currentIndex));
      console.warn(`Tuello: ${this.describeAction(currentIndex)} interrompue par une navigation, rejouée sur la nouvelle page`);
      if (!this.pauseCurrentAction) {
        // La navigation est déjà terminée : sa reprise a été ignorée tant que l'action tournait
        this.startTimeout();
      }
      return;
    }

    // Enregistrer le résultat de l'action
    this.actionResults.push({
      success: actionSuccess,
      actionIndex: currentIndex,
      actionType: action.value.actionType,
      error: actionError
    });

    // Continuer si pas en pause et pas détruit
    if (!this.pauseCurrentAction && !this.isDestroyed) {
      this.scheduleNextAction();
    }
  }

  private cleanup(): void {
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = null;
    }
    this.count = 0;
  }

  /** Fin du rejeu : comparaison des captures, puis envoi des résultats */
  private async finish(): Promise<void> {
    this.finished = true;
    if (!this.silent) {
      // Durée du rejeu seul, sans la comparaison des captures. Via le storage et pas un
      // message : le panneau est recréé à chaque navigation du scénario et peut ne pas
      // être ouvert sur l'écran Spy à la fin du rejeu.
      chrome.storage.local.set({ uiPlayDurationMs: Date.now() - this.startedAt });
    }
    await this.compareCaptures();
    if (this.isDestroyed) {
      return;
    }
    if (this.navigatingAfterEnd) {
      this.resultsHeld = true;
      return;
    }
    this.sendResults();
  }

  private sendResults(): void {
    this.stopKeepAlive();
    // Log des actions échouées pour debug
    const failedActions = this.actionResults.filter((r) => !r.success);
    if (failedActions.length > 0) {
      console.warn(`${failedActions.length} action(s) ont échoué:`, failedActions);
    }

    // Rejeu silencieux : on ne réveille pas le panneau Tuello dans la page
    if (this.onFinished) {
      this.onFinished();
      return;
    }

    chrome.tabs.sendMessage(
      this.chromeTabId,
      {
        action: 'ACTIONS_RESULTS',
        value: {
          comparisonResults: this.comparisonResults,
          actionResults: this.actionResults
        }
      },
      {
        frameId: 0
      },
      () => {
        if (chrome.runtime.lastError) {
          // Ignorer - l'onglet peut être fermé
        }
      }
    );
  }

  /**
   * Affiche dans la page le commentaire saisi pendant l'enregistrement.
   *
   * Le bandeau reste visible jusqu'à l'action suivante (borné) : sans cela, un
   * commentaire suivi d'un long délai disparaissait avant que l'utilisateur ait
   * pu le lire, et un commentaire suivi d'une action immédiate le laissait à
   * l'écran pendant la suite du scénario.
   */
  private async showComment(action: Action): Promise<boolean> {
    // Rejeu silencieux : aucun retour visuel de Tuello dans la page
    if (this.silent || !action.data) {
      return true;
    }

    const nextDelay = this.initialActions[this.count]?.delay ?? 0;
    const durationMs = Math.min(Math.max(nextDelay, MIN_COMMENT_DISPLAY_MS), MAX_COMMENT_DISPLAY_MS);

    return this.sendToContent({
      action: 'SHOW_REPLAY_COMMENT',
      value: action.data,
      durationMs
    });
  }

  /** Retire le bandeau de commentaire (avant une capture d'écran) */
  private async hideComment(): Promise<boolean> {
    if (this.silent) {
      return true;
    }
    return this.sendToContent({ action: 'HIDE_REPLAY_COMMENT' });
  }

  /** Envoie un message au document principal de l'onglet rejoué */
  private sendToContent(message: Record<string, any>): Promise<boolean> {
    return new Promise((resolve) => {
      chrome.tabs.sendMessage(this.chromeTabId, message, { frameId: 0 }, () => {
        // Un content script absent (page interne, onglet fermé) ne doit pas
        // interrompre le rejeu
        resolve(!chrome.runtime.lastError);
      });
    });
  }

  private async handleNavigate(userAction: UserAction): Promise<boolean> {
    // Un rechargement enregistré (F5) est rejoué comme tel : redemander l'URL
    // courante ne recharge pas forcément la page.
    if (userAction.type === 'reload') {
      return new Promise((resolve) => {
        chrome.tabs.reload(this.chromeTabId, {}, () => {
          if (chrome.runtime.lastError) {
            console.warn('Erreur rechargement:', chrome.runtime.lastError.message);
            resolve(false);
          } else {
            resolve(true);
          }
        });
      });
    }

    // On navigue dans l'onglet rejoué : avec l'onglet actif, un scénario lancé
    // depuis la mosaïque pouvait détourner un autre onglet.
    return new Promise((resolve) => {
      chrome.tabs.update(this.chromeTabId, { url: userAction.hrefLocation }, () => {
        if (chrome.runtime.lastError) {
          console.warn('Erreur navigation:', chrome.runtime.lastError.message);
          resolve(false);
        } else {
          resolve(true);
        }
      });
    });
  }

  private async handleUserAction(userAction: UserAction, maxWaitMs?: number, graceWait = false, relocateAfterMs?: number): Promise<boolean> {
    const startedAt = Date.now();
    const inIframe = !!userAction.frame?.src && userAction.frame.frameId > 0;
    // Rejeu accéléré : l'action part avant son délai enregistré, l'iframe peut ne pas être
    // encore chargée (ou son script Tuello pas encore prêt). On lui laisse jusqu'au délai
    // enregistré pour apparaître, au lieu de jouer aussitôt l'action dans la page principale.
    const frameDeadline = startedAt + (inIframe && !graceWait && relocateAfterMs ? relocateAfterMs : 0);

    let frameId = 0;
    if (inIframe) {
      const found = await this.findFrameUntil(userAction.frame.src, frameDeadline);
      if (found === null) {
        // Frame non trouvée, utiliser le frame principal
        if (!graceWait && relocateAfterMs) {
          this.logFastReplay(`${this.describeAction(this.count - 1)} : iframe « ${userAction.frame.src} » introuvable, action jouée dans la page principale`);
        }
      } else {
        frameId = found;
      }
    }
    if (this.isDestroyed) {
      return false;
    }

    // Le temps passé à attendre l'iframe est pris sur l'attente de la cible : l'action ne
    // part jamais plus tard qu'à l'enregistrement (+ la marge habituelle).
    const remaining = (ms: number | undefined) => (ms === undefined ? undefined : Math.max(ms - (Date.now() - startedAt), 0));

    let status = await this.deliverUserAction(userAction, { frameId }, remaining(maxWaitMs), graceWait, remaining(relocateAfterMs));
    // Iframe trouvée mais son script Tuello pas encore injecté : on réessaie tant que le délai le permet
    while (status === 'unreachable' && frameId !== 0 && Date.now() < frameDeadline && !this.isDestroyed) {
      await new Promise((resolve) => setTimeout(resolve, FRAME_POLL_MS));
      status = await this.deliverUserAction(userAction, { frameId }, remaining(maxWaitMs), graceWait, remaining(relocateAfterMs));
    }
    if (status === 'played') {
      return true;
    }
    return this.retryOnOtherFrames(userAction, frameId);
  }

  /**
   * Retrouve l'iframe d'une action par son URL, en réessayant jusqu'à `deadline` (rejeu
   * accéléré : elle peut être en cours de chargement).
   *
   * @returns son frameId, ou null si elle reste introuvable
   */
  private async findFrameUntil(src: string, deadline: number): Promise<number | null> {
    for (;;) {
      try {
        return (await getFrameIdFromSrc(this.chromeTabId, src)).frameId;
      } catch {
        if (this.isDestroyed || Date.now() >= deadline) {
          return null;
        }
        await new Promise((resolve) => setTimeout(resolve, FRAME_POLL_MS));
      }
    }
  }

  /**
   * Rejoue l'action dans les autres frames de l'onglet.
   *
   * L'iframe cible est retrouvée par son URL, qui peut avoir changé depuis
   * l'enregistrement (redirection d'authentification, paramètre de session) :
   * l'action partait alors dans le document principal, où le champ n'existe pas.
   * Limité aux actions capables de dire elles-mêmes qu'elles ont trouvé leur
   * cible ; un clic par coordonnées, lui, réussit toujours et serait rejoué en
   * double.
   */
  private async retryOnOtherFrames(userAction: UserAction, triedFrameId: number): Promise<boolean> {
    if (userAction.type !== 'input' || !userAction.selector) {
      return false;
    }

    const frames = await new Promise<chrome.webNavigation.GetAllFrameResultDetails[]>((resolve) => {
      chrome.webNavigation.getAllFrames({ tabId: this.chromeTabId }, (result) => {
        resolve(chrome.runtime.lastError || !result ? [] : result);
      });
    });

    for (const frame of frames) {
      if (frame.frameId === triedFrameId) {
        continue;
      }
      if (await this.sendMessageToContent(userAction, { frameId: frame.frameId })) {
        return true;
      }
    }
    return false;
  }

  private scheduleNextAction(): void {
    if (this.isDestroyed) return;

    const nextAction = this.initialActions[this.count];
    const currentAction = this.initialActions[this.count - 1];
    const delay = nextAction?.delay ?? currentAction?.delay ?? 0;

    // Rejeu accéléré : le clic part après le délai minimum et la page attend sa cible
    // pendant le reste du délai enregistré, qui devient un plafond.
    if (this.fastReplay && nextAction) {
      const refusal = fastReplayRefusal(this.initialActions, this.count, delay);
      if (!refusal) {
        // Délai compacté : c'est le délai d'origine qui borne l'attente
        const recordedDelay = Math.max(delay, nextAction.recordedDelay ?? 0);
        this.nextMaxWaitMs = recordedDelay - FAST_REPLAY_MIN_DELAY_MS + TARGET_GRACE_MS;
        this.nextWaitIsGrace = false;
        this.nextRelocateAfterMs = recordedDelay - FAST_REPLAY_MIN_DELAY_MS;
        this.timeoutId = setTimeout(() => this.treatAction(), FAST_REPLAY_MIN_DELAY_MS);
        return;
      }
      this.logFastReplay(`${this.describeAction(this.count)} : délai enregistré conservé (${delay} ms), ${refusal}`);
    }

    this.setTargetWait(nextAction);
    this.timeoutId = setTimeout(() => this.treatAction(), delay);
  }

  *iterateGenerator(actions: Action[]) {
    for (const action of actions) {
      yield action;
    }
  }

  launchAction(state: string): number {
    // Plus rien à mettre en pause ni à reprendre ; seule la fin d'une navigation compte
    if (this.finished && state !== 'RESET') {
      if (state === 'PLAY') {
        this.navigatingAfterEnd = false;
        if (this.resultsHeld) {
          this.resultsHeld = false;
          this.sendResults();
        }
      }
      return this.count;
    }
    switch (state) {
      case 'PLAY':
        this.pauseCurrentAction = false;
        this.startTimeout();
        break;
      case 'PAUSE':
        this.pauseCurrentAction = true;
        if (this.timeoutId) {
          clearTimeout(this.timeoutId);
          this.timeoutId = null;
        }
        break;
      case 'RESET':
        this.pauseCurrentAction = false;
        this.yieldActions = this.iterateGenerator(this.initialActions);
        this.actionResults = [];
        // count et comparisonResults font partie de l'état du rejeu : sans reset,
        // les délais repartaient au mauvais index et les comparaisons s'empilaient
        // d'un rejeu à l'autre.
        this.count = 0;
        this.comparisonResults = [];
        this.captures = [];
        this.finished = false;
        this.navigatingAfterEnd = false;
        this.resultsHeld = false;
        this.nextMaxWaitMs = undefined;
        this.interruptedByNavigation = false;
        this.startedAt = Date.now();
        if (this.timeoutId) {
          clearTimeout(this.timeoutId);
          this.timeoutId = null;
        }
        break;
      default:
        this.pauseCurrentAction = false;
        this.startTimeout();
        break;
    }
    return this.count;
  }

  /**
   * Valide les dimensions de la fenêtre
   */
  private validateWindowDimensions(dimensions: { width?: number; height?: number; top?: number; left?: number }): boolean {
    const { width, height, top, left } = dimensions;

    if (width !== undefined && (width < MIN_WINDOW_SIZE || width > MAX_WINDOW_SIZE)) {
      console.warn(`Largeur invalide: ${width}`);
      return false;
    }
    if (height !== undefined && (height < MIN_WINDOW_SIZE || height > MAX_WINDOW_SIZE)) {
      console.warn(`Hauteur invalide: ${height}`);
      return false;
    }
    if (top !== undefined && (top < -MAX_WINDOW_SIZE || top > MAX_WINDOW_SIZE)) {
      console.warn(`Position top invalide: ${top}`);
      return false;
    }
    if (left !== undefined && (left < -MAX_WINDOW_SIZE || left > MAX_WINDOW_SIZE)) {
      console.warn(`Position left invalide: ${left}`);
      return false;
    }

    return true;
  }

  async sendMessageToContent(userAction: UserAction, options?: chrome.tabs.MessageSendOptions, maxWaitMs?: number, graceWait = false, relocateAfterMs?: number): Promise<boolean> {
    return (await this.deliverUserAction(userAction, options, maxWaitMs, graceWait, relocateAfterMs)) === 'played';
  }

  /**
   * Envoie l'action à la page.
   *
   * @returns 'played' si la page l'a jouée, 'failed' si elle a échoué, 'unreachable' si
   * aucun script Tuello n'a répondu dans la frame visée (pas encore injecté, ou frame disparue)
   */
  private deliverUserAction(userAction: UserAction, options?: chrome.tabs.MessageSendOptions, maxWaitMs?: number, graceWait = false, relocateAfterMs?: number): Promise<DeliveryStatus> {
    return new Promise((resolve) => {
      // Créer un timeout pour éviter de bloquer indéfiniment. L'attente de la cible
      // (rejeu accéléré) s'y ajoute : un délai enregistré long ferait sinon échouer l'action.
      const timeoutId = setTimeout(
        () => {
          console.warn(`Timeout atteint pour l'action: ${userAction.type}`);
          resolve('failed');
        },
        ACTION_TIMEOUT_MS + (maxWaitMs ?? 0)
      );

      if (userAction.type === 'resize') {
        // Valider les dimensions avant de redimensionner
        if (!this.validateWindowDimensions(userAction.htmlCoordinates)) {
          clearTimeout(timeoutId);
          resolve('failed');
          return;
        }

        this.resizeWindow(userAction)
          .then(() => resolve('played'))
          .catch((error) => {
            console.warn('Erreur redimensionnement:', error);
            resolve('failed');
          })
          .then(() => clearTimeout(timeoutId));
      } else {
        // Vérifier que l'onglet existe encore
        chrome.tabs.get(this.chromeTabId, (tab) => {
          if (chrome.runtime.lastError || !tab) {
            clearTimeout(timeoutId);
            console.warn('Onglet fermé ou introuvable:', chrome.runtime.lastError?.message);
            resolve('failed');
            return;
          }

          chrome.tabs.sendMessage(
            this.chromeTabId,
            {
              action: 'PLAY_USER_ACTION',
              value: userAction,
              maxWaitMs,
              graceWait,
              relocateAfterMs
            },
            options,
            (response: any) => {
              clearTimeout(timeoutId);
              if (chrome.runtime.lastError) {
                console.warn('Erreur envoi message:', chrome.runtime.lastError.message);
                resolve('unreachable');
              } else {
                resolve(response !== false ? 'played' : 'failed');
              }
            }
          );
        });
      }
    });
  }

  /**
   * Seule la taille enregistrée est reprise : top/left viennent du bureau de la machine
   * d'origine et enverraient la fenêtre sur un autre écran.
   */
  private async resizeWindow(userAction: UserAction): Promise<void> {
    const window = await getTabWindow(this.chromeTabId);
    const width = userAction.htmlCoordinates.width ?? window.width;
    const height = userAction.htmlCoordinates.height ?? window.height;
    await chrome.windows.update(window.id, await buildResizeOnCurrentScreen(window, width, height));
  }

  /**
   * Capture l'onglet pour une étape SCREENSHOT. La comparaison avec la référence attend la
   * fin du rejeu (compareCaptures) : elle bloquait sinon le scénario plusieurs secondes.
   */
  private async captureScreenshot(action: Action, actionIndex: number): Promise<boolean> {
    // Rejeu silencieux : aucun résultat de comparaison n'est affiché
    if (this.silent) {
      return true;
    }
    // Le bandeau de commentaire fausserait la comparaison avec la référence. En parallèle,
    // attendre que le rendu soit complet avant de capturer.
    await Promise.all([this.hideComment(), new Promise((resolve) => setTimeout(resolve, SCREENSHOT_RENDER_DELAY_MS))]);

    // Avec rattrapage : Chrome limite la fréquence des captures, et deux étapes peuvent
    // désormais se suivre de près
    const image = await captureVisibleTabWithRetry(this.chromeTabId);
    if (!image) {
      return false;
    }
    this.captures.push({ action, actionIndex, image });
    return true;
  }

  /** Compare les captures du rejeu à leurs références, en affichant l'avancement dans la page */
  private async compareCaptures(): Promise<void> {
    const total = this.captures.length;
    if (!total) {
      return;
    }
    const text = (await loadMessages())?.['mmn.spy-http.play.comparing'] || 'Tuello: comparing screenshots ({{current}}/{{total}})';

    for (const [index, { action, actionIndex, image }] of this.captures.entries()) {
      if (this.isDestroyed) {
        return;
      }
      // Sans attendre la réponse : une page en cours de chargement ne doit pas retarder la suite
      this.sendToContent({ action: 'SHOW_REPLAY_LOADER', value: interpolate(text, { current: String(index + 1), total: String(total) }) });
      try {
        this.comparisonResults.push(await this.compareImage(action, image));
      } catch (error) {
        console.warn('Erreur comparaison images:', error);
        const result = this.actionResults.find((r) => r.actionIndex === actionIndex);
        if (result) {
          result.success = false;
          result.error = error instanceof Error ? error.message : String(error);
        }
      }
    }
    this.captures = [];
  }

  private async compareImage(action: Action, image: string): Promise<ComparisonResult> {
    const [reference, candidate] = await Promise.all([decodeImage(action.data), decodeImage(image)]);
    // Le candidat est ramené aux dimensions de la référence si besoin : la fenêtre de
    // rejeu n'a pas toujours exactement la taille d'enregistrement (devtools ouverts,
    // zoom, autre écran) et la comparaison échouait alors silencieusement.
    const { differencePercent, rescaled, diffData, width, height } = comparePngImages(reference, candidate, { threshold: 0.1, withDiff: true });

    if (rescaled) {
      console.warn("Tuello: la capture n'a pas la taille de l'enregistrement, elle a été redimensionnée avant comparaison.");
    }

    return new ComparisonResult(action.id, action.data, image, {
      misMatchPercentage: differencePercent.toFixed(2),
      imageDataUrl: diffData ? await encodePng({ data: diffData, width, height }) : null
    });
  }
}
