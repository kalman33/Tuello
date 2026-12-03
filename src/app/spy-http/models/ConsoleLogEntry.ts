export type ConsoleLogLevel = 'log' | 'warn' | 'error' | 'info';

export interface ConsoleLogEntry {
  level: ConsoleLogLevel;
  message: string;
  timestamp: number;
  /** Pile d'appels (erreurs et avertissements), affichée dépliable dans le rapport HTML */
  stack?: string;
}
