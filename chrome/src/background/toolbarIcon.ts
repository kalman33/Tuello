/**
 * Icône de Tuello dans la barre de Chrome.
 *
 * L'icône générale donne l'état de Tuello (normal, enregistrement, rejeu, désactivé). Au repos,
 * une étoile la remplace dans les onglets dont le formulaire est mémorisé. Une icône propre à un
 * onglet masque l'icône générale : celle des onglets est donc revue à chaque changement d'état.
 */
const DEFAULT_ICON = 'tuello-32x32.png';
const FORM_ICON = 'tuello-form-32x32.png';
/** En session : survit à la mise en veille du service worker, pas au navigateur, comme l'icône elle-même */
const ICON_KEY = 'tuelloToolbarIcon';

const iconPath = (file: string) => `/assets/logos/${file}`;

async function currentIcon(): Promise<string> {
  return (await chrome.storage.session.get<Record<string, any>>([ICON_KEY]))[ICON_KEY] ?? DEFAULT_ICON;
}

/** Change l'état affiché par l'icône ; `refreshTabs` revoit ensuite celle de chaque onglet */
export async function setToolbarIcon(file: string, refreshTabs: () => void): Promise<void> {
  const changed = (await currentIcon()) !== file;
  await Promise.all([chrome.action.setIcon({ path: iconPath(file) }), chrome.storage.session.set({ [ICON_KEY]: file })]);
  if (changed) {
    refreshTabs();
  }
}

/** Pose ou retire l'étoile d'un onglet */
export async function setTabStar(tabId: number, starred: boolean): Promise<void> {
  const icon = await currentIcon();
  await chrome.action.setIcon({ tabId, path: iconPath(starred && icon === DEFAULT_ICON ? FORM_ICON : icon) });
}
