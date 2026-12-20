import JSON5 from 'json5';
import { findJsonProblems, JsonProblemCode } from './json-problems';

/**
 * Écritures valides en JavaScript mais refusées par JSON, convertibles sans perte. Les
 * autres erreurs ne sont pas tolérées, même celles que JSON5 accepte : il lirait
 * "C:\dir" comme "C:dir", et NaN deviendrait null.
 */
const JS_SYNTAX: ReadonlySet<JsonProblemCode> = new Set<JsonProblemCode>(['unquotedKey', 'wrongQuotes', 'trailingComma', 'comment', 'invisibleChar', 'badNumber']);

/** Valeur d'un objet JavaScript copié depuis du code, ou undefined si le texte contient une vraie erreur */
export function parseJsObject(text: string): unknown {
  // D'abord l'analyse limitée : un texte qui n'est pas du JavaScript est écarté sans être lu en entier
  if (!isJsSyntax(findJsonProblems(text))) return undefined;
  const problems = findJsonProblems(text, Infinity);
  if (!isJsSyntax(problems)) return undefined;

  // JSON5 refuse les clés numériques ou à tiret : on ajoute les guillemets nous-mêmes
  const parts: string[] = [];
  let end = 0;
  for (const { code, from, to } of problems) {
    if (code === 'unquotedKey') {
      parts.push(text.slice(end, from), JSON.stringify(text.slice(from, to)));
      end = to;
    }
  }
  try {
    return JSON5.parse(parts.join('') + text.slice(end));
  } catch {
    return undefined;
  }
}

function isJsSyntax(problems: { code: JsonProblemCode }[]): boolean {
  return problems.every(({ code }) => JS_SYNTAX.has(code));
}
