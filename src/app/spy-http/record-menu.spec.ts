import { destroyRecordMenu, setRecordMenuHiddenForCapture, showRecordMenuHint } from 'chrome/src/utils/recordMenu';

describe('Bandeau d’enregistrement dans les captures du rapport', () => {
  const menu = () => document.getElementById('tuello-record-menu');

  afterEach(() => {
    destroyRecordMenu();
    setRecordMenuHiddenForCapture(false);
  });

  it('masque le bandeau déjà affiché puis le rétablit après la capture', () => {
    showRecordMenuHint('Tuello is recording', 6000);
    expect(setRecordMenuHiddenForCapture(true)).toBeTrue();
    expect(getComputedStyle(menu()).display).toBe('none');
    setRecordMenuHiddenForCapture(false);
    expect(getComputedStyle(menu()).display).toBe('block');
    expect(menu().shadowRoot.querySelector('.notice.visible').textContent).toContain('Tuello is recording');
  });

  it('garde le bandeau masqué si la capture de navigation commence avant sa création', () => {
    expect(setRecordMenuHiddenForCapture(true)).toBeFalse();
    showRecordMenuHint('Enregistrement en cours', 6000);
    expect(getComputedStyle(menu()).display).toBe('none');
    setRecordMenuHiddenForCapture(false);
    expect(getComputedStyle(menu()).display).toBe('block');
  });
});
