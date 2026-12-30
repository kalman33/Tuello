import { CdkTrapFocus } from '@angular/cdk/a11y';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, NgZone, afterNextRender, computed, inject, input, output, viewChild } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ToolIconComponent } from '../../tool-icon.component';
import { Box, placeCard } from '../guide-placement';
import { GuideTour } from '../guide-tour.models';

/** Espace entre l'élément montré et son cadre */
const SPOTLIGHT_PADDING = 6;
/** Marge gardée entre le cadre et les bords de la fenêtre */
const SPOTLIGHT_MARGIN = 4;

/** Une visite en cours : la page assombrie sauf l'élément montré, et la carte qui l'explique. */
@Component({
  selector: 'mmn-guide-overlay',
  templateUrl: './guide-overlay.component.html',
  styleUrl: './guide-overlay.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkTrapFocus, MatButton, MatIconButton, MatIcon, ToolIconComponent, TranslatePipe]
})
export class GuideOverlayComponent {
  readonly tour = input.required<GuideTour>();
  readonly index = input.required<number>();
  readonly target = input.required<HTMLElement | null>();

  readonly next = output<void>();
  readonly previous = output<void>();
  readonly closed = output<void>();
  readonly allTours = output<void>();

  readonly textKey = computed(() => `mmn.guide.${this.tour().id}.${this.tour().steps[this.index()].key}`);
  readonly isLast = computed(() => this.index() === this.tour().steps.length - 1);

  private readonly spotlight = viewChild.required<ElementRef<HTMLElement>>('spotlight');
  private readonly card = viewChild.required<ElementRef<HTMLElement>>('card');
  private readonly nextButton = viewChild.required('nextButton', { read: ElementRef<HTMLElement> });

  private lastLayout = '';

  constructor() {
    const zone = inject(NgZone);
    let frame = 0;
    // L'élément bouge sans prévenir (défilement, changement d'onglet, contenu chargé) : suivi à chaque image
    const follow = () => {
      this.layout();
      this.keepFocus();
      frame = requestAnimationFrame(follow);
    };
    afterNextRender(() => zone.runOutsideAngular(follow));

    // En phase de capture : l'infobulle du bouton d'aide, encore affichée, garderait Échap pour elle.
    // Sur window : sur document, zone.js réutilise l'écouteur passif du CDK, où preventDefault est sans effet
    const onKeydown = (event: KeyboardEvent) => this.onKeydown(event);
    window.addEventListener('keydown', onKeydown, true);

    inject(DestroyRef).onDestroy(() => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKeydown, true);
    });
  }

  private onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      this.closed.emit();
    } else if (event.key === 'ArrowRight') {
      this.next.emit();
    } else if (event.key === 'ArrowLeft') {
      this.previous.emit();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  /** L'onglet ouvert par une étape prend le focus, et « Précédent » le perd en disparaissant */
  private keepFocus(): void {
    if (!this.card().nativeElement.contains(document.activeElement)) {
      this.nextButton().nativeElement.focus({ preventScroll: true });
    }
  }

  private layout(): void {
    const viewport = { width: document.documentElement.clientWidth, height: window.innerHeight };
    const box = this.spotlightBox(viewport);
    const card = this.card().nativeElement;
    const size = { width: card.offsetWidth, height: card.offsetHeight };

    const key = JSON.stringify([box, size, viewport]);
    if (key === this.lastLayout) {
      return;
    }
    this.lastLayout = key;

    const spotlight = this.spotlight().nativeElement;
    spotlight.classList.toggle('empty', !box);
    const hole = box ?? { top: viewport.height / 2, left: viewport.width / 2, width: 0, height: 0 };
    Object.assign(spotlight.style, { top: `${hole.top}px`, left: `${hole.left}px`, width: `${hole.width}px`, height: `${hole.height}px` });

    const placement = placeCard(box, size, viewport);
    Object.assign(card.style, { top: `${placement.top}px`, left: `${placement.left}px` });
    card.style.setProperty('--arrow-left', `${placement.arrowLeft}px`);
    card.dataset['arrow'] = placement.arrow ?? '';
    card.classList.add('placed');
  }

  /** Cadre autour de l'élément, limité à la partie visible dans la fenêtre */
  private spotlightBox(viewport: { width: number; height: number }): Box | null {
    const target = this.target();
    if (!target?.isConnected) {
      return null;
    }
    const rect = target.getBoundingClientRect();
    const top = Math.max(SPOTLIGHT_MARGIN, rect.top - SPOTLIGHT_PADDING);
    const left = Math.max(SPOTLIGHT_MARGIN, rect.left - SPOTLIGHT_PADDING);
    const width = Math.min(viewport.width - SPOTLIGHT_MARGIN, rect.right + SPOTLIGHT_PADDING) - left;
    const height = Math.min(viewport.height - SPOTLIGHT_MARGIN, rect.bottom + SPOTLIGHT_PADDING) - top;
    return rect.width && rect.height && width > 0 && height > 0 ? { top, left, width, height } : null;
  }
}
