const options = {
  // background color
  bgColor: 'rgba(0,0,0,0.4)',

  // fade-in and fade-out duration
  fadeDurationMs: 400,

  // hide scroll when showing fullscreen image
  hideScroll: true,

  // fade overlay z index
  zIndex: 999
};

/**
 * Interface presenting the configurable properties of the application
 */
export interface LightboxParams {
  content: HTMLElement | string;
  autocCloseMs?: number;
}

/** Lightbox ouverte : `close` peut être rappelé sans effet */
export interface LightboxHandle {
  close: () => void;
}

/** Lightbox ouvertes en même temps : la page retrouve son défilement avec la dernière fermée */
let openCount = 0;
let bodyOverflow = '';

/**
 * Ouvre une lightbox. Chacune a son propre calque : partagé, il était vidé par la fermeture
 * automatique d'un message (« Capture OK »), qui emportait le formulaire de commentaire.
 */
export function open(params: LightboxParams): LightboxHandle {
  const overlay = document.createElement('div');
  overlay.id = 'lightbox';
  Object.assign(overlay.style, {
    position: 'fixed',
    top: '0px',
    left: '0px',
    width: '100%',
    height: '100%',
    display: 'flex',
    opacity: '0',
    cursor: 'pointer',
    zIndex: String(options.zIndex),
    backgroundColor: options.bgColor,
    transition: `opacity ${options.fadeDurationMs}ms`
  });

  const divElt = document.createElement('div');
  divElt.style.maxWidth = '90%';
  divElt.style.maxHeight = '90%';
  divElt.style.margin = 'auto';
  divElt.style.backgroundColor = 'rgba(0, 0, 0, 0.5)';
  divElt.style.textTransform = 'uppercase';
  divElt.style.padding = '10px';
  divElt.style.fontSize = '24px';
  divElt.style.fontWeight = 'bolder';
  divElt.style.letterSpacing = '0.4em';
  divElt.style.fontFamily = 'system-ui';
  divElt.style.color = 'white';
  divElt.append(params.content);
  overlay.appendChild(divElt);

  if (openCount === 0) {
    bodyOverflow = document.body.style.overflow;
  }
  openCount++;
  if (options.hideScroll) {
    document.body.style.overflow = 'hidden';
  }
  document.body.appendChild(overlay);

  window.setTimeout(() => {
    overlay.style.opacity = '1';
    // positionne directement le focus dans le premier champ de saisie (ex : commentaire)
    divElt.querySelector<HTMLElement>('textarea, input, select')?.focus();
  }, 0);

  let closed = false;
  const close = () => {
    if (closed) {
      return;
    }
    closed = true;
    overlay.remove();
    openCount--;
    if (openCount === 0) {
      document.body.style.overflow = bodyOverflow;
    }
  };
  if (params.autocCloseMs) {
    window.setTimeout(close, params.autocCloseMs);
  }
  return { close };
}
