/**
 * Demonstração no modo GateKey: `/admin?auth=gatekey` liga e a aba lembra; `?auth=senha`
 * volta ao padrão. Só vale no backend de demonstração (sem Convex).
 */
const KEY = "rubrica:demo-auth";

export function demoGateKeyRequested(search: string = window.location.search): boolean {
  const asked = new URLSearchParams(search).get("auth");
  try {
    if (asked === "gatekey") sessionStorage.setItem(KEY, "gatekey");
    else if (asked === "senha") sessionStorage.removeItem(KEY);
    return sessionStorage.getItem(KEY) === "gatekey";
  } catch {
    return asked === "gatekey";
  }
}
