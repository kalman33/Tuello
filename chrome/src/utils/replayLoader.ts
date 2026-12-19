/**
 * Indicateur affiché pendant que Tuello compare les captures, une fois le rejeu terminé.
 *
 * Il n'apparaît sur aucune capture : elles sont toutes prises avant la comparaison, et
 * le message HIDE, envoyé avant une capture d'enregistrement, le retire aussi.
 */

const LOADER_ID = 'tuello-replay-loader';

/** Sans nouvelle du service worker (arrêté en plein traitement), le loader ne doit pas rester affiché */
const STALE_TIMEOUT_MS = 15000;

let staleTimeoutId: ReturnType<typeof setTimeout> | null = null;

function setStyles(element: HTMLElement, styles: Record<string, string>): void {
  for (const [property, value] of Object.entries(styles)) {
    element.style.setProperty(property, value, 'important');
  }
}

function createLoader(): HTMLElement {
  const loader = document.createElement('div');
  loader.id = LOADER_ID;
  loader.setAttribute('role', 'status');
  setStyles(loader, {
    position: 'fixed',
    top: '16px',
    left: '50%',
    transform: 'translateX(-50%)',
    'z-index': '2147483647',
    display: 'flex',
    'align-items': 'center',
    gap: '12px',
    padding: '12px 20px',
    'border-radius': '6px',
    'background-color': 'rgba(0, 0, 0, 0.85)',
    'box-shadow': '0 2px 12px rgba(0, 0, 0, 0.4)',
    color: 'white',
    'font-family': 'system-ui, sans-serif',
    'font-size': '15px',
    'line-height': '1.4',
    // Ne doit jamais intercepter un clic destiné à la page
    'pointer-events': 'none'
  });

  const spinner = document.createElement('div');
  setStyles(spinner, {
    width: '18px',
    height: '18px',
    'flex-shrink': '0',
    'box-sizing': 'border-box',
    'border-radius': '50%',
    border: '3px solid rgba(255, 255, 255, 0.3)',
    'border-top-color': '#D12566'
  });
  spinner.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 800, iterations: Infinity });

  loader.append(spinner, document.createElement('span'));
  return loader;
}

/** Affiche le loader, ou met à jour son texte s'il est déjà là */
export function showReplayLoader(text: string): void {
  if (!document.body) {
    return;
  }
  let loader = document.getElementById(LOADER_ID);
  if (!loader) {
    loader = createLoader();
    document.body.appendChild(loader);
  }
  loader.lastElementChild.textContent = text;

  clearTimeout(staleTimeoutId);
  staleTimeoutId = setTimeout(hideReplayLoader, STALE_TIMEOUT_MS);
}

export function hideReplayLoader(): void {
  clearTimeout(staleTimeoutId);
  staleTimeoutId = null;
  document.getElementById(LOADER_ID)?.remove();
}
