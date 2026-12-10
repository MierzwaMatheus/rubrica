/**
 * Sessão do login: fica num arquivo local fora do repositório
 * (`~/.config/rubrica/<projeto>.json`, permissão 600). O MCP só lê e renova o token;
 * a senha não é guardada.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

interface BaseSession {
  convexUrl: string;
  email: string;
  token: string;
  refreshToken: string;
  savedAt: number;
}

/** Login por e-mail e senha (Convex Auth). Sessões antigas não têm `authMode`. */
export interface PasswordSession extends BaseSession {
  authMode?: "password";
}

/** Login pelo GateKey: o token é o access token do GateKey; renova no /token dele. */
export interface GateKeySession extends BaseSession {
  authMode: "gatekey";
  issuer: string;
  clientId: string;
}

export type Session = PasswordSession | GateKeySession;

export function configDir(env: Record<string, string | undefined> = process.env): string {
  if (env.RUBRICA_CONFIG_DIR) return env.RUBRICA_CONFIG_DIR;
  const base = env.XDG_CONFIG_HOME || join(homedir(), ".config");
  return join(base, "rubrica");
}

/** Uma sessão por projeto e por Convex (dev e produção têm logins separados). */
export function sessionPath(project: string, convexUrl: string, env: Record<string, string | undefined> = process.env): string {
  const url = new URL(convexUrl);
  const host = url.hostname.split(".")[0]!.replace(/[^a-z0-9-]/gi, "_");
  return join(configDir(env), `${project}__${host}${url.port ? `-${url.port}` : ""}.json`);
}

export class SessionStore {
  constructor(readonly path: string) {}

  read(): Session | null {
    try {
      const data = JSON.parse(readFileSync(this.path, "utf8")) as Partial<GateKeySession> & { authMode?: string };
      if (typeof data.token !== "string" || typeof data.refreshToken !== "string" || typeof data.email !== "string") return null;
      if (data.authMode === "gatekey" && (typeof data.issuer !== "string" || typeof data.clientId !== "string")) return null;
      return data as Session;
    } catch {
      /* sem sessão */
    }
    return null;
  }

  /** Grava por arquivo temporário + rename (outro processo nunca lê pela metade). */
  write(session: Session): void {
    const dir = join(this.path, "..");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dir, 0o700);
    } catch {
      /* diretório de outra pessoa ou sistema sem chmod */
    }
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(session), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.path);
  }

  /**
   * Trava entre processos (arquivo `.lock` criado com exclusividade): só um renova o
   * refresh token de cada vez. Trava esquecida por um processo que morreu vence em 30 s.
   */
  async withLock<T>(fn: () => Promise<T>, waitMs = 20_000): Promise<T> {
    const lock = `${this.path}.lock`;
    mkdirSync(join(this.path, ".."), { recursive: true, mode: 0o700 });
    const deadline = Date.now() + waitMs;
    for (;;) {
      try {
        writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        try {
          if (Date.now() - statSync(lock).mtimeMs > 30_000) rmSync(lock, { force: true });
        } catch {
          /* sumiu entre uma chamada e outra */
        }
        if (Date.now() > deadline) throw new Error("Outro processo está renovando a sessão há tempo demais.");
        await new Promise((r) => setTimeout(r, 25));
      }
    }
    try {
      return await fn();
    } finally {
      rmSync(lock, { force: true });
    }
  }

  clear(): boolean {
    if (!existsSync(this.path)) return false;
    rmSync(this.path, { force: true });
    return true;
  }
}

/** Claims do JWT (sem conferir a assinatura: quem confere é o Convex). */
export function jwtClaims(token: string): { exp?: number; sub?: string } & Record<string, unknown> {
  try {
    const part = token.split(".")[1];
    if (!part) return {};
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { exp?: number; sub?: string } & Record<string, unknown>;
  } catch {
    return {};
  }
}
