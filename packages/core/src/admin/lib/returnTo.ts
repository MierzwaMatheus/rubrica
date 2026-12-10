/**
 * Tela de volta do login pelo GateKey: guardada antes de sair para o GateKey e lida na
 * volta (`/admin/callback`). Só aceita caminhos do próprio painel (sem redirecionamento aberto).
 */
export const RETURN_KEY = "rubrica:returnTo";
export const CALLBACK_PATH = "/admin/callback";
const HOME = "/admin";

function safe(path: string | null): string {
  if (!path || !/^\/admin(?:[/?#]|$)/.test(path) || path.startsWith(CALLBACK_PATH)) return HOME;
  return path;
}

export function rememberReturnPath(path: string): void {
  try {
    sessionStorage.setItem(RETURN_KEY, safe(path));
  } catch {
    /* sem sessionStorage: volta ao início */
  }
}

export function takeReturnPath(): string {
  try {
    const path = safe(sessionStorage.getItem(RETURN_KEY));
    sessionStorage.removeItem(RETURN_KEY);
    return path;
  } catch {
    return HOME;
  }
}

/** A URL ainda traz a resposta do GateKey (`code` ou `error`) que o SDK precisa consumir. */
export function hasPendingAuthResponse(search: string = window.location.search): boolean {
  const params = new URLSearchParams(search);
  return params.has("code") || params.has("error");
}
