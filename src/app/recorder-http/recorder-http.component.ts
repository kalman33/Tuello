import { MatMenuModule } from '@angular/material/menu';
import { NgClass } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, OnDestroy, OnInit, ViewChild, ViewEncapsulation } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormField } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatOption, MatSelect } from '@angular/material/select';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { take } from 'rxjs';
import { bodyConditionKey, bodyMatchWeight, mockDuplicateKey } from 'chrome/src/utils/bodyMatch';
import { ContextMenuItem, createJSONEditor, JSONContent, JsonEditor, RenderContextMenuContext } from 'vanilla-jsoneditor';
import { ROUTE_ANIMATIONS_ELEMENTS } from '../core/animations/route.animations';
import { ConfirmDialogComponent } from '../core/confirmation-dialog/confirmation-dialog.component';
import { BodyConditionDialogComponent, BodyConditionDialogData, BodyConditionDialogMode, BodyConditionDialogResult } from './body-condition-dialog/body-condition-dialog.component';
import { ExportComponent } from './export/export.component';
import { ImportDialogComponent, ImportMode } from './import-dialog/import-dialog.component';
import { parseMocks } from './import-dialog/parse-mocks';
import { MockProfile } from './models/mock-profile';
import { ProfilesDialogComponent } from './profiles-dialog/profiles-dialog.component';
import { TagElement } from './models/TagElement';
import { MockProfilesService } from './services/mock-profiles.service';
import { RecorderHttpService } from './services/recorder-http.service';
import { TagsService } from './services/tags.service';
import { RecorderHttpSettingsComponent } from './settings/recorder-http-settings.component';

/** Délai d'inactivité avant de persister les modifications faites dans l'éditeur JSON */
const SAVE_DEBOUNCE_MS = 500;

@Component({
  selector: 'mmn-recorder-http',
  templateUrl: './recorder-http.component.html',
  styleUrls: ['./recorder-http.component.scss'],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatMenuModule, FormsModule, NgClass, MatButton, MatIconButton, MatIcon, MatTooltip, MatSlideToggle, MatFormField, MatSelect, MatOption, TranslatePipe]
})
export class RecorderHttpComponent implements OnInit, OnDestroy {
  constructor(
    private dialog: MatDialog,
    private infoBar: MatSnackBar,
    private recorderService: RecorderHttpService,
    private mockProfilesService: MockProfilesService,
    private translate: TranslateService,
    private ref: ChangeDetectorRef,
    private router: Router,
    private tagsService: TagsService
  ) {}

  @ViewChild('fileInput') fileInput: ElementRef;

  // Json Editor
  options: any;
  jsonEditorTree: JsonEditor;
  isBlackTheme = false;

  routeAnimationsElements = ROUTE_ANIMATIONS_ELEMENTS;

  httpMockActivated: boolean;
  httpRecordActivated: boolean;
  private debounceTimeoutId: ReturnType<typeof setTimeout> | null = null;
  private chromeMessageListener: (message: any, sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => void;
  private importMode: ImportMode = 'replace';
  private saveDebounceId: ReturnType<typeof setTimeout> | null = null;
  records;
  showEmptyEditor = false;

  // Profils
  profiles: MockProfile[] = [];
  activeProfileId: string | null = null;

  // Indices des doublons
  private duplicateIndices = new Set<number>();

  // Observer pour personnaliser les labels des nœuds collapsés
  private customLabelObserver: MutationObserver | null = null;
  private labelDebounceId: ReturnType<typeof setTimeout> | null = null;

  /**
   * Retourne le handler onClassName. Utilise une arrow function pour capturer `this`.
   */
  private onClassNameHandler = (path: (string | number)[], value: any): string | undefined => {
    // Détecter si c'est une entrée dupliquée (au niveau racine du tableau)
    if (path.length === 1 && typeof value === 'object' && value !== null) {
      const index = typeof path[0] === 'number' ? path[0] : parseInt(path[0] as string, 10);
      if (!isNaN(index) && this.duplicateIndices.has(index)) {
        return 'http-row-duplicate';
      }
      // Mock qui ne répond que pour certains body de requête
      if (bodyMatchWeight((value as { bodyMatch?: unknown }).bodyMatch) > 0) {
        return 'http-row-conditional';
      }
    }

    // Colorer la valeur httpCode elle-même
    if (path[path.length - 1] === 'httpCode') {
      if (value.toString().startsWith('5')) {
        return 'server-error-http-response';
      }
      if (value.toString().startsWith('4')) {
        return 'client-error-http-response';
      }
      return undefined;
    }

    // Colorer toute la ligne (entrée du tableau) selon son httpCode
    if (path.length === 1 && typeof value === 'object' && value !== null) {
      const httpCode = value.httpCode;
      if (httpCode !== undefined && httpCode !== null) {
        const codeStr = httpCode.toString();
        if (codeStr.startsWith('5')) {
          return 'http-row-error-5xx';
        }
        if (codeStr.startsWith('4')) {
          return 'http-row-error-4xx';
        }
      }
    }

    return undefined;
  };

  ngOnInit() {
    // Vérifier si body a la classe 'black-theme'
    this.isBlackTheme = document.body.classList.contains('black-theme');

    chrome.storage.local.get(['httpMock', 'httpRecord'], (results: Record<string, any>) => {
      this.httpRecordActivated = results['httpRecord'];
      this.httpMockActivated = results['httpMock'];
      this.ref.detectChanges();
    });

    // Migration et chargement des profils
    this.initProfiles();

    this.chromeMessageListener = (message, sender, sendResponse) => {
      // Ce listener reçoit tous les messages de l'extension, y compris ceux
      // adressés au background : ne répondre qu'aux siens, sinon le canal est
      // fermé avant que le destinataire réel ait répondu.
      if (!message.refresh) {
        return false;
      }
      this.gererRefresh();
      sendResponse();
      return true;
    };
    chrome.runtime.onMessage.addListener(this.chromeMessageListener);
  }

  ngOnDestroy(): void {
    // Suppression du listener Chrome pour éviter les fuites mémoire
    if (this.chromeMessageListener) {
      chrome.runtime.onMessage.removeListener(this.chromeMessageListener);
    }
    // Nettoyage du timeout de debounce
    if (this.debounceTimeoutId) {
      clearTimeout(this.debounceTimeoutId);
    }
    // Ne pas perdre une édition en cours de debounce si l'utilisateur quitte l'écran
    if (this.saveDebounceId) {
      clearTimeout(this.saveDebounceId);
      this.saveDebounceId = null;
      this.flushPendingSave();
    }
    if (this.customLabelObserver) {
      this.customLabelObserver.disconnect();
    }
    if (this.labelDebounceId) {
      clearTimeout(this.labelDebounceId);
    }
    if (this.jsonEditorTree) {
      this.jsonEditorTree.destroy();
    }
  }

  async refresh() {
    // recupération des enregistrements (avec décompression LZ)
    try {
      const records = await this.recorderService.getJsonRecords();
      // .filter(Boolean) : une lecture concurrente avec une écriture en cours côté
      // storage peut renvoyer des trous (entrées null/undefined) dans le tableau.
      this.records = Array.isArray(records) ? records.filter(Boolean) : [];
      this.detectDuplicates(this.records);
      // Passer une copie du tableau pour forcer le re-render complet (y compris éléments collapsed)
      this.jsonEditorTree?.update({ json: [...this.records] });
      this.ref.detectChanges();
    } catch (e) {
      this.jsonEditorTree?.update({ json: [] });
      this.ref.detectChanges();
    }
  }

  /**
   * Détecte les doublons dans les mocks : même URL, même méthode HTTP et même condition
   * sur le body (cf. mockDuplicateKey, clé partagée avec le dédoublonnage à l'enregistrement).
   * Le mock effectivement servi est le PREMIER de la liste (httpmanager parcourt le
   * tableau dans l'ordre, et l'enregistrement place le plus récent en tête) : ce sont
   * donc tous les suivants qui sont signalés comme doublons.
   * Ne sont PAS des doublons, car httpmanager les départage :
   *  - un mock sans méthode et un mock POST de la même URL (la méthode exacte prime,
   *    le mock sans méthode répond aux autres verbes) ;
   *  - deux mocks de même méthode avec des conditions sur le body différentes, ou un
   *    mock conditionnel et le mock par défaut (sans condition).
   */
  private detectDuplicates(records: any) {
    this.duplicateIndices.clear();

    if (!Array.isArray(records)) {
      return;
    }

    // Une seule passe : la première occurrence d'une clé est celle qui sera utilisée
    const seen = new Set<string>();
    records.forEach((record, index) => {
      if (!record || !record.key) {
        return;
      }
      const duplicateKey = mockDuplicateKey(record);
      if (seen.has(duplicateKey)) {
        this.duplicateIndices.add(index);
      }
      seen.add(duplicateKey);
    });
  }

  /**
   * Ouvre la saisie de la condition sur le body du mock d'index `index` :
   *  - 'duplicate' : insère juste après une copie portant la condition saisie ;
   *  - 'edit' : remplace (ou supprime) la condition du mock lui-même.
   * `bodyMatch` est placé juste après la méthode pour rester visible dans l'arbre.
   */
  private openBodyConditionDialog(index: number, mode: BodyConditionDialogMode) {
    const json = (this.jsonEditorTree.get() as JSONContent).json;
    if (!Array.isArray(json) || !json[index] || typeof json[index] !== 'object') return;
    const mock = json[index];

    // Conditions déjà portées par les autres mocks de même URL + méthode
    const sameTarget = (other: any) => other && other.key === mock.key && (other.method || '').toUpperCase() === (mock.method || '').toUpperCase();
    const existingConditionKeys = json
      .filter((other, otherIndex) => sameTarget(other) && !(mode === 'edit' && otherIndex === index))
      .map((other) => bodyConditionKey(other.bodyMatch))
      .filter((conditionKey) => conditionKey !== '');

    const data: BodyConditionDialogData = { mode, key: mock.key, method: mock.method, condition: mock.bodyMatch, existingConditionKeys };
    this.dialog
      .open<BodyConditionDialogComponent, BodyConditionDialogData, BodyConditionDialogResult>(BodyConditionDialogComponent, { width: '560px', data })
      .afterClosed()
      .pipe(take(1))
      .subscribe((result) => {
        if (!result) return;
        // Relire l'éditeur : le contenu a pu changer pendant que le dialogue était ouvert
        const current = (this.jsonEditorTree.get() as JSONContent).json;
        if (!Array.isArray(current) || current[index]?.key !== mock.key) return;

        const { key, method, bodyMatch, ...rest } = structuredClone(current[index]);
        const withCondition: any = { key, method, ...(result.condition === null ? {} : { bodyMatch: result.condition }), ...rest };
        if (withCondition.method === undefined) delete withCondition.method;

        const targetIndex = mode === 'duplicate' ? index + 1 : index;
        const updated = mode === 'duplicate' ? [...current.slice(0, index + 1), withCondition, ...current.slice(index + 1)] : current.map((record, i) => (i === index ? withCondition : record));

        this.jsonEditorTree.update({ json: updated });
        if (result.condition !== null) {
          this.jsonEditorTree.expand([String(targetIndex)], (relativePath) => relativePath.length === 0 || relativePath[0] === 'bodyMatch');
          this.jsonEditorTree.scrollTo([String(targetIndex), 'bodyMatch']).catch(() => undefined);
        }
        this.updateData();

        const doneKey = mode === 'duplicate' ? 'duplicateWithBodyCondition.done' : result.condition === null ? 'editBodyCondition.removed' : 'editBodyCondition.done';
        this.infoBar.open(this.translate.instant(`mmn.jsoneditor.menu.${doneKey}`), '', {
          duration: 4000,
          verticalPosition: 'top'
        });
      });
  }

  gererRefresh() {
    // Annuler le timeout précédent s'il existe (debounce)
    if (this.debounceTimeoutId) {
      clearTimeout(this.debounceTimeoutId);
    }

    // Attendre 300ms avant de traiter l'événement
    this.debounceTimeoutId = setTimeout(() => {
      this.refresh();
      this.debounceTimeoutId = null;
    }, 300);
  }

  /**
   * initialisation du jsoneditor
   */
  private initJsonEditor() {
    let options = {
      mode: 'tree', // Modes disponibles : "tree", "text", "view"
      indentation: 2, // Indentation pour le mode code
      mainMenuBar: true, // Afficher la barre d'outils
      navigationBar: true, // Activer la navigation JSON
      readOnly: false, // Permettre l'édition
      statusBar: false // Afficher la barre de statut
    };

    // init du jsoneditor
    this.jsonEditorTree = createJSONEditor({
      target: document.getElementById('jsonEditorTree'),
      props: {
        content: { json: [] },
        options,
        onRenderMenu: (items, context) => items.filter((item) => !item.text && item.type !== 'separator' && item.className !== 'jse-transform'),
        onClassName: this.onClassNameHandler,
        onChange: () => {
          this.scheduleUpdateData();
        },
        onRenderContextMenu: (items: ContextMenuItem[], context: RenderContextMenuContext) => {
          // On supprime le separator ainsi que le bloc couper/copier/coller
          items.splice(1, 2);

          const path = context.selection?.['path'];
          if (!path || path.length < 1) return items;

          // Menu "Dupliquer avec condition sur le body" : sur un mock ou n'importe lequel de ses champs
          const mockIndex = typeof path[0] === 'number' ? path[0] : parseInt(String(path[0]), 10);
          const bodyConditionMenus: ContextMenuItem[] = [];
          if (!isNaN(mockIndex)) {
            const currentMock = ((this.jsonEditorTree.get() as JSONContent).json as any[])?.[mockIndex];
            bodyConditionMenus.push({
              type: 'button',
              text: this.translate.instant('mmn.jsoneditor.menu.duplicateWithBodyCondition'),
              title: this.translate.instant('mmn.jsoneditor.menu.duplicateWithBodyCondition.title'),
              disabled: false,
              onClick: () => this.openBodyConditionDialog(mockIndex, 'duplicate')
            });
            // Modifier : seulement sur un mock qui porte déjà une condition
            if (bodyMatchWeight(currentMock?.bodyMatch) > 0) {
              bodyConditionMenus.push({
                type: 'button',
                text: this.translate.instant('mmn.jsoneditor.menu.editBodyCondition'),
                title: this.translate.instant('mmn.jsoneditor.menu.editBodyCondition.title'),
                disabled: false,
                onClick: () => this.openBodyConditionDialog(mockIndex, 'edit')
              });
            }
          }

          if (path.length < 2) {
            if (bodyConditionMenus.length) items.push({ type: 'separator' }, ...bodyConditionMenus);
            return items;
          }

          // Vérifie si on est sur 'response' ou sur une clé enfant de 'response'
          const isOnResponse = path[path.length - 1] === 'response';
          const isInsideResponse = path.includes('response') && path.length > 2;

          let menuClearResponse, menuAddTag;

          // Menu "Vider la réponse" : uniquement sur response
          if (isOnResponse) {
            menuClearResponse = {
              type: 'row',
              text: this.translate.instant('mmn.jsoneditor.menu.clearResponse'),
              title: this.translate.instant('mmn.jsoneditor.menu.clearResponse.title'),
              disabled: false,
              onClick: () => {
                const json = (this.jsonEditorTree.get() as JSONContent).json;
                if (json && Array.isArray(json)) {
                  const target = json[path[0]][path[1]];
                  json[path[0]][path[1]] = Array.isArray(target) ? [] : {};
                  this.jsonEditorTree.update({ json: json });
                  this.ref.detectChanges();
                  this.updateData();
                }
              }
            };
          }

          // Menu "Ajouter un tag" : sur response ou sur une clé enfant de response
          if (isOnResponse || isInsideResponse) {
            // Construit le chemin JSON depuis response (ex: "response.data.id" ou juste "response")
            const responseIndex = path.indexOf('response');
            const jsonKeyPath = path.slice(responseIndex).join('.');
            const displayKey = path[path.length - 1];

            menuAddTag = {
              type: 'row',
              text: this.translate.instant('mmn.jsoneditor.menu.addTag'),
              title: this.translate.instant('mmn.jsoneditor.menu.addTag.title'),
              disabled: false,
              onClick: () => {
                const json = (this.jsonEditorTree.get() as JSONContent).json;
                if (json && Array.isArray(json)) {
                  const api = json[path[0]];
                  if (api) {
                    const element: TagElement = {
                      httpKey: api.key,
                      jsonKey: jsonKeyPath,
                      display: String(displayKey)
                    };
                    this.tagsService.addTagElement(element);
                  }
                }
              }
            };
          }

          if (menuClearResponse || menuAddTag || bodyConditionMenus.length) {
            items.push({ type: 'separator' });
            if (menuClearResponse) items.push(menuClearResponse);
            if (menuAddTag) items.push(menuAddTag);
            items.push(...bodyConditionMenus);
          }

          return items;
        }
      }
    });

    try {
      this.records = Array.isArray(this.records) ? this.records.filter(Boolean) : [];
      this.detectDuplicates(this.records);
      // Passer une copie du tableau pour forcer le re-render complet
      this.jsonEditorTree.update({ json: [...this.records] });
      this.ref.detectChanges();
    } catch (e) {
      this.jsonEditorTree.update({ json: [] });
      this.ref.detectChanges();
    }

    this.setupCollapsedLabelsObserver();
  }

  /**
   * Efface les enregistrements stockés dans le servcie recorderService et
   * vide le composant jsoneditor
   */
  effacerEnregistrements() {
    const dialogRef = this.dialog.open(ConfirmDialogComponent, {
      width: '350px',
      data: { message: this.translate.instant('mmn.recorder-http.button.delete.message') }
    });

    dialogRef
      .afterClosed()
      .pipe(take(1))
      .subscribe(async (result) => {
        if (!result) {
          return;
        }
        try {
          await this.recorderService.reset();
          this.jsonEditorTree.update({ json: [] });
          this.showEmptyEditor = false;
          this.records = [];
          this.detectDuplicates(this.records);
          this.ref.detectChanges();
          // Sans cette notification, les pages ouvertes continuent de servir les
          // mocks supprimés jusqu'à leur prochain rechargement.
          this.notifyRecordsChange();
        } catch (e) {
          console.error("Tuello: Erreur lors de l'effacement des enregistrements", e);
          this.infoBar.open(this.translate.instant('mmn.recorder-http.button.delete.error'), '', {
            duration: 2000,
            verticalPosition: 'top'
          });
          this.ref.detectChanges();
        }
      });
  }

  /**
   * Permet d'activer les mock http
   */
  toggleHttpMock() {
    if (this.httpRecordActivated) {
      this.httpRecordActivated = false;
      chrome.storage.local.set({ httpRecord: false });
    }
    chrome.storage.local.set({ httpMock: this.httpMockActivated });
    chrome.runtime.sendMessage({ action: 'HTTP_MOCK_STATE', value: this.httpMockActivated }, () => {
      if (chrome.runtime.lastError) {
        console.warn('Tuello:', chrome.runtime.lastError.message);
      }
    });
    if (this.httpMockActivated) {
      chrome.runtime.sendMessage({ action: 'HTTP_RECORD_STATE', value: false }, () => {
        if (chrome.runtime.lastError) {
          console.warn('Tuello:', chrome.runtime.lastError.message);
        }
      });
    }
  }

  /**
   * Permet d'activer le mode enregistrement
   */
  toggleHttpRecord() {
    if (this.httpMockActivated) {
      this.httpMockActivated = false;
      chrome.storage.local.set({ httpMock: false });
    }
    chrome.storage.local.set({ httpRecord: this.httpRecordActivated });
    chrome.runtime.sendMessage({ action: 'HTTP_RECORD_STATE', value: this.httpRecordActivated }, () => {
      if (chrome.runtime.lastError) {
        console.warn('Tuello:', chrome.runtime.lastError.message);
      }
    });
    if (this.httpRecordActivated) {
      chrome.runtime.sendMessage({ action: 'HTTP_MOCK_STATE', value: false }, () => {
        if (chrome.runtime.lastError) {
          console.warn('Tuello:', chrome.runtime.lastError.message);
        }
      });
    }
  }

  /**
   * Permet de copier dans le presse-papier
   */
  async copyToClipboard() {
    try {
      const jsonData = this.jsonEditorTree.get() as JSONContent;
      const text = JSON.stringify(jsonData.json);
      await navigator.clipboard.writeText(text);
      this.infoBar.open(this.translate.instant('mmn.recorder-http.button.copied'), '', { duration: 1000 });
    } catch (e) {
      console.error('Tuello: Erreur lors de la copie dans le presse-papier', e);
    }
  }

  /**
   * Regroupe les modifications successives de l'éditeur : chaque frappe déclenchait
   * sinon une compression LZ + une écriture de tout le tableau dans chrome.storage,
   * puis un broadcast aux pages ouvertes (qui reconstruisent leur index de mocks).
   */
  private scheduleUpdateData() {
    if (this.saveDebounceId) {
      clearTimeout(this.saveDebounceId);
    }
    this.saveDebounceId = setTimeout(() => {
      this.saveDebounceId = null;
      this.updateData();
    }, SAVE_DEBOUNCE_MS);
  }

  /** Enregistre tout de suite, dans le profil actif, l'édition que scheduleUpdateData retardait */
  private async savePendingEdit(): Promise<void> {
    if (!this.saveDebounceId) {
      return;
    }
    clearTimeout(this.saveDebounceId);
    this.saveDebounceId = null;
    await this.updateData();
  }

  /**
   * Persiste l'état courant de l'éditeur sans toucher à la vue : appelée à la
   * destruction du composant, où un detectChanges() lèverait une erreur.
   */
  private flushPendingSave(): void {
    try {
      const jsonData = this.jsonEditorTree?.get() as JSONContent;
      if (jsonData?.json) {
        const records = Array.isArray(jsonData.json) ? jsonData.json.filter((r) => r !== undefined) : jsonData.json;
        this.recorderService.saveToLocalStorage(records).then(() => this.notifyRecordsChange());
      }
    } catch (e) {
      console.warn('Tuello: sauvegarde finale des mocks impossible', e);
    }
  }

  /**
   * Permet de mettre à jour les données si le json est valide
   */
  async updateData() {
    const jsonData = this.jsonEditorTree.get() as JSONContent;
    if (jsonData.json) {
      // Filtre les trous (entrées undefined) qui peuvent apparaître dans l'état
      // interne du jsoneditor, pour ne jamais les persister dans le storage
      const sanitizedJson = Array.isArray(jsonData.json) ? jsonData.json.filter((r) => r !== undefined) : jsonData.json;
      this.records = sanitizedJson;
      // Détecter les doublons après modification
      this.detectDuplicates(sanitizedJson);
      // Force un re-render complet pour que onClassName soit rappelé sur tous les éléments
      // Le spread operator seul ne suffit pas car vanilla-jsoneditor compare les données
      this.forceRefreshEditor();
      // Sauvegarder l'objet directement (pas une chaîne JSON) pour que recordHttpListener
      // puisse correctement vérifier Array.isArray()
      await this.recorderService.saveToLocalStorage(sanitizedJson);
      this.notifyRecordsChange();
      this.ref.detectChanges();
    } else {
      this.infoBar.open('Json invalide', '', {
        duration: 2000,
        verticalPosition: 'top'
      });
      this.ref.detectChanges();
    }
  }

  /**
   * Force le recalcul des classes CSS sans perdre l'état d'expansion.
   * Combine updateProps avec refresh() pour garantir le recalcul.
   */
  private forceRefreshEditor() {
    // Passer directement la référence de la méthode pour forcer la mise à jour de la prop
    this.jsonEditorTree.updateProps({ onClassName: this.onClassNameHandler });
    // Forcer le refresh pour que les classes soient recalculées
    this.jsonEditorTree.refresh();
  }

  /**
   * Met en place un MutationObserver pour remplacer le texte "N props" des nœuds
   * collapsés de niveau 1 (éléments directs du tableau racine) par l'index et l'URL
   * abrégée : ex. "4\n(.../api/books)"
   */
  private setupCollapsedLabelsObserver() {
    const container = document.getElementById('jsonEditorTree');
    if (!container) return;

    if (this.customLabelObserver) {
      this.customLabelObserver.disconnect();
    }

    this.customLabelObserver = new MutationObserver(() => {
      if (this.labelDebounceId) clearTimeout(this.labelDebounceId);
      this.labelDebounceId = setTimeout(() => {
        this.updateCollapsedLabels();
        this.labelDebounceId = null;
      }, 60);
    });

    this.customLabelObserver.observe(container, { childList: true, subtree: true });
    this.updateCollapsedLabels();
  }

  /**
   * Parcourt les boutons "N props" visibles dans le JSON editor et remplace leur
   * texte par "INDEX\n(URL abrégée)" pour les éléments de niveau 1 (racine).
   */
  private updateCollapsedLabels() {
    if (!this.records || !Array.isArray(this.records)) return;

    const container = document.getElementById('jsonEditorTree');
    if (!container) return;

    const metaButtons = container.querySelectorAll<HTMLButtonElement>('.jse-meta button');
    metaButtons.forEach((button) => {
      const nodeEl = button.closest<HTMLElement>('.jse-json-node');
      if (!nodeEl) return;

      // --level est posé en style inline par vanilla-jsoneditor (pas besoin de getComputedStyle)
      if (parseInt(nodeEl.style.getPropertyValue('--level'), 10) !== 1) return;

      const indexEl = nodeEl.querySelector<HTMLElement>('.jse-index');
      if (!indexEl) return;

      const index = parseInt(indexEl.textContent?.trim() ?? '', 10);
      if (isNaN(index) || index < 0 || index >= this.records.length) return;

      const record = this.records[index];
      if (!record?.key) return;

      const label = this.formatKeyLabel(record.key);
      // Guard : évite de déclencher une mutation DOM (et donc une boucle infinie)
      // si le texte est déjà correct
      if (button.textContent !== label) {
        button.textContent = label;
      }
    });
  }

  /**
   * Extrait les deux derniers segments du chemin d'une URL et les préfixe par "...".
   * Ex: "http://localhost:3000/api/books" → ".../api/books"
   *     "http://example.com/api/v1/items" → ".../v1/items"
   */
  private formatKeyLabel(key: string): string {
    try {
      const cleanKey = key.replace(/^###window\.location\.origin###\s*/, '');
      const fullKey = cleanKey.startsWith('http') ? cleanKey : `http://x${cleanKey}`;
      const pathname = new URL(fullKey).pathname;
      const segments = pathname.split('/').filter((s) => s.length > 0);
      if (segments.length === 0) return '...';
      if (segments.length <= 2) return `.../${segments.join('/')}`;
      return `.../${segments.slice(-2).join('/')}`;
    } catch {
      const parts = key.split('/').filter((s) => s.length > 0);
      if (parts.length <= 2) return `.../${parts.join('/')}`;
      return `.../${parts.slice(-2).join('/')}`;
    }
  }

  save() {
    const jsonData = this.jsonEditorTree.get() as JSONContent;
    this.dialog.open(ExportComponent, { data: jsonData.json });
  }

  public onChange(fileList: any): void {
    const file = fileList.target.files[0];
    // Bug fix : annuler si l'utilisateur ferme la boîte de dialogue sans choisir
    if (!file) {
      return;
    }
    const extension = file?.name?.split('.')?.pop()?.toLowerCase();
    const fileReader: FileReader = new FileReader();
    let jsonResult;
    fileReader.onloadend = (x) => {
      jsonResult = fileReader.result as string;

      // Le message de succès est affiché par applyImportedData, une fois le parsing
      // (asynchrone) réellement abouti : sinon un fichier invalide affichait
      // « import réussi » avant « erreur de parsing ».
      if (jsonResult && extension === 'json') {
        this.processJsonResult(jsonResult);
      } else {
        this.processNonJsonResult(jsonResult);
      }
    };
    fileReader.onerror = (event) => {
      this.infoBar.open(this.translate.instant('mmn.spy-http.import.message'), this.translate.instant('mmn.spy-http.import.error.action'), { duration: 2000 });
      fileReader.abort();
    };
    fileReader.readAsText(file);
  }

  processNonJsonResult(jsonResult: string) {
    const extracted = this.extraireFluxJSON(jsonResult);
    // Bug fix : abandonner si le format du fichier ne correspond pas
    if (!extracted) {
      this.infoBar.open('Tuello: Format de fichier non reconnu', '', { duration: 2000, verticalPosition: 'top' });
      return;
    }
    // Déférer le parsing JSON5 (potentiellement bloquant sur gros fichiers)
    // pour ne pas geler l'UI thread.
    setTimeout(() => {
      try {
        this.applyImportedData(parseMocks(extracted));
      } catch (e) {
        this.infoBar.open('Tuello: Erreur de parsing JSON', '', { duration: 2000, verticalPosition: 'top' });
      }
    }, 0);
  }

  processJsonResult(jsonResult: string) {
    // Déférer le parsing JSON5 (potentiellement bloquant sur gros fichiers)
    // pour ne pas geler l'UI thread.
    setTimeout(() => {
      try {
        this.applyImportedData(parseMocks(jsonResult));
      } catch (e) {
        this.infoBar.open('Tuello: Erreur de parsing JSON', '', { duration: 2000, verticalPosition: 'top' });
      }
    }, 0);
  }

  private applyImportedData(importedData: any[]) {
    let dataToApply: any[];

    if (this.importMode === 'add') {
      // Mode ajout : fusionner avec les données existantes sans doublons
      const currentData = (this.jsonEditorTree.get() as JSONContent).json;
      const existingRecords: any[] = Array.isArray(currentData) ? currentData : [];

      // Créer un Map avec les enregistrements existants (clé = méthode + key + condition sur
      // le body, pour qu'un GET et un POST, ou deux POST conditionnels, partageant la même
      // URL ne s'écrasent pas mutuellement)
      const mergeKey = mockDuplicateKey;
      const recordsMap = new Map<string, any>();
      for (const record of existingRecords) {
        if (record.key) {
          recordsMap.set(mergeKey(record), record);
        }
      }

      // Ajouter/Remplacer avec les données importées
      for (const record of importedData) {
        if (record.key) {
          recordsMap.set(mergeKey(record), record);
        }
      }

      // Convertir le Map en tableau
      dataToApply = Array.from(recordsMap.values());
    } else {
      // Mode remplacement : remplacer les données existantes
      dataToApply = importedData;
    }

    this.detectDuplicates(dataToApply);
    // Passer une copie du tableau pour forcer le re-render complet
    this.jsonEditorTree.update({ json: [...dataToApply] });
    this.ref.detectChanges();
    this.updateData();
    this.infoBar.open(this.translate.instant('mmn.spy-http.import.message'), this.translate.instant('mmn.spy-http.import.success.action'), { duration: 2000 });
  }

  selectFile() {
    const dialogRef = this.dialog.open(ImportDialogComponent, {
      width: '400px'
    });

    dialogRef
      .afterClosed()
      .pipe(take(1))
      .subscribe((result: ImportMode | undefined) => {
        if (result) {
          this.importMode = result;
          // Réinitialiser avant le clic pour autoriser la re-sélection du même fichier
          this.fileInput.nativeElement.value = '';
          this.fileInput.nativeElement.click();
        }
      });
  }

  addTags() {
    this.router.navigateByUrl('/recorder/tags', { skipLocationChange: true });
  }

  openSettings() {
    this.dialog.open(RecorderHttpSettingsComponent);
  }

  async initProfiles() {
    // Migration des anciens mocks si nécessaire
    await this.mockProfilesService.migrateFromLegacy();

    // Charger les profils
    this.profiles = await this.mockProfilesService.getProfiles();
    this.activeProfileId = await this.mockProfilesService.getActiveProfileId();

    // Charger les mocks du profil actif
    const activeProfile = await this.mockProfilesService.getActiveProfile();
    this.records = activeProfile?.mocks || [];

    // Initialiser l'éditeur JSON
    this.initJsonEditor();
    this.ref.detectChanges();
  }

  async onProfileChange(profileId: string) {
    // Une édition encore en attente appartient au profil que l'on quitte
    await this.savePendingEdit();
    await this.mockProfilesService.setActiveProfile(profileId);
    this.activeProfileId = profileId;

    // Relus depuis le storage : la liste chargée à l'ouverture ignore les mocks modifiés ou
    // enregistrés depuis, et les réécrivait par leur ancienne version au retour sur le profil.
    this.profiles = await this.mockProfilesService.getProfiles();
    const profile = this.profiles.find((p) => p.id === profileId);
    if (profile) {
      await this.applyProfile(profile);
    }
  }

  async openProfilesDialog() {
    // Le dialogue lit et réécrit les profils du storage
    await this.savePendingEdit();
    const dialogRef = this.dialog.open(ProfilesDialogComponent, {
      width: '400px'
    });

    dialogRef
      .afterClosed()
      .pipe(take(1))
      .subscribe(async (result) => {
        if (result?.action === 'switch') {
          // Recharger les profils et basculer
          this.profiles = await this.mockProfilesService.getProfiles();
          this.activeProfileId = result.profileId;

          const profile = this.profiles.find((p) => p.id === result.profileId);
          if (profile) {
            await this.applyProfile(profile);
          }
        } else {
          // Recharger la liste des profils et synchroniser l'id actif
          this.profiles = await this.mockProfilesService.getProfiles();
          this.activeProfileId = await this.mockProfilesService.getActiveProfileId();
          this.ref.detectChanges();
        }
      });
  }

  /**
   * Charge les mocks d'un profil dans l'éditeur et synchronise le stockage.
   */
  private async applyProfile(profile: MockProfile): Promise<void> {
    this.showEmptyEditor = false;
    this.records = profile.mocks || [];
    this.detectDuplicates(this.records);
    // Passer une copie du tableau pour forcer le re-render complet
    this.jsonEditorTree.update({ json: [...this.records] });
    this.ref.detectChanges();

    // Mettre à jour tuelloRecords pour que httpmanager utilise les nouveaux mocks
    await this.recorderService.saveToLocalStorage(this.records);

    // Notifier le changement pour httpmanager
    this.notifyRecordsChange();
  }

  /**
   * Prévient httpmanager (via le content script) que la liste des mocks a changé,
   * pour qu'il reconstruise son index sans attendre un rechargement de la page.
   */
  private notifyRecordsChange(): void {
    chrome.runtime.sendMessage({ action: 'MMA_RECORDS_CHANGE' }, () => {
      if (chrome.runtime.lastError) {
        console.warn('Tuello:', chrome.runtime.lastError.message);
      }
    });
  }

  private extraireFluxJSON(codeJS: string): string | null {
    // Expression régulière pour capturer la déclaration de la variable contenant le flux JSON
    const regex = /window(?:\.tuelloRecords|\['tuelloRecords'\])\s*=\s*(.*?); \/\/#ENDOFJSON#/s;

    // Recherche de la correspondance dans le code JavaScript
    const match = codeJS.match(regex);

    if (match && match[1]) {
      // Si une correspondance est trouvée, retourner la chaîne JSON capturée
      return match[1];
    } else {
      // Log un message d'erreur si aucune correspondance n'est trouvée
      console.error('Tuello: Variable contenant le flux JSON non trouvée');
      return null;
    }
  }
}
