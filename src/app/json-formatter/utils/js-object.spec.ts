import { parseJsObject } from './js-object';
import { MAX_JSON_PROBLEMS } from './json-problems';

describe('parseJsObject', () => {
  it('convertit un objet copié depuis du code', () => {
    const text = ` {
    fontfamily: "Work Sans", // police
    'fontdisplay': 'swap',
    /* style */ fontstyle: 'l\\'italique "normal"',
    fontweight: 400,
    sizes: [.5, +1, 0x10,],
}`;
    expect(parseJsObject(text)).toEqual({ fontfamily: 'Work Sans', fontdisplay: 'swap', fontstyle: 'l\'italique "normal"', fontweight: 400, sizes: [0.5, 1, 16] });
  });

  it('accepte les clés numériques et à tiret, sans toucher aux textes qui leur ressemblent', () => {
    expect(parseJsObject(`{1: 'départ, 12:30', font-size: "{a: 1}", $ref: null}`)).toEqual({ 1: 'départ, 12:30', 'font-size': '{a: 1}', $ref: null });
  });

  it('accepte plus de clés que la limite de l’analyse', () => {
    const count = MAX_JSON_PROBLEMS * 3;
    const text = `{${Array.from({ length: count }, (_, i) => `k${i}: ${i}`).join(', ')}}`;
    expect(Object.keys(parseJsObject(text) as object).length).toBe(count);
    // Une vraie erreur au-delà de la limite reste une erreur
    expect(parseJsObject(text.replace('}', ', path: "C:\\dir"}'))).toBeUndefined();
  });

  it('refuse les vraies erreurs, et ce qui ne se convertirait pas fidèlement', () => {
    for (const text of ['{a: 1', '{a: 1 b: 2}', '{a: {b: 1, c: 2}', '{a: "C:\\dir"}', '{a: NaN}', '{a: undefined}', '{a: foo}', '[1,,2]', '{a: 01}', '{a: `x`}', '{a: “x”}', '{a: 1}; b', '// rien']) {
      expect(parseJsObject(text)).withContext(text).toBeUndefined();
    }
  });
});
