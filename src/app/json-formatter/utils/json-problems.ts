/**
 * Localisation des erreurs de syntaxe d'un JSON.
 *
 * JSON.parse s'arrête à la première erreur, ne donne pas toujours sa position (« Unexpected
 * token 'T' » pour un True) et désigne l'endroit où il bute, pas la cause : une accolade
 * oubliée au milieu du document est signalée à la fin. Cet analyseur lit le texte en une
 * seule passe, sans construire d'objets, et reprend après chaque erreur pour les donner
 * toutes, chacune à l'endroit où la corriger.
 */

export type JsonProblemCode =
  | 'missingComma'
  | 'trailingComma'
  | 'extraComma'
  | 'missingColon'
  | 'missingValue'
  | 'expectedKey'
  | 'unquotedKey'
  | 'keyInArray'
  | 'wrongQuotes'
  | 'missingQuote'
  | 'unescapedQuote'
  | 'controlChar'
  | 'badEscape'
  | 'badNumber'
  | 'badLiteral'
  | 'badLiteralSuggestion'
  | 'comment'
  | 'invisibleChar'
  | 'notClosed'
  | 'missingOpening'
  | 'wrongClosing'
  | 'extraClosing'
  | 'unexpectedEnd'
  | 'extraBefore'
  | 'extraContent'
  | 'unexpected';

export interface JsonProblem {
  code: JsonProblemCode;
  /** Zone en cause ; from === to quand il manque un caractère à cet endroit */
  from: number;
  to: number;
  /** Ligne et colonne de `from`, à partir de 1 */
  line: number;
  column: number;
  /** Paramètres du message traduit */
  params: Record<string, string | number>;
  /** Caractère(s) à insérer en `from` pour corriger */
  insert?: string;
}

interface RawProblem {
  code: JsonProblemCode;
  from: number;
  to: number;
  params: Record<string, string | number>;
  insert?: string;
  /** Position du délimiteur ouvrant en cause : sa ligne est ajoutée aux paramètres */
  opener?: number;
}

/** Au-delà, le document n'est probablement pas du JSON : inutile de poursuivre */
export const MAX_JSON_PROBLEMS = 100;

/** Distance de recherche de la suite d'une chaîne autour d'un guillemet douteux */
const MAX_LOOKAHEAD = 2000;
/** Nombre de délimiteurs oubliés d'affilée que l'on cherche à expliquer */
const MAX_UNCLOSED = 5;
const MAX_TEXT_LENGTH = 30;

const enum Expect {
  /** Début du document */
  Root,
  /** Après « , » dans un tableau */
  Value,
  /** Après « [ » */
  ValueOrEnd,
  /** Après « : » */
  PropertyValue,
  /** Après « , » dans un objet */
  Key,
  /** Après « { » */
  KeyOrEnd,
  /** Après une clé */
  Colon,
  /** Après une valeur */
  CommaOrEnd,
  /** Valeur racine terminée */
  End
}

const enum Char {
  Tab = 9,
  LineFeed = 10,
  CarriageReturn = 13,
  Space = 32,
  Quote = 34,
  Apostrophe = 39,
  Star = 42,
  Plus = 43,
  Comma = 44,
  Minus = 45,
  Dot = 46,
  Slash = 47,
  Zero = 48,
  Nine = 57,
  Colon = 58,
  OpenBracket = 91,
  Backslash = 92,
  CloseBracket = 93,
  Backtick = 96,
  LowerE = 101,
  LowerU = 117,
  OpenBrace = 123,
  CloseBrace = 125
}

/** Écritures d'autres langages (JavaScript, Python, Ruby) et leur équivalent JSON */
const LITERAL_SUGGESTIONS: Record<string, string> = {
  True: 'true',
  TRUE: 'true',
  False: 'false',
  FALSE: 'false',
  None: 'null',
  NULL: 'null',
  Null: 'null',
  nil: 'null',
  undefined: 'null',
  NaN: 'null',
  Infinity: 'null',
  '-Infinity': 'null'
};

/** Guillemets refusés par JSON, et ceux qui peuvent les fermer */
const FOREIGN_QUOTES: Record<string, string> = {
  "'": "'",
  '`': '`',
  '‘': '’‘',
  '’': '’',
  '“': '”“"',
  '”': '”"',
  '„': '“”"',
  '«': '»'
};

const CONTROL_CHAR_NAMES: Record<number, string> = { [Char.Tab]: '\\t', [Char.LineFeed]: '\\n', [Char.CarriageReturn]: '\\r', 8: '\\b', 12: '\\f' };

const KEY_LIKE = /\s*[\w$-]+\s*:/y;
const HEXADECIMAL_4 = /^[0-9a-fA-F]{4}$/;

function isWhitespace(code: number): boolean {
  return code === Char.Space || code === Char.LineFeed || code === Char.CarriageReturn || code === Char.Tab;
}

function isDigit(code: number): boolean {
  return code >= Char.Zero && code <= Char.Nine;
}

/** Caractères sans tracé, pris à tort pour des espaces : espace insécable, BOM, espace sans chasse… */
function isInvisible(code: number): boolean {
  return (
    code < Char.Space ||
    (code >= 0x7f && code <= 0xa0) ||
    code === 0xad ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200f) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x2060 ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

/** Caractères d'un mot ou d'un nombre écrit sans guillemets */
function isWordChar(code: number): boolean {
  return (
    (code >= 97 && code <= 122) ||
    (code >= 65 && code <= 90) ||
    isDigit(code) ||
    code === 95 || // _
    code === 36 || // $
    code === Char.Dot ||
    code === Char.Minus ||
    code === Char.Plus ||
    (code > 0x7f && !isInvisible(code) && FOREIGN_QUOTES[String.fromCharCode(code)] === undefined && code !== 0xbb)
  );
}

/** Caractères qui terminent une valeur */
function isDelimiter(code: number): boolean {
  return code === Char.Comma || code === Char.Colon || code === Char.CloseBrace || code === Char.CloseBracket;
}

function shorten(text: string): string {
  return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}…` : text;
}

/**
 * Liste les erreurs de syntaxe d'un texte JSON, dans l'ordre du document.
 * Vide si le texte est un JSON valide, ou s'il est vide.
 */
export function findJsonProblems(text: string, maxProblems = MAX_JSON_PROBLEMS): JsonProblem[] {
  const length = text.length;
  const problems: RawProblem[] = [];
  /** « { » et « [ » encore ouverts : position, caractère et indentation de leur ligne (-1 si l'ouvrant est absent du texte) */
  const openers: number[] = [];
  const openerCodes: number[] = [];
  const openerIndents: number[] = [];
  /** Début de la dernière valeur lue dans chaque objet ouvert */
  const valueStarts: number[] = [];
  let expect: Expect = Expect.Root;
  let position = 0;
  let stopped = false;
  /** Fin du dernier élément lu : c'est là qu'il manque une virgule, pas devant l'élément suivant */
  let previousEnd = 0;
  /** Début du dernier élément si c'est une chaîne, -1 sinon */
  let previousString = -1;
  let lastComma = -1;
  let lineStart = 0;
  /** Indentation de la ligne courante, calculée à la demande */
  let lineIndent = -1;
  /** Tableau écrit avec des clés : signalé une fois, pas à chaque clé */
  let arrayWithKeys: { opener: number; firstKey: number; problem: RawProblem } | null = null;
  /** Premier délimiteur fermant dont l'indentation ne correspond pas à celle de son ouvrant */
  let misaligned: { opener: number; openerCode: number; closer: number; depth: number; openIndent: number; closeIndent: number } | null = null;
  let misalignedCount = 0;

  const report = (code: JsonProblemCode, from: number, to: number, params: RawProblem['params'] = {}, insert?: string, opener?: number): void => {
    problems.push({ code, from, to, params, insert, opener });
  };
  const inObject = (): boolean => openers.length > 0 && openerCodes[openers.length - 1] === Char.OpenBrace;
  const valueEnded = (): Expect => (openers.length === 0 ? Expect.End : Expect.CommaOrEnd);

  const currentIndent = (): number => {
    if (lineIndent === -1) {
      let next = lineStart;
      while (next < length && (text.charCodeAt(next) === Char.Space || text.charCodeAt(next) === Char.Tab)) next++;
      lineIndent = next - lineStart;
    }
    return lineIndent;
  };
  const pushOpener = (at: number, code: number, indent: number): void => {
    openers.push(at);
    openerCodes.push(code);
    openerIndents.push(indent);
    valueStarts.push(-1);
  };
  const popOpener = (): { at: number; code: number } => {
    openerIndents.pop();
    valueStarts.pop();
    return { at: openers.pop(), code: openerCodes.pop() };
  };

  const skipWhitespace = (from: number): number => {
    while (from < length && isWhitespace(text.charCodeAt(from))) from++;
    return from;
  };
  const trimEnd = (from: number, min: number): number => {
    while (from > min && isWhitespace(text.charCodeAt(from - 1))) from--;
    return from;
  };
  const isFollowedByColon = (from: number): boolean => text.charCodeAt(skipWhitespace(from)) === Char.Colon;

  /** Vrai si le guillemet en `quote` est suivi de ce qu'on attend après une chaîne : délimiteur ou fin de ligne */
  const endsString = (quote: number): boolean => {
    let next = quote + 1;
    while (next < length) {
      const code = text.charCodeAt(next);
      if (code === Char.LineFeed || code === Char.CarriageReturn || isDelimiter(code)) return true;
      if (code !== Char.Space && code !== Char.Tab) return false;
      next++;
    }
    return true;
  };

  /**
   * Le guillemet en `quote` ferme la chaîne mais la suite n'est pas du JSON : fait-il partie
   * du texte ("dit "oui" ok") ? Oui si un autre guillemet, sur la même ligne, ferme bien la chaîne.
   */
  const isInnerQuote = (quote: number): boolean => {
    KEY_LIKE.lastIndex = quote + 1;
    if (KEY_LIKE.test(text)) return false;
    const limit = Math.min(length, quote + MAX_LOOKAHEAD);
    for (let next = quote + 1; next < limit; next++) {
      const code = text.charCodeAt(next);
      if (code === Char.LineFeed) return false;
      if (code === Char.Backslash) {
        next++;
      } else if (code === Char.Quote) {
        // Précédé d'un délimiteur, il ouvre l'élément suivant
        const before = text.charCodeAt(trimEnd(next, quote + 1) - 1);
        if (before === Char.Comma || before === Char.Colon || before === Char.OpenBrace || before === Char.OpenBracket) return false;
        if (endsString(next)) return true;
      }
    }
    return false;
  };

  /**
   * Guillemet fermant oublié : la chaîne ouverte en `start` a avalé la suite jusqu'au
   * guillemet suivant, en `quote`. Rend la position où elle aurait dû se fermer, ou -1.
   */
  const findMissingQuoteBefore = (start: number, quote: number, isKey: boolean): number => {
    if (isKey) {
      const colon = text.indexOf(':', start + 1);
      return colon !== -1 && colon < quote ? trimEnd(colon, start + 1) : -1;
    }
    // Le guillemet rencontré ouvre-t-il l'élément suivant ? Clé dans un objet, valeur dans un tableau
    const limit = Math.min(length, quote + MAX_LOOKAHEAD);
    let next = quote + 1;
    while (next < limit && text.charCodeAt(next) !== Char.Quote && text.charCodeAt(next) !== Char.LineFeed) next++;
    if (text.charCodeAt(next) !== Char.Quote) return -1;
    const afterNext = text.charCodeAt(skipWhitespace(next + 1));
    if (afterNext !== Char.Colon && (inObject() || (afterNext !== Char.Comma && afterNext !== Char.CloseBracket))) return -1;

    // Remonte les délimiteurs avalés : « foo},{ »
    let end = quote;
    while (end > start + 1 && (isWhitespace(text.charCodeAt(end - 1)) || text.charCodeAt(end - 1) === Char.OpenBrace || text.charCodeAt(end - 1) === Char.OpenBracket)) end--;
    if (text.charCodeAt(end - 1) !== Char.Comma || end - 1 <= start) return -1;
    end--;
    while (end > start + 1 && (isWhitespace(text.charCodeAt(end - 1)) || text.charCodeAt(end - 1) === Char.CloseBrace || text.charCodeAt(end - 1) === Char.CloseBracket)) end--;
    return end;
  };

  /** Chaîne jamais fermée avant `lineEnd` (fin de ligne ou de document) : position où la fermer */
  const findUnterminatedEnd = (start: number, lineEnd: number, isKey: boolean): number => {
    if (isKey) {
      const colon = text.indexOf(':', start + 1);
      if (colon !== -1 && colon < lineEnd) return trimEnd(colon, start + 1);
    }
    let end = trimEnd(lineEnd, start + 1);
    if (lineEnd === length) {
      while (end > start + 1 && (isWhitespace(text.charCodeAt(end - 1)) || text.charCodeAt(end - 1) === Char.CloseBrace || text.charCodeAt(end - 1) === Char.CloseBracket)) end--;
    }
    if (end > start + 1 && text.charCodeAt(end - 1) === Char.Comma) end = trimEnd(end - 1, start + 1);
    return end;
  };

  /** Lit la chaîne ouverte en `start` et rend la position qui suit sa fin */
  const readString = (start: number, isKey: boolean): number => {
    let next = start + 1;
    let controlCharReported = false;
    while (next < length) {
      const code = text.charCodeAt(next);
      if (code === Char.Quote) {
        const following = next + 1 < length ? text.charCodeAt(next + 1) : Char.Comma;
        if (isDelimiter(following) || following === Char.LineFeed || following === Char.CarriageReturn || endsString(next)) return next + 1;
        const afterSpaces = text.charCodeAt(skipWhitespace(next + 1));
        if (afterSpaces === Char.Quote || afterSpaces === Char.Slash || afterSpaces === Char.OpenBrace || afterSpaces === Char.OpenBracket) return next + 1;
        const missing = findMissingQuoteBefore(start, next, isKey);
        if (missing !== -1) {
          report('missingQuote', missing, missing, {}, '"');
          return missing;
        }
        if (!isInnerQuote(next)) return next + 1;
        report('unescapedQuote', next, next + 1);
        next++;
      } else if (code === Char.Backslash) {
        const escaped = text.charAt(next + 1);
        if (escaped === 'u') {
          if (!HEXADECIMAL_4.test(text.slice(next + 2, next + 6))) {
            report('badEscape', next, Math.min(length, next + 2), { text: '\\u' });
            next += 2;
          } else {
            next += 6;
          }
        } else {
          if (escaped === '' || !'"\\/bfnrt'.includes(escaped)) {
            report('badEscape', next, Math.min(length, next + 2), { text: `\\${visible(escaped)}` });
          }
          next += 2;
        }
      } else if (code < Char.Space) {
        if (code === Char.LineFeed || code === Char.CarriageReturn) {
          // Guillemet fermant oublié, ou texte écrit sur plusieurs lignes ?
          const following = skipWhitespace(next);
          const followingCode = following < length ? text.charCodeAt(following) : Char.CloseBrace;
          if (followingCode === Char.Comma || followingCode === Char.CloseBrace || followingCode === Char.CloseBracket || (followingCode === Char.Quote && !endsString(following))) {
            const end = findUnterminatedEnd(start, next, isKey);
            report('missingQuote', end, end, {}, '"');
            return end;
          }
        }
        if (!controlCharReported) {
          report('controlChar', next, next + 1, { text: CONTROL_CHAR_NAMES[code] ?? unicodeName(code) });
          controlCharReported = true;
        }
        next++;
      } else {
        next++;
      }
    }
    const end = findUnterminatedEnd(start, length, isKey);
    report('missingQuote', end, end, {}, '"');
    return end;
  };

  /** Chaîne entre guillemets simples ou typographiques */
  const readForeignString = (start: number, closers: string): number => {
    let next = start + 1;
    while (next < length) {
      const code = text.charCodeAt(next);
      if (code === Char.LineFeed) break;
      if (code === Char.Backslash) {
        next += 2;
        continue;
      }
      if (closers.includes(text[next]) && endsString(next)) {
        report('wrongQuotes', start, next + 1, { text: text[start] });
        return next + 1;
      }
      next++;
    }
    report('wrongQuotes', start, start + 1, { text: text[start] });
    return Math.max(start + 1, findUnterminatedEnd(start, Math.min(next, length), false));
  };

  /** Fin du nombre JSON qui commence en `start`, ou -1 s'il est mal formé */
  const readNumber = (start: number): number => {
    let next = start;
    if (text.charCodeAt(next) === Char.Minus) next++;
    if (text.charCodeAt(next) === Char.Zero) {
      next++;
    } else {
      const digits = next;
      while (next < length && isDigit(text.charCodeAt(next))) next++;
      if (next === digits) return -1;
    }
    if (next < length && text.charCodeAt(next) === Char.Dot) {
      const decimals = ++next;
      while (next < length && isDigit(text.charCodeAt(next))) next++;
      if (next === decimals) return -1;
    }
    if (next < length && (text.charCodeAt(next) | 32) === Char.LowerE) {
      next++;
      if (text.charCodeAt(next) === Char.Plus || text.charCodeAt(next) === Char.Minus) next++;
      const exponent = next;
      while (next < length && isDigit(text.charCodeAt(next))) next++;
      if (next === exponent) return -1;
    }
    return next < length && isWordChar(text.charCodeAt(next)) ? -1 : next;
  };

  const readWord = (start: number): number => {
    let next = start;
    while (next < length && isWordChar(text.charCodeAt(next))) next++;
    return next;
  };

  /**
   * Prépare la lecture d'un élément : signale la virgule ou les deux-points manquants avant
   * lui. Faux si le document est déjà terminé.
   */
  const beforeElement = (): boolean => {
    if (expect === Expect.End) {
      reportAfterEnd();
      return false;
    }
    if (expect === Expect.CommaOrEnd) {
      report('missingComma', previousEnd, previousEnd, {}, ',');
      // La suite se lit comme si elle était là : « [1 "b": 2 » est un tableau non fermé, comme « [1, "b": 2 »
      lastComma = previousEnd;
      expect = inObject() ? Expect.Key : Expect.Value;
    } else if (expect === Expect.Colon) {
      report('missingColon', previousEnd, previousEnd, {}, ':');
      expect = Expect.PropertyValue;
    }
    return true;
  };
  const expectsKey = (): boolean => expect === Expect.Key || expect === Expect.KeyOrEnd;
  /** Un élément commençant en `start` vient d'être lu ; `isString` s'il peut être une clé */
  const elementRead = (start: number, isKey: boolean, isString: boolean): void => {
    if (expect === Expect.PropertyValue) valueStarts[openers.length - 1] = start;
    previousString = isString ? start : -1;
    expect = isKey ? Expect.Colon : valueEnded();
  };

  /** L'indentation désigne-t-elle un délimiteur fermant en trop ? */
  const hasExtraCloser = (): boolean => misaligned !== null && misaligned.closeIndent > misaligned.openIndent && misalignedCount <= misaligned.depth;
  /** L'indentation désigne-t-elle un délimiteur ouvrant jamais fermé ? */
  const hasUnclosedOpener = (): boolean => misaligned !== null && misaligned.closeIndent < misaligned.openIndent && misalignedCount <= misaligned.depth;
  const reportExtraCloser = (): void => {
    report('extraClosing', misaligned.closer, misaligned.closer + 1, { text: text[misaligned.closer] });
    misaligned = null;
    misalignedCount = 0;
  };
  /** Délimiteur ouvrant jamais fermé : en `end`, sauf si l'indentation désigne un autre endroit */
  const reportNotClosed = (opener: { at: number; code: number }, end: number): void => {
    if (hasUnclosedOpener()) {
      end = findEndByIndent(misaligned.opener, misaligned.closer, misaligned.openIndent);
      opener = { at: misaligned.opener, code: misaligned.openerCode };
      misaligned = null;
      misalignedCount = 0;
    }
    report('notClosed', end, end, { text: String.fromCharCode(opener.code) }, closerOf(opener.code), opener.at);
  };

  /** Du contenu suit la valeur racine : délimiteur fermant en trop, ou plusieurs documents */
  const reportAfterEnd = (): void => {
    stopped = true;
    if (hasExtraCloser()) {
      reportExtraCloser();
      return;
    }
    const code = text.charCodeAt(position);
    if (code === Char.CloseBrace || code === Char.CloseBracket) {
      report('extraClosing', position, position + 1, { text: text[position] });
      return;
    }
    const lineEnd = text.indexOf('\n', position);
    report('extraContent', position, trimEnd(lineEnd === -1 ? length : lineEnd, position + 1));
  };

  /** Texte sans guillemets : clé, mot inconnu, nombre mal formé ou guillemet ouvrant oublié */
  const readUnquoted = (start: number, end: number): number => {
    const word = text.slice(start, end);
    const isNumberLike = isDigit(text.charCodeAt(start)) || ((text[start] === '-' || text[start] === '+' || text[start] === '.') && isDigit(text.charCodeAt(start + 1)));

    if (expect === Expect.Root && !isNumberLike && LITERAL_SUGGESTIONS[word] === undefined) {
      // « const data = {…} », ligne de log… : le JSON commence au premier délimiteur ouvrant
      let json = start;
      while (json < length && text.charCodeAt(json) !== Char.OpenBrace && text.charCodeAt(json) !== Char.OpenBracket) json++;
      if (json < length) {
        report('extraBefore', start, trimEnd(json, start + 1));
        return json;
      }
    }
    if (expect === Expect.End) {
      reportAfterEnd();
      return length;
    }

    const followedByColon = isFollowedByColon(end);
    const missesOpeningQuote = text.charCodeAt(end) === Char.Quote && endsString(end);
    const isValid = readNumber(start) === end || readLiteral(text, start) === end;
    if (expect === Expect.CommaOrEnd && !followedByColon && !missesOpeningQuote && (inObject() || !isValid)) {
      report('unexpected', start, end, { text: shorten(word) });
      return end;
    }
    beforeElement();
    const isKey = expectsKey();
    if (missesOpeningQuote) {
      report('missingQuote', start, start, {}, '"');
      elementRead(start, isKey, true);
      return end + 1;
    }
    if (isKey) {
      if (followedByColon) {
        report('unquotedKey', start, end, { text: shorten(word) });
        expect = Expect.Colon;
      } else {
        report('expectedKey', start, end, { text: shorten(word) });
        expect = Expect.CommaOrEnd;
      }
      return end;
    }
    elementRead(start, false, false);
    if (isValid) return end;
    if (isNumberLike) {
      report('badNumber', start, end, { text: shorten(word) });
      return end;
    }
    const suggestion = LITERAL_SUGGESTIONS[word];
    if (suggestion !== undefined) {
      report('badLiteralSuggestion', start, end, { text: word, suggestion });
      return end;
    }
    // Texte de plusieurs mots : une seule erreur pour l'ensemble
    let wordsEnd = end;
    while (wordsEnd < length) {
      const code = text.charCodeAt(wordsEnd);
      if (isDelimiter(code) || code === Char.LineFeed || code === Char.Quote || code === Char.OpenBrace || code === Char.OpenBracket || code === Char.Slash) break;
      wordsEnd++;
    }
    wordsEnd = trimEnd(wordsEnd, end);
    report('badLiteral', start, wordsEnd, { text: shorten(text.slice(start, wordsEnd)) });
    return wordsEnd;
  };

  /** Compare l'indentation du délimiteur fermant en `position` à celle de son ouvrant */
  const checkAlignment = (): void => {
    const openIndent = openerIndents[openers.length - 1];
    const closeIndent = currentIndent();
    if (openIndent === closeIndent || openIndent === -1) return;
    // Seulement en début de ligne ou après un autre fermant : « 3, 4] » en fin de ligne ne dit rien
    const before = trimEnd(position, lineStart);
    if (before > lineStart && text.charCodeAt(before - 1) !== Char.CloseBrace && text.charCodeAt(before - 1) !== Char.CloseBracket) return;
    misalignedCount++;
    misaligned ??= { opener: openers[openers.length - 1], openerCode: openerCodes[openers.length - 1], closer: position, depth: openers.length, openIndent, closeIndent };
  };

  /** La suite du document est-elle cohérente si le parent fermé en dernier est openers[parentIndex] ? */
  const fitsAfterClosing = (from: number, parentIndex: number): boolean => {
    const next = skipWhitespace(from);
    if (next >= length) return true;
    if (parentIndex < 0) return false;
    const parentIsObject = openerCodes[parentIndex] === Char.OpenBrace;
    const code = text.charCodeAt(next);
    if (code === Char.CloseBrace) return parentIsObject;
    if (code === Char.CloseBracket) return !parentIsObject;
    if (code !== Char.Comma) return true;
    const element = skipWhitespace(next + 1);
    if (text.charCodeAt(element) !== Char.Quote) return !parentIsObject;
    let end = element + 1;
    while (end < length && text.charCodeAt(end) !== Char.Quote) end += text.charCodeAt(end) === Char.Backslash ? 2 : 1;
    return isFollowedByColon(end + 1) === parentIsObject;
  };

  /** Traite « } » ou « ] » en `position` */
  const close = (code: number): void => {
    if (openers.length === 0) {
      if (expect === Expect.End) {
        reportAfterEnd();
      } else {
        report('unexpected', position, position + 1, { text: text[position] });
        position++;
      }
      return;
    }

    if (expect === Expect.Key || expect === Expect.Value) {
      report('trailingComma', lastComma, lastComma + 1);
    } else if (expect === Expect.PropertyValue) {
      report('missingValue', previousEnd, previousEnd);
    } else if (expect === Expect.Colon) {
      report('missingColon', previousEnd, previousEnd, {}, ':');
    }

    const openerCode = code === Char.CloseBrace ? Char.OpenBrace : Char.OpenBracket;
    if (openerCodes[openers.length - 1] === openerCode) {
      checkAlignment();
      popOpener();
    } else if (!closeMismatched(openerCode)) {
      position++;
      return;
    }
    previousEnd = ++position;
    previousString = -1;
    expect = valueEnded();
  };

  /**
   * Le délimiteur fermant en `position` ne correspond pas au dernier ouvert : délimiteur
   * oublié avant lui, ouvrant oublié, erreur de frappe ou fermant en trop ? La suite du
   * document et l'indentation tranchent. Faux si le délimiteur est à ignorer.
   */
  const closeMismatched = (openerCode: number): boolean => {
    const top = openers.length - 1;
    const isAlignedWith = (index: number): boolean => openerIndents[index] === -1 || openerIndents[index] === currentIndent();

    if (arrayWithKeys?.opener === openers[top] && openerCode === Char.OpenBrace) {
      // « ["id": 1}, … » : il manquait « { » avant la première clé
      const { problem, firstKey } = arrayWithKeys;
      Object.assign(problem, { code: 'missingOpening', from: firstKey, to: firstKey, params: { text: '{' }, insert: '{', opener: undefined } satisfies RawProblem);
      arrayWithKeys = null;
      expect = Expect.CommaOrEnd;
      return false;
    }

    let match = top - 1;
    const lowest = Math.max(0, top - MAX_UNCLOSED);
    while (match >= lowest && !(openerCodes[match] === openerCode && isAlignedWith(match) && fitsAfterClosing(position + 1, match - 1))) match--;
    if (match >= lowest) {
      while (openers.length - 1 > match) reportNotClosed(popOpener(), previousEnd);
      popOpener();
      return true;
    }

    const valueStart = valueStarts[top];
    if (openerCode === Char.OpenBracket && valueStart !== -1) {
      // « "tags": "a", "b"] » : les valeurs suivantes ont été prises pour des clés
      const isCascade = ({ code, from }: RawProblem): boolean => from >= valueStart && (code === 'expectedKey' || code === 'missingColon' || code === 'unexpected');
      const valueOnNextLine = text.slice(trimEnd(valueStart, 0), valueStart).includes('\n');
      if (valueOnNextLine || problems.some(isCascade)) {
        const kept = problems.filter((problem) => !isCascade(problem));
        problems.splice(0, problems.length, ...kept);
        report('missingOpening', valueStart, valueStart, { text: '[' }, '[');
        previousEnd = position + 1;
        expect = Expect.CommaOrEnd;
        return false;
      }
    }

    const found = text[position];
    if (fitsAfterClosing(position + 1, top) && !(isAlignedWith(top) && fitsAfterClosing(position + 1, top - 1))) {
      report('extraClosing', position, position + 1, { text: found });
      expect = Expect.CommaOrEnd;
      return false;
    }
    const opener = popOpener();
    report('wrongClosing', position, position + 1, { text: found, expected: closerOf(opener.code), open: String.fromCharCode(opener.code) }, undefined, opener.at);
    return true;
  };

  /** Une clé, en `previousString`, est placée directement dans un tableau */
  const keyInArray = (): void => {
    const top = openers.length - 1;
    const opener = openers[top];
    if (arrayWithKeys?.opener === opener) return;
    if (lastComma < opener) {
      // « [ » mis pour « { », ou « { » oublié : le délimiteur fermant le dira
      report('keyInArray', position, position + 1, {}, undefined, opener);
      arrayWithKeys = { opener, firstKey: previousString, problem: problems[problems.length - 1] };
      return;
    }
    if (hasExtraCloser() && misaligned.depth === openers.length + 1) {
      // L'objet précédent a été fermé trop tôt : la clé lui appartient
      pushOpener(misaligned.opener, Char.OpenBrace, misaligned.openIndent);
      reportExtraCloser();
      return;
    }
    const startsLine = lineStart + currentIndent() === previousString;
    const isDeeper = startsLine && openerIndents[top] !== -1 && currentIndent() > openerIndents[top];
    if (top > 0 && openerCodes[top - 1] === Char.OpenBrace && !isDeeper) {
      reportNotClosed(popOpener(), trimEnd(lastComma, opener + 1));
      return;
    }
    report('missingOpening', previousString, previousString, { text: '{' }, '{');
    pushOpener(previousString, Char.OpenBrace, -1);
  };

  /** Traite « : » en `position` */
  const colon = (): void => {
    if (expect === Expect.Colon) {
      expect = Expect.PropertyValue;
    } else if (expect === Expect.End && previousString === -1) {
      reportAfterEnd();
      return;
    } else if (expect === Expect.End) {
      // Fragment copié sans son « { » : « "a": 1, "b": 2 »
      report('missingOpening', previousString, previousString, { text: '{' }, '{');
      pushOpener(previousString, Char.OpenBrace, -1);
      expect = Expect.PropertyValue;
    } else if (expect === Expect.CommaOrEnd && !inObject() && previousString !== -1) {
      keyInArray();
      expect = Expect.PropertyValue;
    } else if (expect === Expect.CommaOrEnd && previousString !== -1 && previousString === valueStarts[openers.length - 1]) {
      // « "stock": "paris": 3 »
      report('missingOpening', previousString, previousString, { text: '{' }, '{');
      pushOpener(previousString, Char.OpenBrace, -1);
      expect = Expect.PropertyValue;
    } else if (expectsKey()) {
      report('expectedKey', position, position + 1, { text: ':' });
      expect = Expect.PropertyValue;
    } else {
      report('unexpected', position, position + 1, { text: ':' });
      if (expect === Expect.CommaOrEnd) expect = Expect.PropertyValue;
    }
    previousEnd = ++position;
  };

  /** Traite « , » en `position` */
  const comma = (): void => {
    if (expect === Expect.CommaOrEnd) {
      expect = inObject() ? Expect.Key : Expect.Value;
    } else if (expect === Expect.End) {
      reportAfterEnd();
      return;
    } else if (expect === Expect.PropertyValue || expect === Expect.Colon) {
      report(expect === Expect.Colon ? 'missingColon' : 'missingValue', previousEnd, previousEnd, {}, expect === Expect.Colon ? ':' : undefined);
      expect = Expect.Key;
    } else {
      report('extraComma', position, position + 1);
      position++;
      return;
    }
    lastComma = position;
    previousEnd = ++position;
  };

  /** Traite « { » ou « [ » en `position` */
  const open = (code: number): void => {
    const missesComma = expect === Expect.CommaOrEnd;
    if ((expect === Expect.Key || missesComma) && code === Char.OpenBrace && inObject() && openers.length > 1 && openerCodes[openers.length - 2] === Char.OpenBracket) {
      // « [{"a":1, {"a":2}] » : l'objet précédent n'est pas fermé, et la virgule peut manquer aussi
      const opener = popOpener();
      reportNotClosed(opener, missesComma ? previousEnd : trimEnd(lastComma, opener.at + 1));
      expect = missesComma ? Expect.CommaOrEnd : Expect.Value;
    }
    if (!beforeElement()) return;
    if (expectsKey()) {
      report('expectedKey', position, position + 1, { text: text[position] });
    }
    if (expect === Expect.PropertyValue) valueStarts[openers.length - 1] = position;
    pushOpener(position, code, currentIndent());
    previousEnd = ++position;
    expect = code === Char.OpenBrace ? Expect.KeyOrEnd : Expect.ValueOrEnd;
  };

  /** Tout ce qui n'est ni un délimiteur, ni une chaîne, ni un nombre */
  const other = (code: number): void => {
    if (isInvisible(code)) {
      let end = position + 1;
      while (end < length && isInvisible(text.charCodeAt(end)) && !isWhitespace(text.charCodeAt(end))) end++;
      report('invisibleChar', position, end, { text: unicodeName(code) });
      position = end;
      return;
    }
    if (code === Char.Slash && (text.charCodeAt(position + 1) === Char.Slash || text.charCodeAt(position + 1) === Char.Star)) {
      const isBlock = text.charCodeAt(position + 1) === Char.Star;
      const closing = text.indexOf(isBlock ? '*/' : '\n', position + 2);
      const end = closing === -1 ? length : isBlock ? closing + 2 : trimEnd(closing, position + 2);
      report('comment', position, end);
      position = end;
      return;
    }
    const closers = FOREIGN_QUOTES[text[position]];
    if (closers !== undefined) {
      if (!beforeElement()) return;
      const isKey = expectsKey();
      const start = position;
      position = readForeignString(start, closers);
      previousEnd = position;
      elementRead(start, isKey, true);
      return;
    }
    const wordEnd = readWord(position);
    if (wordEnd > position) {
      position = readUnquoted(position, wordEnd);
      previousEnd = position;
      return;
    }
    if (expect === Expect.End) {
      reportAfterEnd();
      return;
    }
    if (expect === Expect.Root) {
      position = readUnquoted(position, position + 1);
      previousEnd = position;
      return;
    }
    let end = position + 1;
    while (end < length && text[end] === text[position]) end++;
    report('unexpected', position, end, { text: shorten(text.slice(position, end)) });
    position = end;
  };

  while (position < length && !stopped && problems.length < maxProblems) {
    const code = text.charCodeAt(position);
    if (code === Char.LineFeed) {
      lineStart = ++position;
      lineIndent = -1;
    } else if (code === Char.Space || code === Char.CarriageReturn || code === Char.Tab) {
      position++;
    } else if (code === Char.Quote) {
      if (!beforeElement()) break;
      const isKey = expectsKey();
      const start = position;
      position = readString(start, isKey);
      previousEnd = position;
      elementRead(start, isKey, true);
    } else if (code === Char.Colon) {
      colon();
    } else if (code === Char.Comma) {
      comma();
    } else if (code === Char.OpenBrace || code === Char.OpenBracket) {
      open(code);
    } else if (code === Char.CloseBrace || code === Char.CloseBracket) {
      close(code);
    } else {
      const expectsValue = expect <= Expect.PropertyValue;
      const end = !expectsValue ? -1 : isDigit(code) || code === Char.Minus ? readNumber(position) : readLiteral(text, position);
      if (end !== -1) {
        elementRead(position, false, false);
        position = end;
        previousEnd = end;
      } else {
        other(code);
      }
    }
  }

  if (position >= length && !stopped && openers.length > 0 && problems.length < maxProblems) {
    reportUnclosed();
  }
  return locate(text, problems);

  /** Fin du document alors que des délimiteurs restent ouverts */
  function reportUnclosed(): void {
    if (hasUnclosedOpener()) {
      // Le premier fermant mal aligné a fermé à tort un délimiteur plus profond
      reportNotClosed(popOpener(), length);
      return;
    }
    const end = trimEnd(length, 0);
    const missing = openerCodes.slice(-MAX_TEXT_LENGTH).reverse().map(closerOf).join('');
    const innermost = openers.length - 1;
    report('unexpectedEnd', end, end, { text: missing, open: String.fromCharCode(openerCodes[innermost]) }, missing, openers[innermost]);
  }

  /** Fin du bloc ouvert en `opener` d'après l'indentation : avant la première ligne qui n'est pas plus indentée que lui */
  function findEndByIndent(opener: number, closer: number, openIndent: number): number {
    let start = text.indexOf('\n', opener) + 1;
    while (start > 0 && start < closer) {
      let next = start;
      while (text.charCodeAt(next) === Char.Space || text.charCodeAt(next) === Char.Tab) next++;
      const isBlank = text.charCodeAt(next) === Char.LineFeed || text.charCodeAt(next) === Char.CarriageReturn;
      if (!isBlank && next - start <= openIndent) break;
      start = text.indexOf('\n', next) + 1;
    }
    const end = trimEnd(start > 0 ? Math.min(start, closer) : closer, opener + 1);
    return text.charCodeAt(end - 1) === Char.Comma ? trimEnd(end - 1, opener + 1) : end;
  }
}

/** Fin de true, false ou null en `start`, ou -1 */
function readLiteral(text: string, start: number): number {
  const code = text.charCodeAt(start);
  const literal = code === 116 ? 'true' : code === 102 ? 'false' : code === 110 ? 'null' : null;
  if (literal === null || !text.startsWith(literal, start)) return -1;
  const end = start + literal.length;
  return end < text.length && (isWordChar(text.charCodeAt(end)) || text.charCodeAt(end) === Char.Quote) ? -1 : end;
}

function closerOf(openerCode: number): string {
  return openerCode === Char.OpenBrace ? '}' : ']';
}

function unicodeName(code: number): string {
  return `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** Rend lisibles les caractères sans tracé d'un extrait */
export function visible(text: string): string {
  let result = '';
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code === Char.LineFeed || code === Char.CarriageReturn) result += '↵';
    else if (code === Char.Tab) result += '⇥';
    else result += isInvisible(code) ? '␣' : char;
  }
  return result;
}

/**
 * Trie les erreurs dans l'ordre où insérer leurs corrections. Un bloc jamais fermé n'est découvert
 * qu'après la virgule manquante au même endroit, alors que « } » s'écrit avant « , ».
 */
function sortProblems(problems: RawProblem[]): void {
  problems.sort((a, b) => a.from - b.from);
  for (let i = 1; i < problems.length; i++) {
    if (problems[i].code !== 'notClosed') continue;
    for (let j = i; j > 0 && problems[j - 1].code === 'missingComma' && problems[j - 1].from === problems[j].from; j--) {
      [problems[j - 1], problems[j]] = [problems[j], problems[j - 1]];
    }
  }
}

/** Trie les erreurs et calcule toutes les lignes et colonnes en un seul parcours du texte */
function locate(text: string, problems: RawProblem[]): JsonProblem[] {
  sortProblems(problems);
  const positions = new Set<number>();
  for (const { from, opener } of problems) {
    positions.add(from);
    if (opener !== undefined) positions.add(opener);
  }
  const locations = new Map<number, { line: number; column: number }>();
  let line = 1;
  let lineStart = 0;
  let nextBreak = text.indexOf('\n');
  for (const position of [...positions].sort((a, b) => a - b)) {
    while (nextBreak !== -1 && nextBreak < position) {
      line++;
      lineStart = nextBreak + 1;
      nextBreak = text.indexOf('\n', lineStart);
    }
    locations.set(position, { line, column: position - lineStart + 1 });
  }
  return problems.map(({ opener, params, insert, ...problem }) => ({
    ...problem,
    ...locations.get(problem.from),
    params: opener === undefined ? params : { ...params, line: locations.get(opener).line },
    ...(insert === undefined ? {} : { insert })
  }));
}

export interface JsonExcerpt {
  before: string;
  /** Texte en cause, ou caractère à insérer si `isMissing` */
  marked: string;
  after: string;
  isMissing: boolean;
}

/** Extrait de la ligne en erreur : reste lisible même sur un JSON minifié d'une seule ligne */
export function getExcerpt(text: string, problem: JsonProblem, radius = 40): JsonExcerpt {
  const { from, to, insert } = problem;
  const lineStart = from === 0 ? 0 : text.lastIndexOf('\n', from - 1) + 1;
  const lineBreak = text.indexOf('\n', to);
  const lineEnd = lineBreak === -1 ? text.length : lineBreak;
  const start = Math.max(lineStart, from - radius);
  const end = Math.min(lineEnd, to + radius);
  const isMissing = from === to;
  return {
    before: (start > lineStart ? '…' : '') + visible(start > lineStart ? text.slice(start, from) : text.slice(start, from).trimStart()),
    marked: isMissing ? (insert ?? '?') : visible(shorten(text.slice(from, to))),
    after: visible(text.slice(to, end)) + (end < lineEnd ? '…' : ''),
    isMissing
  };
}
