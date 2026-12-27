import { ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, Input, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatIconButton } from '@angular/material/button';
import { MatFormField } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';
import { ToolIconComponent } from '../../core/tool-icon.component';

@Component({
  selector: 'mmn-settings-menu',
  templateUrl: './settings-menu.component.html',
  styleUrls: ['./settings-menu.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ToolIconComponent, FormsModule, MatIcon, MatFormField, MatInput, MatIconButton, TranslatePipe]
})
export class SettingsMenuComponent implements OnInit {
  private cdr = inject(ChangeDetectorRef);
  @Input() index: number;
  label: string;
  menuLabels: string[] = [];
  /** Mêmes icônes que le menu de navigation */
  icons = ['recorder', 'spy', 'track', 'search'];
  defaultLabels = ['mmn.layout.mockAndRecord', 'mmn.layout.spyAndReplay', 'mmn.layout.trackResources', 'mmn.layout.searchElements'];

  constructor() {}

  ngOnInit(): void {
    chrome.storage.local.get(['settings'], (results: Record<string, any>) => {
      if (results['settings']) {
        this.menuLabels = results['settings'];
        this.label = this.menuLabels[this.index];
      } else {
        chrome.storage.local.set({ settings: [] });
      }
      this.cdr.detectChanges();
    });
  }

  deleteLabel() {
    chrome.storage.local.get(['settings'], (results: Record<string, any>) => {
      if (results['settings']) {
        this.menuLabels = results['settings'];
        this.label = '';
        this.menuLabels[this.index] = '';
        chrome.storage.local.set({ settings: this.menuLabels });
      }
      this.cdr.detectChanges();
    });
  }

  labelChange(label: string) {
    chrome.storage.local.get(['settings'], (results: Record<string, any>) => {
      if (results['settings']) {
        this.menuLabels = results['settings'];
        this.menuLabels[this.index] = label;
        chrome.storage.local.set({ settings: this.menuLabels });
      }
      this.cdr.detectChanges();
    });
  }
}
