import { Action } from '../models/Action';
import { ActionType } from '../models/ActionType';

/** 0 : délais enregistrés ; 1 à 3 : du compactage le plus prudent au plus rapide */
export type CompactionLevel = 0 | 1 | 2 | 3;

export const COMPACTION_LEVELS: CompactionLevel[] = [0, 1, 2, 3];

interface CompactionRule {
  /** Part du délai enregistré qui est conservée */
  factor: number;
  /** Plafond : une longue hésitation ne pèse pas plus qu'une courte */
  maxMs: number;
  /** Plancher des actions qui dépendent d'un chargement (voir needsSettledPage) */
  settledMinMs: number;
}

const RULES: { [level in 1 | 2 | 3]: CompactionRule } = {
  1: { factor: 0.5, maxMs: 3000, settledMinMs: 2000 },
  2: { factor: 0.25, maxMs: 1500, settledMinMs: 1500 },
  3: { factor: 0.1, maxMs: 500, settledMinMs: 1000 }
};

/** Plancher commun : laisse à la page le temps de brancher ses gestionnaires */
const MIN_DELAY_MS = 250;

/** Actions après lesquelles un chargement de page peut suivre */
const MAY_NAVIGATE_TYPES = ['enterKey', 'recordByImg', 'reload'];

/** Délai d'origine de l'action, qu'elle soit compactée ou non */
export function recordedDelayOf(action: Action): number {
  return action.recordedDelay ?? action.delay ?? 0;
}

/**
 * L'action a-t-elle besoin d'une page stabilisée ? Une capture se compare à l'image
 * enregistrée, une navigation abandonne les traitements en cours : ni l'une ni l'autre
 * n'attend de cible. De même, après un chargement de page, une action partie trop tôt
 * serait jouée dans l'ancienne page.
 */
function needsSettledPage(actions: Action[], index: number): boolean {
  const action = actions[index];
  if (action.actionType === ActionType.SCREENSHOT || action.actionType === ActionType.NAVIGATE) {
    return true;
  }
  // Commentaires, captures et repères n'agissent pas sur la page : on remonte plus haut
  let previousIndex = index - 1;
  while (previousIndex >= 0 && !actions[previousIndex].userAction) {
    previousIndex--;
  }
  const previous = actions[previousIndex];
  if (!previous) {
    return false;
  }
  if (previous.actionType === ActionType.NAVIGATE) {
    return true;
  }
  const previousDocument = previous.userAction.documentId;
  const document = action.userAction?.documentId;
  if (previousDocument && document) {
    return previousDocument !== document;
  }
  // Enregistrement ancien, sans identifiant de document
  if (MAY_NAVIGATE_TYPES.includes(previous.userAction.type)) {
    return true;
  }
  const previousHref = previous.userAction.hrefLocation;
  const href = action.userAction?.hrefLocation;
  return !!previousHref && !!href && previousHref !== href;
}

/** Délai de l'action au niveau demandé, toujours calculé depuis le délai enregistré et jamais plus long que lui */
function compactedDelay(actions: Action[], index: number, level: CompactionLevel): number {
  const recorded = recordedDelayOf(actions[index]);
  if (level === 0) {
    return recorded;
  }
  const rule = RULES[level];
  const floor = needsSettledPage(actions, index) ? rule.settledMinMs : MIN_DELAY_MS;
  return Math.min(recorded, Math.max(Math.round(Math.min(recorded * rule.factor, rule.maxMs)), floor));
}

/** Applique un niveau à toutes les actions. Réversible : le niveau 0 rend les délais enregistrés. */
export function compactDelays(actions: Action[], level: CompactionLevel): Action[] {
  return actions.map((action, index) => {
    const { recordedDelay, ...rest } = action;
    const recorded = recordedDelayOf(action);
    const delay = compactedDelay(actions, index, level);
    return delay < recorded ? { ...rest, delay, recordedDelay: recorded } : { ...rest, delay: recorded };
  });
}

/** Niveau correspondant aux délais actuels, ou null s'ils ont été retouchés depuis (ajout, suppression d'actions...) */
export function currentLevel(actions: Action[]): CompactionLevel | null {
  return COMPACTION_LEVELS.find((level) => actions.every((action, index) => (action.delay ?? 0) === compactedDelay(actions, index, level))) ?? null;
}

/** Somme des délais (ms) au niveau demandé */
export function totalDelay(actions: Action[], level: CompactionLevel): number {
  return actions.reduce((total, _, index) => total + compactedDelay(actions, index, level), 0);
}
