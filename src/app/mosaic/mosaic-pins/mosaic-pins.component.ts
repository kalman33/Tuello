import { ChangeDetectionStrategy, Component, inject, Input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { MosaicLauncherService } from '../services/mosaic-launcher.service';
import { MosaicNavigationService } from '../services/mosaic-navigation.service';
import { MosaicStorageService } from '../services/mosaic-storage.service';
import { MosaicPin } from '../utils/mosaic-sections';
import { faviconFor } from '../utils/mosaic-text';

interface PinView extends MosaicPin {
  faviconUrl: string;
}

/**
 * Bandeau des sites épinglés, affiché en tête de l'accueil et de chaque catégorie.
 * Il occupe les premiers index clavier : la grille qui l'accueille décale les siens
 * d'autant et traite l'activation (Entrée, Alt+chiffre).
 */
@Component({
  selector: 'mmn-mosaic-pins',
  templateUrl: './mosaic-pins.component.html',
  styleUrls: ['./mosaic-pins.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe]
})
export class MosaicPinsComponent {
  @Input() set pins(pins: MosaicPin[]) {
    this.pinViews = pins.map((pin) => ({ ...pin, faviconUrl: faviconFor(pin.url.url) }));
  }

  pinViews: PinView[] = [];

  private launcherService = inject(MosaicLauncherService);
  private storageService = inject(MosaicStorageService);
  private navigationService = inject(MosaicNavigationService);

  readonly activeIndex = this.navigationService.activeIndex;

  selectItem(index: number): void {
    this.navigationService.setActive(index);
  }

  openPin(pin: MosaicPin, background: boolean): void {
    this.launcherService.open(pin.url, background);
  }

  unpin(pin: MosaicPin, event: Event): void {
    event.stopPropagation();
    this.storageService.togglePinned(pin.url.id);
  }
}
