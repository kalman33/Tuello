import { ApplicationRef, ComponentRef, EnvironmentInjector, Injectable, createComponent, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs/operators';
import { GuideHubComponent, GuideHubData } from './guide-hub/guide-hub.component';
import { GuideOverlayComponent } from './guide-overlay/guide-overlay.component';
import { GUIDE_TOURS, GuideStep, GuideTour, GuideTourState, tourForUrl } from './guide-tour.models';

const STORAGE_KEY = 'tuelloGuideTourState';
/** La première étape peut attendre le chargement de la page */
const PAGE_TIMEOUT_MS = 3000;
const STEP_TIMEOUT_MS = 600;
const TABS_SELECTOR = 'mat-sidenav-content mat-tab-group [role="tab"]';

@Injectable({ providedIn: 'root' })
export class GuideTourService {
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly appRef = inject(ApplicationRef);
  private readonly injector = inject(EnvironmentInjector);

  private readonly state = signal<GuideTourState>({ welcomeShown: false, completedTours: [] });

  private tour: GuideTour | null = null;
  private stepIndex = 0;
  private overlay: ComponentRef<GuideOverlayComponent> | null = null;
  /** Onglet affiché avant la visite, rétabli à la fin */
  private initialTab = -1;
  /** Change à chaque étape demandée : une attente devenue inutile s'abandonne */
  private request = 0;

  constructor() {
    // Une page ouverte pendant la visite (résultats de comparaison, clic sur un tag…) y met fin
    this.router.events.pipe(filter((event) => event instanceof NavigationEnd)).subscribe(() => {
      if (this.tour && this.currentPath() !== this.tour.route) {
        this.close(false);
      }
    });
  }

  /** Charge l'état enregistré, et accueille l'utilisateur à la première ouverture */
  async init(): Promise<void> {
    const stored = (await chrome.storage.local.get(STORAGE_KEY))[STORAGE_KEY] as Partial<GuideTourState> | undefined;
    this.state.set({ welcomeShown: !!stored?.welcomeShown, completedTours: stored?.completedTours ?? [] });
    if (!this.state().welcomeShown) {
      this.saveState({ welcomeShown: true });
      this.openHub(true);
    }
  }

  /** Liste de toutes les visites */
  openHub(welcome = false): void {
    this.dialog
      .open<GuideHubComponent, GuideHubData, string>(GuideHubComponent, {
        width: '460px',
        maxWidth: '92vw',
        maxHeight: '92vh',
        autoFocus: 'first-heading',
        data: { welcome, completedTours: this.state().completedTours }
      })
      .afterClosed()
      .subscribe((tourId) => {
        if (tourId) {
          this.startTour(tourId);
        }
      });
  }

  /** Visite de la page affichée */
  startCurrentTour(): void {
    const tour = tourForUrl(this.router.url) ?? GUIDE_TOURS[0];
    this.startTour(tour.id);
  }

  async startTour(tourId: string): Promise<void> {
    const tour = GUIDE_TOURS.find(({ id }) => id === tourId);
    if (!tour) {
      return;
    }
    this.close();
    const request = this.request;
    if (this.currentPath() !== tour.route) {
      await this.router.navigateByUrl(tour.route, { skipLocationChange: true });
      if (request !== this.request) {
        return;
      }
    }
    this.tour = tour;
    this.initialTab = -1;
    await this.showStep(0, PAGE_TIMEOUT_MS);
  }

  private async showStep(index: number, timeout = STEP_TIMEOUT_MS): Promise<void> {
    const tour = this.tour;
    const step = tour?.steps[index];
    if (!step) {
      return;
    }
    const request = ++this.request;
    this.stepIndex = index;
    const target = await this.findTarget(step, timeout, () => request !== this.request);
    if (request !== this.request) {
      return;
    }
    // Au centre plutôt qu'à la place voulue s'il est trop haut : la carte a besoin d'espace autour de lui
    target?.scrollIntoView({ block: target.offsetHeight > window.innerHeight / 2 ? 'nearest' : 'center' });

    const overlay = this.overlay ?? this.createOverlay();
    overlay.setInput('tour', tour);
    overlay.setInput('index', index);
    overlay.setInput('target', target);
  }

  private createOverlay(): ComponentRef<GuideOverlayComponent> {
    const overlay = createComponent(GuideOverlayComponent, { environmentInjector: this.injector });
    overlay.instance.next.subscribe(() => this.next());
    overlay.instance.previous.subscribe(() => this.showStep(this.stepIndex - 1));
    overlay.instance.closed.subscribe(() => this.close());
    overlay.instance.allTours.subscribe(() => {
      this.complete();
      this.openHub();
    });
    this.appRef.attachView(overlay.hostView);
    document.body.appendChild(overlay.location.nativeElement);
    this.overlay = overlay;
    return overlay;
  }

  private next(): void {
    if (this.tour && this.stepIndex >= this.tour.steps.length - 1) {
      this.complete();
    } else {
      this.showStep(this.stepIndex + 1);
    }
  }

  private complete(): void {
    const completedTours = this.state().completedTours;
    if (this.tour && !completedTours.includes(this.tour.id)) {
      this.saveState({ completedTours: [...completedTours, this.tour.id] });
    }
    this.close();
  }

  /** @param restoreTab faux si la page visitée n'est plus affichée */
  private close(restoreTab = true): void {
    this.request++;
    if (this.tour && restoreTab && this.initialTab >= 0) {
      this.selectTab(this.initialTab);
    }
    this.initialTab = -1;
    this.tour = null;
    this.overlay?.destroy();
    this.overlay = null;
  }

  /** Ouvre l'onglet de l'étape, puis attend son élément ; null s'il n'est pas affiché dans l'état actuel de la page */
  private async findTarget(step: GuideStep, timeout: number, cancelled: () => boolean): Promise<HTMLElement | null> {
    const deadline = Date.now() + timeout;
    while (!cancelled()) {
      if (step.tab === undefined || this.selectTab(step.tab)) {
        for (const selector of step.targets) {
          const visible = Array.from(document.querySelectorAll<HTMLElement>(selector)).find((element) => element.offsetWidth > 0 && element.offsetHeight > 0);
          if (visible) {
            return visible;
          }
        }
      }
      if (Date.now() >= deadline) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return null;
  }

  private selectTab(index: number): boolean {
    const tabs = Array.from(document.querySelectorAll<HTMLElement>(TABS_SELECTOR));
    if (!tabs[index]) {
      return false;
    }
    const selected = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
    if (this.initialTab < 0) {
      this.initialTab = selected;
    }
    if (selected !== index) {
      tabs[index].click();
    }
    return true;
  }

  private currentPath(): string {
    return this.router.url.split(/[?#]/)[0];
  }

  private saveState(changes: Partial<GuideTourState>): void {
    this.state.update((state) => ({ ...state, ...changes }));
    chrome.storage.local.set({ [STORAGE_KEY]: this.state() });
  }
}
