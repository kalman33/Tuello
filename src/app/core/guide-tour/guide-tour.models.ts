/** Étape d'une visite : textes dans `mmn.guide.<visite>.<key>.title` et `.content` */
export interface GuideStep {
  key: string;
  /** Sélecteur CSS de l'élément montré ; s'il y en a plusieurs, le premier visible dans l'ordre de la liste */
  targets: string[];
  /** Onglet de la page à ouvrir avant de montrer l'élément */
  tab?: number;
}

export interface GuideTour {
  /** Identifiant de la visite, qui est aussi le nom de son icône (mmn-tool-icon) */
  id: string;
  route: string;
  /** Libellé de la page, le même que dans le menu */
  labelKey: string;
  /** La page n'est pas proposée dans le panneau des outils de développement */
  hiddenInDevtools?: boolean;
  steps: GuideStep[];
}

export interface GuideTourState {
  /** L'écran d'accueil a déjà été affiché */
  welcomeShown: boolean;
  /** Visites suivies jusqu'au bout */
  completedTours: string[];
}

/** Sélecteur du libellé d'un onglet de la page */
const tabLabel = (index: number) => `mat-tab-group [role="tab"]:nth-of-type(${index + 1})`;

/** Les visites, dans l'ordre du menu */
export const GUIDE_TOURS: GuideTour[] = [
  {
    id: 'recorder',
    route: '/recorder',
    labelKey: 'mmn.layout.mockAndRecord',
    steps: [
      { key: 'capture', targets: ['#guide-recorder-record'] },
      { key: 'editor', targets: ['#guide-recorder-editor'] },
      { key: 'mocks', targets: ['#guide-recorder-mock'] },
      { key: 'profiles', targets: ['#guide-recorder-profiles'] },
      { key: 'files', targets: ['#guide-recorder-controls'] },
      { key: 'tags', targets: ['#guide-recorder-tags'] },
      { key: 'settings', targets: ['#guide-recorder-settings'] }
    ]
  },
  {
    id: 'spy',
    route: '/spy',
    labelKey: 'mmn.layout.spyAndReplay',
    hiddenInDevtools: true,
    steps: [
      { key: 'record', targets: ['#guide-spy-record'], tab: 0 },
      { key: 'shortcuts', targets: ['#guide-spy-shortcuts .shortcut-row--featured'], tab: 3 },
      { key: 'actions', targets: ['#guide-spy-actions'], tab: 0 },
      { key: 'play', targets: ['#guide-spy-play', '#guide-spy-stop'] },
      { key: 'export', targets: ['#guide-spy-scenario'] },
      { key: 'scenarios', targets: [tabLabel(2)], tab: 2 }
    ]
  },
  {
    id: 'track',
    route: '/track',
    labelKey: 'mmn.layout.trackResources',
    hiddenInDevtools: true,
    steps: [
      { key: 'input', targets: ['#guide-track-input'] },
      { key: 'display', targets: ['#guide-track-display'] },
      { key: 'toggle', targets: ['#guide-track-toggle'] },
      { key: 'results', targets: ['#guide-track-results:has(mat-list-item)', '#guide-track-fields'] }
    ]
  },
  {
    id: 'search',
    route: '/search',
    labelKey: 'mmn.layout.searchElements',
    hiddenInDevtools: true,
    steps: [
      { key: 'what', targets: ['#guide-search-what'] },
      { key: 'display', targets: ['#guide-search-display'] },
      { key: 'add', targets: ['#guide-search-add'] },
      { key: 'toggle', targets: ['#guide-search-toggle'] }
    ]
  },
  {
    id: 'json',
    route: '/json-formatter',
    labelKey: 'mmn.layout.jsonFormatter',
    steps: [
      { key: 'input', targets: ['#guide-json-input'] },
      { key: 'format', targets: ['#guide-json-format'] },
      { key: 'copy', targets: ['#guide-json-copy'] },
      { key: 'fullscreen', targets: ['#json-fullscreen'] }
    ]
  },
  {
    id: 'mosaic',
    route: '/mosaic',
    labelKey: 'mmn.layout.mosaic',
    steps: [
      { key: 'sites', targets: ['#guide-mosaic-sites'] },
      { key: 'categories', targets: ['#guide-mosaic-categories'] },
      { key: 'actions', targets: ['#guide-mosaic-actions'] },
      { key: 'startup', targets: ['#guide-mosaic-startup'] }
    ]
  },
  {
    id: 'report',
    route: '/report',
    labelKey: 'mmn.layout.report',
    steps: [
      { key: 'summary', targets: ['#guide-report-summary', '#guide-report-empty'] },
      { key: 'highlight', targets: ['#guide-report-highlight'] },
      { key: 'generate', targets: ['#guide-report-generate'] }
    ]
  },
  {
    id: 'settings',
    route: '/settings',
    labelKey: 'mmn.layout.settings',
    steps: [
      { key: 'general', targets: [tabLabel(0)], tab: 0 },
      { key: 'customize', targets: [tabLabel(1)], tab: 1 },
      { key: 'setup', targets: [tabLabel(2)], tab: 2 },
      { key: 'forms', targets: ['mmn-form-memory'], tab: 2 }
    ]
  }
];

/** Visite de la page affichée, y compris depuis ses sous-pages (/recorder/tags, /spy/results) */
export function tourForUrl(url: string): GuideTour | undefined {
  const path = url.split(/[?#]/)[0];
  return GUIDE_TOURS.find((tour) => path === tour.route || path.startsWith(`${tour.route}/`));
}
