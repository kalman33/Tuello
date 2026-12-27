import { NgClass } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, NgZone, OnInit, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButton, MatButtonModule } from '@angular/material/button';
import { MatOption } from '@angular/material/core';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormField, MatHint } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { MatIcon } from '@angular/material/icon';
import { MatSelect } from '@angular/material/select';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { MatSlider, MatSliderThumb } from '@angular/material/slider';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTab, MatTabGroup, MatTabLabel } from '@angular/material/tabs';
import { MatTooltip } from '@angular/material/tooltip';
import { ExtendedModule } from '@ngbracket/ngx-layout/extended';
import { FlexModule } from '@ngbracket/ngx-layout/flex';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { saveAs } from 'file-saver';
import { take } from 'rxjs';
import * as enMessages from '../../assets/i18n/en.json';
import * as frMessages from '../../assets/i18n/fr.json';
import { ROUTE_ANIMATIONS_ELEMENTS } from '../core/animations/route.animations';
import { ConfigurationService } from '../core/configuration/configuration.service';
import { CompressionService, CompressionStats } from '../core/compression/compression.service';
import { ConfirmDialogComponent } from '../core/confirmation-dialog/confirmation-dialog.component';
import { ChromeExtentionUtilsService } from '../core/utils/chrome-extention-utils.service';
import { formatDate } from '../core/utils/date-utils';
import { ThemeService } from '../theme/theme.service';
import { GuideTourService } from '../core/guide-tour/guide-tour.service';
import { MosaicStorageService } from '../mosaic/services/mosaic-storage.service';
import { FormMemoryComponent } from './form-memory/form-memory.component';
import { SettingsMenuComponent } from './menus/settings-menu.component';
import { filterStorageByCategories, StorageCategoryId } from './storage-transfer/storage-categories';
import { StorageTransferDialogComponent, StorageTransferDialogData } from './storage-transfer/storage-transfer-dialog.component';

export interface StorageStats {
  key: string;
  originalSize: string;
  currentSize: string;
  ratio: number;
  isCompressed: boolean;
  /** Déjà compressé, mais trop petit pour y gagner */
  noGain: boolean;
}

@Component({
  selector: 'mmn-settings',
  templateUrl: './settings.component.html',
  styleUrls: ['./settings.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FlexModule,
    FormsModule,
    MatTabGroup,
    MatTab,
    MatTabLabel,
    MatIcon,
    NgClass,
    MatDialogModule,
    MatDialogModule,
    MatButtonModule,
    ExtendedModule,
    MatSlideToggle,
    MatFormField,
    MatHint,
    MatInput,
    MatSelect,
    MatOption,
    MatSlider,
    MatSliderThumb,
    FormMemoryComponent,
    SettingsMenuComponent,
    MatButton,
    TranslatePipe,
    MatTooltip
  ]
})
export class SettingsComponent implements OnInit {
  routeAnimationsElements = ROUTE_ANIMATIONS_ELEMENTS;
  darkMode: boolean;
  deepMockLevel = 0;
  mouseCoordinates: boolean;
  desactivate = false;
  verboseMode: boolean;
  /** Rejeu accéléré : un clic part dès que sa cible est affichée, sans attendre tout le délai enregistré */
  fastReplay = false;
  /** Hôtes considérés comme locaux par l'export Playwright, en plus de localhost (saisie libre, séparés par des virgules) */
  playwrightLocalHosts = '';
  languages = [
    { value: 'en', label: 'en' },
    { value: 'fr', label: 'fr' }
  ];

  @ViewChild('fileInput') fileInput: ElementRef;
  jsonContent;

  selectedLanguage;

  // Statistiques de compression
  storageStats: StorageStats[] = [];
  totalOriginalSize = '';
  totalCurrentSize = '';
  totalSaved = '';

  mosaicOpenOnStartup = false;

  private cdr = inject(ChangeDetectorRef);
  private mosaicStorageService = inject(MosaicStorageService);
  private chromeExtentionUtilsService = inject(ChromeExtentionUtilsService);

  constructor(
    private themeService: ThemeService,
    private translate: TranslateService,
    private snackBar: MatSnackBar,
    private configurationService: ConfigurationService,
    private compressionService: CompressionService,
    private zone: NgZone,
    private dialog: MatDialog,
    private guideTourService: GuideTourService
  ) {}

  ngOnInit() {
    this.init();
    this.loadCompressionStats();
    this.mosaicStorageService.loadConfig().then((config) => {
      this.mosaicOpenOnStartup = config.openOnStartup;
      this.cdr.detectChanges();
    });
  }

  toggleMosaicStartup(value: boolean) {
    this.mosaicStorageService.toggleOpenOnStartup(value);
  }

  openMosaic() {
    chrome.tabs.create({ url: chrome.runtime.getURL('mosaic/mosaic.html') });
  }

  async loadCompressionStats() {
    try {
      const stats = await this.compressionService.getStorageStats();
      this.storageStats = [];
      let totalOriginal = 0;
      let totalCurrent = 0;

      stats.forEach((stat, key) => {
        totalOriginal += stat.originalSize;
        totalCurrent += stat.currentSize;
        this.storageStats.push({
          key,
          originalSize: this.compressionService.formatSize(stat.originalSize),
          currentSize: this.compressionService.formatSize(stat.currentSize),
          ratio: stat.ratio,
          isCompressed: stat.isCompressed && stat.ratio > 0,
          noGain: stat.isCompressed && stat.ratio <= 0
        });
      });

      this.totalOriginalSize = this.compressionService.formatSize(totalOriginal);
      this.totalCurrentSize = this.compressionService.formatSize(totalCurrent);
      this.totalSaved = this.compressionService.formatSize(Math.max(0, totalOriginal - totalCurrent));
      this.cdr.detectChanges();
    } catch (error) {
      console.error('Erreur chargement stats compression:', error);
    }
  }

  init() {
    chrome.storage.local.get(['language', 'darkMode', 'deepMockLevel', 'mouseCoordinates', 'verboseMode', 'fastReplay', 'playwrightLocalHosts'], (results: Record<string, any>) => {
      this.playwrightLocalHosts = (results['playwrightLocalHosts'] ?? []).join(', ');
      if (results['language']) {
        this.selectedLanguage = results['language'];
      }
      if (results['darkMode']) {
        this.darkMode = results['darkMode'];

        if (this.darkMode) {
          // positionne le mode dark
          this.toggleTheme(this.darkMode);
        }
      }

      if (results['mouseCoordinates']) {
        this.mouseCoordinates = results['mouseCoordinates'];
      }

      if (results['verboseMode']) {
        this.verboseMode = results['verboseMode'];
      }

      this.fastReplay = !!results['fastReplay'];

      if (results['deepMockLevel']) {
        this.deepMockLevel = results['deepMockLevel'];
      }
      this.cdr.detectChanges();
    });
  }

  savePlaywrightLocalHosts() {
    const hosts = this.playwrightLocalHosts
      .split(/[\s,;]+/)
      .map((host) => host.trim().toLowerCase())
      .filter((host) => !!host);
    chrome.storage.local.set({ playwrightLocalHosts: hosts });
  }

  /**
   * Permet de basculer de thème
   */
  toggleTheme(darkModevalue: boolean) {
    chrome.storage.local.set({ darkMode: darkModevalue });
    this.themeService.toggleTheme(darkModevalue);
  }

  updateDeepMockLevel(event) {
    this.deepMockLevel = event.value;
    // La profondeur est figée dans l'index des mocks au moment de sa construction :
    // sans notification, déplacer le curseur n'avait d'effet qu'au rechargement de la page.
    chrome.storage.local.set({ deepMockLevel: event.value }, () => {
      chrome.runtime.sendMessage({ action: 'MMA_RECORDS_CHANGE' }, () => {
        if (chrome.runtime.lastError) {
          console.warn('Tuello:', chrome.runtime.lastError.message);
        }
      });
    });
  }

  toggleMouseCoordinatesOption(mouseCoordinatesValue: boolean) {
    chrome.storage.local.set({ mouseCoordinates: mouseCoordinatesValue });
    // on previent background qui va prevenir contentscript qu'on a modifié le mouseCoordinates
    chrome.runtime.sendMessage(
      {
        action: 'MOUSE_COORDINATES',
        value: mouseCoordinatesValue
      },
      () => {}
    );
  }

  toggleDesactivate(e) {
    if (!this.desactivate) {
      chrome.storage.local.set({ disabled: true });
      // on previent background
      chrome.runtime.sendMessage(
        {
          action: 'updateIcon',
          value: 'tuello-stop-32x32.png'
        },
        () => {}
      );
      if (this.chromeExtentionUtilsService.isSidePanel) {
        this.chromeExtentionUtilsService.closeSidePanel();
      } else {
        chrome.tabs.getCurrent((tab) => {
          chrome.tabs.sendMessage(
            tab.id,
            'toggle',
            {
              frameId: 0
            },
            () => {}
          );
        });
      }
      // Comme l'interrupteur du bandeau : la page continuait sinon de servir ses mocks
      chrome.runtime.sendMessage({ action: 'DEACTIVATE' }, () => chrome.runtime.lastError);
      e.source.checked = false;
      this.desactivate = false;
    } else {
      this.desactivate = !this.desactivate;
    }
  }

  toggleVerboseMode(verboseModeValue: boolean) {
    chrome.storage.local.set({ verboseMode: verboseModeValue });
  }

  // Lu par le player à chaque lancement de rejeu : aucun message à envoyer
  toggleFastReplay(fastReplayValue: boolean) {
    chrome.storage.local.set({ fastReplay: fastReplayValue });
  }

  onLanguageSelect({ value }) {
    chrome.storage.local.set({ language: value });
    this.translate.use(value);
    if (value === 'fr') {
      chrome.storage.local.set({ messages: frMessages });
    } else {
      chrome.storage.local.set({ messages: enMessages });
    }
    chrome.runtime.sendMessage(
      {
        action: 'UPDATE_MENU'
      },
      () => {}
    );
  }

  async save() {
    const all = await chrome.storage.local.get();
    const categories = await this.selectCategories({ mode: 'export', data: all });
    if (!categories?.length) {
      return;
    }
    const value = formatDate(new Date());
    const txtBlob = new Blob([JSON.stringify(filterStorageByCategories(all, categories))], { type: 'text/plain;charset=utf-8' });
    saveAs(txtBlob, `tuello-global.${value}.json`);
  }

  /**
   * Ouvre la sélection des catégories à sauvegarder / importer.
   */
  private selectCategories(data: StorageTransferDialogData): Promise<StorageCategoryId[] | undefined> {
    return new Promise((resolve) => {
      this.zone.run(() => {
        this.dialog.open<StorageTransferDialogComponent, StorageTransferDialogData, StorageCategoryId[]>(StorageTransferDialogComponent, { width: '480px', data }).afterClosed().pipe(take(1)).subscribe(resolve);
      });
    });
  }

  clear() {
    const dialogRef = this.dialog.open(ConfirmDialogComponent, {
      width: '350px',
      data: { message: this.translate.instant('mmn.settings.setup.button.clear.message') }
    });

    dialogRef
      .afterClosed()
      .pipe(take(1))
      .subscribe((result) => {
        if (result) {
          this.eraseAll();
        }
      });
  }

  /**
   * Efface tout le stockage et remet les pages ouvertes à zéro : elles continuaient sinon de
   * servir les mocks supprimés, et le panneau d'afficher les données effacées.
   */
  private async eraseAll(): Promise<void> {
    const send = (message: Record<string, unknown>) => new Promise<void>((resolve) => chrome.runtime.sendMessage(message, () => resolve(void chrome.runtime.lastError)));

    // Arrêt des enregistrements d'abord : leurs écritures en attente recréeraient des données
    chrome.runtime.sendMessage({ action: 'START_UI_RECORDER', value: false }, () => chrome.runtime.lastError);
    chrome.runtime.sendMessage({ action: 'HTTP_RECORD_STATE', value: false }, () => chrome.runtime.lastError);
    await Promise.all([send({ action: 'RECORD_USER_ACTION_DELETE' }), send({ action: 'CLEAR_HTTP_RECORDS' }), send({ action: 'CLEAR_TRACKS' })]);

    await chrome.storage.local.clear();

    for (const message of [
      { action: 'updateIcon', value: 'tuello-32x32.png' },
      { action: 'HTTP_MOCK_STATE', value: false },
      { action: 'MMA_RECORDS_CHANGE' },
      { action: 'MMA_TAGS_CHANGE' },
      { action: 'TRACK_PLAY_STATE', value: false },
      { action: 'MOUSE_COORDINATES', value: false },
      { action: 'UPDATE_MENU' }
    ]) {
      chrome.runtime.sendMessage(message, () => chrome.runtime.lastError);
    }

    // Repartir d'un panneau neuf : ses services gardent les anciennes données en mémoire
    const { isSidePanel, sidePanelTabId } = this.chromeExtentionUtilsService;
    window.location.replace(chrome.runtime.getURL(isSidePanel ? `index.html?sidepanel=${sidePanelTabId}` : 'index.html'));
  }

  public onChange(fileList: any): void {
    const file = fileList.target.files[0];
    const fileReader: FileReader = new FileReader();
    fileReader.onloadend = async () => {
      try {
        this.jsonContent = JSON.parse(fileReader.result as string);
      } catch (e) {
        this.showImportError();
        return;
      }
      const categories = await this.selectCategories({ mode: 'import', data: this.jsonContent });
      if (!categories?.length) {
        return;
      }
      chrome.storage.local.set(filterStorageByCategories(this.jsonContent, categories), () => {
        this.init();
        this.configurationService.init();
        this.loadCompressionStats();
        if (categories.includes('mocks') || categories.includes('config')) {
          // Reconstruit l'index des mocks (bouchons et profondeur de comparaison)
          chrome.runtime.sendMessage({ action: 'MMA_RECORDS_CHANGE' }, () => {
            if (chrome.runtime.lastError) {
              console.warn('Tuello:', chrome.runtime.lastError.message);
            }
          });
        }
        this.zone.run(() => {
          this.snackBar.open(this.translate.instant('mmn.spy-http.import.message'), this.translate.instant('mmn.recorder-http.export.saveAsLib.information.success.action'), { duration: 2000 });
        });
      });
    };
    fileReader.onerror = () => {
      this.showImportError();
      fileReader.abort();
    };
    fileReader.readAsText(file);
  }

  private showImportError() {
    this.zone.run(() => {
      this.snackBar.open(this.translate.instant('mmn.settings.import.message'), this.translate.instant('mmn.settings.import.error.action'), { duration: 1000, verticalPosition: 'bottom' });
    });
  }

  selectFile() {
    this.fileInput.nativeElement.value = '';
    this.fileInput.nativeElement.click();
  }

  /**
   * Reactive le guide de bienvenue pour le prochain demarrage
   */
  async resetGuide(): Promise<void> {
    await this.guideTourService.resetWelcome();
    this.snackBar.open(this.translate.instant('mmn.settings.guide.reset.success'), '', { duration: 3000 });
  }
}
