/**
 * Mémoire de formulaires : la dernière valorisation d'un formulaire, par URL.
 *
 * Partagé entre l'extension (service worker, content script) et le panneau Angular.
 * Données strictement personnelles : elles ne quittent jamais le poste, ni à l'export ni
 * à l'import (voir PERSONAL_STORAGE_KEYS dans storage-categories.ts).
 */

export const FORM_MEMORY_KEY = 'tuelloFormMemory';

/** Au-delà, le formulaire le moins récemment utilisé est oublié */
export const FORM_MEMORY_MAX_SIZE = 50;

export type FormFieldKind = 'text' | 'select' | 'check' | 'radio' | 'combobox' | 'editable';

/**
 * Ce qui permet de retrouver un champ : uniquement des critères qui survivent au
 * rechargement de la page (jamais les identifiants régénérés par les frameworks).
 */
export interface FormFieldIdentity {
  tag: string;
  type?: string;
  id?: string;
  name?: string;
  /** `formcontrolname` (Angular) ou `data-testid` */
  control?: string;
  label?: string;
  placeholder?: string;
  /** Attribut `value` d'une case ou d'un bouton radio */
  option?: string;
}

export interface FormFieldRecord {
  kind: FormFieldKind;
  identity: FormFieldIdentity;
  /** Rang parmi les champs de même identité (lignes d'un tableau), et leur nombre */
  rank: number;
  total: number;
  /** Texte saisi, ou libellé affiché par une liste déroulante non native */
  value?: string;
  checked?: boolean;
  /** Options choisies d'un `<select>` */
  options?: { value: string; text: string }[];
  /**
   * Champ laissé vide ou case décochée : restitué s'il est là, mais ni attendu, ni compté.
   */
  blank?: boolean;
}

export interface FormFrameRecord {
  /** Clé de la frame, '' pour la page principale */
  key: string;
  fields: FormFieldRecord[];
}

export interface FormMemoryEntry {
  key: string;
  url: string;
  title: string;
  savedAt: number;
  usedAt: number;
  /** Nombre de champs renseignés */
  count: number;
  frames: FormFrameRecord[];
}

export type FormMemory = Record<string, FormMemoryEntry>;

/** Réponse d'une frame à la mémorisation */
export interface FormCaptureResult {
  fields: FormFieldRecord[];
  /** Des mots de passe étaient renseignés : ils ne sont jamais mémorisés */
  passwordSkipped: boolean;
}

/** Réponse d'une frame au remplissage */
export interface FormFillResult {
  filled: number;
  missing: number;
}

/**
 * Identifiant d'une ressource dans un chemin : nombre, UUID, ou longue suite opaque.
 * Un chiffre seul est conservé : c'est le plus souvent l'étape d'un assistant
 * (`/souscription/2`), dont chaque page a son propre formulaire.
 */
function isResourceId(segment: string): boolean {
  return /^\d{2,}$/.test(segment) || /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(segment) || (/^[0-9a-z]{16,}$/i.test(segment) && /\d/.test(segment));
}

function normalizePath(path: string): string {
  const segments = path.split('/').map((segment) => (isResourceId(segment) ? ':id' : segment));
  return segments.join('/').replace(/\/+$/, '');
}

/**
 * Clé de mémoire d'une URL : domaine et chemin, sans paramètres ni identifiants.
 * Le fragment n'est gardé que s'il porte la route (`#/clients/12`).
 */
export function formMemoryKey(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return '';
  }
  const route = /^#!?\//.test(parsed.hash) ? normalizePath(parsed.hash.split('?')[0]) : '';
  return `${parsed.protocol}//${parsed.host}${normalizePath(parsed.pathname)}${route}`;
}

/** Ajoute ou remplace un formulaire, en oubliant les moins récemment utilisés au-delà du plafond */
export function rememberForm(memory: FormMemory, entry: FormMemoryEntry, maxSize = FORM_MEMORY_MAX_SIZE): FormMemory {
  const entries = Object.values({ ...memory, [entry.key]: entry }).sort((a, b) => b.usedAt - a.usedAt);
  return Object.assign({}, ...entries.slice(0, maxSize).map((kept) => ({ [kept.key]: kept })));
}
