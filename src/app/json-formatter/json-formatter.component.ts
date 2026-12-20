import { NgClass } from '@angular/common';
import { AfterViewInit, ChangeDetectionStrategy, Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { forceLinting } from '@codemirror/lint';
import { StateEffect } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { ExtendedModule } from '@ngbracket/ngx-layout/extended';
import { FlexModule } from '@ngbracket/ngx-layout/flex';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { jsonrepair } from 'jsonrepair';
import { createJSONEditor, JsonEditor, TextContent } from 'vanilla-jsoneditor';
import { ROUTE_ANIMATIONS_ELEMENTS } from '../core/animations/route.animations';
import { ChromeExtentionUtilsService } from '../core/utils/chrome-extention-utils.service';
import { JsonProblemBarComponent } from './problem-bar/json-problem-bar.component';
import { parseJsObject } from './utils/js-object';
import { jsonLint } from './utils/json-lint';
import { getExcerpt, JsonProblem } from './utils/json-problems';

/** Classe posée sur <body> en plein écran : masque la barre de navigation (cf. layout.component.scss) */
const FULLSCREEN_CLASS = 'mmn-fullscreen';
/** Clé de chrome.storage.session : JSON transmis par le panneau latéral à l'onglet qu'il ouvre */
const DRAFT_KEY = 'tuelloJsonDraft';

// Traductions anglais -> français pour vanilla-jsoneditor
const TRANSLATIONS_FR: Record<string, string> = {
  // Status bar
  Line: 'Ligne',
  Column: 'Colonne',
  Col: 'Col',
  column: 'colonne',
  line: 'ligne',
  selected: 'sélectionné(s)',
  characters: 'caractères',
  lines: 'lignes',
  // Messages de validation
  'validation error': 'erreur de validation',
  'validation errors': 'erreurs de validation',
  // Boutons et actions
  Apply: 'Appliquer',
  Cancel: 'Annuler',
  Format: 'Formater',
  'No thanks': 'Non merci',
  'Do you want to format the JSON?': 'Voulez-vous formater le JSON ?',
  'Format JSON: add proper indentation and new lines': "Formater le JSON : ajouter l'indentation et les retours à la ligne",
  'Close this message': 'Fermer ce message'
};

@Component({
  selector: 'mmn-json-formatter',
  templateUrl: './json-formatter.component.html',
  styleUrls: ['./json-formatter.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FlexModule, NgClass, ExtendedModule, JsonProblemBarComponent, MatButton, MatIcon, MatTooltip, TranslatePipe],
  host: {
    '[class.fullscreen]': 'fullscreen()',
    '(document:keydown.escape)': '$event.defaultPrevented || exitFullscreen()'
  }
})
export class JsonFormatterComponent implements AfterViewInit, OnDestroy {
  private snackBar = inject(MatSnackBar);
  private translate = inject(TranslateService);
  private chromeUtils = inject(ChromeExtentionUtilsService);

  routeAnimationsElements = ROUTE_ANIMATIONS_ELEMENTS;

  readonly fullscreen = signal(false);

  /** Dernière analyse du texte, et erreur affichée sous l'éditeur */
  private readonly analysis = signal<{ problems: JsonProblem[]; text: string }>({ problems: [], text: '' });
  readonly problems = computed(() => this.analysis().problems);
  private readonly requestedIndex = signal(0);
  readonly problemIndex = computed(() => Math.min(this.requestedIndex(), this.problems().length - 1));
  readonly problem = computed<JsonProblem | undefined>(() => this.problems()[this.problemIndex()]);
  readonly excerpt = computed(() => (this.problem() ? getExcerpt(this.analysis().text, this.problem()) : undefined));

  private jsonEditor: JsonEditor | null = null;
  /** Vue CodeMirror de l'éditeur : vanilla-jsoneditor ne permet ni d'y défiler, ni d'en situer les erreurs */
  private editorView: EditorView | null = null;
  private translationObserver: MutationObserver | null = null;

  /** Indique si le thème sombre est actif */
  isBlackTheme = false;

  ngAfterViewInit(): void {
    // Détection du thème sombre
    this.isBlackTheme = document.body.classList.contains('black-theme');

    this.initJsonEditor();
    this.initTranslationObserver();
    this.restoreDraft();
  }

  ngOnDestroy(): void {
    if (this.fullscreen()) {
      this.setFullscreen(false);
    }
    this.jsonEditor?.destroy();
    this.translationObserver?.disconnect();
  }

  /**
   * Initialise l'éditeur JSON avec vanilla-jsoneditor
   */
  private initJsonEditor(): void {
    const container = document.getElementById('jsonEditorContainer');
    if (!container) return;

    this.jsonEditor = createJSONEditor({
      target: container,
      props: {
        content: { text: '' },
        mode: 'text',
        mainMenuBar: false,
        navigationBar: false,
        statusBar: true,
        indentation: 2
      }
    });

    this.editorView = EditorView.findFromDOM(container);
    this.editorView?.dispatch({
      effects: StateEffect.appendConfig.of([
        // L'éditeur ne laisse pas sortir ses touches. Ajouté en dernier, ce raccourci ne sert
        // que si Échap n'a rien eu à fermer avant (recherche, complétion, sélection)
        keymap.of([{ key: 'Escape', run: () => this.exitFullscreen() }]),
        jsonLint({
          getMessage: (problem) => this.translate.instant(`mmn.json-formatter.problem.${problem.code}`, problem.params),
          onAnalyzed: (problems, text) => this.analysis.set({ problems, text }),
          onDocumentPasted: () => {
            this.analyzeNow();
            if (this.problems().length > 0) {
              this.showProblem(0);
            }
          }
        })
      ])
    });
  }

  /** Analyse le texte sans attendre la fin de la saisie */
  private analyzeNow(): void {
    if (this.editorView) {
      forceLinting(this.editorView);
    }
  }

  /** Affiche une erreur et place le curseur à l'endroit à corriger */
  showProblem(index: number): void {
    // Le texte a pu changer depuis la dernière analyse
    this.analyzeNow();
    this.requestedIndex.set(index);
    const problem = this.problem();
    if (!problem || !this.editorView) return;
    this.editorView.dispatch({
      selection: { anchor: problem.from, head: problem.to },
      effects: EditorView.scrollIntoView(problem.from, { y: 'center' })
    });
    this.editorView.focus();
  }

  private translationTimeout: ReturnType<typeof setTimeout> | null = null;

  /**
   * Initialise l'observateur pour traduire les textes de l'éditeur
   */
  private initTranslationObserver(): void {
    const container = document.getElementById('jsonEditorContainer');
    if (!container) return;

    // Observer les changements dans le DOM pour traduire les textes
    this.translationObserver = new MutationObserver(() => {
      if (this.translate.currentLang === 'fr') {
        this.debouncedTranslate(container);
      }
    });

    this.translationObserver.observe(container, {
      childList: true,
      subtree: true
    });

    // Traduction initiale
    if (this.translate.currentLang === 'fr') {
      setTimeout(() => this.translateEditorTexts(container), 200);
    }

    // Observer les changements de langue
    this.translate.onLangChange.subscribe(() => {
      if (this.translate.currentLang === 'fr') {
        this.translateEditorTexts(container);
      }
    });
  }

  /**
   * Debounce la traduction pour éviter les boucles infinies
   */
  private debouncedTranslate(container: HTMLElement): void {
    if (this.translationTimeout) {
      clearTimeout(this.translationTimeout);
    }
    this.translationTimeout = setTimeout(() => {
      this.translateEditorTexts(container);
    }, 50);
  }

  /**
   * Traduit les textes de l'éditeur en français
   */
  private translateEditorTexts(container: HTMLElement): void {
    // Désactiver temporairement l'observer
    this.translationObserver?.disconnect();

    // Trier par longueur décroissante pour éviter les remplacements partiels
    const sortedEntries = Object.entries(TRANSLATIONS_FR).sort((a, b) => b[0].length - a[0].length);

    const translateString = (text: string): string => {
      let result = text;
      for (const [en, fr] of sortedEntries) {
        if (result.includes(en)) {
          result = result.replace(new RegExp(en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), fr);
        }
      }
      return result;
    };

    const translateText = (element: Element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, null);
      let node: Text | null;
      while ((node = walker.nextNode() as Text)) {
        const text = node.textContent || '';
        const translated = translateString(text);
        if (translated !== text) {
          node.textContent = translated;
        }
      }
    };

    // Traduire la barre de statut, les messages et les boutons
    const statusBar = container.querySelector('.jse-status-bar');
    const messages = container.querySelectorAll('.jse-message');
    const buttons = container.querySelectorAll('.jse-button');

    if (statusBar) translateText(statusBar);
    messages.forEach((msg) => translateText(msg));
    buttons.forEach((btn) => {
      translateText(btn);
      // Traduire aussi l'attribut title
      const title = btn.getAttribute('title');
      if (title) {
        const translatedTitle = translateString(title);
        if (translatedTitle !== title) {
          btn.setAttribute('title', translatedTitle);
        }
      }
    });

    // Réactiver l'observer
    this.translationObserver?.observe(container, {
      childList: true,
      subtree: true
    });
  }

  /**
   * Récupère le contenu texte de l'éditeur
   */
  private getEditorText(): string {
    if (!this.jsonEditor) return '';
    const content = this.jsonEditor.get() as TextContent;
    return content.text || '';
  }

  /**
   * Définit le contenu texte de l'éditeur
   */
  private setEditorText(text: string): void {
    // update() et non set(), qui recrée l'éditeur : l'annulation (Ctrl+Z) reste possible
    this.jsonEditor?.update({ text });
    this.analyzeNow();
  }

  /**
   * Formate le JSON avec indentation ; un objet JavaScript copié depuis du code est converti
   */
  beautifyJson(): void {
    const text = this.getEditorText();
    if (!text.trim()) return;

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = parseJsObject(text);
      if (json === undefined) {
        this.snackBar.open(this.translate.instant('mmn.json-formatter.json.invalid'), '', { duration: 2000 });
        this.showProblem(0);
        return;
      }
      this.snackBar.open(this.translate.instant('mmn.json-formatter.json.converted'), '', { duration: 3000 });
    }
    this.setEditorText(JSON.stringify(json, null, 2));
  }

  /** Répare le JSON : caractères manquants trouvés par l'analyse s'ils suffisent, sinon réparation générale */
  repairJson(): void {
    const text = this.getEditorText();
    try {
      this.setEditorText(this.insertMissing(text) ?? jsonrepair(text));
      this.snackBar.open(this.translate.instant('mmn.json-formatter.repair.done'), '', { duration: 3000 });
    } catch {
      this.snackBar.open(this.translate.instant('mmn.json-formatter.repair.failed'), '', { duration: 3000 });
    }
  }

  /**
   * Ajoute les caractères manquants, si cela suffit à rendre le JSON valide. jsonrepair, lui,
   * ferme en fin de document un bloc oublié au milieu et refuse un fragment sans accolades.
   */
  private insertMissing(text: string): string | undefined {
    const { problems, text: analyzedText } = this.analysis();
    if (analyzedText !== text || problems.some(({ insert }) => insert === undefined)) return undefined;
    const fixed = problems.reduceRight((result, { from, to, insert }) => result.slice(0, from) + insert + result.slice(to), text);
    try {
      JSON.parse(fixed);
      return fixed;
    } catch {
      return undefined;
    }
  }

  /**
   * Copie le contenu dans le presse-papier
   */
  async copyToClipboard(): Promise<void> {
    try {
      const text = this.getEditorText();
      await navigator.clipboard.writeText(text);
      this.snackBar.open(this.translate.instant('mmn.json-formatter.button.copied'), '', { duration: 1000 });
    } catch (e) {
      console.error('Tuello: Erreur lors de la copie dans le presse-papier', e);
    }
  }

  /**
   * Vide l'éditeur
   */
  cleanInputText(): void {
    this.setEditorText('');
  }

  toggleFullscreen(): void {
    // Le panneau latéral de Chrome ne peut pas s'agrandir : l'éditeur s'ouvre dans un onglet
    if (this.chromeUtils.isSidePanel && !this.fullscreen()) {
      this.openInTab().catch((error) => {
        console.warn("Tuello: ouverture de l'éditeur JSON dans un onglet impossible", error);
        this.setFullscreen(true);
      });
      return;
    }
    this.setFullscreen(!this.fullscreen());
    this.editorView?.focus();
  }

  /** Faux si l'éditeur n'était pas en plein écran */
  exitFullscreen(): boolean {
    if (!this.fullscreen()) return false;
    this.setFullscreen(false);
    return true;
  }

  private setFullscreen(fullscreen: boolean): void {
    this.fullscreen.set(fullscreen);
    document.body.classList.toggle(FULLSCREEN_CLASS, fullscreen);
    if (this.chromeUtils.isSidePanel || this.chromeUtils.isStandaloneTab) return;

    // L'app tourne dans une iframe de la page : c'est au content script de l'agrandir
    chrome.tabs.getCurrent((tab) => {
      if (tab?.id) {
        chrome.tabs.sendMessage(tab.id, { action: 'SET_FULLSCREEN', value: fullscreen }, { frameId: 0 }, () => {
          if (chrome.runtime.lastError) {
            console.warn('Tuello:', chrome.runtime.lastError.message);
          }
        });
      }
    });
  }

  /** Ouvre le formateur en plein écran dans un onglet, avec le JSON en cours */
  private async openInTab(): Promise<void> {
    // Stockage de session : en mémoire seulement, le JSON n'est pas écrit sur le disque
    await chrome.storage.session.set({ [DRAFT_KEY]: this.getEditorText() });
    await chrome.storage.local.set({ tuelloCurrentRoute: '/json-formatter' });
    await chrome.tabs.create({ url: chrome.runtime.getURL('index.html') });
  }

  /** Reprend le JSON transmis par le panneau latéral */
  private async restoreDraft(): Promise<void> {
    if (!this.chromeUtils.isStandaloneTab) return;
    const draft = (await chrome.storage.session.get([DRAFT_KEY]))[DRAFT_KEY];
    if (typeof draft !== 'string') return;
    await chrome.storage.session.remove(DRAFT_KEY);
    this.setFullscreen(true);
    this.setEditorText(draft);
  }
}
