export const profileLogoutEvent = "elf:profile:logout";

export function removeProfileDraft(scope: string) {
  try {
    sessionStorage.removeItem(`elf:profile:draft:${scope}`);
  } catch {
    // El navegador puede bloquear el almacenamiento de sesión.
  }
}

export function clearProfileDraftOnLogout(scope: string) {
  removeProfileDraft(scope);
  try {
    localStorage.setItem(profileLogoutEvent, `${scope}.${crypto.randomUUID()}`);
    localStorage.removeItem(profileLogoutEvent);
  } catch {
    // Algunas configuraciones del navegador impiden notificar a otras pestañas.
  }
}
