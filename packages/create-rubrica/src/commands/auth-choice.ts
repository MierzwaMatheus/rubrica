/**
 * Escolha do login do painel (senha ou GateKey), compartilhada por `setup` e `config`:
 * lê as opções, pergunta o que falta (o segredo de servidor com prompt oculto) e aplica o
 * modo no projeto. O segredo só vai para as variáveis do Convex: nunca para o
 * `rubrica.json`, para arquivo nem para a tela.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ArgError, type ParsedArgs } from "../utils/args.js";
import { convexEnvGet, type ConvexContext } from "../utils/convex.js";
import { readEnvLocal } from "../utils/env.js";
import { writeFiles } from "../utils/fs.js";
import { AUTH_CONFIG_SOURCE, AUTH_CONFIG_TODO, applyGatekeyEnv, applyPasswordEnv, classifyAuthConfig, gatekeyAdminGuide, normalizeIssuer, type GatekeyChoice } from "../project/auth.js";
import { validateIssuer, type AuthState, type RubricaState } from "../state.js";
import { ask, askSecret, choose, log, note } from "../ui.js";

/** Opções do CLI do login (`setup` e `config`). */
export const AUTH_ARGS = {
  values: ["auth", "gatekey-issuer", "gatekey-client-id", "gatekey-jwks-url", "gatekey-server-base"],
  flags: ["gatekey-secret-stdin"],
} as const;

export type AuthChoice = { mode: "senha" } | ({ mode: "gatekey" } & GatekeyChoice);

export interface AuthRequest {
  mode: "senha" | "gatekey";
  issuer?: string;
  clientId?: string;
  jwksUrl?: string;
  serverBase?: string;
  secretStdin?: boolean;
}

export interface AuthDeps {
  /** Dá para perguntar o que faltar? */
  interactive: boolean;
  /** Lê o segredo da entrada padrão (`--gatekey-secret-stdin`). */
  readStdin?: () => Promise<string>;
  /** O Convex já tem um segredo de servidor (Enter mantém). */
  hasSecret?: boolean | (() => boolean);
  /** Retomada de um projeto já em GateKey com o segredo no Convex: não pergunta de novo. */
  keepSecret?: boolean;
}

/** A opção `--auth` e as do GateKey, se vierem. */
export function authRequestFromArgs(args: Pick<ParsedArgs, "values" | "flags">): AuthRequest | undefined {
  const v = args.values;
  const gatekeyOnly = ["gatekey-issuer", "gatekey-client-id", "gatekey-jwks-url", "gatekey-server-base"].some((k) => v[k] !== undefined) || args.flags.has("gatekey-secret-stdin");
  if (v.auth === undefined) {
    if (gatekeyOnly) throw new ArgError("As opções --gatekey-* só valem com --auth gatekey.");
    return undefined;
  }
  const mode = v.auth.trim().toLowerCase();
  if (mode !== "senha" && mode !== "gatekey" && mode !== "password") throw new ArgError(`--auth aceita "senha" ou "gatekey" (veio "${v.auth}").`);
  if (mode !== "gatekey" && gatekeyOnly) throw new ArgError("As opções --gatekey-* só valem com --auth gatekey.");
  return {
    mode: mode === "gatekey" ? "gatekey" : "senha",
    ...(v["gatekey-issuer"] !== undefined && { issuer: v["gatekey-issuer"] }),
    ...(v["gatekey-client-id"] !== undefined && { clientId: v["gatekey-client-id"] }),
    ...(v["gatekey-jwks-url"] !== undefined && { jwksUrl: v["gatekey-jwks-url"] }),
    ...(v["gatekey-server-base"] !== undefined && { serverBase: v["gatekey-server-base"] }),
    ...(args.flags.has("gatekey-secret-stdin") && { secretStdin: true }),
  };
}

export async function readAllStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Buffer));
  return Buffer.concat(chunks).toString("utf-8").trim();
}

const badClientId = (id: string) => (!id.trim() || /\s/.test(id.trim()) ? "O id do app (--gatekey-client-id) não pode ficar vazio nem ter espaços." : undefined);

/** Confere as opções sem perguntar nem tocar no Convex (falha cedo, antes de qualquer gravação). */
export function checkAuthRequest(request: AuthRequest, current: AuthState, interactive: boolean): void {
  if (request.mode === "senha") return;
  const before = current.mode === "gatekey" ? current : undefined;
  const issuer = request.issuer ?? before?.issuer;
  if (issuer) {
    const bad = validateIssuer(normalizeIssuer(issuer));
    if (bad) throw new ArgError(bad);
  } else if (!interactive) throw new ArgError("Informe o endereço do GateKey com --gatekey-issuer (ex.: https://auth.mmlo.app/t/mmlo).");
  const clientId = request.clientId ?? before?.clientId;
  if (clientId !== undefined) {
    const bad = badClientId(clientId);
    if (bad) throw new ArgError(bad);
  } else if (!interactive) throw new ArgError("Informe o id do app do site no GateKey com --gatekey-client-id.");
}

/** Completa o pedido (perguntando, se der) e valida. */
export async function resolveAuthChoice(request: AuthRequest, current: AuthState, deps: AuthDeps): Promise<AuthChoice> {
  if (request.mode === "senha") return { mode: "senha" };
  checkAuthRequest(request, current, deps.interactive);
  const before = current.mode === "gatekey" ? current : undefined;
  const issuer = normalizeIssuer(request.issuer ?? before?.issuer ?? (await ask("Endereço do GateKey (o issuer, ex.: https://auth.mmlo.app/t/mmlo):", { validate: (s) => validateIssuer(normalizeIssuer(s)) })));
  const clientId = (request.clientId ?? before?.clientId ?? (await ask("Id do app do site no GateKey (client id):", { validate: badClientId }))).trim();
  let secret: string | undefined;
  const hasSecret = typeof deps.hasSecret === "function" ? deps.hasSecret() : (deps.hasSecret ?? false);
  if (request.secretStdin) {
    secret = (await (deps.readStdin ?? readAllStdin)()).trim() || undefined;
    if (!secret) throw new ArgError("--gatekey-secret-stdin: a entrada padrão veio vazia.");
  } else if (deps.interactive && !deps.keepSecret) {
    secret = (await askSecret(`Segredo de servidor do app no GateKey (fica só no Convex${hasSecret ? "; Enter mantém o atual" : "; Enter para pular"}):`)).trim() || undefined;
  }
  if (!secret && !hasSecret) log.warn("Sem o segredo de servidor, a gestão de pessoas pelo painel e o conector de IA não funcionam. Passe --gatekey-secret-stdin ou rode de novo no terminal.");
  return {
    mode: "gatekey",
    issuer,
    clientId,
    ...(secret && { secret }),
    ...(request.jwksUrl && { jwksUrl: request.jwksUrl }),
    ...(request.serverBase && { serverBase: request.serverBase }),
  };
}

/** Pergunta o modo de login (primeira configuração ou `config`). */
export async function askAuthRequest(current: AuthState): Promise<AuthRequest> {
  const mode = await choose<"senha" | "gatekey">(
    "Login do painel",
    [
      { value: "senha", label: "Senha (padrão)", hint: "e-mail e senha, guardados neste site" },
      { value: "gatekey", label: "GateKey", hint: "login único e equipe geridos no GateKey" },
    ],
    current.mode,
  );
  return { mode };
}

/** Variáveis do Convex do modo escolhido (e `RUBRICA_AUTH=password` ao voltar para a senha). */
export function applyAuthEnv(ctx: ConvexContext, choice: AuthChoice): void {
  if (choice.mode === "gatekey") applyGatekeyEnv(ctx, choice);
  else applyPasswordEnv(ctx);
}

/** O `convex/auth.config.ts` precisa chamar `rubricaAuthProviders`: troca o do modelo antigo; o personalizado recebe o aviso. */
export function ensureAuthConfigFile(projectDir: string): "ok" | "reescrito" | "personalizado" {
  const path = join(projectDir, "convex/auth.config.ts");
  const status = classifyAuthConfig(existsSync(path) ? readFileSync(path, "utf-8") : undefined);
  if (status === "novo") return "ok";
  if (status === "personalizado") {
    log.warn(`convex/auth.config.ts é do projeto e não foi alterado: ${AUTH_CONFIG_TODO}`);
    return "personalizado";
  }
  writeFiles(projectDir, { "convex/auth.config.ts": AUTH_CONFIG_SOURCE });
  log.info("convex/auth.config.ts agora usa rubricaAuthProviders() (vale nos dois modos).");
  return "reescrito";
}

/** Mostra o roteiro de quem administra o GateKey (sem segredo). */
export function showGatekeyGuide(projectDir: string, state: RubricaState, auth: Extract<AuthState, { mode: "gatekey" }>): void {
  const env = readEnvLocal(projectDir);
  note(gatekeyAdminGuide({ siteUrl: state.identidade.url, ...(env.CONVEX_SITE_URL && { convexSiteUrl: env.CONVEX_SITE_URL }), issuer: auth.issuer, clientId: auth.clientId }), "GateKey: o que cadastrar");
}

/** O Convex já tem o segredo de servidor? */
export const hasServerSecret = (ctx: ConvexContext) => !!convexEnvGet(ctx, "GATEKEY_SERVER_SECRET");
