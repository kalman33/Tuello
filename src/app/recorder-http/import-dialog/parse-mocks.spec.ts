import { clearValueAt, mergeMocks, parseMocks } from './parse-mocks';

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

describe('mergeMocks', () => {
  it('garde, entre doublons, le mock servi : le premier de la liste', () => {
    const served = { key: '/a', method: 'GET', response: 'servi' };
    const merged = mergeMocks([served, { key: '/a', method: 'GET', response: 'ancien' }], [{ key: '/z', method: 'GET' }]);
    expect(merged).toEqual([served, { key: '/z', method: 'GET' }]);
  });

  it('remplace sur place un mock existant par celui importé', () => {
    const merged = mergeMocks([{ key: '/a', response: 1 }, { key: '/b' }], [{ key: '/a', response: 2 }]);
    expect(merged).toEqual([{ key: '/a', response: 2 }, { key: '/b' }]);
  });
});

describe('clearValueAt', () => {
  it('ne vide que la clé visée, sans modifier la liste d origine', () => {
    const records = [{ key: '/a', response: { data: { response: { x: 1 }, keep: 2 } } }];
    expect(clearValueAt(records, ['0', 'response', 'data', 'response'])).toEqual([{ key: '/a', response: { data: { response: {}, keep: 2 } } }]);
    expect(records[0].response.data.response).toEqual({ x: 1 });
  });

  it('garde un tableau vide pour un tableau', () => {
    expect(clearValueAt([{ response: [1, 2] }], ['0', 'response'])).toEqual([{ response: [] }]);
  });
});
