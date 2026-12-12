/** Départ voulu par l'application (session terminée) : la confirmation
 * « quitter la page ? » du navigateur ne doit pas l'arrêter — le brouillon,
 * lui, est déjà conservé. */
let leaving = false;

export function allowLeave() {
  leaving = true;
}

export function isLeaving() {
  return leaving;
}
