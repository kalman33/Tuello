import { MatMenuModule } from '@angular/material/menu';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, NgZone, OnDestroy, OnInit, ViewChild, ViewEncapsulation } from '@angular/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ROUTE_ANIMATIONS_ELEMENTS } from '../core/animations/route.animations';

import { CdkDrag, CdkDragDrop, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { NgClass } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatOption, MatSelect } from '@angular/material/select';
import { MatDialog } from '@angular/material/dialog';
import { MatError, MatFormField } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatList, MatListItem, MatListItemIcon, MatListItemLine, MatListItemMeta, MatListItemTitle, MatNavList } from '@angular/material/list';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTab, MatTabGroup, MatTabLabel } from '@angular/material/tabs';
import { MatTooltip } from '@angular/material/tooltip';
import { Router, RouterLink } from '@angular/router';
import { ExtendedModule } from '@ngbracket/ngx-layout/extended';
import { FlexModule } from '@ngbracket/ngx-layout/flex';
import { MAC_MODIFIER_LABELS, MAC_MODIFIER_TITLES, resolvePlatform, TuelloPlatform } from 'chrome/src/utils/platform';
import { getKeyCode } from 'chrome/src/utils/utils';
import { buildResizeOnCurrentScreen } from 'chrome/src/utils/windowPlacement';
import { saveAs } from 'file-saver';
import { firstValueFrom, Subscription, take } from 'rxjs';
import { ConfirmDialogComponent } from '../core/confirmation-dialog/confirmation-dialog.component';
import { JsonViewerComponent } from '../core/json-viewer/json-viewer.component';
import { Scenario } from '../core/scenarios/scenario.models';
import { ScenarioStorageService } from '../core/scenarios/scenario-storage.service';
import { MosaicStorageService } from '../mosaic/services/mosaic-storage.service';
import { ChromeExtentionUtilsService } from '../core/utils/chrome-extention-utils.service';
import { formatDate } from '../core/utils/date-utils';
import { HttpReturn } from '../recorder-http/models/http.return';
import { ActionComponent } from './action/action.component';
import { COMPACTION_LEVELS, CompactionLevel, compactDelays, currentLevel, totalDelay } from './delay-compaction/delay-compaction';
import { ExportChoice, ExportDialogComponent, ExportDialogData } from './export-dialog/export-dialog.component';
import { findStartUrl, isLocalHost } from './playwright-export/playwright-export';
import { PlaywrightExportDialogComponent, PlaywrightExportDialogData } from './playwright-export/playwright-export-dialog.component';
import { Action } from './models/Action';
import { ActionType } from './models/ActionType';
import { RecordDialogComponent } from './record-dialog/record-dialog.component';
import { SaveScenarioDialogComponent, SaveScenarioDialogData } from './scenario-dialog/save-scenario-dialog.component';
import { PlayerService } from './services/player.service';
import { RecorderHistoryService } from './services/recorder-history.service';

@Component({
  selector: 'mmn-spy-http',
  templateUrl: './spy-http.component.html',
  encapsulation: ViewEncapsulation.None,
  styleUrls: ['./spy-http.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MatMenuModule,
    FlexModule,
    FormsModule,
    NgClass,
    ExtendedModule,
    MatButton,
    MatIconButton,
    MatSelect,
    MatOption,
    MatTooltip,
    MatIcon,
    MatTabGroup,
    MatTab,
    MatTabLabel,
    MatList,
    CdkDropList,
    MatListItem,
    MatListItemIcon,
    MatListItemTitle,
    MatListItemLine,
    MatListItemMeta,
    ActionComponent,
    CdkDrag,
    MatNavList,
    MatFormField,
    MatInput,
    MatError,
    RouterLink,
    TranslatePipe
  ]
})
export class SpyHttpComponent implements OnInit, OnDestroy {
  spyActif: boolean;
  /** Un rejeu est en cours (éventuellement en pause) : le bouton stop peut l'interrompre */
  playing = false;
  /** Durée du dernier rejeu terminé (ms), écrite par le player du background */
  playDurationMs: number | null = null;
  readonly compactionLevels = COMPACTION_LEVELS;
  actions: Action[];
  pausedAction = 0;
  screenshot = 'S';
  comment = 'C';
  captureImage = 'I';

  /** Libellés des touches de modification, adaptés au clavier de l'OS courant */
  platform: TuelloPlatform = 'other';
  altLabel = 'Alt';
  shiftLabel = 'Maj';
  altTooltip = '';
  shiftTooltip = '';
  platformHint = '';

  uiRecordListener;
  resumerPauseListener;
  private chromeMessageListener: (message: any, sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => void;
  private storageListener: (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void;

  jsonContent: string;

  showResults = false;

  scenarios: Scenario[] = [];
  private scenariosSubscription: Subscription;
  private langChangeSubscription: Subscription;

  @ViewChild('fileInput') fileInput: ElementRef;
  @ViewChild('tabGrp', { static: false })
  tabGrp: MatTabGroup;

  routeAnimationsElements = ROUTE_ANIMATIONS_ELEMENTS;

  constructor(
    private translate: TranslateService,
    public recorderHistoryService: RecorderHistoryService,
    private changeDetectorRef: ChangeDetectorRef,
    private snackBar: MatSnackBar,
    private translateService: TranslateService,
    public playerService: PlayerService,
    private chromeExtentionUtilsService: ChromeExtentionUtilsService,
    private router: Router,
    private ngZone: NgZone,
    private scenarioStorageService: ScenarioStorageService,
    private mosaicStorageService: MosaicStorageService,
    public dialog: MatDialog
  ) {}

  ngOnInit() {
    this.chromeMessageListener = (message, sender, sendResponse) => {
      // Ce listener reçoit tous les messages de l'extension, y compris ceux
      // adressés au background : ne répondre qu'aux siens, sinon le canal est
      // fermé avant que le destinataire réel ait répondu.
      if (message.action !== 'UI_RECORD_CHANGED') {
        return false;
      }
      this.ngZone.run(() => {
        this.recorderHistoryService.record = message.value;
        // Synchroniser les actions locales avec le record mis à jour
        this.actions = message.value?.actions ?? null;
        this.changeDetectorRef.detectChanges();
      });
      sendResponse();
      return true;
    };
    chrome.runtime.onMessage.addListener(this.chromeMessageListener);

    // Les libellés des touches dépendent de l'OS (⌥ / ⇧ sur macOS, Alt / Maj ailleurs)
    resolvePlatform().then((platform) => {
      this.platform = platform;
      this.updateKeyLabels();
      this.changeDetectorRef.detectChanges();
    });
    this.langChangeSubscription = this.translate.onLangChange.subscribe(() => {
      this.updateKeyLabels();
      this.changeDetectorRef.detectChanges();
    });

    // Le panneau est recréé à chaque navigation du scénario rejoué : l'état du rejeu
    // vit dans le storage, où le background le tient à jour.
    this.storageListener = (changes, areaName) => {
      if (areaName !== 'local' || (!changes['uiPlayActivated'] && !changes['uiPlayDurationMs'])) {
        return;
      }
      this.ngZone.run(() => {
        if (changes['uiPlayActivated']) {
          this.playing = !!changes['uiPlayActivated'].newValue;
          if (!this.playing) {
            this.playerService.pausedActionNumber = null;
          }
        }
        if (changes['uiPlayDurationMs']) {
          this.playDurationMs = (changes['uiPlayDurationMs'].newValue as number) ?? null;
        }
        this.changeDetectorRef.detectChanges();
      });
    };
    chrome.storage.onChanged.addListener(this.storageListener);

    chrome.storage.local.get(['uiRecordActivated', 'uiPlayActivated', 'uiPlayDurationMs', 'tuelloKeyboardShortcut'], (results: Record<string, any>) => {
      this.playing = !!results['uiPlayActivated'];
      this.playDurationMs = results['uiPlayDurationMs'] ?? null;
      if (results['uiRecordActivated']) {
        this.spyActif = true;
        // on previent background qui va prevenir contentscript qu'on a démarré le recording.
        // reset: false car l'enregistrement est déjà en cours : le panneau vient juste
        // d'être rouvert, il ne faut pas repartir d'un record vide.
        chrome.runtime.sendMessage(
          {
            action: 'START_UI_RECORDER',
            value: true,
            reset: false
          },
          () => {}
        );
      } else {
        this.spyActif = false;
      }

      if (results['tuelloKeyboardShortcut']) {
        this.screenshot = results['tuelloKeyboardShortcut']?.screenshot?.key || 'S';
        this.captureImage = results['tuelloKeyboardShortcut']?.captureImage?.key || 'I';
        this.comment = results['tuelloKeyboardShortcut']?.comment?.key || 'C';
      }
      this.changeDetectorRef.detectChanges();
    });

    this.scenariosSubscription = this.scenarioStorageService.scenarios$.subscribe((scenarios) => {
      this.scenarios = scenarios;
      this.changeDetectorRef.detectChanges();
    });
    this.scenarioStorageService.load();

    this.recorderHistoryService.loadUiRecordFromLocalStorage().then(() => {
      this.actions = this.recorderHistoryService.record ? this.recorderHistoryService.record.actions : null;
      this.changeDetectorRef.detectChanges();
    });
  }

  /** Durée du dernier rejeu en secondes, au dixième, dans le format de la langue courante */
  get playDurationSeconds(): string {
    return this.formatSeconds(this.playDurationMs ?? 0);
  }

  private formatSeconds(ms: number): string {
    return (ms / 1000).toLocaleString(this.translate.currentLang || undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  /** Niveau de compactage des délais affichés, null s'ils ont été retouchés depuis */
  get compactionLevel(): CompactionLevel | null {
    return currentLevel(this.actions);
  }

  /** Total des délais de l'enregistrement à ce niveau, en secondes */
  compactedSeconds(level: CompactionLevel): string {
    return this.formatSeconds(totalDelay(this.actions, level));
  }

  /** Réduit les délais entre les actions (niveau 0 : délais enregistrés) */
  setCompactionLevel(level: CompactionLevel) {
    this.clearPlayDuration();
    this.actions = compactDelays(this.actions, level);
    this.saveActionsOnLocalStorage();
  }

  /** La durée affichée ne concerne plus le scénario courant (nouveau rejeu, enregistrement, autre scénario) */
  private clearPlayDuration() {
    this.playDurationMs = null;
    chrome.storage.local.remove('uiPlayDurationMs');
  }

  startRecording() {
    this.clearPlayDuration();
    if (this.actions && this.actions.length > 0) {
      const dialogRef = this.dialog.open(RecordDialogComponent);

      dialogRef
        .afterClosed()
        .pipe(take(1))
        .subscribe(async (result) => {
          // Annuler, Échap ou clic hors du dialogue : on ne touche à rien
          if (result !== 'add' && result !== 'new') {
            return;
          }
          const append = result === 'add';
          if (!append) {
            this.actions = [];
            this.jsonContent = '';
            // Attendre que la suppression soit terminée avant de démarrer
            await this.recorderHistoryService.deleteAll();
          }
          this.spyActif = true;
          this.chromeExtentionUtilsService.toggle();
          // append : le background doit reprendre le record existant, pas le réinitialiser
          this.recorderHistoryService.startRecording(append);
        });
    } else {
      this.spyActif = true;
      this.chromeExtentionUtilsService.toggle();
      this.recorderHistoryService.startRecording();
    }
  }

  /**
   * Le bouton stop couvre les deux états : arrêt de l'enregistrement en cours, ou
   * interruption d'un rejeu (le rejeu peut être long, et l'utilisateur n'a sinon que
   * la pause pour reprendre la main).
   */
  stop() {
    if (this.playing) {
      this.stopPlaying();
    }
    if (this.spyActif) {
      this.stopRecording();
    }
  }

  /** Interrompt le rejeu en cours : le background arrête le player et remet la page en état */
  stopPlaying() {
    this.playing = false;
    this.playerService.pausedActionNumber = null;
    chrome.runtime.sendMessage(
      {
        action: 'STOP_PLAY_USER_ACTIONS'
      },
      () => chrome.runtime.lastError
    );
  }

  stopRecording() {
    this.spyActif = false;
    // on stock l'état dans le storage
    chrome.storage.local.set({ uiRecordActivated: false });
    // modif de l'icone du plugin pour le mettre en mode normal
    chrome.runtime.sendMessage(
      {
        action: 'updateIcon',
        value: 'tuello-32x32.png'
      },
      () => {}
    );

    // on previent background qui va prevenir contentscript qu'on a stopé le recording
    chrome.runtime.sendMessage(
      {
        action: 'START_UI_RECORDER',
        value: false
      },
      () => {}
    );
    if (this.recorderHistoryService.record) {
      this.actions = this.recorderHistoryService.record.actions;
      this.jsonContent = JSON.stringify(this.recorderHistoryService.record);
    }
  }

  async deleteRecords() {
    if (!(await this.confirm('mmn.ui.clear.message'))) {
      return;
    }
    this.playerService.comparisonResults = null;
    this.clearPlayDuration();
    this.actions = [];
    this.jsonContent = '';
    await this.recorderHistoryService.deleteAll();
    this.changeDetectorRef.detectChanges();
  }

  /**
   * Sauvegarde l'enregistrement courant en tant que scénario nommé, réutilisable
   * depuis la mosaïque.
   */
  saveScenario() {
    const record = this.recorderHistoryService.record;
    if (!record || !this.actions?.length) {
      return;
    }
    // Scénario chargé puis modifié : on propose de l'écraser, sinon le recharger plus
    // tard ramenait sa version d'origine
    const data: SaveScenarioDialogData = {
      name: this.scenarios.find((s) => s.id === record.scenarioId)?.name,
      existingNames: this.scenarios.map((s) => s.name)
    };
    this.dialog
      .open(SaveScenarioDialogComponent, { data })
      .afterClosed()
      .pipe(take(1))
      .subscribe(async (name: string) => {
        if (!name) {
          return;
        }
        // Le record en mémoire peut être en retard sur les modifications faites
        // dans la liste (drag & drop, suppressions) : on repart des actions affichées.
        record.actions = this.actions;
        const scenario = await this.scenarioStorageService.saveFromRecord(name, record);
        record.scenarioId = scenario.id;
        this.recorderHistoryService.saveUiRecordToLocalStorage();
        this.snackBar.open(this.translate.instant('mmn.spy-http.scenario.saved', { name }), null, { duration: 2000 });
      });
  }

  /** Bouton « Exporter » : la fenêtre propose les destinations, l'export lui-même est fait ici */
  openExport() {
    const record = this.recorderHistoryService.record;
    if (!record || !this.actions?.length) {
      return;
    }
    // Hôtes locaux déclarés dans les Paramètres : l'option Playwright n'apparaît que pour une application locale
    chrome.storage.local.get(['playwrightLocalHosts'], (results: { [key: string]: unknown }) => {
      const hosts = Array.isArray(results['playwrightLocalHosts']) ? (results['playwrightLocalHosts'] as string[]) : [];
      const start = findStartUrl({ ...record, actions: this.actions });
      const data: ExportDialogData = { playwright: !!start && isLocalHost(start.hostname, hosts) };
      this.ngZone.run(() => this.openExportDialog(data));
    });
  }

  private openExportDialog(data: ExportDialogData) {
    this.dialog
      .open<ExportDialogComponent, ExportDialogData, ExportChoice>(ExportDialogComponent, { data })
      .afterClosed()
      .pipe(take(1))
      .subscribe((choice) => {
        switch (choice) {
          case 'report':
            this.router.navigate(['/report'], { skipLocationChange: true });
            break;
          case 'playwright':
            this.exportPlaywright();
            break;
          case 'scenario':
            this.saveScenario();
            break;
          case 'file':
            this.save();
            break;
        }
      });
  }

  /** Exporte l'enregistrement courant en test Playwright */
  exportPlaywright() {
    const record = this.recorderHistoryService.record;
    if (!record || !this.actions?.length) {
      return;
    }
    // Même règle que la sauvegarde de scénario : la liste affichée fait foi
    const data: PlaywrightExportDialogData = { record: { ...record, actions: this.actions } };
    this.dialog.open(PlaywrightExportDialogComponent, { data, maxWidth: '640px' });
  }

  /** Charge un scénario dans l'éditeur, en remplacement de l'enregistrement courant */
  loadScenario(scenario: Scenario) {
    this.playerService.comparisonResults = null;
    this.clearPlayDuration();
    this.recorderHistoryService.importScenario(scenario.actions, scenario.windowSize, scenario.id);
    this.actions = this.recorderHistoryService.record.actions;
    this.jsonContent = JSON.stringify(this.recorderHistoryService.record);
    this.tabGrp.selectedIndex = 0;
    this.changeDetectorRef.detectChanges();
  }

  renameScenario(scenario: Scenario) {
    const data: SaveScenarioDialogData = {
      name: scenario.name,
      existingNames: this.scenarios.map((s) => s.name),
      rename: true
    };
    this.dialog
      .open(SaveScenarioDialogComponent, { data })
      .afterClosed()
      .pipe(take(1))
      .subscribe((name: string) => {
        if (name && name !== scenario.name) {
          this.scenarioStorageService.rename(scenario.id, name);
        }
      });
  }

  async deleteScenario(scenario: Scenario) {
    if (!(await this.confirm('mmn.spy-http.scenario.delete.message', { name: scenario.name }))) {
      return;
    }
    await this.scenarioStorageService.delete(scenario.id);
    // Les sites de la mosaïque qui pointaient dessus doivent perdre l'association
    await this.mosaicStorageService.removeScenarioReferences(scenario.id);
  }

  private async confirm(key: string, params?: Record<string, string>): Promise<boolean> {
    const dialogRef = this.dialog.open(ConfirmDialogComponent, { width: '350px', data: { message: this.translate.instant(key, params) } });
    return !!(await firstValueFrom(dialogRef.afterClosed()));
  }

  formatScenarioDate(timestamp: number): string {
    return formatDate(new Date(timestamp));
  }

  save() {
    if (this.recorderHistoryService.record) {
      const value = formatDate(new Date());
      const txtBlob = new Blob([JSON.stringify(this.recorderHistoryService.record)], { type: 'text/plain;charset=utf-8' });
      saveAs(txtBlob, `tuello.${value}.json`);
    }
  }

  public async startPlaying() {
    this.playerService.comparisonResults = null;
    this.clearPlayDuration();
    this.spyActif = false;
    this.playing = true;
    this.playerService.pausedActionNumber = null;

    // Avant tout message : la première page du rejeu doit trouver ces réponses en storage
    const httpRecords = await this.recorderHistoryService.preparePlayHttpRecords();

    // permet de demander de scroller en 0,0 sur toutes les iframes
    chrome.runtime.sendMessage(
      {
        action: 'PLAY_USER_ACTION_INIT'
      },
      () => {}
    );

    chrome.runtime.sendMessage(
      {
        action: 'updateIcon',
        value: 'tuello-play-32x32.png'
      },
      () => {}
    );

    // Mock http
    chrome.runtime.sendMessage(
      {
        action: 'MOCK_HTTP_USER_ACTION',
        value: httpRecords.length > 0,
        data: httpRecords
      },
      () => {}
    );

    // on cache l'extension
    this.chromeExtentionUtilsService.hide();

    // on retaille l'écran à la meme taille que celle de l'enregistrement

    // Seule la taille enregistrée est reprise ; la fenêtre reste sur son écran actuel
    // (la position enregistrée appartient au bureau de la machine d'origine).
    chrome.windows.getCurrent(async (window) => {
      const windowSize = this.recorderHistoryService.record?.windowSize;
      const width = windowSize?.width ?? window.width;
      const height = windowSize?.height ?? window.height;
      const updateInfo = await buildResizeOnCurrentScreen(window, width, height);
      chrome.windows.update(window.id, updateInfo, () => this.launchActions());
    });
  }

  private launchActions() {
    // const hasScreenshot = this.actions.find(action => action.actionType === 'SCREENSHOT');
    chrome.runtime.sendMessage(
      {
        action: 'PLAY_USER_ACTIONS',
        value: this.actions
      },
      () => {}
    );
  }

  public onChange(fileList: any): void {
    const file = fileList.target.files[0];
    if (!file) {
      return;
    }
    const showResult = (result: 'success' | 'error') => this.snackBar.open(this.translate.instant('mmn.spy-http.import.message'), this.translate.instant(`mmn.spy-http.import.${result}.action`), { duration: 2000 });
    const fileReader: FileReader = new FileReader();
    fileReader.onload = () => {
      const content = fileReader.result as string;
      try {
        // Lève une erreur si le fichier n'est pas un enregistrement : l'actuel est alors conservé
        this.recorderHistoryService.importJson(content);
      } catch (error) {
        console.warn("Tuello: fichier d'enregistrement illisible", error);
        showResult('error');
        return;
      }
      this.jsonContent = content;
      this.actions = this.recorderHistoryService.record.actions;
      this.tabGrp.selectedIndex = 0;
      this.changeDetectorRef.detectChanges();
      showResult('success');
    };
    fileReader.onerror = () => showResult('error');
    fileReader.readAsText(file);
  }

  selectFile() {
    this.fileInput.nativeElement.value = '';
    this.fileInput.nativeElement.click();
  }

  /**
   * Gestion du drag & drop
   */
  onTaskDrop(event: CdkDragDrop<Action[]>) {
    if (event.previousContainer === event.container) {
      // on echange les delay
      if (this.actions[event.previousIndex] && this.actions[event.currentIndex]) {
        moveItemInArray(this.actions, event.previousIndex, event.currentIndex);
        // on sauvegarde
        this.saveActionsOnLocalStorage();
      }
    }
  }

  /**
   * Suppression d'une action
   */
  deleteAction(index: number) {
    if (index >= 0) {
      this.actions.splice(index, 1);
      this.actions = [...this.actions];
      // on sauvegarde
      this.saveActionsOnLocalStorage();
    }
  }

  /**
   * dupliquer une action
   */
  duplicateAction(index: number) {
    const action = this.actions[index];
    if (!action) return;
    const copy = { ...action, id: crypto.randomUUID() };
    this.actions = [...this.actions.slice(0, index + 1), copy, ...this.actions.slice(index + 1)];
    this.saveActionsOnLocalStorage();
  }

  /**
   * Place le repère « Début du test » avant l'action choisie : les actions qui le
   * précèdent deviennent la mise en place du test Playwright exporté. Un seul repère.
   */
  markTestStart(index: number) {
    const target = this.actions[index];
    if (!target) {
      return;
    }
    const actions = this.actions.filter((action) => action.actionType !== ActionType.TEST_START);
    const marker = new Action(0, ActionType.TEST_START, null);
    marker.timestamp = target.timestamp;
    actions.splice(actions.indexOf(target), 0, marker);
    this.actions = actions;
    this.saveActionsOnLocalStorage();
    this.changeDetectorRef.detectChanges();
  }

  modifyAction(tuple: [number, Action]) {
    const [index, action] = tuple;
    // Délai saisi à la main : il devient la nouvelle référence du compactage
    if (action.delay !== this.actions[index]?.delay) {
      delete action.recordedDelay;
    }
    this.actions[index] = action;
    // on sauvegarde
    this.saveActionsOnLocalStorage();
  }

  previewAction(indexAction: number) {
    chrome.runtime.sendMessage(
      {
        action: 'VIEW_CLICK_ACTION',
        value: this.actions[indexAction].userAction
      },
      () => {}
    );
  }

  /**
   *
   * @param index permet de passer le delay à 1ms sur l'action
   */
  decreaseDelayAction(index: number) {
    if (index >= 0) {
      if (this.actions[index]) {
        this.actions[index].delay = 10;
        delete this.actions[index].recordedDelay;
      }
      // on sauvegarde
      this.saveActionsOnLocalStorage();
    }
  }

  /**
   * permet de visualiser le flux http
   */
  visualiserFlux(httpRecord: HttpReturn) {
    const dialogRef = this.dialog.open(JsonViewerComponent, {
      data: httpRecord,
      maxWidth: '98vw',
      width: '98%'
    });
  }

  ngOnDestroy(): void {
    this.scenariosSubscription?.unsubscribe();
    this.langChangeSubscription?.unsubscribe();
    // Suppression des listeners Chrome pour éviter les fuites mémoire
    if (this.chromeMessageListener) {
      chrome.runtime.onMessage.removeListener(this.chromeMessageListener);
    }
    if (this.storageListener) {
      chrome.storage.onChanged.removeListener(this.storageListener);
    }
    chrome.storage.local.set({ tuelloKeyboardShortcut: this.buildKeyboardShortcut() });
  }

  /**
   * Recalcule les libellés des touches de modification : symboles Apple sur macOS,
   * libellés traduits (Alt / Maj / Shift) sur les autres plateformes.
   */
  private updateKeyLabels() {
    const isMac = this.platform === 'mac';
    this.translate
      .get(['mmn.spy-http.tabs.shortcuts.key.alt', 'mmn.spy-http.tabs.shortcuts.key.shift', `mmn.spy-http.tabs.shortcuts.platform.${this.platform}`])
      .pipe(take(1))
      .subscribe((labels) => {
        const altTranslation = labels['mmn.spy-http.tabs.shortcuts.key.alt'];
        const shiftTranslation = labels['mmn.spy-http.tabs.shortcuts.key.shift'];

        this.altLabel = isMac ? MAC_MODIFIER_LABELS.alt : altTranslation;
        this.shiftLabel = isMac ? MAC_MODIFIER_LABELS.shift : shiftTranslation;
        this.altTooltip = isMac ? MAC_MODIFIER_TITLES.alt : altTranslation;
        this.shiftTooltip = isMac ? MAC_MODIFIER_TITLES.shift : shiftTranslation;
        this.platformHint = labels[`mmn.spy-http.tabs.shortcuts.platform.${this.platform}`];
        this.changeDetectorRef.detectChanges();
      });
  }

  /**
   * Les raccourcis sont comparés à `KeyboardEvent.code` ("KeyS"), qui n'existe que
   * pour la lettre en majuscule : on normalise la saisie avant de la stocker.
   */
  private buildKeyboardShortcut() {
    const normalize = (key: string) => (key || '').toUpperCase();
    return {
      screenshot: { key: normalize(this.screenshot), code: getKeyCode(normalize(this.screenshot)) },
      captureImage: { key: normalize(this.captureImage), code: getKeyCode(normalize(this.captureImage)) },
      comment: { key: normalize(this.comment), code: getKeyCode(normalize(this.comment)) }
    };
  }

  keyboardShortcutChange($event) {
    chrome.storage.local.set({ tuelloKeyboardShortcut: this.buildKeyboardShortcut() }, () => {
      // les menus contextuels affichent les raccourcis : on les resynchronise
      chrome.runtime.sendMessage({ action: 'UPDATE_MENU' }, () => chrome.runtime.lastError);
    });
  }

  private saveActionsOnLocalStorage() {
    if (!this.recorderHistoryService.record) {
      return;
    }
    this.recorderHistoryService.record.actions = this.actions;
    this.recorderHistoryService.saveUiRecordToLocalStorage();
  }
}
