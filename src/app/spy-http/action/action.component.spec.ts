import { SimpleChange } from '@angular/core';
import { Action } from '../models/Action';
import { ActionType } from '../models/ActionType';
import { IUserAction } from '../models/UserAction';
import { ActionComponent } from './action.component';

describe('Libellés du rejeu', () => {
  function display(event: Omit<IUserAction, 'frame'>, type = ActionType.EVENT) {
    const component = new ActionComponent(null, null);
    component.action = new Action(0, type, { ...event, frame: null });
    component.ngOnChanges({ action: new SimpleChange(null, component.action, true) });
    return component;
  }

  it('reprend le nom accessible du bouton sans inventer une intention', () => {
    const row = display({ type: 'click', x: 30, y: 120, target: { tag: 'button', name: 'Valider' } });
    expect(row.eventDetail).toBe('Valider');
    expect(row.eventKey).toBe('mmn.ui.click');
  });

  it('affiche les coordonnées des anciens clics, y compris zéro', () => {
    expect(display({ type: 'click', x: 0, y: 0 }).eventDetail).toBe('x 0 · y 0');
    expect(display({ type: 'click' }).eventDetail).toBe('');
  });

  it('décrit le champ sans afficher la saisie', () => {
    expect(display({ type: 'input', target: { tag: 'input', label: 'Recherche' }, value: 'texte privé' }).eventDetail).toBe('Recherche');
    expect(display({ type: 'input', value: 'texte privé' }).eventDetail).toBe('');
  });

  it('limite la navigation au chemin dans la liste', () => {
    const row = display({ type: 'navigate', hrefLocation: 'https://example.test/cart?a=1#items' }, ActionType.NAVIGATE);
    expect(row.navigationPath).toBe('/cart');
  });
});
