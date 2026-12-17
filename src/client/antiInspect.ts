/**
 * Dissuasion côté UI UNIQUEMENT. Ce n'est PAS une mesure de sécurité :
 * la vraie protection est que le serveur n'envoie jamais les cartes cachées.
 */
export function installAntiInspect(): void {
  if (import.meta.env.DEV) return; // confort de développement
  window.addEventListener("contextmenu", (e) => e.preventDefault());
  window.addEventListener(
    "keydown",
    (e) => {
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      const blocked =
        k === "f12" ||
        (ctrl && e.shiftKey && (k === "i" || k === "j" || k === "c")) ||
        (ctrl && e.altKey && (k === "i" || k === "j" || k === "c")) ||
        (ctrl && k === "u");
      if (blocked) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { capture: true },
  );
}
