import { ToolIconComponent } from '../tool-icon.component';
import { MediaMatcher } from '@angular/cdk/layout';
import { NgClass } from '@angular/common';
import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, OnDestroy, OnInit, ViewChild, ViewEncapsulation } from '@angular/core';
import { MatBottomSheet } from '@angular/material/bottom-sheet';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatLine } from '@angular/material/core';
import { MatIcon } from '@angular/material/icon';
import { MatListItem, MatNavList } from '@angular/material/list';
import { MatSidenav, MatSidenavContainer, MatSidenavContent } from '@angular/material/sidenav';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { MatToolbar } from '@angular/material/toolbar';
import { MatTooltip } from '@angular/material/tooltip';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs/operators';
import { ExtendedModule } from '@ngbracket/ngx-layout/extended';
import { TranslatePipe } from '@ngx-translate/core';
import { fadeInAnimation } from '../animations/fadeInAnimation';
import { routeAnimations } from '../animations/route.animations';
import { slideInMenuAnimation } from '../animations/slideInMenuAnimation';
import { GuideTourService } from '../guide-tour/guide-tour.service';
import { ChromeExtentionUtilsService } from '../utils/chrome-extention-utils.service';
import { RateSupportComponent } from './rate-support/rate-support.component';

@Component({
  selector: 'mmn-layout',
  templateUrl: './layout.component.html',
  styleUrls: ['./layout.component.scss'],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [routeAnimations, fadeInAnimation, slideInMenuAnimation],
  imports: [
    ToolIconComponent,
    MatToolbar,
    NgClass,
    ExtendedModule,
    MatSlideToggle,
    MatIconButton,
    MatIcon,
    MatSidenavContainer,
    MatSidenav,
    MatNavList,
    MatListItem,
    RouterLink,
    RouterLinkActive,
    MatLine,
    MatButton,
    MatSidenavContent,
    RouterOutlet,
    TranslatePipe,
    MatTooltip
  ]
})
export class LayoutComponent implements AfterViewInit, OnInit, OnDestroy {
  isOpen = false;
  activate = true;
  title = '';
  titleAnimated = false;
  menuLabels: string[] = [];
  stateFadeAnimation = 'inactive';
  statesSlideInMenuAnimation = 'inactive';
  dockedLeft = false;
  helpAvailable = true;
  /** Panneau latéral sur une page sans content script vivant (ouverte avant un rechargement de l'extension) */
  reloadNeeded = false;
  private tabUpdatedListener: (tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo) => void;

  @ViewChild('snav') sidenav: MatSidenav;

  constructor(
    private changeDetectorRef: ChangeDetectorRef,
    private media: MediaMatcher,
    public chromeExtentionUtilsService: ChromeExtentionUtilsService,
    private router: Router,
    private rateSupportSheet: MatBottomSheet,
    private guideTourService: GuideTourService
  ) {}

  ngOnInit(): void {
    chrome.storage.local.get(['settings', 'tuelloDockedLeft'], (results: Record<string, any>) => {
      if (results['settings']) {
        this.menuLabels = results['settings'];
      }
      if (results['tuelloDockedLeft']) {
        this.dockedLeft = results['tuelloDockedLeft'];
      }
      this.changeDetectorRef.detectChanges();
    });

    if (this.chromeExtentionUtilsService.isSidePanel) {
      this.watchContentScript();
    }

    // Écouter les changements de route pour désactiver l'aide sur certaines pages
    this.updateHelpAvailability(this.router.url);
    this.router.events.pipe(filter((event) => event instanceof NavigationEnd)).subscribe((event: NavigationEnd) => {
      this.updateHelpAvailability(event.url);
      this.changeDetectorRef.detectChanges();
    });
  }

  /**
   * Met à jour la disponibilité de l'aide selon la route
   */
  private updateHelpAvailability(url: string): void {
    // Pages sans guide interactif
    const pagesWithoutHelp = ['/settings', '/report'];
    this.helpAvailable = !pagesWithoutHelp.some((page) => url.startsWith(page));
  }

  ngAfterViewInit(): void {
    this.stateFadeAnimation = 'active';
    this.changeDetectorRef.detectChanges();
  }

  /**
   * Permet de fermer le plugin
   */
  close() {
    if (this.chromeExtentionUtilsService.isStandaloneTab) {
      window.close();
      return;
    }
    if (this.chromeExtentionUtilsService.isSidePanel) {
      this.chromeExtentionUtilsService.closeSidePanel();
      return;
    }
    chrome.tabs.getCurrent((tab) => {
      chrome.tabs.sendMessage(
        tab.id,
        'toggle',
        {
          frameId: 0
        },
        () => {}
      );
    });
  }

  animationDone($event) {
    if ($event.toState !== 'active') return;
    this.title = 'Tuello';
    this.titleAnimated = true;
    this.changeDetectorRef.detectChanges();
  }

  toggleDesactivate(e) {
    if (this.activate) {
      chrome.storage.local.set({ disabled: true });
      // on previent background
      chrome.runtime.sendMessage(
        {
          action: 'updateIcon',
          value: 'tuello-stop-32x32.png'
        },
        () => {}
      );
      if (this.chromeExtentionUtilsService.isSidePanel) {
        this.chromeExtentionUtilsService.closeSidePanel();
      } else {
        chrome.tabs.getCurrent((tab) => {
          chrome.tabs.sendMessage(
            tab.id,
            'toggle',
            {
              frameId: 0
            },
            () => {}
          );
        });
      }
      // on previent background
      chrome.runtime.sendMessage(
        {
          action: 'DEACTIVATE'
        },
        () => {}
      );
      e.source.checked = true;
      this.activate = true;
    } else {
      e.source.checked = !this.activate;
      this.activate = !this.activate;
    }
  }

  openSideNav() {
    chrome.storage.local.get(['settings'], (results: Record<string, any>) => {
      if (results['settings']) {
        this.menuLabels = results['settings'];
      }
      this.changeDetectorRef.detectChanges();
    });
  }

  ngOnDestroy(): void {
    if (this.tabUpdatedListener) {
      chrome.tabs.onUpdated.removeListener(this.tabUpdatedListener);
    }
  }

  /**
   * Panneau latéral : vérifie que l'onglet piloté a un content script, à l'ouverture
   * puis à chaque chargement de page. Après un rechargement de l'extension, les pages
   * déjà ouvertes en sont privées et rien n'y fonctionne jusqu'à leur rechargement.
   */
  private watchContentScript(): void {
    const tabId = this.chromeExtentionUtilsService.sidePanelTabId;
    this.tabUpdatedListener = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId || !changeInfo.status) {
        return;
      }
      if (changeInfo.status === 'complete') {
        this.checkContentScript(tabId);
      } else {
        // Page en cours de chargement : son content script n'est pas encore prêt
        this.setReloadNeeded(false);
      }
    };
    chrome.tabs.onUpdated.addListener(this.tabUpdatedListener);
    this.checkContentScript(tabId);
  }

  private checkContentScript(tabId: number): void {
    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError || !tab || tab.status !== 'complete') {
        return;
      }
      // Pages où Chrome n'injecte aucun content script (nouvel onglet, chrome://,
      // Web Store) : les recharger n'y changerait rien.
      if (!this.canHostContentScript(tab.url ?? '')) {
        this.setReloadNeeded(false);
        return;
      }
      chrome.tabs.sendMessage(tabId, { action: 'TUELLO_PING' }, { frameId: 0 }, (response) => {
        this.setReloadNeeded(!!chrome.runtime.lastError || response !== true);
      });
    });
  }

  private canHostContentScript(url: string): boolean {
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return false;
    }
    const { hostname, pathname } = new URL(url);
    return hostname !== 'chromewebstore.google.com' && !(hostname === 'chrome.google.com' && pathname.startsWith('/webstore'));
  }

  private setReloadNeeded(value: boolean): void {
    if (this.reloadNeeded !== value) {
      this.reloadNeeded = value;
      this.changeDetectorRef.detectChanges();
    }
  }

  reloadTargetTab(): void {
    chrome.tabs.reload(this.chromeExtentionUtilsService.sidePanelTabId);
  }

  // Fonction pour gérer la sélection d'un élément
  selectMenuItem(index: number): void {
    this.sidenav.close();
    chrome.storage.local.set({ selectedMenu: index });
  }

  openMosaic() {
    chrome.tabs.create({ url: chrome.runtime.getURL('mosaic/mosaic.html') });
  }

  openRateSupport() {
    this.rateSupportSheet.open(RateSupportComponent);
  }

  /**
   * Demarre le tour guide pour la section actuelle
   */
  startHelpTour(): void {
    // Fermer le sidenav
    this.sidenav.close();
    this.isOpen = false;

    // Determiner le tour a lancer en fonction de la route actuelle
    const currentRoute = this.router.url;
    const tourId = this.guideTourService.getTourIdFromRoute(currentRoute);

    if (tourId) {
      this.guideTourService.startTour(tourId);
    }
  }

  /**
   * Bascule la position du panneau (gauche/droite)
   */
  toggleDockPosition(): void {
    this.dockedLeft = !this.dockedLeft;
    chrome.storage.local.set({ tuelloDockedLeft: this.dockedLeft });

    // Envoyer un message au content script pour changer la position
    chrome.tabs.getCurrent((tab) => {
      if (tab?.id) {
        chrome.tabs.sendMessage(
          tab.id,
          {
            action: 'TOGGLE_DOCK_POSITION',
            value: this.dockedLeft
          },
          { frameId: 0 },
          () => {}
        );
      }
    });

    this.changeDetectorRef.detectChanges();
  }
}
