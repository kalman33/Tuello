import { mockDuplicateKey } from 'chrome/src/utils/bodyMatch';
import JSON5 from 'json5';

/** L'export en librairie écrit l'origine sous forme d'expression : window.location.origin + "/api" */
function replaceOriginExpressions(text: string): string {
  return text.replace(/window\.location\.origin \+ (["'])/g, '$1###window.location.origin### ');
}

/**
 * Lit les mocks d'un fichier importé (JSON, ou objet JavaScript d'une librairie exportée).
 * Le texte n'est retouché que s'il n'est pas lisible tel quel : ajouter d'office des guillemets
 * aux clés numériques abîmait aussi les valeurs, « Paris, 12:30 » rendant le fichier illisible.
 *
 * @throws si le contenu n'est pas une liste de mocks
 */
export function parseMocks(text: string): any[] {
  const withOrigin = replaceOriginExpressions(text);
  const attempts = [() => JSON.parse(text), () => JSON5.parse(withOrigin), () => JSON5.parse(withOrigin.replace(/(\{|,)\s*(\d+)\s*:/g, '$1 "$2":'))];
  let failure: unknown;
  for (const attempt of attempts) {
    let data: unknown;
    try {
      data = attempt();
    } catch (error) {
      failure = error;
      continue;
    }
    if (!Array.isArray(data)) {
      throw new Error('Liste de mocks attendue');
    }
    return data.filter((record) => !!record && typeof record === 'object');
  }
  throw failure;
}

/**
 * Ajoute des mocks importés à la liste existante : un mock importé remplace celui de même
 * clé, sans changer sa place. Entre doublons d'une même liste, le premier est gardé : c'est
 * celui que httpmanager sert.
 */
export function mergeMocks(existing: any[], imported: any[]): any[] {
  const firstByKey = (records: any[]) => {
    const map = new Map<string, any>();
    for (const record of records) {
      if (record?.key && !map.has(mockDuplicateKey(record))) {
        map.set(mockDuplicateKey(record), record);
      }
    }
    return map;
  };
  return Array.from(new Map([...firstByKey(existing), ...firstByKey(imported)]).values());
}

/**
 * Copie des mocks où la valeur placée à `path` est vidée, en gardant son type tableau ou objet.
 */
export function clearValueAt(records: any[], path: (string | number)[]): any[] {
  const copy = structuredClone(records);
  const parent = path.slice(0, -1).reduce((node: any, key) => node?.[key], copy);
  const last = path[path.length - 1];
  if (parent && typeof parent === 'object' && last in parent) {
    parent[last] = Array.isArray(parent[last]) ? [] : {};
  }
  return copy;
}
