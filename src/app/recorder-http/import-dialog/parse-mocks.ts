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
