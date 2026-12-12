import { useCallback, useEffect, useRef, useState } from "react";

/** Brouillons des saisies longues, gardés dans l'onglet (sessionStorage).
 *
 * But : une session qui expire pendant une saisie ne la perd plus. La page de
 * connexion s'ouvre dans le même onglet, donc le brouillon y survit ; il est
 * proposé à la réouverture du formulaire. Il n'est jamais envoyé au serveur,
 * disparaît avec l'onglet et à la déconnexion volontaire (poste partagé), et
 * porte l'identifiant du compte : un autre compte ne le voit pas. */
const PREFIX = "idpmc_draft:";

interface StoredDraft<T> {
  value: T;
  savedAt: number;
}

function storageKey(userId: number, key: string) {
  return `${PREFIX}${userId}:${key}`;
}

export function readDraft<T>(userId: number, key: string): StoredDraft<T> | null {
  try {
    const raw = sessionStorage.getItem(storageKey(userId, key));
    return raw ? (JSON.parse(raw) as StoredDraft<T>) : null;
  } catch {
    return null;
  }
}

export function writeDraft<T>(userId: number, key: string, value: T, now = Date.now()) {
  try {
    sessionStorage.setItem(storageKey(userId, key), JSON.stringify({ value, savedAt: now }));
  } catch {
    /* stockage plein ou indisponible : la saisie continue sans brouillon */
  }
}

export function removeDraft(userId: number, key: string) {
  try {
    sessionStorage.removeItem(storageKey(userId, key));
  } catch {
    /* rien à faire */
  }
}

/** Déconnexion volontaire : plus aucun brouillon dans l'onglet. */
export function clearAllDrafts() {
  try {
    Object.keys(sessionStorage)
      .filter((k) => k.startsWith(PREFIX))
      .forEach((k) => sessionStorage.removeItem(k));
  } catch {
    /* rien à faire */
  }
}

export interface DraftControl<T> {
  /** Brouillon trouvé à l'ouverture, en attente de la décision de l'utilisateur. */
  pending: StoredDraft<T> | null;
  restore: () => void;
  discard: () => void;
  /** À appeler après un enregistrement réussi. */
  clear: () => void;
}

/**
 * - `key` : ce que le brouillon concerne (formulaire + personne + campagne…) ;
 *   null tant que les données du serveur ne sont pas chargées.
 * - Tant que `dirty`, chaque modification est écrite tout de suite (pas de
 *   délai : une expiration peut survenir à tout moment).
 * - `apply` reçoit le brouillon quand l'utilisateur choisit de le reprendre.
 */
export function useDraft<T>(
  userId: number | undefined,
  key: string | null,
  value: T,
  dirty: boolean,
  apply: (value: T) => void,
): DraftControl<T> {
  const [pending, setPending] = useState<StoredDraft<T> | null>(null);
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const writtenKeyRef = useRef(key);

  // Ouverture, ou changement de personne, de campagne : brouillon à proposer ?
  useEffect(() => {
    if (!userId || !key) {
      setPending(null);
      return;
    }
    setPending(readDraft<T>(userId, key));
  }, [userId, key]);

  // Saisie en cours : le brouillon suit. Une proposition non tranchée n'est
  // pas écrasée tant que l'utilisateur n'a rien modifié.
  // Changement de personne ou de campagne : au premier rendu, `value` et
  // `dirty` sont encore ceux de l'ancien formulaire — ne pas les écrire sous
  // la nouvelle clé.
  useEffect(() => {
    const keyChanged = writtenKeyRef.current !== key;
    writtenKeyRef.current = key;
    if (keyChanged || !userId || !key || !dirty) return;
    setPending(null);
    writeDraft(userId, key, value);
  }, [userId, key, dirty, value]);

  const restore = useCallback(() => {
    if (!pending) return;
    applyRef.current(pending.value);
    setPending(null);
  }, [pending]);

  const discard = useCallback(() => {
    if (userId && key) removeDraft(userId, key);
    setPending(null);
  }, [userId, key]);

  const clear = useCallback(() => {
    if (userId && key) removeDraft(userId, key);
  }, [userId, key]);

  return { pending, restore, discard, clear };
}
