import { placeCard } from './guide-placement';

describe('placeCard', () => {
  const viewport = { width: 550, height: 800 };
  const card = { width: 340, height: 200 };

  it("se place sous l'élément, flèche alignée sur lui", () => {
    const placement = placeCard({ top: 100, left: 200, width: 100, height: 40 }, card, viewport);
    expect(placement).toEqual({ top: 156, left: 80, arrow: 'top', arrowLeft: 170 });
  });

  it("passe au-dessus quand il n'y a pas la place dessous", () => {
    const placement = placeCard({ top: 700, left: 200, width: 100, height: 40 }, card, viewport);
    expect(placement.arrow).toBe('bottom');
    expect(placement.top).toBe(484);
  });

  it("reste dans la fenêtre près d'un bord, flèche toujours sur l'élément", () => {
    const placement = placeCard({ top: 100, left: 490, width: 40, height: 40 }, card, viewport);
    expect(placement.left).toBe(198);
    expect(placement.arrowLeft).toBe(312);
  });

  it("se pose en bas d'un élément plus haut que l'espace disponible", () => {
    const placement = placeCard({ top: 120, left: 0, width: 550, height: 900 }, card, viewport);
    expect(placement.arrow).toBeNull();
    expect(placement.top).toBe(588);
  });

  it('se centre sans élément à montrer', () => {
    expect(placeCard(null, card, viewport)).toEqual({ top: 300, left: 105, arrow: null, arrowLeft: 0 });
  });

  it('garde le haut de la carte visible dans une fenêtre trop basse', () => {
    expect(placeCard({ top: 60, left: 0, width: 100, height: 40 }, card, { width: 550, height: 150 }).top).toBe(12);
  });
});
