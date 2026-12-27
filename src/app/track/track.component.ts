import { NgClass } from '@angular/common';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, inject, NgZone, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormField } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatList, MatListItem } from '@angular/material/list';
import { MatRadioButton, MatRadioGroup } from '@angular/material/radio';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { ActivatedRoute } from '@angular/router';
import { ExtendedModule } from '@ngbracket/ngx-layout/extended';
import { FlexModule } from '@ngbracket/ngx-layout/flex';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { saveAs } from 'file-saver';
import { take } from 'rxjs';
import { ROUTE_ANIMATIONS_ELEMENTS } from '../core/animations/route.animations';
import { CompressionService } from '../core/compression/compression.service';
import { ConfirmDialogComponent } from '../core/confirmation-dialog/confirmation-dialog.component';
import { formatDate } from '../core/utils/date-utils';
import { TrackDetailComponent } from './detail/track-detail.component';
import { Track } from './models/Track';
import { TrackType } from './models/TrackType';
import { SelectTrackDirective } from './selec.track.directive';
import { TrackService } from './services/track.service';

@Component({
  selector: 'mmn-track',
  templateUrl: './track.component.html',
  styleUrls: ['./track.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FlexModule, FormsModule, NgClass, ExtendedModule, MatButton, MatIcon, MatSlideToggle, MatRadioGroup, MatRadioButton, MatFormField, MatInput, MatList, SelectTrackDirective, MatListItem, TrackDetailComponent, TranslatePipe, MatTooltip]
})
export class TrackComponent implements OnInit, OnDestroy {
  @ViewChild('fileInput') fileInput: ElementRef;

  routeAnimationsElements = ROUTE_ANIMATIONS_ELEMENTS;
  trackPlayActivated: boolean;
  tracks;
  // Persisté seulement à la sortie du champ (voir focusOut)
  trackData: string;
  _trackDataDisplay: string;
  _trackDataDisplayType: string;
  selectedTrackId: string;
  sub;
  private chromeMessageListener: (message: any, sender: chrome.runtime.MessageSender, sendResponse: (response?: any) => void) => boolean | void;

  constructor(
    private translate: TranslateService,
    private snackBar: MatSnackBar,
    private ngZone: NgZone,
    public dialog: MatDialog,
    private ref: ChangeDetectorRef,
    private infoBar: MatSnackBar,
    private route: ActivatedRoute,
    private trackService: TrackService,
    private compressionService: CompressionService
  ) {}

  get trackDataDisplayType(): string {
    return this._trackDataDisplayType;
  }

  set trackDataDisplayType(value: string) {
    this._trackDataDisplayType = value;
    chrome.storage.local.set({ tuelloTrackDataDisplayType: value });
  }

  get trackDataDisplay(): string {
    return this._trackDataDisplay;
  }

  set trackDataDisplay(value: string) {
    this._trackDataDisplay = value;
    chrome.storage.local.set({ tuelloTrackDataDisplay: value });
  }

  ngOnInit() {
    // Le composant est réutilisé quand on clique une autre pastille : la sélection suit
    // les queryParams (auparavant, la stratégie de réutilisation des routes de toute
    // l'application était modifiée pour forcer la recréation du composant).
    this.sub = this.route.queryParams.subscribe((params) => {
      this.selectedTrackId = params['trackId'];
      this.ref.markForCheck();
    });

    // Chargement des données non compressées
    chrome.storage.local.get(['trackPlay', 'tuelloTrackData', 'tuelloTrackDataDisplay', 'tuelloTrackDataDisplayType'], (results: Record<string, any>) => {
      if (results['trackPlay']) {
        this.trackPlayActivated = results['trackPlay'];
        chrome.runtime.sendMessage(
          {
            action: 'TRACK_PLAY_STATE',
            value: true
          },
          () => {}
        );
      }
      this.trackData = results['tuelloTrackData'];
      this._trackDataDisplay = results['tuelloTrackDataDisplay'];
      this._trackDataDisplayType = results['tuelloTrackDataDisplayType'];
      this.ref.detectChanges();
    });

    // Chargement des tracks avec décompression LZ
    this.compressionService
      .loadCompressed<any[]>('tuelloTracks')
      .then((tracks) => {
        this.tracks = tracks || [];
        this.ref.detectChanges();
      })
      .catch(() => {
        this.tracks = [];
        this.ref.detectChanges();
      });

    this.chromeMessageListener = (message, sender, sendResponse) => {
      // Ce listener reçoit tous les messages de l'extension, y compris ceux
      // adressés au background : ne répondre qu'aux siens, sinon le canal est
      // fermé avant que le destinataire réel ait répondu.
      if (!message.refreshTrackData) {
        return false;
      }
      // recupération des enregistrements avec décompression LZ
      this.compressionService
        .loadCompressed<any[]>('tuelloTracks')
        .then((tracks) => {
          this.ngZone.run(() => {
            this.tracks = tracks || [];
            this.ref.detectChanges();
          });
          sendResponse();
        })
        .catch(() => {
          this.ngZone.run(() => {
            this.tracks = [];
            this.ref.detectChanges();
          });
          sendResponse();
        });
      return true;
    };
    chrome.runtime.onMessage.addListener(this.chromeMessageListener);
  }

  /**
   * Efface les enregistrements stockés dans le localstorage
   */
  effacerEnregistrements() {
    this.dialog
      .open(ConfirmDialogComponent, { width: '350px', data: { message: this.translate.instant('mmn.track.button.delete.message') } })
      .afterClosed()
      .pipe(take(1))
      .subscribe((confirmed: boolean) => {
        if (confirmed) {
          this.clearTracks();
        }
      });
  }

  private clearTracks() {
    // Passe par le background, qui sérialise avec les ajouts en cours : sinon un
    // track en cours d'écriture ressuscitait la liste juste après l'effacement.
    chrome.runtime.sendMessage({ action: 'CLEAR_TRACKS' }, () => chrome.runtime.lastError);
    this.tracks = null;
    this.ref.detectChanges();
  }

  /** Sortie du champs input */
  focusOut() {
    // Écrire à chaque frappe faisait traquer les valeurs intermédiaires ("j", "jq"…)
    // par le content script, qui enregistrait des tracks parasites.
    const values: Record<string, any> = { tuelloTrackData: this.trackData };
    if (!this.trackData) {
      this.trackPlayActivated = false;
      // Sans cela, trackPlay restait à true : au rechargement de la page le tracking
      // reprenait avec un champ vide
      values['trackPlay'] = false;
      // il faut que l'input des données à tracker soit renseigné
      this.infoBar.open(this.translate.instant('mmn.track.input.required'), '', {
        duration: 2000,
        verticalPosition: 'top',
        horizontalPosition: 'center'
      });
    }
    chrome.storage.local.set(values);
    chrome.runtime.sendMessage(
      {
        action: 'TRACK_PLAY_STATE',
        value: this.trackPlayActivated
      },
      () => {}
    );
  }

  /**
   * Permet d'activer le mode play
   */
  toggleTrackPlay(e) {
    if (this.trackPlayActivated && !this.trackData) {
      // il faut que l'input des données à tracker soit renseigné
      this.infoBar.open(this.translate.instant('mmn.track.input.required'), '', {
        duration: 2000,
        verticalPosition: 'top',
        horizontalPosition: 'center'
      });
      e.source.checked = false;
      this.trackPlayActivated = false;
    } else {
      chrome.storage.local.set({ trackPlay: this.trackPlayActivated });
    }

    chrome.runtime.sendMessage(
      {
        action: 'TRACK_PLAY_STATE',
        value: this.trackPlayActivated
      },
      () => {}
    );
  }

  save() {
    const value = formatDate(new Date());
    const txtBlob = new Blob([JSON.stringify(this.tracks)], { type: 'text/plain;charset=utf-8' });
    saveAs(txtBlob, `tuello.tracks.${value}.json`);
  }

  isSelected(track: Track): boolean {
    if (!this.selectedTrackId || track.hrefLocation !== this.trackService.currentHrefLocation || !this.trackPlayActivated) {
      return false;
    }
    if (this.selectedTrackId.includes('tuelloTrackClick')) {
      return this.selectedTrackId === track.id;
    }
    return track.type === TrackType.PAGE;
  }

  ngOnDestroy() {
    this.sub.unsubscribe();
    // Suppression du listener Chrome pour éviter les fuites mémoire
    if (this.chromeMessageListener) {
      chrome.runtime.onMessage.removeListener(this.chromeMessageListener);
    }
  }
}
