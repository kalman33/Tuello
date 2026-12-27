import { bodyMatches, bodyMatchWeight, parseRequestBody } from './utils/bodyMatch';
import { logData, setVerboseLogging } from './utils/utils';

// ============================================================================
// Types et Interfaces
// ============================================================================

interface TuelloRecord {
  key: string;
  // Méthode HTTP enregistrée. Absente sur les mocks antérieurs et sur les fichiers
  // importés : le mock s'applique alors à toutes les méthodes (joker).
  method?: string;
  response: unknown;
  httpCode: number;
  delay?: number;
  headers?: Record<string, string>;
  // Niveau de frame d'où est partie la requête enregistrée (0 = page principale,
  // 1 = iframe directe...). Absent sur les mocks antérieurs : le mock s'applique
  // alors dans toutes les frames (joker).
  frameLevel?: number;
  // Condition sur le body de la requête (JSON partiel, cf. utils/bodyMatch) : le mock ne
  // répond que si le body envoyé contient ces valeurs. Absente : mock « par défaut ».
  bodyMatch?: unknown;
}

/**
 * Body de la requête, lu au plus une fois et seulement si un mock conditionnel est
 * candidat : la plupart des recherches n'en ont jamais besoin.
 */
type RequestBodyReader = () => unknown;

interface HttpMessage {
  type: string;
  url: string;
  response?: unknown;
  delay?: number;
  status?: number;
  method?: string;
  duration?: number;
  timestamp?: number;
  requestId?: string;
  body?: unknown;
  hrefLocation?: string;
  frameLevel?: number;
  headers?: Record<string, string>;
  // Headers posés par l'application sur la requête (setRequestHeader / init.headers / Request) :
  // ceux ajoutés par le navigateur lui-même (Cookie, User-Agent...) ne sont pas visibles en JS.
  requestHeaders?: Record<string, string>;
  // Posé sur les messages rejoués depuis une file de boot : seul ce consommateur
  // ('recorder' ou 'spy') doit les traiter, l'autre les a déjà eus ou n'en veut pas.
  target?: RecordConsumer;
}

type RecordConsumer = 'recorder' | 'spy';

interface ExtendedXMLHttpRequest extends XMLHttpRequest {
  originalURL?: string;
  xhrMethod?: string;
  xhrBody?: Document | XMLHttpRequestBodyInit | null;
  xhrRequestHeaders?: Record<string, string>;
  xhrStartTime?: number;
  xhrStartTimestamp?: number;
  // open(method, url, false) : l'application lit la réponse au retour de send()
  xhrSync?: boolean;
  // Requête comptée dans inFlightRequestCount et pas encore terminée
  xhrInFlight?: boolean;
  // Lectures de la réponse à faire en fin de requête (voir onXhrDone)
  xhrDoneReaders?: Set<() => void>;
  // Réponse mockée programmée, pas encore délivrée (délai du mock)
  mockTimer?: ReturnType<typeof setTimeout>;
  interceptorManager?: InterceptorManager;
}

declare global {
  interface Window {
    // Type flexible pour supporter le template (string) et l'utilisation normale (array)
    tuelloRecords?: TuelloRecord[] | string | undefined;
  }
}

// ============================================================================
// Constantes
// ============================================================================

// Ressources chargées par Tuello lui-même (iframe, assets) et live-reload des
// serveurs de dev. On cible le schéma de l'extension plutôt que la sous-chaîne
// "tuello", qui rendait impossible l'enregistrement d'une API contenant ce mot.
const EXCLUDED_URL_PATTERNS = ['chrome-extension://', 'moz-extension://', 'sockjs'] as const;

// Réponses binaires que l'on ne tente pas de stocker (assets statiques, téléchargements) : une
// erreur HTTP (4xx/5xx) renvoie elle très souvent du HTML ou du texte brut sans l'être, donc ce
// filtre ne porte plus que sur les types réellement non exploitables, pas sur "pas du JSON".
const EXCLUDED_RESPONSE_CONTENT_TYPES = ['image/', 'video/', 'audio/', 'font/', 'application/octet-stream', 'application/pdf', 'application/zip'] as const;

const isBinaryContentType = (contentType: string | null): boolean => !!contentType && EXCLUDED_RESPONSE_CONTENT_TYPES.some((pattern) => contentType.includes(pattern));

// Nombre maximum de messages conservés tant que l'utilisateur n'a pas activé
// l'enregistrement : borne la mémoire si la fenêtre de boot ne se referme jamais.
const MAX_QUEUED_MESSAGES = 200;
const MESSAGE_TYPES = {
  RECORD_HTTP: 'RECORD_HTTP',
  ADD_HTTP_CALL_FOR_TAGS: 'ADD_HTTP_CALL_FOR_TAGS',
  MOCK_HTTP_ACTIVATED: 'MOCK_HTTP_ACTIVATED',
  RECORD_HTTP_ACTIVATED: 'RECORD_HTTP_ACTIVATED',
  RECORD_HTTP_CALL_FOR_TAGS: 'RECORD_HTTP_CALL_FOR_TAGS',
  MOCK_HTTP_TUELLO_RECORDS: 'MOCK_HTTP_TUELLO_RECORDS',
  MOCK_HTTP_PENDING: 'MOCK_HTTP_PENDING',
  RECORD_CONSOLE_LOG_ACTIVATED: 'RECORD_CONSOLE_LOG_ACTIVATED',
  AUTO_SCREENSHOT_ON_HTTP_ACTIVATED: 'AUTO_SCREENSHOT_ON_HTTP_ACTIVATED',
  VERBOSE_MODE: 'TUELLO_VERBOSE_MODE'
} as const;

interface ConsoleLogMessage {
  level: 'log' | 'warn' | 'error' | 'info';
  message: string;
  timestamp: number;
  // Pile d'appels (erreurs et avertissements) : celle de l'Error logguée, sinon celle de l'appel console
  stack?: string;
}

const INTERCEPTOR_NAMES = {
  HTTP_RECORDER: 'intercepteurHTTPRecorder',
  HTTP_MOCK: 'intercepteurHTTPMock',
  HTTP_TAGS: 'intercepteurHTTPTags'
} as const;

// ============================================================================
// Sauvegarde des méthodes originales
// ============================================================================

const originalOpen = XMLHttpRequest.prototype.open;
const originalSend = XMLHttpRequest.prototype.send;
const originalAbort = XMLHttpRequest.prototype.abort;
const originalSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
const originalFetch = window.fetch.bind(window);

// ============================================================================
// État global
// ============================================================================

// Requêtes terminées avant que chaque consommateur (Recorder HTTP, Spy) ait fait connaître sa
// décision : une file par consommateur, car chacun décide à son rythme (voir recordConsumers).
const bootQueues: Record<RecordConsumer, HttpMessage[]> = { recorder: [], spy: [] };
let messageForHTTPTagsQueue: HttpMessage[] = [];
let deepMockLevel = 0;

/**
 * Niveau d'imbrication de la frame courante : 0 pour la page principale, 1 pour une
 * iframe directe, etc. Contrairement à l'hôte ou au contextRoot, il reste identique
 * d'un environnement à l'autre : il permet de ne servir un mock qu'aux requêtes de la
 * frame qui l'a enregistré, même quand la profondeur de comparaison rend deux URL
 * identiques (ex. app1.com/app1/api/map et app2.com/app2/api/map en profondeur 2).
 * Remonter les parents est autorisé même en cross-origin (seule la comparaison de
 * références est faite, sans accès au contenu des fenêtres).
 */
const computeFrameLevel = (): number => {
  let level = 0;
  try {
    let current: Window = window;
    while (current !== current.parent && level < 50) {
      current = current.parent;
      level++;
    }
  } catch {
    // Accès refusé (cas exotique) : on garde le niveau atteint
  }
  return level;
};
const FRAME_LEVEL = computeFrameLevel();

/** Un mock enregistré dans une autre frame ne s'applique pas ici (sauf mock sans niveau = joker). */
const frameLevelMatches = (record: TuelloRecord): boolean => typeof record.frameLevel !== 'number' || record.frameLevel === FRAME_LEVEL;

// Deux fonctionnalités indépendantes (Recorder HTTP /recorder, et Spy /spy) partagent ce même
// hook d'interception et peuvent chacune l'activer/désactiver à tout moment (chacune sur la foi
// de sa PROPRE clé de storage, lue en parallèle au chargement de chaque frame). Avec un seul
// booléen partagé, la dernière des deux à répondre écrasait l'état voulu par l'autre — sur une
// iframe créée PENDANT un enregistrement Spy en cours, le postMessage RECORD_HTTP_ACTIVATED(false)
// envoyé par Recorder HTTP (flag "httpRecord" à false, cas courant quand seul Spy est utilisé)
// arrivait souvent après celui de Spy et désactivait silencieusement l'enregistrement HTTP de
// cette iframe, sans toucher à celui de la page hôte (déjà activé plus tôt, hors de toute
// course). Un indicateur par fonctionnalité, combiné par OR, rend l'activation finale
// indépendante de l'ordre d'arrivée des deux messages.
//
// Trois états par fonctionnalité : `undefined` tant qu'elle n'a rien dit (fenêtre de boot : son
// content script lit encore le storage), puis true/false. Tant qu'une fonctionnalité est
// indécise, les requêtes lui sont gardées dans SA file (bootQueues) : avec une file commune, la
// première à répondre la vidait — en la jetant (false) ou en la rejouant (true) alors que
// l'autre n'écoutait pas encore — et l'autre perdait les premiers appels du document.
const recordConsumers: Record<RecordConsumer, boolean | undefined> = { recorder: undefined, spy: undefined };

// État pour le mock HTTP - gestion de la race condition
let tuelloRecordsReady = false;
let mockUserActivated = false;
let pendingMockXhrQueue: Array<{
  xhr: ExtendedXMLHttpRequest;
  originalCallback: ((this: XMLHttpRequest, ev: Event) => void) | null;
  body?: Document | XMLHttpRequestBodyInit | null;
}> = [];
let pendingMockFetchQueue: Array<{
  resolve: (response: Response) => void;
  reject: (reason?: unknown) => void;
  url: string;
  method: string;
  args: Parameters<typeof fetch>;
}> = [];

// ============================================================================
// Index de recherche optimisé pour les mocks
// ============================================================================

interface MockCandidate {
  record: TuelloRecord;
  // Nombre de critères de bodyMatch (0 = pas de condition), précalculé à l'indexation
  bodyWeight: number;
}

interface NormalizedRecord extends MockCandidate {
  normalizedKey: string;
  segments: string[];
  hasWildcard: boolean;
}

// Au moins un mock indexé porte une condition sur le body : sans ça, on ne lit jamais
// le body des requêtes (en particulier celui d'un Request fetch, qui exige un clone).
let hasBodyConditions = false;

// Index pour recherche rapide O(1). Une même URL peut porter plusieurs records
// (un par méthode HTTP), conservés dans l'ordre du tableau : le premier gagne.
let mockIndexExact: Map<string, NormalizedRecord[]> = new Map();
// Indique que l'index reflète bien les records courants (y compris une liste vide) :
// sans ce drapeau, vider les mocks laissait findMockRecord retomber sur l'ancien index.
let mockIndexBuilt = false;
// Index par suffixe (derniers 3 segments) pour comparaison par suffixe
let mockIndexSuffix: Map<string, NormalizedRecord[]> = new Map();
// Liste des mocks avec wildcards (doivent être testés par regex)
let mockWildcardRecords: NormalizedRecord[] = [];
// Cache LRU des recherches récentes (utilise l'ordre d'insertion de Map pour O(1))
const CACHE_MAX_SIZE = 500;
let mockSearchCache: Map<string, TuelloRecord | null> = new Map();
// Version de l'index pour invalider le cache
let mockIndexVersion = 0;

// Cache des expressions régulières compilées (évite la recompilation à chaque requête)
const regexCache = new Map<string, RegExp>();
const REGEX_CACHE_MAX_SIZE = 1000;

const getCachedRegex = (pattern: string): RegExp => {
  let regex = regexCache.get(pattern);
  if (!regex) {
    if (regexCache.size >= REGEX_CACHE_MAX_SIZE) {
      // Supprimer la plus ancienne entrée
      const oldest = regexCache.keys().next().value;
      if (oldest !== undefined) regexCache.delete(oldest);
    }
    const escaped = pattern.replace(/[.+?^=!:${}()|[\]\\/]/g, '\\$&').replace(/\*/g, '.*');
    regex = new RegExp(`^${escaped}$`);
    regexCache.set(pattern, regex);
  }
  return regex;
};

// ============================================================================
// Utilitaires
// ============================================================================

const isExcludedUrl = (url: string): boolean => EXCLUDED_URL_PATTERNS.some((pattern) => url.includes(pattern));

const sleepAsync = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Signal d'annulation d'un appel fetch (celui de l'init prime sur celui du Request). */
const extractFetchSignal = (args: Parameters<typeof fetch>): AbortSignal | null | undefined => {
  const init = args[1] as RequestInit | undefined;
  if (init?.signal !== undefined) return init.signal;
  return args[0] instanceof Request ? args[0].signal : undefined;
};

/**
 * Délai d'un mock fetch, interrompu par l'AbortController de l'application comme le serait
 * une vraie requête : sinon une recherche annulée recevait quand même sa réponse mockée.
 */
const waitMockDelay = (ms: number | undefined, signal: AbortSignal | null | undefined): Promise<void> => {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (!ms) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
};

// Réponses au fil de l'eau (SSE, LLM, ndjson) : elles se terminent tard, voire jamais
const STREAMING_CONTENT_TYPES = ['text/event-stream', 'ndjson', 'application/stream+json', 'application/jsonl', 'application/json-seq'] as const;
const isStreamingContentType = (contentType: string | null): boolean => !!contentType && STREAMING_CONTENT_TYPES.some((type) => contentType.toLowerCase().includes(type));
/** Taille maximale conservée d'une réponse au fil de l'eau (en caractères) */
const STREAM_MAX_LENGTH = 2_000_000;

/** Lit une réponse au fil de l'eau, sans accumuler au-delà du plafond ni une fois l'enregistrement coupé. */
const readStreamText = async (response: Response, shouldContinue: () => boolean): Promise<string> => {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    text += decoder.decode(value, { stream: true });
    if (text.length >= STREAM_MAX_LENGTH || !shouldContinue()) {
      reader.cancel().catch(() => undefined);
      return text;
    }
  }
};

/**
 * Attente maximale de la lecture d'une réponse avant de la rendre à la page. La lecture se
 * poursuit au-delà en arrière-plan ; ce court délai garantit seulement que les réponses
 * ordinaires sont enregistrées avant que l'application ne réagisse (et ne change de page).
 */
const BODY_READ_MAX_WAIT_MS = 500;
const waitBounded = (task: Promise<void>): Promise<void> => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([task, new Promise<void>((resolve) => (timer = setTimeout(resolve, BODY_READ_MAX_WAIT_MS)))]).then(() => clearTimeout(timer));
};

const HTTP_STATUS_TEXT: Record<number, string> = {
  200: 'OK',
  201: 'Created',
  202: 'Accepted',
  204: 'No Content',
  301: 'Moved Permanently',
  302: 'Found',
  304: 'Not Modified',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout'
};

const getStatusText = (code: number): string => HTTP_STATUS_TEXT[code] || '';

// Headers qui décrivent le transport de la réponse d'origine : les rejouer tels
// quels annoncerait une taille ou une compression qui ne sont plus celles du mock.
const TRANSPORT_HEADERS = new Set(['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive', 'trailer', 'upgrade']);

// Statuts pour lesquels la spec Fetch interdit un corps : construire une Response
// avec un body sur l'un d'eux lève un TypeError.
const BODYLESS_STATUS = new Set([204, 205, 304]);

// Un record importé ou édité à la main peut ne pas avoir de httpCode (ou en avoir un
// hors plage) : new Response() lèverait alors un RangeError et xhr.status vaudrait
// undefined. On retombe sur 200, comme le fait déjà Response par défaut.
const normalizeHttpStatus = (code: unknown): number => {
  const parsed = typeof code === 'number' ? code : parseInt(String(code ?? ''), 10);
  if (!Number.isFinite(parsed)) return 200;
  const truncated = Math.trunc(parsed);
  return truncated < 200 || truncated > 599 ? 200 : truncated;
};

// Log unique pour toute application de mock (XHR et fetch, direct ou via file d'attente) :
// garder un seul format détaillé évite d'avoir des logs plus pauvres que ceux de la
// librairie exportée (cf. exportTuelloTemplate.ts), qui affiche clé/statut/délai.
const logMockApplied = (context: string, method: string | undefined, url: string, record: TuelloRecord): void => {
  warnIfDepthCollision(url, record);
  const condition = bodyMatchWeight(record.bodyMatch) > 0 ? ` | condition body : ${safeStringify(record.bodyMatch)}` : '';
  logData(`- Mock HTTP (${context}) - ${method || '?'} ${url} → clé : ${record.key} | statut : ${normalizeHttpStatus(record.httpCode)} | délai : ${record.delay || 0}ms${condition}`);
};

/** Sérialisation pour les logs : tronquée, et sans exception sur une valeur circulaire. */
const safeStringify = (value: unknown, max = 300): string => {
  let text: string;
  try {
    text = typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value));
  } catch {
    text = String(value);
  }
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

const getRecordContentType = (headers?: Record<string, string>): string => {
  if (!headers) return '';
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === 'content-type');
  return entry ? entry[1] : '';
};

// À l'enregistrement, un corps non JSON (texte brut, HTML, réponse vide) est stocké tel
// quel sous forme de chaîne (cf. tryParseJson). Le repasser dans JSON.stringify au rejeu
// l'entourait de guillemets ("valeur" au lieu de valeur, '""' au lieu d'un corps vide) :
// l'application recevait une valeur différente de l'originale. Une chaîne n'est
// re-sérialisée en JSON que si la réponse d'origine était déclarée JSON.
const isRawTextMockResponse = (record: TuelloRecord): boolean => typeof record.response === 'string' && !/json/i.test(getRecordContentType(record.headers));

// JSON.stringify(undefined) renvoie undefined : on garantit toujours une chaîne.
const serializeMockBody = (record: TuelloRecord): string => {
  if (isRawTextMockResponse(record)) return record.response as string;
  const serialized = JSON.stringify(record.response);
  return serialized === undefined ? '' : serialized;
};

// Content-Type par défaut quand le record n'en a pas enregistré.
const defaultMockContentType = (record: TuelloRecord): string => (isRawTextMockResponse(record) ? 'text/plain' : 'application/json');

// Un abort explicite (AbortController) doit toujours rejeter : le convertir en
// réponse casserait les patterns d'annulation de l'application.
const isAbortError = (error: unknown): boolean => !!error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError';

// abort(raison) et AbortSignal.timeout() rejettent avec une autre erreur qu'AbortError
const isFetchAborted = (error: unknown, args: Parameters<typeof fetch>): boolean => isAbortError(error) || !!extractFetchSignal(args)?.aborted;

// Clone la réponse du mock pour éviter que l'application consommatrice ne mute
// l'objet stocké dans le record (sinon les appels suivants renvoient la version modifiée).
const cloneMockResponse = (response: unknown): unknown => {
  if (response === null || response === undefined) return response;
  try {
    return structuredClone(response);
  } catch {
    try {
      return JSON.parse(JSON.stringify(response));
    } catch {
      return response;
    }
  }
};

// Extrait la méthode d'un appel fetch : soit de l'init, soit du Request, sinon GET.
const extractFetchMethod = (args: Parameters<typeof fetch>): string => {
  const init = args[1] as RequestInit | undefined;
  if (init?.method) return init.method.toUpperCase();
  const input = args[0];
  if (input instanceof Request) return input.method.toUpperCase();
  return 'GET';
};

// Extrait les headers de requête d'un appel fetch : ceux du Request éventuel, surchargés par
// init.headers (même priorité que fetch lui-même). Noms en minuscules, comme les expose Headers.
const extractFetchRequestHeaders = (input: unknown, init?: RequestInit): Record<string, string> => {
  const headers: Record<string, string> = {};
  try {
    if (input instanceof Request) {
      input.headers.forEach((value, key) => {
        headers[key] = value;
      });
    }
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }
  } catch {
    // Headers invalides : fetch lui-même échouera, rien à enregistrer de plus
  }
  return headers;
};

// Extrait l'URL d'un input fetch qui peut être une string, un URL ou un Request.
const extractFetchUrl = (input: unknown): string => {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  if (input instanceof Request) return input.url;
  return '';
};

// Fusionne les headers par défaut avec ceux du record en normalisant la casse
// (sinon on peut se retrouver avec "Content-Type" et "content-type" dupliqués).
const buildMockHeaders = (responseBody: string, recordHeaders?: Record<string, string>, defaultContentType = 'application/json'): Record<string, string> => {
  const headers: Record<string, string> = {
    'content-type': defaultContentType,
    'content-length': new TextEncoder().encode(responseBody).length.toString()
  };
  if (recordHeaders) {
    for (const [key, value] of Object.entries(recordHeaders)) {
      const name = key.toLowerCase();
      if (TRANSPORT_HEADERS.has(name)) continue;
      headers[name] = value;
    }
  }
  return headers;
};

// Une origine opaque (page sandboxée, about:blank) vaut "null" : postMessage
// échouerait avec cette valeur en cible. window.origin et non location.origin : dans une
// iframe sandboxée, location.origin reste celle de l'URL et aucun message n'arrivait.
const POST_TARGET_ORIGIN = window.origin && window.origin !== 'null' ? window.origin : '*';

/** Body enregistré : objet si c'est une chaîne JSON, tel quel sinon (même règle XHR et fetch). */
const parseRecordedBody = (body: unknown): unknown => (typeof body === 'string' ? tryParseJson(body) : body);

const generateRequestId = (): string => Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);

const sendMessage = (targetWindow: Window | null, message: HttpMessage): void => {
  if (!targetWindow) return;
  try {
    // postMessage clone déjà la structure : pas besoin de pré-sérialiser en JSON,
    // ce qui doublait le coût sur les grosses réponses.
    targetWindow.postMessage(message, POST_TARGET_ORIGIN);
  } catch {
    // Contenu non clonable (stream, proxy, fonction...) : repli sur une copie JSON
    try {
      targetWindow.postMessage(JSON.parse(JSON.stringify(message)), POST_TARGET_ORIGIN);
    } catch {
      logData(`- Tuello HTTP - Message non transmissible pour ${message.url}`);
    }
  }
};

const addToQueue = (message: HttpMessage, queue: HttpMessage[]): void => {
  // Éviction FIFO : on préfère perdre les plus anciens plutôt que la page
  if (queue.length >= MAX_QUEUED_MESSAGES) {
    queue.shift();
  }
  queue.push(message);
};

const flushQueue = (targetWindow: Window | null, queue: HttpMessage[]): void => {
  while (queue.length > 0) {
    const message = queue.shift();
    if (message) sendMessage(targetWindow, message);
  }
};

/**
 * Remet une requête enregistrée à ses consommateurs : envoi direct dès que l'un d'eux est
 * actif, mise en file pour ceux qui n'ont pas encore tranché. Retourne true si envoyée.
 */
const dispatchRecordedMessage = (message: HttpMessage): boolean => {
  (Object.keys(bootQueues) as RecordConsumer[]).forEach((consumer) => {
    if (recordConsumers[consumer] === undefined) addToQueue(message, bootQueues[consumer]);
  });
  const live = recordConsumers.recorder === true || recordConsumers.spy === true;
  if (live) sendMessage(window, message);
  return live;
};

/** Rejoue la file de boot d'un consommateur, à sa seule intention (voir HttpMessage.target) */
const flushBootQueue = (consumer: RecordConsumer): void => {
  const queue = bootQueues[consumer];
  while (queue.length > 0) {
    const message = queue.shift();
    if (message) sendMessage(window, { ...message, target: consumer });
  }
};

const tryParseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

// Les imports de librairie stockent "window.location.origin + '/api'" sous la forme
// "###window.location.origin### /api". Sans résolution, la clé partait dans la
// résolution relative et ne matchait que par chance (via la comparaison par suffixe).
const ORIGIN_PLACEHOLDER = /^###window\.location\.origin###\s*/;

const resolveOriginPlaceholder = (url: string): string => (ORIGIN_PLACEHOLDER.test(url) ? window.location.origin + url.replace(ORIGIN_PLACEHOLDER, '/').replace(/^\/+/, '/') : url);

const resolveRelativeUrl = (url: string): string => {
  // Si c'est déjà une URL absolue, la retourner
  if (url.match(/^https?:\/\//)) {
    return url;
  }
  // Résoudre l'URL relative par rapport à la page courante
  try {
    return new URL(url, window.location.href).href;
  } catch {
    return url;
  }
};

const removeURLPortAndProtocol = (url: string): string => {
  // D'abord résoudre le placeholder d'origine puis les URLs relatives
  const resolvedUrl = resolveRelativeUrl(resolveOriginPlaceholder(url));
  try {
    const parseURL = new URL(resolvedUrl);
    // Retourner uniquement le pathname (+ search + hash), sans le hostname
    return parseURL.pathname + parseURL.search + parseURL.hash;
  } catch {
    return url;
  }
};

const normalizeUrl = (url: string): string => {
  if (!url.includes('..')) return url;

  const parts = url.split('/');
  const stack: string[] = [];

  for (const part of parts) {
    if (part === '..') {
      stack.pop();
    } else if (part !== '.' && part !== '') {
      stack.push(part);
    }
  }

  return stack.join('/');
};

// ============================================================================
// Indexation des mocks pour recherche optimisée
// ============================================================================

/**
 * Normalise une URL pour l'indexation (applique deepMockLevel)
 */
const normalizeUrlForIndex = (url: string): { normalized: string; segments: string[]; strippedPrefix: string } => {
  const fullPath = removeURLPortAndProtocol(url);
  let normalized = fullPath;

  let inc = deepMockLevel;
  while (inc > 0) {
    const parts = normalized.split('/');
    const prefix = parts.slice(0, inc).join('/');
    normalized = normalized.replace(prefix, '');
    if (normalized) break;
    inc--;
  }

  // Partie du chemin ignorée par la profondeur de comparaison (ex. "/api1" en profondeur 2)
  const strippedPrefix = fullPath.substring(0, fullPath.length - normalized.length);

  normalized = normalizeUrl(normalized.replace(/^\//, ''));
  const segments = normalized.split('/').filter((s) => s);

  return { normalized, segments, strippedPrefix };
};

// Paires "préfixe requête → préfixe mock" déjà signalées, pour ne pas inonder la console
const warnedPrefixMismatches = new Set<string>();

/**
 * Avertit (même hors mode verbeux) quand un mock répond à une URL dont la partie ignorée
 * par la profondeur de comparaison diffère de celle enregistrée : deux API distinctes
 * (ex. /api1/... et /api2/..., l'une dans la page, l'autre dans une iframe) deviennent
 * alors identiques pour Tuello et l'une reçoit silencieusement les réponses de l'autre.
 * Limité aux correspondances exactes après profondeur : la comparaison par suffixe
 * (contextRoot volontairement absent de la requête) n'est pas concernée.
 */
const warnIfDepthCollision = (url: string, record: TuelloRecord): void => {
  if (deepMockLevel <= 0 || record.key.includes('*')) return;
  const request = normalizeUrlForIndex(url);
  const mock = normalizeUrlForIndex(record.key);
  if (request.normalized !== mock.normalized || request.strippedPrefix === mock.strippedPrefix) return;

  const pairKey = `${request.strippedPrefix}→${mock.strippedPrefix}`;
  if (warnedPrefixMismatches.has(pairKey)) return;
  warnedPrefixMismatches.add(pairKey);

  console.warn(
    `[Tuello] Mock enregistré pour "${mock.strippedPrefix}/${mock.normalized}" servi pour "${request.strippedPrefix}/${request.normalized}" : ` +
      `la profondeur de comparaison (${deepMockLevel}) ignore "${request.strippedPrefix}" et "${mock.strippedPrefix}", ces deux URL sont donc considérées identiques. ` +
      `Si ce sont deux API différentes, réduisez la « Profondeur pour le mock HTTP » dans les paramètres de Tuello.`
  );
};

/**
 * Contexte d'une recherche : `bodyDependent` passe à true dès qu'un mock conditionnel
 * a été examiné. Le résultat dépend alors du body et ne doit pas aller dans le cache
 * (indexé par méthode + URL seulement).
 */
interface MockLookup {
  readBody?: RequestBodyReader;
  bodyDependent: boolean;
  bodyRead: boolean;
  body: unknown;
}

const createMockLookup = (readBody?: RequestBodyReader): MockLookup => ({ readBody, bodyDependent: false, bodyRead: false, body: undefined });

/**
 * Parmi des candidats de même niveau de méthode, choisit selon le body :
 *  - un mock dont la condition est satisfaite gagne ; entre plusieurs, le plus précis
 *    (le plus de critères), puis le premier du tableau ;
 *  - à défaut, le premier mock sans condition (comportement historique).
 * Un body illisible (Blob, flux...) ne satisfait aucune condition.
 */
const pickByBody = (candidates: MockCandidate[], lookup: MockLookup): TuelloRecord | undefined => {
  let fallback: TuelloRecord | undefined;
  let best: TuelloRecord | undefined;
  let bestWeight = 0;
  // Trace (mode verbeux) de l'évaluation de chaque condition, pour diagnostiquer un mauvais choix
  const trace: string[] = [];

  for (const candidate of candidates) {
    if (candidate.bodyWeight === 0) {
      if (!fallback) fallback = candidate.record;
      continue;
    }
    lookup.bodyDependent = true;
    if (candidate.bodyWeight <= bestWeight) {
      trace.push(`${safeStringify(candidate.record.bodyMatch)} : ignorée (moins précise que la condition retenue)`);
      continue;
    }
    if (!lookup.bodyRead) {
      lookup.bodyRead = true;
      try {
        lookup.body = lookup.readBody?.();
      } catch {
        lookup.body = undefined;
      }
    }
    const matched = lookup.body !== undefined && bodyMatches(lookup.body, candidate.record.bodyMatch);
    trace.push(`${safeStringify(candidate.record.bodyMatch)} : ${matched ? 'satisfaite' : 'non satisfaite'}`);
    if (matched) {
      best = candidate.record;
      bestWeight = candidate.bodyWeight;
    }
  }

  if (trace.length > 0) {
    const bodyLabel = lookup.body === undefined ? 'illisible ou absent (aucune condition ne peut être satisfaite)' : safeStringify(lookup.body);
    const choice = best ? `mock conditionnel ${safeStringify(best.bodyMatch)}` : fallback ? 'mock sans condition (par défaut)' : 'aucun';
    logData(`- Mock HTTP - Condition sur le body : body lu = ${bodyLabel}\n    ${trace.join('\n    ')}\n    → retenu : ${choice}`);
  }

  return best ?? fallback;
};

/**
 * Choisit, parmi des records dont l'URL correspond déjà, celui qui répond à la
 * méthode HTTP de la requête puis à son body :
 *  - une correspondance exacte de méthode est prioritaire ;
 *  - à défaut, un mock sans méthode (ancien format ou import) sert de joker ;
 *  - dans chaque groupe, le body départage (cf. pickByBody), sinon le premier gagne.
 */
const pickByMethod = (candidates: MockCandidate[] | undefined, method: string | undefined, lookup: MockLookup): TuelloRecord | undefined => {
  if (!candidates || candidates.length === 0) return undefined;
  // Méthode inconnue côté requête : on ne filtre pas (comportement historique)
  if (!method) return pickByBody(candidates, lookup);

  const requestMethod = method.toUpperCase();
  const exact = candidates.filter((candidate) => candidate.record.method?.toUpperCase() === requestMethod);
  return (
    pickByBody(exact, lookup) ??
    pickByBody(
      candidates.filter((candidate) => !candidate.record.method),
      lookup
    )
  );
};

/**
 * Un record correspond-il à la méthode de la requête ? (utilisé par la recherche
 * linéaire de repli, qui n'a pas de notion de priorité)
 */
const methodMatches = (record: TuelloRecord, method?: string): boolean => !record.method || !method || record.method.toUpperCase() === method.toUpperCase();

/**
 * Compare les segments d'un mock à ceux d'une URL plus courte (contextRoot absent
 * de la requête, ex. mock "global/api/users" vs URL "api/users"), en respectant
 * les wildcards présents dans le mock.
 *
 * Au moins un segment doit correspondre littéralement : sans cette garde, un mock
 * terminé par "/*" intercepte n'importe quelle URL d'un seul segment (son suffixe
 * de comparaison se réduit alors à "*", qui matche tout). Un mock volontairement
 * universel ("*") reste géré par la comparaison sur la clé complète.
 */
const matchesBySuffix = (candidateSegments: string[], segments: string[]): boolean => {
  if (segments.length === 0 || candidateSegments.length <= segments.length) return false;

  const mockSuffix = candidateSegments.slice(-segments.length);
  let hasLiteralMatch = false;

  const allMatch = segments.every((seg, idx) => {
    const mockSeg = mockSuffix[idx];
    if (mockSeg.includes('*')) {
      return getCachedRegex(mockSeg).test(seg);
    }
    hasLiteralMatch = true;
    return seg === mockSeg;
  });

  return allMatch && hasLiteralMatch;
};

/**
 * Génère une clé de suffixe pour l'index (derniers N segments)
 */
const getSuffixKey = (segments: string[], count: number = 3): string => {
  const suffix = segments.slice(-count);
  // Remplacer les wildcards par un placeholder pour l'indexation
  return suffix.map((s) => (s.includes('*') ? '__WILDCARD__' : s)).join('/');
};

/**
 * Construit l'index de recherche à partir des records
 */
const buildMockIndex = (records: TuelloRecord[]): void => {
  const startTime = performance.now();

  // Réinitialiser les index
  mockIndexExact.clear();
  mockIndexSuffix.clear();
  mockWildcardRecords = [];
  mockSearchCache.clear();
  mockIndexVersion++;
  mockIndexBuilt = true;
  hasBodyConditions = false;

  let skippedOtherFrames = 0;
  for (const record of records) {
    // Mock enregistré dans une autre frame (page principale vs iframe) : on ne
    // l'indexe pas, il ne doit jamais répondre aux requêtes de cette frame.
    if (!frameLevelMatches(record)) {
      skippedOtherFrames++;
      continue;
    }
    const { normalized, segments } = normalizeUrlForIndex(record.key);
    const hasWildcard = record.key.includes('*');
    const bodyWeight = bodyMatchWeight(record.bodyMatch);
    if (bodyWeight > 0) hasBodyConditions = true;

    const normalizedRecord: NormalizedRecord = {
      record,
      bodyWeight,
      normalizedKey: normalized,
      segments,
      hasWildcard
    };

    if (hasWildcard) {
      // Les wildcards ne peuvent pas être indexés par suffixe : la clé calculée pour
      // une URL réelle ne contient jamais de placeholder et ne les retrouverait pas.
      // Ils sont donc testés séparément (regex complète puis suffixe).
      mockWildcardRecords.push(normalizedRecord);
      continue;
    }

    // Index exact pour recherche O(1). On empile au lieu d'écraser : plusieurs
    // méthodes peuvent partager la même URL, et le premier record du tableau
    // reste prioritaire (cohérent avec la recherche linéaire de repli).
    const exactBucket = mockIndexExact.get(normalized);
    if (exactBucket) {
      exactBucket.push(normalizedRecord);
    } else {
      mockIndexExact.set(normalized, [normalizedRecord]);
    }

    // Index par suffixe pour la comparaison par suffixe
    // On indexe par les 1, 2 et 3 derniers segments
    for (let i = 1; i <= Math.min(3, segments.length); i++) {
      const suffixKey = getSuffixKey(segments, i);
      if (!mockIndexSuffix.has(suffixKey)) {
        mockIndexSuffix.set(suffixKey, []);
      }
      mockIndexSuffix.get(suffixKey)!.push(normalizedRecord);
    }
  }

  const elapsed = performance.now() - startTime;
  logData(
    `- Mock HTTP - Index construit en ${elapsed.toFixed(2)}ms (${records.length} records, ${mockIndexExact.size} exact, ${mockWildcardRecords.length} wildcards, ${skippedOtherFrames} ignorés car enregistrés dans une autre frame, niveau de frame ${FRAME_LEVEL})`
  );
};

/**
 * Ajoute un résultat au cache LRU.
 * Utilise l'ordre d'insertion natif de Map pour un LRU en O(1) :
 * delete() + set() déplace l'entrée en fin de map (la plus récente).
 * keys().next() retourne toujours la plus ancienne.
 */
const addToCache = (key: string, result: TuelloRecord | null): void => {
  if (mockSearchCache.has(key)) {
    mockSearchCache.delete(key); // Supprimer pour réinsérer en fin (plus récent)
  } else if (mockSearchCache.size >= CACHE_MAX_SIZE) {
    const oldest = mockSearchCache.keys().next().value;
    if (oldest !== undefined) mockSearchCache.delete(oldest);
  }
  mockSearchCache.set(key, result);
};

/**
 * Recherche optimisée d'un mock pour une URL, une méthode HTTP et (si des mocks
 * conditionnels existent) le body de la requête
 */
const findMockRecordOptimized = (url: string, method?: string, readBody?: RequestBodyReader): TuelloRecord | undefined => {
  const { normalized, segments } = normalizeUrlForIndex(url);
  // La méthode fait partie de la clé de cache : deux verbes sur la même URL
  // peuvent répondre des mocks différents.
  const cacheKey = `${mockIndexVersion}:${(method || '').toUpperCase()}:${normalized}`;
  const lookup = createMockLookup(readBody);
  // Un résultat qui dépend du body ne se met pas en cache : la clé ne le contient pas
  const remember = (result: TuelloRecord | null): void => {
    if (!lookup.bodyDependent) addToCache(cacheKey, result);
  };

  // 1. Vérifier le cache (seules les recherches indépendantes du body y figurent)
  if (mockSearchCache.has(cacheKey)) {
    const cached = mockSearchCache.get(cacheKey);
    return cached ?? undefined;
  }

  // 2. Recherche exacte O(1)
  const exactMatch = pickByMethod(mockIndexExact.get(normalized), method, lookup);
  if (exactMatch) {
    remember(exactMatch);
    return exactMatch;
  }

  // 3. Recherche par suffixe
  // Essayer avec les derniers 3, 2, puis 1 segments
  for (let i = Math.min(3, segments.length); i >= 1; i--) {
    const suffixKey = getSuffixKey(segments, i);
    const candidates = mockIndexSuffix.get(suffixKey);

    if (candidates) {
      const suffixMatches = candidates.filter((candidate) => matchesBySuffix(candidate.segments, segments));
      const suffixMatch = pickByMethod(suffixMatches, method, lookup);
      if (suffixMatch) {
        remember(suffixMatch);
        return suffixMatch;
      }
    }
  }

  // 4. Vérifier les wildcards, absents des index précédents : d'abord par regex
  // complète, puis par suffixe comme le fait la recherche linéaire de repli.
  const wildcardMatches = mockWildcardRecords.filter((wildcardRecord) => getCachedRegex(wildcardRecord.normalizedKey).test(normalized) || matchesBySuffix(wildcardRecord.segments, segments));
  const wildcardMatch = pickByMethod(wildcardMatches, method, lookup);
  if (wildcardMatch) {
    remember(wildcardMatch);
    return wildcardMatch;
  }

  // Pas de match trouvé
  remember(null);
  return undefined;
};

const compareWithMockLevel = (url1: string, url2: string): boolean => {
  if (!url1 || !url2 || typeof url1 !== 'string' || typeof url2 !== 'string') {
    return false;
  }

  let normalizedUrl1 = removeURLPortAndProtocol(url1);
  let normalizedUrl2 = removeURLPortAndProtocol(url2);

  let inc = deepMockLevel;
  while (inc > 0) {
    const prefix1 = normalizedUrl1.split('/').slice(0, inc).join('/');
    const prefix2 = normalizedUrl2.split('/').slice(0, inc).join('/');
    normalizedUrl1 = normalizedUrl1.replace(prefix1, '');
    normalizedUrl2 = normalizedUrl2.replace(prefix2, '');
    if (normalizedUrl1 && normalizedUrl2) break;
    inc--;
  }

  normalizedUrl1 = normalizeUrl(normalizedUrl1.replace(/^\//, ''));
  normalizedUrl2 = normalizeUrl(normalizedUrl2.replace(/^\//, ''));

  // Comparaison exacte avec support des wildcards (*)
  if (getCachedRegex(normalizedUrl2).test(normalizedUrl1)) {
    return true;
  }

  // Comparaison par suffixe : l'URL actuelle peut avoir moins de segments (contextRoot manquant)
  // Ex: mock = "global/text1/text2/text3", actuel = "text1/text2/text3" → match
  // Même règle que la recherche indexée, pour que les deux chemins concordent.
  const segments1 = normalizedUrl1.split('/').filter((s) => s);
  const segments2 = normalizedUrl2.split('/').filter((s) => s);

  return matchesBySuffix(segments2, segments1);
};

const findMockRecord = (url: string, method?: string, readBody?: RequestBodyReader): TuelloRecord | undefined => {
  const records = window.tuelloRecords;
  if (!records || typeof records === 'string') return undefined;

  // Utiliser la recherche optimisée dès que l'index reflète les records courants.
  // On se base sur mockIndexBuilt et non sur la taille de l'index : un index
  // volontairement vide (tous les mocks supprimés) doit rester prioritaire.
  if (mockIndexBuilt) {
    return findMockRecordOptimized(url, method, readBody);
  }

  // Fallback sur la recherche linéaire si l'index n'est pas construit : mêmes règles
  // de priorité (méthode exacte, puis body) que la recherche indexée.
  const candidates: MockCandidate[] = records
    .filter((record: TuelloRecord) => frameLevelMatches(record) && compareWithMockLevel(url, record.key) && methodMatches(record, method))
    .map((record: TuelloRecord) => ({ record, bodyWeight: bodyMatchWeight(record.bodyMatch) }));
  return pickByMethod(candidates, method, createMockLookup(readBody));
};

/** Lecteur du body d'un XHR (ou d'un fetch avec init.body) : lecture synchrone uniquement. */
const syncBodyReader =
  (body: unknown): RequestBodyReader =>
  () =>
    parseRequestBody(body);

/**
 * Body d'un appel fetch, lu seulement si des mocks conditionnels existent :
 *  - init.body prime, comme pour fetch lui-même ;
 *  - un Request est lu sur un clone (asynchrone), pour laisser son body intact
 *    si la requête part finalement vers le réseau ;
 *  - un body déjà consommé ou illisible donne undefined (aucune condition satisfaite).
 */
const readFetchRequestBody = async (args: Parameters<typeof fetch>): Promise<unknown> => {
  if (!hasBodyConditions) return undefined;
  const init = args[1] as RequestInit | undefined;
  if (init && init.body !== undefined && init.body !== null) return parseRequestBody(init.body);
  const input = args[0];
  if (input instanceof Request && input.body !== null && !input.bodyUsed) {
    try {
      return parseRequestBody(await input.clone().text());
    } catch {
      return undefined;
    }
  }
  return undefined;
};

/**
 * Construit la valeur de xhr.response en respectant responseType : la spec impose
 * une chaîne pour '' et 'text', un objet pour 'json', un Blob ou un ArrayBuffer
 * pour les types binaires. On renvoyait systématiquement l'objet JSON.
 */
const buildXhrResponseValue = (responseType: XMLHttpRequestResponseType, record: TuelloRecord, responseBody: string): unknown => {
  if (!responseBody && (responseType === 'json' || responseType === 'document')) return null;

  switch (responseType) {
    case 'json':
      // Texte brut : la spec renvoie null quand le corps n'est pas du JSON valide.
      if (isRawTextMockResponse(record)) {
        const parsed = tryParseJson(responseBody);
        return parsed === responseBody ? null : parsed;
      }
      return cloneMockResponse(record.response);
    case 'blob':
      return new Blob([responseBody], { type: getRecordContentType(record.headers) || defaultMockContentType(record) });
    case 'arraybuffer':
      return new TextEncoder().encode(responseBody).buffer;
    case 'document':
      // On ne fabrique pas de Document à partir d'un mock JSON
      return null;
    default:
      return responseBody;
  }
};

// Propriétés posées sur l'instance pour masquer celles de XMLHttpRequest.prototype
const MOCKED_XHR_PROPERTIES = ['readyState', 'status', 'statusText', 'responseText', 'response', 'responseURL', 'getResponseHeader', 'getAllResponseHeaders'] as const;

const defineXhrProperties = (xhr: ExtendedXMLHttpRequest, values: Partial<Record<(typeof MOCKED_XHR_PROPERTIES)[number], unknown>>): void => {
  for (const [name, value] of Object.entries(values)) {
    Object.defineProperty(xhr, name, { configurable: true, writable: true, value });
  }
};

/** Rend au XHR ses vraies propriétés : réutilisé après un mock, il affichait encore l'ancienne réponse. */
const clearMockedXhr = (xhr: ExtendedXMLHttpRequest): void => {
  for (const name of MOCKED_XHR_PROPERTIES) {
    delete (xhr as unknown as Record<string, unknown>)[name];
  }
};

/** Annule la réponse mockée en attente (délai ou file d'attente). Retourne false s'il n'y en avait pas. */
const cancelPendingMockXhr = (xhr: ExtendedXMLHttpRequest): boolean => {
  let cancelled = false;
  if (xhr.mockTimer !== undefined) {
    clearTimeout(xhr.mockTimer);
    xhr.mockTimer = undefined;
    cancelled = true;
  }
  const queued = pendingMockXhrQueue.findIndex((pending) => pending.xhr === xhr);
  if (queued >= 0) {
    pendingMockXhrQueue.splice(queued, 1);
    cancelled = true;
  }
  return cancelled;
};

/**
 * Applique un record en réponse à un XHR intercepté.
 * La réponse n'est posée qu'au moment des évènements : pendant le délai du mock, readyState
 * doit rester celui d'une requête en cours, car Angular et RxJS n'appellent abort() que s'il
 * ne vaut pas DONE. Seul un XHR synchrone la reçoit au retour de send().
 */
const applyMockToXhr = (xhr: ExtendedXMLHttpRequest, record: TuelloRecord, url: string): void => {
  const setResponse = () => {
    const status = normalizeHttpStatus(record.httpCode);
    const responseBody = BODYLESS_STATUS.has(status) ? '' : serializeMockBody(record);
    const mockHeaders = buildMockHeaders(responseBody, record.headers, defaultMockContentType(record));
    defineXhrProperties(xhr, {
      readyState: XMLHttpRequest.DONE,
      status,
      statusText: getStatusText(status),
      responseText: responseBody,
      response: buildXhrResponseValue(xhr.responseType, record, responseBody),
      responseURL: resolveRelativeUrl(url),
      getResponseHeader: (name: string) => mockHeaders[name.toLowerCase()] ?? null,
      getAllResponseHeaders: () =>
        Object.entries(mockHeaders)
          .map(([key, value]) => `${key}: ${value}`)
          .join('\r\n')
    });
  };

  logMockApplied('XHR', xhr.xhrMethod, url, record);
  if (xhr.xhrSync) setResponse();

  // dispatchEvent('readystatechange') déclenche déjà le handler xhr.onreadystatechange
  // — ne pas appeler originalCallback manuellement, sinon il est invoqué 2 fois.
  xhr.mockTimer = setTimeout(() => {
    xhr.mockTimer = undefined;
    if (!xhr.xhrSync) setResponse();
    xhr.dispatchEvent(new Event('readystatechange'));
    xhr.dispatchEvent(new Event('load'));
    xhr.dispatchEvent(new Event('loadend'));
  }, record.delay || 0);
};

// Réponse de repli quand une requête non mockée échoue alors que le mock est actif
// (typiquement un blocage CORS) : on préfère une 404 explicite à une exception.
const buildFallbackResponse = (url: string): Response =>
  new Response(JSON.stringify({ error: 'Request failed', url }), {
    status: 404,
    statusText: 'Not Found',
    headers: { 'Content-Type': 'application/json' }
  });

// Traite la queue des XHR en attente de mock
const processPendingMockXhrQueue = (): void => {
  logData(`- Mock HTTP - Traitement de ${pendingMockXhrQueue.length} requêtes XHR en attente`);

  while (pendingMockXhrQueue.length > 0) {
    const pending = pendingMockXhrQueue.shift();
    if (!pending) continue;

    const { xhr, originalCallback, body } = pending;
    const url = xhr.originalURL || '';
    const record = findMockRecord(url, xhr.xhrMethod, syncBodyReader(body));

    if (record) {
      applyMockToXhr(xhr, record, url);
    } else {
      // Pas de mock trouvé - laisser passer la requête normalement
      logData('- Mock HTTP - Pas de mock pour ' + url + ' - Requête envoyée normalement');

      // Restaurer le callback original
      if (originalCallback) {
        xhr.onreadystatechange = originalCallback;
      }

      // Exécuter les intercepteurs (recorder, tags, etc.)
      xhr.interceptorManager?.runInterceptorsXHR(xhr);

      // Envoyer la requête originale
      originalSend.call(xhr, body);
    }
  }
};

// Traite la queue des fetch en attente de mock
const processPendingMockFetchQueue = (): void => {
  logData(`- Mock HTTP - Traitement de ${pendingMockFetchQueue.length} requêtes Fetch en attente`);

  while (pendingMockFetchQueue.length > 0) {
    const pending = pendingMockFetchQueue.shift();
    if (!pending) continue;

    // Body lu (de façon asynchrone pour un Request) seulement si un mock en dépend
    if (hasBodyConditions) {
      readFetchRequestBody(pending.args).then((fetchBody) => resolvePendingMockFetch(pending, fetchBody));
    } else {
      resolvePendingMockFetch(pending, undefined);
    }
  }
};

const resolvePendingMockFetch = (pending: (typeof pendingMockFetchQueue)[number], fetchBody: unknown): void => {
  const { resolve, reject, url, method, args } = pending;
  const record = findMockRecord(url, method, () => fetchBody);

  if (record) {
    logMockApplied("Fetch, file d'attente", method, url, record);
    waitMockDelay(record.delay, extractFetchSignal(args))
      .then(() => resolve(createMockedResponse(new Response(), record)))
      .catch(reject)
      .then(decInFlightRequests);
  } else {
    // Pas de mock trouvé - laisser passer la requête normalement
    logData('- Mock HTTP - Pas de mock pour ' + url + ' - Requête envoyée normalement');
    originalFetch(...args)
      .then((response) => manager.runInterceptorsFetch(response, ...args))
      .then((response) => {
        decInFlightRequests();
        resolve(response);
      })
      .catch((error) => {
        // Un abort doit rester un abort : seule une erreur réseau/CORS devient une 404
        if (isFetchAborted(error, args)) {
          decInFlightRequests();
          reject(error);
          return;
        }
        logData(`- Tuello HTTP - Erreur fetch en queue (probablement CORS) pour ${url} : ${error}`);
        decInFlightRequests();
        resolve(buildFallbackResponse(url));
      });
  }
};

// Appelée quand tuelloRecords devient disponible
const onTuelloRecordsReady = (): void => {
  if (tuelloRecordsReady) return; // Déjà traité

  tuelloRecordsReady = true;

  // Traiter les queues
  processPendingMockXhrQueue();
  processPendingMockFetchQueue();
};

const createMockedResponse = (originalResponse: Response, record: TuelloRecord): Response => {
  const status = normalizeHttpStatus(record.httpCode);
  // 204 / 205 / 304 : la spec Fetch interdit un corps, new Response(body, { status })
  // lèverait un TypeError et le mock ne serait jamais servi.
  const isBodyless = BODYLESS_STATUS.has(status);
  const body = isBodyless ? '' : serializeMockBody(record);

  // Créer les headers avec des valeurs par défaut
  const headers = new Headers();

  // Ajouter les headers de base par défaut (sans objet, pas de corps à décrire)
  if (!isBodyless) {
    headers.set('Content-Type', defaultMockContentType(record));
    headers.set('Content-Length', new TextEncoder().encode(body).length.toString());
  }

  // Ajouter les headers enregistrés du record (ils écrasent les valeurs par défaut)
  if (record.headers) {
    Object.entries(record.headers).forEach(([key, value]) => {
      if (TRANSPORT_HEADERS.has(key.toLowerCase())) return;
      try {
        headers.set(key, value);
      } catch {
        // Nom ou valeur de header invalide dans le record : on l'ignore plutôt
        // que de faire échouer la construction de toute la réponse mockée.
        logData(`- Mock HTTP - Header ignoré (invalide) : ${key}`);
      }
    });
  }

  const init: ResponseInit = { headers, status, statusText: getStatusText(status) };

  if (isBodyless) {
    return new Response(null, init);
  }

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
      controller.close();
    }
  });

  return new Response(stream, init);
};

// ============================================================================
// Classes Intercepteur
// ============================================================================

type InterceptorName = (typeof INTERCEPTOR_NAMES)[keyof typeof INTERCEPTOR_NAMES];

class Interceptor {
  name: InterceptorName;
  isActive = false;
  userActivation = false;

  constructor(name: InterceptorName) {
    this.name = name;
  }

  interceptXHR(_req: ExtendedXMLHttpRequest): void {
    // Implémentation par défaut vide, surchargée par les instances
  }

  interceptFetch(response: Response, ..._args: unknown[]): Response | Promise<Response> {
    return response;
  }
}

class InterceptorManager {
  private interceptors: Map<InterceptorName, Interceptor> = new Map();

  addInterceptor(interceptor: Interceptor): void {
    this.interceptors.set(interceptor.name, interceptor);
  }

  getInterceptor(name: InterceptorName): Interceptor | undefined {
    return this.interceptors.get(name);
  }

  activateInterceptor(name: InterceptorName): void {
    const interceptor = this.interceptors.get(name);
    if (interceptor) {
      interceptor.isActive = true;
    }
  }

  activateInterceptorByUser(name: InterceptorName): void {
    const interceptor = this.interceptors.get(name);
    if (interceptor) {
      interceptor.isActive = true;
      interceptor.userActivation = true;
    }
  }

  deactivateInterceptor(name: InterceptorName): void {
    const interceptor = this.interceptors.get(name);
    if (interceptor) {
      interceptor.isActive = false;
      interceptor.userActivation = false;
    }
  }

  runInterceptorsXHR(req: ExtendedXMLHttpRequest): void {
    for (const interceptor of this.interceptors.values()) {
      if (interceptor.isActive) {
        interceptor.interceptXHR(req);
      }
    }
  }

  async runInterceptorsFetch(response: Response, ...args: unknown[]): Promise<Response> {
    let modifiedResponse = response;
    for (const interceptor of this.interceptors.values()) {
      if (interceptor.isActive) {
        modifiedResponse = await interceptor.interceptFetch(modifiedResponse, ...args);
      }
    }
    return modifiedResponse;
  }
}

// ============================================================================
// Instance du gestionnaire
// ============================================================================

const manager = new InterceptorManager();

// Durées des requêtes fetch, indexées par la Response retournée par originalFetch.
// WeakMap plutôt qu'un paramètre additionnel sur runInterceptorsFetch : cette méthode
// est partagée positionnellement par les intercepteurs Mock/Tags/Recorder, un paramètre
// en plus décalerait leurs index et casserait le mock.
const fetchDurations = new WeakMap<Response, number>();
// Horodatage absolu (Date.now()) du départ de la requête, pour la chronologie du rapport —
// `performance.now()` (fetchStartTime) n'est pas convertible en temps absolu sans timeOrigin.
const fetchStartTimestamps = new WeakMap<Response, number>();

// Body des requêtes envoyées sous forme de Request, lu avant leur envoi
const fetchRequestBodies = new WeakMap<Response, Promise<unknown>>();
const copyRequestBody = ([input, init]: Parameters<typeof fetch>): Promise<unknown> | undefined => {
  if (!(input instanceof Request) || init?.body || !input.body || input.bodyUsed) return undefined;
  // Fichiers et formulaires multipart : illisibles en texte
  if (/multipart|octet-stream|image|video|audio/i.test(input.headers.get('content-type') || '')) return undefined;
  try {
    return input
      .clone()
      .text()
      .then(parseRecordedBody)
      .catch(() => undefined);
  } catch {
    return undefined;
  }
};

// Compteur de requêtes en vol, utilisé par la détection de stabilisation du DOM
// (capture auto après clic, voir plus bas). Suivi inconditionnel : coût négligeable,
// évite d'avoir à activer/désactiver l'instrumentation elle-même.
let inFlightRequestCount = 0;
const incInFlightRequests = (): void => {
  inFlightRequestCount++;
};
const decInFlightRequests = (): void => {
  inFlightRequestCount = Math.max(0, inFlightRequestCount - 1);
};

// ============================================================================
// Surcharge XMLHttpRequest
// ============================================================================

/**
 * Lit la réponse d'un XHR à la fin de la requête, une seule fois. Une page qui réutilise
 * aussitôt le même objet rappelle open() depuis son propre écouteur, passé avant le nôtre :
 * la réponse est alors déjà effacée au moment de la lire. open() fait donc la lecture lui-même.
 */
function onXhrDone(req: ExtendedXMLHttpRequest, read: () => void): void {
  const readers = (req.xhrDoneReaders ??= new Set());
  const readOnce = (): void => {
    if (readers.delete(readOnce)) read();
  };
  readers.add(readOnce);
  req.addEventListener('loadend', readOnce, { once: true });
}

/** Avant réutilisation : lit la réponse si elle est là, oublie les lectures d'une requête annulée */
function flushXhrDoneReaders(req: ExtendedXMLHttpRequest): void {
  if (req.readyState === XMLHttpRequest.DONE) {
    req.xhrDoneReaders?.forEach((readOnce) => readOnce());
  }
  req.xhrDoneReaders?.clear();
}

function endXhrInFlight(this: ExtendedXMLHttpRequest): void {
  if (!this.xhrInFlight) return;
  this.xhrInFlight = false;
  decInFlightRequests();
}

/** Annulation d'une réponse mockée en attente : mêmes évènements que pour une vraie requête. */
XMLHttpRequest.prototype.abort = function (this: ExtendedXMLHttpRequest): void {
  if (!cancelPendingMockXhr(this)) {
    return originalAbort.call(this);
  }
  defineXhrProperties(this, { readyState: XMLHttpRequest.DONE, status: 0, statusText: '' });
  this.dispatchEvent(new Event('readystatechange'));
  this.dispatchEvent(new ProgressEvent('abort'));
  this.dispatchEvent(new ProgressEvent('loadend'));
  // Un handler a pu relancer une requête sur ce même XHR : ne pas l'interrompre
  if (this.xhrInFlight) return;
  clearMockedXhr(this);
  return originalAbort.call(this);
};

XMLHttpRequest.prototype.open = function (this: ExtendedXMLHttpRequest, method: string, url: string | URL, ...args: unknown[]): void {
  // Réutilisation du même XHR : la requête précédente, mockée ou non, est terminée
  flushXhrDoneReaders(this);
  cancelPendingMockXhr(this);
  clearMockedXhr(this);
  endXhrInFlight.call(this);
  this.interceptorManager = manager;
  this.originalURL = url.toString();
  this.xhrMethod = method;
  this.xhrSync = args[0] === false;
  // open() réinitialise les headers côté navigateur : idem ici pour un XHR réutilisé
  this.xhrRequestHeaders = {};
  return originalOpen.call(this, method, url, ...(args as [boolean?, string?, string?]));
};

XMLHttpRequest.prototype.setRequestHeader = function (this: ExtendedXMLHttpRequest, name: string, value: string): void {
  // Le navigateur concatène les valeurs d'un même header posé plusieurs fois : on fait pareil
  const headers = (this.xhrRequestHeaders ??= {});
  const existingKey = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  if (existingKey !== undefined) {
    headers[existingKey] = `${headers[existingKey]}, ${value}`;
  } else {
    headers[name] = value;
  }
  return originalSetRequestHeader.call(this, name, value);
};

XMLHttpRequest.prototype.send = function (this: ExtendedXMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null): void {
  const url = this.originalURL || '';
  this.xhrBody = body;
  this.xhrStartTime = performance.now();
  this.xhrStartTimestamp = Date.now();

  // Posé avant toute branche mock pour couvrir aussi bien la requête réseau réelle que les
  // réponses mockées (applyMockToXhr dispatch aussi 'loadend') et la mise en queue le temps
  // que les records soient prêts.
  incInFlightRequests();
  this.xhrInFlight = true;
  this.addEventListener('loadend', endXhrInFlight, { once: true });

  // Si le mode mock est activé
  if (mockUserActivated) {
    // Si les records ne sont pas encore prêts, on met en queue
    if (!tuelloRecordsReady) {
      logData(`- Mock HTTP - Attente des records avant envoi XHR : ${url}`);
      pendingMockXhrQueue.push({
        xhr: this,
        originalCallback: this.onreadystatechange,
        body
      });
      return;
    }

    // Records prêts, chercher le mock
    const record = findMockRecord(url, this.xhrMethod, syncBodyReader(body));
    if (record) {
      // Mock trouvé - intercepter la requête (log détaillé posé dans applyMockToXhr)
      applyMockToXhr(this, record, url);
      return; // Ne pas envoyer la requête réelle
    }

    // Pas de mock trouvé - on laisse passer la requête normalement
    logData(`- Mock HTTP (XHR) - Pas de mock pour : ${url}, requête normale`);
  }

  // Comportement normal (mock non activé ou pas de mock trouvé)
  this.interceptorManager?.runInterceptorsXHR(this);

  // Échec réseau complet (CORS, DNS, connexion refusée...) : contrairement à un code HTTP
  // d'erreur (4xx/5xx), il n'y a alors aucune réponse à enregistrer dans la section HTTP du
  // rapport. Sans ça, ce type d'échec restait invisible partout.
  this.addEventListener(
    'error',
    () => {
      pushConsoleEntry('error', `Requête réseau échouée : ${this.xhrMethod || ''} ${url}`);
    },
    { once: true }
  );

  // Capturer les erreurs CORS sur XHR pour retourner une 404.
  // Uniquement quand le mock est actif : hors de ce mode Tuello ne doit pas
  // réécrire le statut d'une erreur réseau réelle de l'application.
  // { once: true } évite l'accumulation de listeners si le XHR est réutilisé
  if (mockUserActivated) {
    this.addEventListener(
      'error',
      () => {
        logData(`- Tuello HTTP - Erreur XHR (probablement CORS) pour ${url}`);
        defineXhrProperties(this, { status: 404, statusText: 'Not Found' });
      },
      { once: true }
    );
  }

  return originalSend.call(this, body);
};

// ============================================================================
// Surcharge Fetch
// ============================================================================

window.fetch = async (...args: Parameters<typeof fetch>): Promise<Response> => {
  const fetchStartTime = performance.now();
  const fetchStartTimestamp = Date.now();
  incInFlightRequests();
  const input = args[0];
  const url = extractFetchUrl(input);
  const method = extractFetchMethod(args);

  if (mockUserActivated) {
    // Si les records ne sont pas prêts, on crée une promesse qui attend
    if (!tuelloRecordsReady) {
      logData(`- Mock HTTP - Fetch en attente (records non prêts): ${url}`);
      return new Promise((resolve, reject) => {
        pendingMockFetchQueue.push({
          resolve: (res) => resolve(res),
          reject: (reason) => reject(reason),
          url,
          method,
          args // Stocker les arguments pour pouvoir envoyer la requête plus tard si pas de mock
        });
      });
    }

    // Pas d'attente supplémentaire quand aucun mock ne dépend du body
    const fetchBody = hasBodyConditions ? await readFetchRequestBody(args) : undefined;
    const record = findMockRecord(url, method, () => fetchBody);
    if (record) {
      logMockApplied('Fetch', method, url, record);
      try {
        await waitMockDelay(record.delay, extractFetchSignal(args));
        return createMockedResponse(new Response(), record);
      } finally {
        decInFlightRequests();
      }
    }
  }

  // Si on arrive ici, c'est que soit le mock est désactivé,
  // soit l'URL n'est vraiment pas dans la liste des mocks.
  try {
    // Le body d'un Request n'est plus lisible une fois la requête partie : lu sur une copie avant
    const requestBody = intercepteurHTTPRecorder.isActive ? copyRequestBody(args) : undefined;
    const response = await originalFetch(...args);
    if (requestBody) fetchRequestBodies.set(response, requestBody);
    fetchDurations.set(response, Math.round(performance.now() - fetchStartTime));
    fetchStartTimestamps.set(response, fetchStartTimestamp);
    return manager.runInterceptorsFetch(response, ...args);
  } catch (error) {
    // Échec réseau complet (CORS, DNS, connexion refusée...) : aucune réponse à enregistrer
    // dans la section HTTP du rapport, sans ça cet échec restait invisible partout. Un abort
    // est volontaire (navigation, démontage de composant...) : pas une erreur à remonter.
    if (!isFetchAborted(error, args)) {
      pushConsoleEntry('error', `Requête réseau échouée : ${method} ${url} — ${error}`);
    }
    // Hors mode mock, Tuello doit être transparent : une erreur réseau reste une
    // erreur réseau (offline, DNS, CORS...), sinon l'application ne peut plus la
    // distinguer d'une vraie 404. Un abort doit toujours rejeter, mock ou pas.
    if (!mockUserActivated || isFetchAborted(error, args)) {
      throw error;
    }
    // Mock actif : une requête non mockée bloquée par CORS ne doit pas casser la page
    logData(`- Tuello HTTP - Erreur fetch (probablement CORS) pour ${url} : ${error}`);
    return buildFallbackResponse(url);
  } finally {
    decInFlightRequests();
  }
};

// ============================================================================
// Création et configuration des intercepteurs
// ============================================================================

const intercepteurHTTPRecorder = new Interceptor(INTERCEPTOR_NAMES.HTTP_RECORDER);
const intercepteurHTTPMock = new Interceptor(INTERCEPTOR_NAMES.HTTP_MOCK);
const intercepteurHTTPTags = new Interceptor(INTERCEPTOR_NAMES.HTTP_TAGS);

manager.addInterceptor(intercepteurHTTPRecorder);
manager.addInterceptor(intercepteurHTTPMock);
manager.addInterceptor(intercepteurHTTPTags);

// --- Mock Interceptor ---
// Note : Le mocking XHR est géré entièrement dans send() et processPendingMockXhrQueue().
// L'intercepteur mock XHR n'est plus nécessaire car :
// - Si mock activé + records prêts : send() intercepte et retourne sans envoyer
// - Si mock activé + records pas prêts : send() met en queue, processPendingMockXhrQueue traite ensuite
// Seul le mock fetch intercepteur reste utile comme filet de sécurité.

intercepteurHTTPMock.interceptFetch = async function (response: Response, ...args: unknown[]): Promise<Response> {
  if (!this.isActive) return response;

  // Si l'utilisateur n'a pas activé le mock, ne rien faire
  if (!mockUserActivated) {
    return response;
  }

  const url = response.url;
  // Sans URL exploitable (réponse opaque, Response construite à la main), une
  // résolution relative pointerait vers l'URL de la page et mockerait n'importe quoi.
  if (!url) return response;

  // Si tuelloRecords n'est pas encore prêt, retourner la réponse originale
  // (la requête a déjà été faite, pas de sens de bloquer)
  if (!tuelloRecordsReady) {
    logData('- Mock HTTP - Records non prêts, retour réponse originale pour: ' + url);
    return response;
  }

  // tuelloRecords est prêt, appliquer le mock normalement
  // Le Request éventuel a déjà été consommé par l'appel réseau : seul init.body reste lisible
  const record = findMockRecord(url, extractFetchMethod(args as Parameters<typeof fetch>), syncBodyReader((args[1] as RequestInit | undefined)?.body));
  if (!record) {
    logData('- Mock HTTP - Mock non trouvé de ' + url);
    return response;
  }

  if (record.delay) {
    await sleepAsync(record.delay);
  }

  logMockApplied('Fetch, filet de sécurité', extractFetchMethod(args as Parameters<typeof fetch>), url, record);
  return createMockedResponse(response, record);
};

// --- Recorder Interceptor ---

/**
 * Réponse d'un XHR terminé. responseText lève une InvalidStateError dès que responseType vaut
 * autre chose que '' ou 'text' : avec 'json' (défaut de RxJS ajax), aucune requête n'était
 * enregistrée. Les types binaires lèvent toujours, il n'y a rien d'exploitable à garder.
 */
const readXhrResponse = (req: XMLHttpRequest): unknown => {
  // Copie : l'application reçoit ce même objet et peut le modifier
  if (req.responseType === 'json') return cloneMockResponse(req.response) ?? '';
  return req.responseText ? tryParseJson(req.responseText) : '';
};

intercepteurHTTPRecorder.interceptXHR = function (req: ExtendedXMLHttpRequest): void {
  if (!this.isActive) return;

  const self = this;

  // Utiliser addEventListener au lieu de wrapper onreadystatechange
  // pour capturer les requêtes même quand l'app utilise addEventListener
  onXhrDone(req, () => {
    const url = req.responseURL;
    if (!url || typeof url !== 'string') return;

    if (isExcludedUrl(url)) {
      logData(`- Capture auto HTTP - URL exclue, non enregistrée : ${url}`);
      return;
    }

    const contentType = req.getResponseHeader('Content-Type');
    if (isBinaryContentType(contentType)) {
      logData(`- Capture auto HTTP - Réponse binaire ignorée (Content-Type : ${contentType}) pour ${url}`);
      return;
    }

    try {
      // tryParseJson ne lève jamais : un corps d'erreur non-JSON (page HTML, texte brut — très
      // fréquent sur un 4xx/5xx) est quand même enregistré, avec le texte brut comme réponse,
      // plutôt que d'être perdu silencieusement comme le faisait JSON.parse ici auparavant.
      const response = readXhrResponse(req);

      // Capturer les headers de réponse (en conservant la casse originale)
      const headers: Record<string, string> = {};
      const allHeaders = req.getAllResponseHeaders();
      if (allHeaders) {
        allHeaders.split('\r\n').forEach((line) => {
          const idx = line.indexOf(': ');
          if (idx > 0) {
            headers[line.substring(0, idx)] = line.substring(idx + 2);
          }
        });
      }

      const duration = typeof req.xhrStartTime === 'number' ? Math.round(performance.now() - req.xhrStartTime) : undefined;
      const requestId = generateRequestId();

      const message: HttpMessage = {
        type: MESSAGE_TYPES.RECORD_HTTP,
        url,
        delay: 0,
        response,
        status: req.status,
        method: req.xhrMethod || '',
        duration,
        timestamp: req.xhrStartTimestamp ?? Date.now(),
        requestId,
        body: parseRecordedBody(req.xhrBody),
        hrefLocation: window.location.href,
        frameLevel: FRAME_LEVEL,
        headers,
        requestHeaders: req.xhrRequestHeaders
      };

      if (dispatchRecordedMessage(message)) {
        logData(`- Capture auto HTTP - RECORD_HTTP envoyé (XHR) pour ${requestId}, toggle actif : ${autoScreenshotOnHttpActivated}`);
        if (autoScreenshotOnHttpActivated) {
          startSettleWatch(requestId);
        }
      } else {
        logData(`- Capture auto HTTP - Enregistrement non activé, requête mise en file d'attente (${requestId}) pour ${url}`);
      }
    } catch {
      // req.responseText (ou getAllResponseHeaders) peut lever une InvalidStateError quand
      // responseType vaut 'blob'/'arraybuffer'/'document' : rien d'exploitable à enregistrer.
      logData('- Capture auto HTTP - Problème non bloquant de lecture de la réponse pour l url : ' + url);
    }
  });
};

intercepteurHTTPRecorder.interceptFetch = async function (response: Response, ...args: unknown[]): Promise<Response> {
  if (!this.isActive) return response;

  const input = args[0];
  if (!input) return response;
  // Supporte string, URL et Request (Angular HttpClient utilise des Request objects)
  const requestUrl = extractFetchUrl(input);
  if (!requestUrl) return response;

  if (isExcludedUrl(requestUrl)) {
    logData(`- Capture auto HTTP - URL exclue, non enregistrée : ${requestUrl}`);
    return response;
  }

  const init = args[1] as RequestInit | undefined;
  const contentType = response.headers.get('Content-Type');
  if (isBinaryContentType(contentType)) {
    logData(`- Capture auto HTTP - Réponse binaire ignorée (Content-Type : ${contentType}) pour ${requestUrl}`);
    return response;
  }

  // Copié avant de rendre la réponse à la page, qui va en consommer le corps
  let copy: Response;
  try {
    copy = response.clone();
  } catch {
    // Corps déjà consommé : rien d'exploitable à enregistrer.
    return response;
  }
  const streaming = isStreamingContentType(contentType);
  const requestBody = fetchRequestBodies.get(response);

  // Capturer les headers de réponse (en conservant la casse originale)
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    headers[key] = value;
  });

  // La méthode peut venir de init (fetch(url, init)) ou du Request
  const method = init?.method || (input instanceof Request ? input.method : undefined) || 'GET';

  const requestId = generateRequestId();

  const message: HttpMessage = {
    type: MESSAGE_TYPES.RECORD_HTTP,
    url: response.url || requestUrl,
    delay: 0,
    status: response.status,
    method,
    duration: fetchDurations.get(response),
    timestamp: fetchStartTimestamps.get(response) ?? Date.now(),
    requestId,
    body: parseRecordedBody(init?.body),
    hrefLocation: window.location.href,
    frameLevel: FRAME_LEVEL,
    headers,
    requestHeaders: extractFetchRequestHeaders(input, init)
  };

  const recordResponse = async (): Promise<void> => {
    try {
      // Un corps d'erreur (4xx/5xx) est très souvent du HTML ou du texte brut plutôt que du
      // JSON : on retombe sur le texte brut, comme pour XHR via tryParseJson.
      const text = streaming ? await readStreamText(copy, () => this.isActive) : await copy.text();
      message.response = text ? tryParseJson(text) : '';
    } catch {
      // Corps illisible (requête annulée, stream cassé...) : rien d'exploitable à enregistrer.
      return;
    }
    if (requestBody) message.body = await requestBody;

    if (dispatchRecordedMessage(message)) {
      logData(`- Capture auto HTTP - RECORD_HTTP envoyé (fetch) pour ${requestId}, toggle actif : ${autoScreenshotOnHttpActivated}`);
      if (autoScreenshotOnHttpActivated) {
        startSettleWatch(requestId);
      }
    } else {
      logData(`- Capture auto HTTP - Enregistrement non activé, requête mise en file d'attente (${requestId}) pour ${message.url}`);
    }
  };

  // La lecture se fait en arrière-plan : attendre la fin du corps retenait les réponses au
  // fil de l'eau (SSE, LLM) jusqu'à leur dernier octet.
  const recorded = recordResponse();
  if (!streaming) await waitBounded(recorded);
  return response;
};

// ============================================================================
// Surcharge console (logs de la page inspectée)
// ============================================================================

let consoleLogActivated = false;
let consoleLogBuffer: ConsoleLogMessage[] = [];
let consoleFlushTimer: ReturnType<typeof setTimeout> | null = null;
const CONSOLE_FLUSH_DELAY_MS = 500;
const CONSOLE_MAX_BUFFER = 20;

// Plafond par pile : jusqu'à 300 logs par session sont conservés dans le stockage et le rapport
const CONSOLE_STACK_MAX_LENGTH = 4000;
// Frame de pile : "    at fn (url:l:c)" (Chromium) ou "fn@url:l:c" (Firefox/Safari)
const STACK_FRAME_PATTERN = /^\s*at\s|^\S*@\S+:\d+(?::\d+)?$/;

const isErrorLike = (value: unknown): value is Error => value instanceof Error || (typeof value === 'object' && value !== null && typeof (value as Error).stack === 'string' && typeof (value as Error).message === 'string');

const stringifyConsoleArg = (arg: unknown): string => {
  if (typeof arg === 'string') return arg;
  // JSON.stringify d'une Error donne "{}" : console.error(err) perdait tout son contenu
  if (isErrorLike(arg)) return `${arg.name || 'Error'}: ${arg.message}`;
  try {
    return JSON.stringify(arg);
  } catch {
    try {
      return String(arg);
    } catch {
      return Object.prototype.toString.call(arg);
    }
  }
};

const flushConsoleBuffer = (): void => {
  if (consoleFlushTimer) {
    clearTimeout(consoleFlushTimer);
    consoleFlushTimer = null;
  }
  if (!consoleLogBuffer.length) return;
  // À sa propre fenêtre : chaque frame a son content script, et une iframe d'une autre origine
  // ne peut rien poster à la page principale (ses logs étaient perdus).
  window.postMessage({ type: 'RECORD_CONSOLE_LOG_BATCH', entries: consoleLogBuffer }, POST_TARGET_ORIGIN);
  consoleLogBuffer = [];
};

/** Pile bornée, sans la ligne d'en-tête "Error: message" (déjà portée par le message). */
const normalizeStack = (stack: unknown): string | undefined => {
  if (typeof stack !== 'string' || !stack.trim()) return undefined;
  const frames = stack
    .split('\n')
    .filter((line) => STACK_FRAME_PATTERN.test(line))
    .join('\n');
  const text = frames || stack;
  return text.length > CONSOLE_STACK_MAX_LENGTH ? `${text.slice(0, CONSOLE_STACK_MAX_LENGTH)}\n…` : text;
};

/**
 * Pile de l'appel console courant, sans les frames de Tuello (surcharge console) : le
 * haut de la pile est alors le code de la page qui a appelé console.error/warn.
 */
const captureCallSiteStack = (): string | undefined => {
  const stack = new Error().stack;
  if (!stack) return undefined;
  const frames = stack.split('\n').filter((line) => STACK_FRAME_PATTERN.test(line) && !line.includes('httpmanager.js'));
  return normalizeStack(frames.join('\n'));
};

const pushConsoleEntry = (level: ConsoleLogMessage['level'], message: string, stack?: string): void => {
  if (!consoleLogActivated) return;
  consoleLogBuffer.push(stack ? { level, message, timestamp: Date.now(), stack } : { level, message, timestamp: Date.now() });
  if (consoleLogBuffer.length >= CONSOLE_MAX_BUFFER) {
    flushConsoleBuffer();
    return;
  }
  if (!consoleFlushTimer) {
    consoleFlushTimer = setTimeout(flushConsoleBuffer, CONSOLE_FLUSH_DELAY_MS);
  }
};

// Posée inconditionnellement à document_start (comme fetch/XHR) : seul l'émission
// vers le content script est gatée par `consoleLogActivated`, pour ne rien capturer
// hors enregistrement Spy. Le test précède la sérialisation : sinon chaque log de la
// page passait par JSON.stringify même capture coupée, un coût permanent sur les apps
// qui loguent beaucoup d'objets.
(['log', 'warn', 'error', 'info'] as const).forEach((level) => {
  const original = console[level].bind(console);
  console[level] = (...args: unknown[]) => {
    original(...args);
    if (!consoleLogActivated) return;
    // Ne jamais faire échouer un console.* de la page : Angular (ErrorHandler) et beaucoup
    // d'apps loguent leurs erreurs via console.error, une exception ici casserait leur
    // gestion d'erreur (ex : String() sur un Object.create(null) lève un TypeError).
    try {
      // Pile pour les erreurs et avertissements : celle de l'Error passée en argument
      // (Angular ErrorHandler : console.error('ERROR', err)), sinon celle de l'appel
      let stack: string | undefined;
      if (level === 'error' || level === 'warn') {
        const error = args.find(isErrorLike);
        stack = error ? normalizeStack(error.stack) : captureCallSiteStack();
      }
      pushConsoleEntry(level, args.map(stringifyConsoleArg).join(' '), stack);
    } catch {
      // capture best-effort
    }
  };
});

// La grande majorité des "erreurs" qu'un utilisateur voit dans les DevTools ne passent
// JAMAIS par console.error() : exceptions non interceptées, promesses rejetées sans
// .catch(), ressources qui échouent à charger (image, script, requête bloquée par CORS
// avant même d'atteindre fetch/XHR...). Le navigateur les logue lui-même. Sans ces deux
// listeners, la capture console ratait systématiquement ces cas, les plus utiles à
// retrouver dans le rapport.
window.addEventListener(
  'error',
  (event: ErrorEvent) => {
    const isResourceError = !!event.target && event.target !== (window as unknown as EventTarget);
    if (isResourceError) {
      const target = event.target as HTMLImageElement | HTMLScriptElement | HTMLLinkElement;
      const src = (target as any).src || (target as any).href || '';
      pushConsoleEntry('error', `Ressource non chargée : <${target.tagName?.toLowerCase()}> ${src}`);
      return;
    }
    const location = event.filename ? ` (${event.filename}:${event.lineno}:${event.colno})` : '';
    pushConsoleEntry('error', `${event.message}${location}`, isErrorLike(event.error) ? normalizeStack(event.error.stack) : undefined);
  },
  // Les erreurs de ressources (img/script/link) ne bubblent pas : la capture est indispensable.
  true
);

window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
  pushConsoleEntry('error', `Promesse rejetée non gérée : ${stringifyConsoleArg(event.reason)}`, isErrorLike(event.reason) ? normalizeStack(event.reason.stack) : undefined);
});

// --- Tags Interceptor ---

intercepteurHTTPTags.interceptXHR = function (req: ExtendedXMLHttpRequest): void {
  if (!this.isActive) return;

  const self = this;

  // Utiliser addEventListener au lieu de wrapper onreadystatechange
  onXhrDone(req, () => {
    const url = req.responseURL;
    if (url && typeof url === 'string' && !isExcludedUrl(url)) {
      // Lire responseText lève une InvalidStateError quand responseType vaut
      // 'blob'/'arraybuffer'/'document' : ces réponses ne nous intéressent pas.
      let response: unknown;
      try {
        response = readXhrResponse(req);
      } catch {
        return;
      }

      const message: HttpMessage = {
        type: MESSAGE_TYPES.ADD_HTTP_CALL_FOR_TAGS,
        url,
        response
      };

      if (self.userActivation) {
        flushQueue(window.top, messageForHTTPTagsQueue);
        sendMessage(window.top, message);
      } else {
        addToQueue(message, messageForHTTPTagsQueue);
      }
    }
  });
};

intercepteurHTTPTags.interceptFetch = async function (response: Response): Promise<Response> {
  if (!this.isActive) return response;
  if (!response?.url || typeof response.url !== 'string') return response;

  // Flux sans fin prévisible : pas de valeur à afficher dans un tag
  if (isStreamingContentType(response.headers.get('Content-Type')) || isBinaryContentType(response.headers.get('Content-Type'))) return response;

  let copy: Response;
  try {
    copy = response.clone();
  } catch {
    return response;
  }

  const sendTagCall = async (): Promise<void> => {
    let text: string;
    try {
      text = await copy.text();
    } catch {
      return;
    }
    const message: HttpMessage = {
      type: MESSAGE_TYPES.ADD_HTTP_CALL_FOR_TAGS,
      url: response.url,
      response: tryParseJson(text)
    };

    if (this.userActivation) {
      flushQueue(window.top, messageForHTTPTagsQueue);
      sendMessage(window.top, message);
    } else if (this.isActive) {
      addToQueue(message, messageForHTTPTagsQueue);
    }
  };

  // Rien n'exige l'ordre ici : la page n'attend pas
  sendTagCall();
  return response;
};

// ============================================================================
// Détection de stabilisation du DOM après un appel HTTP (capture auto, toggle réglages)
// ============================================================================

let autoScreenshotOnHttpActivated = false;

interface PendingSettleWatch {
  pollTimer: ReturnType<typeof setTimeout> | null;
  timeoutTimer: ReturnType<typeof setTimeout>;
}

// Plusieurs appels HTTP peuvent être en vol simultanément (contrairement à un clic) : une
// veille par requête, indexée par requestId, plutôt qu'une veille unique.
const pendingSettleWatches = new Map<string, PendingSettleWatch>();

// Pas de MutationObserver : une première version observait le DOM pour détecter un "calme"
// après le réseau, mais masquer/réafficher le panneau pour chaque capture est elle-même une
// mutation DOM — sur une transition de page qui détruit/recrée beaucoup de DOM (ex. retour à
// une liste après un détail), ça pouvait se relancer en cascade et geler la page. On se
// contente désormais d'un réseau calme (`inFlightRequestCount === 0`) + un court délai fixe
// pour laisser le temps au rendu, vérifié par un simple poll — aucune rétroaction possible.
const NETWORK_POLL_MS = 200;
const RENDER_SETTLE_DELAY_MS = 400;
const SETTLE_TIMEOUT_MS = 3000;
// Plafond de veilles concurrentes : une page qui enchaîne beaucoup d'appels HTTP (polling,
// chargement de nombreuses ressources) ne doit pas faire croître indéfiniment la Map.
const MAX_PENDING_SETTLE_WATCHES = 5;

const finishSettleWatch = (requestId: string): void => {
  const watch = pendingSettleWatches.get(requestId);
  if (!watch) return;
  if (watch.pollTimer) clearTimeout(watch.pollTimer);
  clearTimeout(watch.timeoutTimer);
  pendingSettleWatches.delete(requestId);
  logData(`- Capture auto HTTP - Veille terminée pour ${requestId}, envoi HTTP_SETTLED`);
  window.postMessage({ type: 'HTTP_SETTLED', requestId }, POST_TARGET_ORIGIN);
};

const pollNetworkIdle = (requestId: string): void => {
  const watch = pendingSettleWatches.get(requestId);
  if (!watch) return;
  if (inFlightRequestCount === 0) {
    // Réseau calme : laisser un court délai fixe pour le rendu plutôt que de capturer immédiatement.
    watch.pollTimer = setTimeout(() => finishSettleWatch(requestId), RENDER_SETTLE_DELAY_MS);
  } else {
    watch.pollTimer = setTimeout(() => pollNetworkIdle(requestId), NETWORK_POLL_MS);
  }
};

const startSettleWatch = (requestId: string): void => {
  if (pendingSettleWatches.size >= MAX_PENDING_SETTLE_WATCHES) {
    logData(`- Capture auto HTTP - Trop de veilles en cours (${pendingSettleWatches.size}), ${requestId} ignoré`);
    return;
  }

  logData(`- Capture auto HTTP - Veille démarrée pour ${requestId}`);

  pendingSettleWatches.set(requestId, {
    pollTimer: null,
    timeoutTimer: setTimeout(() => finishSettleWatch(requestId), SETTLE_TIMEOUT_MS)
  });

  pollNetworkIdle(requestId);
};

// ============================================================================
// Vidage synchrone de la file du recorder (document sur le point de disparaître)
// ============================================================================

// Tant qu'un consommateur (Recorder HTTP, Spy) n'a pas tranché, les requêtes terminées
// attendent dans sa file de boot. Si le document est quitté avant cette décision (iframe qui
// appelle ses services puis navigue aussitôt vers une autre application), la file disparaissait
// avec lui. postMessage étant asynchrone, il n'aboutit plus à ce stade : le content script la
// réclame donc par un événement DOM, dispatché de façon synchrone entre les deux mondes. Seule
// une chaîne passe la frontière MAIN/ISOLATED, d'où le JSON.
const serializeQueue = (queue: HttpMessage[]): string[] => {
  const serialized: string[] = [];
  for (const message of queue) {
    try {
      serialized.push(JSON.stringify(message));
    } catch {
      try {
        // Body de requête non sérialisable (référence circulaire, BigInt...) : on s'en passe
        serialized.push(JSON.stringify({ ...message, body: undefined }));
      } catch {
        // Réponse non sérialisable : rien à transmettre pour cette requête
      }
    }
  }
  return serialized;
};

window.addEventListener('TUELLO_DRAIN_RECORD_QUEUE', () => {
  if (bootQueues.recorder.length === 0 && bootQueues.spy.length === 0) return;
  // Chaque message est sérialisé à part : un seul message illisible ne fait pas perdre le lot
  const detail = JSON.stringify({ recorder: serializeQueue(bootQueues.recorder), spy: serializeQueue(bootQueues.spy) });
  bootQueues.recorder.length = 0;
  bootQueues.spy.length = 0;
  window.dispatchEvent(new CustomEvent('TUELLO_RECORD_QUEUE_DRAINED', { detail }));
});

// ============================================================================
// Gestionnaire de messages
// ============================================================================

window.addEventListener(
  'message',
  (event: MessageEvent) => {
    // Le script s'exécute dans le monde MAIN : sans ce filtre, n'importe quelle
    // iframe ou fenêtre tierce pourrait injecter ses propres mocks dans la page.
    // Seuls les messages postés par le content script de CETTE fenêtre sont acceptés.
    const source = event.source as unknown as Window | null;
    if (source !== window) return;
    if (POST_TARGET_ORIGIN !== '*' && event.origin !== POST_TARGET_ORIGIN) return;

    const { data } = event;
    if (!data?.type) return;

    switch (data.type) {
      case MESSAGE_TYPES.VERBOSE_MODE:
        setVerboseLogging(!!data.value);
        break;
      case MESSAGE_TYPES.MOCK_HTTP_ACTIVATED:
        if (data.value) {
          deepMockLevel = data.deepMockLevel || 0;
          try {
            window.tuelloRecords = typeof data.tuelloRecords === 'string' ? JSON.parse(data.tuelloRecords) : data.tuelloRecords || [];
          } catch (e) {
            logData(`Tuello: tuelloRecords malformé dans MOCK_HTTP_ACTIVATED : ${e}`);
            window.tuelloRecords = [];
          }

          // Construire l'index pour recherche optimisée. Toujours reconstruire, même
          // pour une liste vide : sinon l'index précédent resterait actif et des mocks
          // supprimés continueraient d'être servis.
          buildMockIndex(Array.isArray(window.tuelloRecords) ? window.tuelloRecords : []);

          // Marquer que l'utilisateur a activé le mock
          mockUserActivated = true;
          manager.activateInterceptor(INTERCEPTOR_NAMES.HTTP_MOCK);

          // Débloquer les requêtes en attente sans condition sur le nombre de records :
          // une liste de mocks vide est un état valide, et laisser tuelloRecordsReady
          // à false gèlerait définitivement tous les XHR/fetch de la page.
          onTuelloRecordsReady();
        } else {
          mockUserActivated = false;
          manager.deactivateInterceptor(INTERCEPTOR_NAMES.HTTP_MOCK);

          // Drainer les queues plutôt que de les abandonner : les promesses fetch
          // seraient jamais résolues et les XHR jamais envoyés -> blocage de l'app.
          const drainedXhr = pendingMockXhrQueue;
          const drainedFetch = pendingMockFetchQueue;
          pendingMockXhrQueue = [];
          pendingMockFetchQueue = [];

          for (const pending of drainedXhr) {
            const { xhr, originalCallback, body } = pending;
            if (originalCallback) xhr.onreadystatechange = originalCallback;
            xhr.interceptorManager?.runInterceptorsXHR(xhr);
            try {
              originalSend.call(xhr, body);
            } catch (e) {
              logData(`- Mock HTTP - Erreur en envoyant XHR drainé: ${e}`);
            }
          }

          for (const pending of drainedFetch) {
            const { resolve, reject, url: pendingUrl, args: pendingArgs } = pending;
            originalFetch(...pendingArgs)
              .then((response) => manager.runInterceptorsFetch(response, ...pendingArgs))
              .then(resolve)
              .catch((error) => {
                if (isFetchAborted(error, pendingArgs)) {
                  reject(error);
                  return;
                }
                logData(`- Mock HTTP - Erreur fetch drainé pour ${pendingUrl}: ${error}`);
                resolve(buildFallbackResponse(pendingUrl));
              })
              // Compté au départ de l'appel : sans ça, le réseau ne redevenait jamais « calme »
              .then(decInFlightRequests);
          }

          mockIndexExact.clear();
          mockIndexSuffix.clear();
          mockWildcardRecords = [];
          mockSearchCache.clear();
          mockIndexBuilt = false;
        }
        break;

      case MESSAGE_TYPES.RECORD_HTTP_ACTIVATED: {
        // Sans `source` (ex. désactivation globale de Tuello sur l'onglet) : les deux
        // fonctionnalités s'alignent sur la même valeur, pour un arrêt total sans équivoque.
        const decided: RecordConsumer[] = data.source === 'spy' ? ['spy'] : data.source === 'recorder' ? ['recorder'] : ['recorder', 'spy'];
        decided.forEach((consumer) => {
          recordConsumers[consumer] = !!data.value;
          if (data.value) {
            // Requêtes terminées pendant la fenêtre de boot : l'enregistrement était déjà
            // actif quand elles sont parties (restauration au chargement du document).
            flushBootQueue(consumer);
          } else {
            bootQueues[consumer].length = 0;
          }
        });

        if (recordConsumers.recorder === true || recordConsumers.spy === true) {
          manager.activateInterceptorByUser(INTERCEPTOR_NAMES.HTTP_RECORDER);
        } else if (recordConsumers.recorder === false && recordConsumers.spy === false) {
          manager.deactivateInterceptor(INTERCEPTOR_NAMES.HTTP_RECORDER);
        }
        // Sinon l'un des deux n'a pas encore tranché : l'intercepteur reste actif pour lui
        // garder les requêtes en file (auparavant un `false` de l'autre le coupait).
        break;
      }

      case MESSAGE_TYPES.RECORD_HTTP_CALL_FOR_TAGS:
        if (data.value) {
          flushQueue(window.top, messageForHTTPTagsQueue);
          manager.activateInterceptorByUser(INTERCEPTOR_NAMES.HTTP_TAGS);
        } else {
          manager.deactivateInterceptor(INTERCEPTOR_NAMES.HTTP_TAGS);
          messageForHTTPTagsQueue = [];
        }
        break;

      case MESSAGE_TYPES.RECORD_CONSOLE_LOG_ACTIVATED:
        consoleLogActivated = !!data.value;
        if (!consoleLogActivated) {
          // Ne rien perdre : vider le buffer vers le content script avant de couper.
          flushConsoleBuffer();
        }
        break;

      case MESSAGE_TYPES.AUTO_SCREENSHOT_ON_HTTP_ACTIVATED:
        autoScreenshotOnHttpActivated = !!data.value;
        logData(`- Capture auto HTTP - Toggle reçu, valeur : ${autoScreenshotOnHttpActivated}`);
        if (!autoScreenshotOnHttpActivated && pendingSettleWatches.size > 0) {
          // Désactivation en cours de veille(s) : pas de capture, on nettoie juste.
          pendingSettleWatches.forEach((watch) => {
            if (watch.pollTimer) clearTimeout(watch.pollTimer);
            clearTimeout(watch.timeoutTimer);
          });
          pendingSettleWatches.clear();
        }
        break;

      case MESSAGE_TYPES.MOCK_HTTP_PENDING:
        // Rejeu Spy : ses réponses enregistrées arrivent juste après (lecture asynchrone
        // du storage). D'ici là, les requêtes sont retenues au lieu de partir au serveur ;
        // le content script envoie toujours ensuite MOCK_HTTP_ACTIVATED, qui les libère.
        mockUserActivated = true;
        tuelloRecordsReady = false;
        manager.activateInterceptor(INTERCEPTOR_NAMES.HTTP_MOCK);
        break;
      case MESSAGE_TYPES.MOCK_HTTP_TUELLO_RECORDS:
        deepMockLevel = data.deepMockLevel || 0;
        try {
          window.tuelloRecords = typeof data.tuelloRecords === 'string' ? JSON.parse(data.tuelloRecords) : data.tuelloRecords || [];
        } catch (e) {
          logData(`Tuello: tuelloRecords malformé dans MOCK_HTTP_TUELLO_RECORDS : ${e}`);
          window.tuelloRecords = [];
        }

        // Reconstruire l'index même pour une liste vide, sinon les mocks supprimés
        // resteraient servis depuis l'index précédent.
        buildMockIndex(Array.isArray(window.tuelloRecords) ? window.tuelloRecords : []);

        // Débloquer les requêtes en attente : une liste vide est un état valide
        onTuelloRecordsReady();
        break;
    }
  },
  false
);

// ============================================================================
// Initialisation
// ============================================================================

manager.activateInterceptor(INTERCEPTOR_NAMES.HTTP_RECORDER);
manager.activateInterceptor(INTERCEPTOR_NAMES.HTTP_TAGS);
manager.activateInterceptor(INTERCEPTOR_NAMES.HTTP_MOCK); // Activer le mock dès le départ pour capturer les premières requêtes
