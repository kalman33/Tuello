import { Injectable } from '@angular/core';
import { ComparisonResult } from '../models/ComparisonResult';

@Injectable({
  providedIn: 'root'
})
export class PlayerService {
  public comparisonResults: ComparisonResult[];
  /** Action sur laquelle le rejeu est en pause, null hors pause */
  public pausedActionNumber: number | null = null;

  constructor() {}
}
