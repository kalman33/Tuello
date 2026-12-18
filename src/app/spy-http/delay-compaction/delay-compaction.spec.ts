import { Action } from '../models/Action';
import { ActionType } from '../models/ActionType';
import { compactDelays, currentLevel, totalDelay } from './delay-compaction';

const event = (delay: number, documentId = 'doc1', type = 'click') => new Action(delay, ActionType.EVENT, { type, frame: null, documentId });
const delays = (actions: Action[]) => actions.map((action) => action.delay);

describe('delay-compaction', () => {
  const actions = [event(4000), event(10000), event(100), event(2000)];

  it('réduit davantage les délais à chaque niveau', () => {
    expect(delays(compactDelays(actions, 1))).toEqual([2000, 3000, 100, 1000]);
    expect(delays(compactDelays(actions, 2))).toEqual([1000, 1500, 100, 500]);
    expect(delays(compactDelays(actions, 3))).toEqual([400, 500, 100, 250]);
    expect(totalDelay(actions, 3)).toBe(1250);
  });

  it('ne cumule pas les niveaux et retrouve les délais enregistrés', () => {
    const fast = compactDelays(actions, 3);
    expect(compactDelays(fast, 1)).toEqual(compactDelays(actions, 1));
    const restored = compactDelays(fast, 0);
    expect(delays(restored)).toEqual(delays(actions));
    expect(restored.some((action) => 'recordedDelay' in action)).toBeFalse();
    expect(delays(actions)).toEqual([4000, 10000, 100, 2000]);
  });

  it('garde une marge après un chargement de page et avant une capture', () => {
    const recorded = [event(0), event(8000, 'doc2'), new Action(8000, ActionType.SCREENSHOT, null, 'img'), event(8000, 'doc2')];
    expect(delays(compactDelays(recorded, 3))).toEqual([0, 1000, 1000, 500]);
  });

  it('voit le chargement de page malgré un commentaire intercalé', () => {
    const recorded = [event(0), new Action(8000, ActionType.COMMENT, null, 'texte'), event(8000, 'doc2')];
    expect(delays(compactDelays(recorded, 3))).toEqual([0, 500, 1000]);
  });

  it('reconnaît le niveau appliqué, ou null après une retouche', () => {
    ([0, 1, 2, 3] as const).forEach((level) => expect(currentLevel(compactDelays(actions, level))).toBe(level));
    expect(currentLevel([...compactDelays(actions, 3), event(5000)])).toBeNull();
  });
});
