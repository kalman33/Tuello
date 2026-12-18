/**
 * Action
 */
import { IUserAction } from './UserAction';
import { ActionType } from './ActionType';
import { ScreenshotAnnotation } from './ScreenshotAnnotation';

export class Action {
  id: string;

  public actionType: ActionType;
  public userAction: IUserAction;
  public data: any; // pour les images
  public delay = 0;
  /** Délai d'origine (ms) quand `delay` a été compacté : permet d'y revenir, et sert au rejeu
   * d'attente maximale si la page n'est pas prête. Absent si le délai est celui enregistré. */
  public recordedDelay?: number;
  /** Horodatage absolu de création (Date.now()), pour entrelacer actions et requêtes HTTP par ordre chronologique dans le rapport. */
  public timestamp?: number;
  /** Position du clic (coordonnées de page) + géométrie de défilement/viewport au moment de la
   * capture "avant" (voir `attachClickScreenshot`), pour dessiner un repère sur `data`. */
  public screenshotMarker?: {
    pageX: number;
    pageY: number;
    scrollX: number;
    scrollY: number;
    viewportWidth: number;
    viewportHeight: number;
  };
  /** Cadres et tracés au pinceau posés sur une capture. Absents de `data`, qui sert de référence
   * à la comparaison des rejeux : dessinés uniquement dans le rapport HTML. */
  public annotations?: ScreenshotAnnotation[];

  constructor(timeDiff: number, actionType: ActionType, action: IUserAction, data?: any) {
    this.id = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);

    this.actionType = actionType;
    this.userAction = action;
    this.data = data;
    this.delay = timeDiff;
  }
}
