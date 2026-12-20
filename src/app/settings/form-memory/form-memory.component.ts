import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, NgZone, OnDestroy, OnInit, signal } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { take } from 'rxjs';
import { ConfirmDialogComponent } from '../../core/confirmation-dialog/confirmation-dialog.component';
import { FORM_MEMORY_KEY, FORM_MEMORY_MAX_SIZE, FormMemory, FormMemoryEntry } from '../../core/form-memory/form-memory.models';

/** Formulaires mémorisés : consultation et suppression */
@Component({
  selector: 'mmn-form-memory',
  templateUrl: './form-memory.component.html',
  styleUrls: ['./form-memory.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, MatButton, MatIcon, MatIconButton, MatTooltip, TranslatePipe]
})
export class FormMemoryComponent implements OnInit, OnDestroy {
  readonly maxSize = FORM_MEMORY_MAX_SIZE;
  readonly entries = signal<FormMemoryEntry[]>([]);

  private dialog = inject(MatDialog);
  private translate = inject(TranslateService);
  private zone = inject(NgZone);

  private onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
    if (areaName === 'local' && changes[FORM_MEMORY_KEY]) {
      this.show(changes[FORM_MEMORY_KEY].newValue as FormMemory);
    }
  };

  ngOnInit() {
    chrome.storage.onChanged.addListener(this.onStorageChanged);
    this.load().then((memory) => this.show(memory));
  }

  ngOnDestroy() {
    chrome.storage.onChanged.removeListener(this.onStorageChanged);
  }

  async remove(entry: FormMemoryEntry) {
    const memory = await this.load();
    delete memory[entry.key];
    await chrome.storage.local.set({ [FORM_MEMORY_KEY]: memory });
  }

  removeAll() {
    this.dialog
      .open(ConfirmDialogComponent, { width: '350px', data: { message: this.translate.instant('mmn.form-memory.settings.clear.message') } })
      .afterClosed()
      .pipe(take(1))
      .subscribe((confirmed) => {
        if (confirmed) {
          chrome.storage.local.remove(FORM_MEMORY_KEY);
        }
      });
  }

  private async load(): Promise<FormMemory> {
    return ((await chrome.storage.local.get([FORM_MEMORY_KEY]))[FORM_MEMORY_KEY] as FormMemory) ?? {};
  }

  private show(memory: FormMemory | undefined) {
    this.zone.run(() => this.entries.set(Object.values(memory ?? {}).sort((a, b) => b.usedAt - a.usedAt)));
  }
}
