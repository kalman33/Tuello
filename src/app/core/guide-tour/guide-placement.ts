export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface CardPlacement {
  top: number;
  left: number;
  /** Côté de la carte où se trouve l'élément ; null si elle est centrée ou posée sur lui */
  arrow: 'top' | 'bottom' | null;
  /** Position horizontale de la flèche dans la carte */
  arrowLeft: number;
}

/** Marge entre la carte et les bords de la fenêtre */
const MARGIN = 12;
/** Espace entre l'élément montré et la carte */
const GAP = 16;
/** Distance minimale entre la flèche et un coin de la carte */
const ARROW_INSET = 22;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/**
 * Place la carte sous l'élément, sinon au-dessus ; en bas de la fenêtre s'il occupe trop de
 * place pour l'un et l'autre, et au centre s'il n'y a pas d'élément à montrer.
 */
export function placeCard(target: Box | null, card: { width: number; height: number }, viewport: { width: number; height: number }): CardPlacement {
  const maxLeft = Math.max(MARGIN, viewport.width - card.width - MARGIN);
  const maxTop = Math.max(MARGIN, viewport.height - card.height - MARGIN);
  if (!target) {
    return { top: clamp((viewport.height - card.height) / 2, MARGIN, maxTop), left: clamp((viewport.width - card.width) / 2, MARGIN, maxLeft), arrow: null, arrowLeft: 0 };
  }

  const center = target.left + target.width / 2;
  const left = clamp(center - card.width / 2, MARGIN, maxLeft);
  const arrowLeft = clamp(center - left, ARROW_INSET, card.width - ARROW_INSET);

  const below = target.top + target.height + GAP;
  if (below <= maxTop) {
    return { top: below, left, arrow: 'top', arrowLeft };
  }
  const above = target.top - GAP - card.height;
  if (above >= MARGIN) {
    return { top: above, left, arrow: 'bottom', arrowLeft };
  }
  return { top: maxTop, left, arrow: null, arrowLeft };
}
