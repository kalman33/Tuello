import { ChangeDetectionStrategy, Component, input } from '@angular/core';

@Component({
  selector: 'mmn-tool-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: inline-flex;
      flex: none;
      width: 26px;
      height: 26px;
      color: var(--tool-ink, #09596c);
    }
    .accent {
      fill: #fa9b22;
      stroke: none;
    }
    .soft {
      fill: #b6dfeb;
    }
  `,
  template: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      @switch (name()) {
        @case ('recorder') {
          <path d="M2 7h20l-4-4M22 17H2l4 4" />
          <circle class="accent" cx="12" cy="12" r="2" />
        }
        @case ('spy') {
          <path d="M21 12a9 9 0 1 1-2-5M20 2v5h-5" />
          <path class="accent" d="M9 7l8 5-8 5z" />
        }
        @case ('track') {
          <circle cx="12" cy="12" r="9" />
          <path d="M12 1v6m0 10v6M1 12h6m10 0h6" />
          <circle class="accent" cx="12" cy="12" r="2" />
        }
        @case ('search') {
          <circle class="soft" cx="10" cy="10" r="8" />
          <path d="M16 16l6 6" />
          <path stroke="#f99c23" d="M10 6q4 0 4 4" />
        }
        @case ('json') {
          <path d="M8 2Q5 2 5 5v4q0 3-3 3 3 0 3 3v4q0 3 3 3M16 2q3 0 3 3v4q0 3 3 3-3 0-3 3v4q0 3-3 3" />
          <circle class="accent" cx="12" cy="9" r="1.6" />
          <circle class="accent" cx="12" cy="15" r="1.6" />
        }
        @case ('mosaic') {
          <rect class="soft" x="2" y="2" width="8" height="8" rx="2" />
          <rect class="soft" x="14" y="2" width="8" height="8" rx="2" />
          <rect class="soft" x="2" y="14" width="8" height="8" rx="2" />
          <rect fill="#fa9b22" x="14" y="14" width="8" height="8" rx="2" />
        }
        @case ('report') {
          <path d="M4 2h10l6 6v14H4z" />
          <path class="soft" d="M14 2v6h6" />
          <path stroke="#72b4c6" d="M8 18v-2m4 2v-4" />
          <path stroke="#fa9b22" d="M16 18v-7" />
        }
        @case ('settings') {
          <path d="M2 7h20M2 17h20" />
          <circle fill="#fa9b22" cx="8" cy="7" r="3" />
          <circle class="soft" cx="16" cy="17" r="3" />
        }
      }
    </svg>
  `
})
export class ToolIconComponent {
  readonly name = input.required<string>();
}
