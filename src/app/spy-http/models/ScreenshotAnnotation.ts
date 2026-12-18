/**
 * Annotation tracée par l'utilisateur sur une capture d'écran (cadre ou pinceau), pour
 * signaler un élément de la page : faute d'orthographe, décalage...
 *
 * Les positions sont des fractions (0 à 1) de la largeur et de la hauteur de la capture :
 * elles restent justes quelle que soit la résolution de l'image. L'annotation n'est JAMAIS
 * incrustée dans l'image enregistrée : celle-ci sert de référence à la comparaison des rejeux
 * et doit rester intacte. Elle n'est dessinée qu'à la génération du rapport HTML.
 */
export type ScreenshotAnnotation = { type: 'rect'; x: number; y: number; width: number; height: number } | { type: 'brush'; points: Array<[number, number]> };
