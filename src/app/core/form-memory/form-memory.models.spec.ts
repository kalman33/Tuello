import { FormMemory, FormMemoryEntry, formMemoryKey, rememberForm } from './form-memory.models';

const entry = (key: string, usedAt: number): FormMemoryEntry => ({ key, url: key, title: key, savedAt: usedAt, usedAt, count: 1, frames: [] });

describe('formMemoryKey', () => {
  it('ignore les identifiants, les paramètres et le / final', () => {
    const key = 'https://app.fr/clients/:id/edit';
    expect(formMemoryKey('https://app.fr/clients/123/edit')).toBe(key);
    expect(formMemoryKey('https://app.fr/clients/456/edit/?tab=1#haut')).toBe(key);
    expect(formMemoryKey('https://app.fr/clients/3f2504e0-4f89-11d3-9a0c-0305e82c3301/edit')).toBe(key);
  });

  it("distingue les domaines, les ports et les étapes d'un assistant", () => {
    expect(formMemoryKey('http://localhost:4200/a')).not.toBe(formMemoryKey('https://recette.fr/a'));
    expect(formMemoryKey('http://localhost:4200/a')).not.toBe(formMemoryKey('http://localhost:8080/a'));
    expect(formMemoryKey('https://app.fr/etape/1')).not.toBe(formMemoryKey('https://app.fr/etape/2'));
  });

  it('garde la route portée par le fragment', () => {
    expect(formMemoryKey('https://app.fr/#/clients/123?x=1')).toBe('https://app.fr#/clients/:id');
  });

  it('ne lève pas sur une URL invalide', () => {
    expect(formMemoryKey('')).toBe('');
  });
});

describe('rememberForm', () => {
  it('oublie le formulaire le moins récemment utilisé au-delà du plafond', () => {
    let memory: FormMemory = {};
    memory = rememberForm(memory, entry('a', 1), 2);
    memory = rememberForm(memory, entry('b', 2), 2);
    memory = rememberForm(memory, { ...memory['a'], usedAt: 3 }, 2);
    memory = rememberForm(memory, entry('c', 4), 2);
    expect(Object.keys(memory).sort()).toEqual(['a', 'c']);
  });
});
