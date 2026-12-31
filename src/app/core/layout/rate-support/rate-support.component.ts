import { ChangeDetectionStrategy, Component } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconButton } from '@angular/material/button';
import { MatBottomSheetRef } from '@angular/material/bottom-sheet';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

@Component({
  selector: 'mmn-rate-support',
  templateUrl: './rate-support.component.html',
  styleUrls: ['./rate-support.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIcon, MatIconButton, FormsModule, TranslatePipe]
})
export class RateSupportComponent {
  constructor(private bottomSheetRef: MatBottomSheetRef<RateSupportComponent>) {}

  close(): void {
    this.bottomSheetRef.dismiss();
  }

  faireUnDon() {
    this.bottomSheetRef.dismiss();
    document.forms['paypal'].submit();
  }
}
