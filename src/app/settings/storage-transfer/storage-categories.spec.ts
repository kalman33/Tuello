import { FORM_MEMORY_KEY } from '../../core/form-memory/form-memory.models';
import { filterStorageByCategories, groupStorageKeys, STORAGE_CATEGORIES } from './storage-categories';

describe('storage-categories', () => {
  const data = { language: 'fr', inconnue: 1, [FORM_MEMORY_KEY]: { secret: true } };

  it("n'exporte ni n'importe jamais la mémoire de formulaires, même toutes catégories cochées", () => {
    const all = STORAGE_CATEGORIES.map((category) => category.id);
    expect(filterStorageByCategories(data, all)).toEqual({ language: 'fr', inconnue: 1 });
  });

  it('ne la propose pas dans la boîte de dialogue', () => {
    expect(Array.from(groupStorageKeys(data).values())).toEqual([['language'], ['inconnue']]);
  });
});
