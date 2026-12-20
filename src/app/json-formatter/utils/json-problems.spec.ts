import { findJsonProblems, getExcerpt, JsonProblem, JsonProblemCode, MAX_JSON_PROBLEMS } from './json-problems';

/** Résumé d'une erreur : code, ligne:colonne */
const summary = (text: string): string[] => findJsonProblems(text).map(({ code, line, column }) => `${code} ${line}:${column}`);

/** Applique le correctif proposé pour une erreur : insertion, ou suppression de la zone en cause */
const fix = (text: string, { from, to, insert = '' }: JsonProblem): string => text.slice(0, from) + insert + text.slice(to);

/** Applique tous les correctifs, comme le bouton Réparer */
const fixAll = (text: string): string => findJsonProblems(text).reduceRight(fix, text);

const isValid = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

const FORMATTED = JSON.stringify({ total: 2, items: [{ id: 1, tags: ['a', 'b'], stock: { paris: 1, ok: true } }, { id: 2 }], page: { next: null } }, null, 2);

describe('findJsonProblems', () => {
  it('ne signale rien sur un JSON valide ou vide', () => {
    for (const text of ['', ' \n', '1', '"a"', 'null', '[]', '{}', '-0.5e+10', '"\\u00e9\\n\\/"', '{"a": "dit \\"oui\\", 12: ok"}', FORMATTED, JSON.stringify(JSON.parse(FORMATTED))]) {
      expect(findJsonProblems(text)).withContext(text).toEqual([]);
    }
  });

  const cases: [string, string[]][] = [
    // Erreurs que JSON.parse ne situe pas
    ['{\n  "a": True\n}', ['badLiteralSuggestion 2:8']],
    ['{"a": undefined}', ['badLiteralSuggestion 1:7']],
    ['{"a": hello world}', ['badLiteral 1:7']],
    ['[1,2,]', ['trailingComma 1:5']],
    ['[1,,2]', ['extraComma 1:4']],
    // Placées à l'endroit à corriger, pas sur l'élément suivant
    ['{\n  "a": 1\n  "b": 2\n}', ['missingComma 2:9']],
    ['{\n  "a": 1,\n}', ['trailingComma 2:9']],
    ['{"a" 1}', ['missingColon 1:5']],
    ['{"a": , "b": 1}', ['missingValue 1:6']],
    // Guillemets
    ['{\n  "a": "foo,\n  "b": 2\n}', ['missingQuote 2:12']],
    ['{"a": foo", "b": 2}', ['missingQuote 1:7']],
    ['{"a: 1, "b": 2}', ['missingQuote 1:4']],
    ['{"a":"foo,"b":1}', ['missingQuote 1:10']],
    ['{"a": "dit "oui" ok"}', ['unescapedQuote 1:12', 'unescapedQuote 1:16']],
    ['{"a": "Bonjour, "Paul" est là"}', ['unescapedQuote 1:17', 'unescapedQuote 1:22']],
    ["{'a': 'c'est'}", ['wrongQuotes 1:2', 'wrongQuotes 1:7']],
    ['{“a”: 1}', ['wrongQuotes 1:2']],
    ['{"a": "deux\nlignes"}', ['controlChar 1:12']],
    ['{"a": "C:\\dir"}', ['badEscape 1:10']],
    ['{a: 1, 2: 3}', ['unquotedKey 1:2', 'unquotedKey 1:8']],
    // Nombres, commentaires, caractères invisibles, texte autour
    ['[01, 1., .5, +1, 2024-01-12]', ['badNumber 1:2', 'badNumber 1:6', 'badNumber 1:10', 'badNumber 1:14', 'badNumber 1:18']],
    ['{"a": 1, // note\n "b": 2 /* fin */}', ['comment 1:10', 'comment 2:9']],
    ['{\n\u00a0\u00a0"a": 1\n}', ['invisibleChar 2:1']],
    ['\ufeff{}', ['invisibleChar 1:1']],
    ['const data = {"a": 1}', ['extraBefore 1:1']],
    ['{"a": 1}\n{"a": 2}', ['extraContent 2:1']],
    // Délimiteurs
    ['{"a": [1, 2}', ['notClosed 1:12']],
    ['{"a": [1, "b": 2}', ['notClosed 1:9']],
    ['[{"a": 1, {"a": 2}]', ['notClosed 1:9']],
    ['[{"a": 1 {"a": 2}]', ['notClosed 1:9', 'missingComma 1:9']],
    ['{"a": [1 "b": 2}', ['notClosed 1:9', 'missingComma 1:9']],
    ['{"a": (1)}', ['unexpected 1:7', 'unexpected 1:9']],
    ['["id": 1]', ['keyInArray 1:6']],
    ['{"a": [1, 2], "b": [3', ['unexpectedEnd 1:22']],
    ['{"a": 1}}', ['extraClosing 1:9']],
    ['"a": 1, "b": 2', ['missingOpening 1:1', 'unexpectedEnd 1:15']]
  ];
  for (const [text, expected] of cases) {
    it(`situe ${JSON.stringify(text)}`, () => expect(summary(text)).toEqual(expected));
  }

  it("trouve grâce à l'indentation le bloc jamais fermé, que JSON.parse signale en fin de document", () => {
    const text = '{\n  "a": {\n    "b": 1,\n  "c": 2\n}';
    const [problem, ...others] = findJsonProblems(text);
    expect(others).toEqual([]);
    expect(problem).toEqual(jasmine.objectContaining({ code: 'notClosed' as JsonProblemCode, line: 3, insert: '}', params: { text: '{', line: 2 } }));
    expect(JSON.parse(fix(text, problem))).toEqual({ a: { b: 1 }, c: 2 });
  });

  it('ferme le bloc avant la virgule quand « }, » est oublié entre deux blocs', () => {
    const inObject = '{\n  "a": {\n    "b": 1\n  "c": [2]\n}';
    expect(summary(inObject)).toEqual(['notClosed 3:11', 'missingComma 3:11']);
    expect(JSON.parse(fixAll(inObject))).toEqual({ a: { b: 1 }, c: [2] });

    const withQuote = '{\n  "a": {\n    "b": "x\n  "c": 2\n}';
    expect(JSON.parse(fixAll(withQuote))).toEqual({ a: { b: 'x' }, c: 2 });
  });

  it('« }, » ou « ], » oublié dans un JSON formaté : les correctifs redonnent le document', () => {
    const omissions = [...FORMATTED.matchAll(/[}\]],/g)];
    expect(omissions.length).toBe(3);
    for (const { index } of omissions) {
      const text = FORMATTED.slice(0, index) + FORMATTED.slice(index + 2);
      expect(findJsonProblems(text).map(({ code }) => code))
        .withContext(text)
        .toEqual(['notClosed', 'missingComma']);
      expect(JSON.parse(fixAll(text)))
        .withContext(text)
        .toEqual(JSON.parse(FORMATTED));
    }
  });

  it('un délimiteur oublié ou en trop dans un JSON formaté : une seule erreur, dont le correctif suffit', () => {
    for (let i = 0; i < FORMATTED.length; i++) {
      if (!'{}[],:'.includes(FORMATTED[i])) continue;
      const missing = FORMATTED.slice(0, i) + FORMATTED.slice(i + 1);
      const extra = FORMATTED.slice(0, i) + FORMATTED[i] + FORMATTED.slice(i);
      for (const text of '}],'.includes(FORMATTED[i]) ? [missing, extra] : [missing]) {
        const problems = findJsonProblems(text);
        expect(problems.length).withContext(text).toBe(1);
        expect(isValid(fix(text, problems[0])))
          .withContext(text)
          .toBeTrue();
      }
    }
  });

  it('signale une erreur si et seulement si JSON.parse refuse le texte', () => {
    const fragments = ['{', '}', '[', ']', ',', ':', '"', "'", '\\', '\n', ' ', '/', '//', '0', '-', '.', 'e', 'true', 'null', 'NaN', '\u00a0', '“', 'é', ';', '\\u12'];
    let seed = 1;
    const random = (max: number): number => (seed = (seed * 16807) % 2147483647) % max;
    for (let n = 0; n < 20000; n++) {
      let text = n % 2 ? FORMATTED : JSON.stringify(JSON.parse(FORMATTED));
      for (let mutations = 1 + random(3); mutations > 0; mutations--) {
        const at = random(text.length);
        text = text.slice(0, at) + (random(2) ? fragments[random(fragments.length)] : '') + text.slice(at + random(3));
      }
      const problems = findJsonProblems(text);
      if ((problems.length === 0) !== isValid(text)) {
        fail(`Désaccord avec JSON.parse : ${JSON.stringify(text)}`);
        return;
      }
    }
    expect().nothing();
  });

  it("s'arrête à la limite sur un texte qui n'est pas du JSON", () => {
    expect(findJsonProblems('[' + '"a" b '.repeat(100000)).length).toBe(MAX_JSON_PROBLEMS);
    expect(findJsonProblems('<html><body class="a">Erreur 500</body></html>').length).toBeGreaterThan(0);
  });
});

describe('getExcerpt', () => {
  it("montre le caractère manquant à l'endroit où l'ajouter", () => {
    const text = '{\n  "a": 1\n  "b": 2\n}';
    expect(getExcerpt(text, findJsonProblems(text)[0])).toEqual({ before: '"a": 1', marked: ',', after: '', isMissing: true });
  });

  it("reste court autour de l'erreur dans un JSON minifié", () => {
    const text = `{"a":"${'x'.repeat(500)}","b":True,"c":"${'y'.repeat(500)}"}`;
    const { before, marked, after, isMissing } = getExcerpt(text, findJsonProblems(text)[0], 10);
    expect({ before, marked, after, isMissing }).toEqual({ before: '…xxxx","b":', marked: 'True', after: ',"c":"yyyy…', isMissing: false });
  });

  it('rend visibles les caractères sans tracé', () => {
    const text = '{\u00a0"a": 1}';
    expect(getExcerpt(text, findJsonProblems(text)[0]).marked).toBe('␣');
  });
});
