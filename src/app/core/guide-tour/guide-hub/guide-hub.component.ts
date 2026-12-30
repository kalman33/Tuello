import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogActions, MatDialogClose, MatDialogContent, MatDialogTitle } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ToolIconComponent } from '../../tool-icon.component';
import { ChromeExtentionUtilsService } from '../../utils/chrome-extention-utils.service';
import { GUIDE_TOURS } from '../guide-tour.models';

export interface GuideHubData {
  /** Première ouverture de Tuello */
  welcome: boolean;
  completedTours: string[];
}

/** Liste des visites guidées, qui sert aussi d'écran d'accueil. Se ferme avec l'identifiant de la visite choisie. */
@Component({
  selector: 'mmn-guide-hub',
  templateUrl: './guide-hub.component.html',
  styleUrl: './guide-hub.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButton, MatDialogActions, MatDialogClose, MatDialogContent, MatDialogTitle, MatIcon, ToolIconComponent, TranslatePipe]
})
export class GuideHubComponent {
  readonly data = inject<GuideHubData>(MAT_DIALOG_DATA);
  private readonly devtoolsOpened = inject(ChromeExtentionUtilsService).devtoolsOpened;

  readonly tours = GUIDE_TOURS.filter((tour) => !(tour.hiddenInDevtools && this.devtoolsOpened));

  isCompleted(tourId: string): boolean {
    return this.data.completedTours.includes(tourId);
  }
}
