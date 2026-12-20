import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { JsonExcerpt, JsonProblem, MAX_JSON_PROBLEMS } from '../utils/json-problems';

/** Erreur du JSON : position, explication et extrait, avec la navigation entre les erreurs */
@Component({
  selector: 'mmn-json-problem-bar',
  templateUrl: './json-problem-bar.component.html',
  styleUrls: ['./json-problem-bar.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButton, MatIcon, MatIconButton, MatTooltip, TranslatePipe]
})
export class JsonProblemBarComponent {
  readonly problem = input.required<JsonProblem>();
  readonly excerpt = input.required<JsonExcerpt>();
  readonly index = input.required<number>();
  readonly count = input.required<number>();

  /** Index de l'erreur à montrer dans l'éditeur */
  readonly showProblem = output<number>();
  readonly repair = output<void>();

  /** L'analyse s'arrête à MAX_JSON_PROBLEMS : il peut y en avoir davantage */
  readonly countLabel = computed(() => (this.count() >= MAX_JSON_PROBLEMS ? `${MAX_JSON_PROBLEMS}+` : `${this.count()}`));
}
