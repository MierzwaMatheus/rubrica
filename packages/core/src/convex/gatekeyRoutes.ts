/**
 * `POST /gatekey/logout`: back-channel logout do GateKey (OIDC Back-Channel Logout,
 * adaptado). O GateKey avisa aqui quando corta o acesso de alguém; o Rubrica guarda o `gv`
 * do aviso e passa a recusar os tokens com `gv` menor (`assertNotRevoked`, em `auth.ts`).
 *
 * Cadastre `https://<deployment>.convex.site/gatekey/logout` como URL de back-channel
 * logout do app no GateKey. No modo senha a rota responde 404.
 */
import type { HttpRouter } from "convex/server";
import { GateKeyLogoutTokenError, verifyLogoutToken } from "../vendor/gatekey/convex/server";
import { gatekeyConfig, isGateKeyMode } from "./lib/gatekey";
import { httpAction, ref, type ActionCtx } from "./server";

export const GATEKEY_LOGOUT_PATH = "/gatekey/logout";

const recordRevocation = ref<"mutation", { sub: string; gv: number }, null>("mutation", "users", "recordGateKeyRevocation");

export function addGateKeyRoutes(http: HttpRouter): void {
  http.route({
    path: GATEKEY_LOGOUT_PATH,
    method: "POST",
    handler: httpAction(async (actionCtx, req) => {
      const ctx = actionCtx as unknown as ActionCtx;
      if (!isGateKeyMode()) return new Response("Not found", { status: 404 });
      const token = (await req.formData().catch(() => null))?.get("logout_token");
      if (typeof token !== "string" || !token) return new Response("logout_token ausente", { status: 400 });
      const { issuer, clientId, jwksUrl } = gatekeyConfig();
      try {
        const { sub, gv } = await verifyLogoutToken({ token, issuer, clientId, jwksUrl });
        await ctx.runMutation(recordRevocation, { sub, gv });
      } catch (err) {
        if (err instanceof GateKeyLogoutTokenError) return new Response("invalid", { status: 400 });
        throw err;
      }
      return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    }),
  });
}
