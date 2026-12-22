import { parseMocks } from './parse-mocks';

describe('parseMocks', () => {
  it('ne touche pas aux valeurs qui ressemblent à une clé numérique', () => {
    const mocks = [{ key: '/api', response: { horaire: 'Paris, 12:30', 3: 'a' } }];
    expect(parseMocks(JSON.stringify(mocks))).toEqual(mocks as any);
  });

  it('lit une librairie exportée : origine en expression et clés numériques sans guillemets', () => {
    expect(parseMocks(`[{ key: window.location.origin + "/api", response: { 12: 'a' } }]`)).toEqual([{ key: '###window.location.origin### /api', response: { 12: 'a' } }]);
  });

  it('écarte les entrées vides et refuse autre chose qu une liste', () => {
    expect(parseMocks('[null, {"key":"/a"}]')).toEqual([{ key: '/a' }]);
    expect(() => parseMocks('{"key":"/a"}')).toThrow();
    expect(() => parseMocks('pas du json')).toThrow();
  });
});
