/**
 * Ticket assinado (JWT RS256, 15 min) para o link temporário de upload de imagem
 * no navegador (`/mcp/upload`). Usa a mesma chave privada do Convex Auth (`JWT_PRIVATE_KEY`),
 * mas com `aud: "rubrica-mcp-upload"` — o Convex Auth recusa se alguém tentar usar
 * como token de sessão.
 */
import { createPrivateKey, createPublicKey, createSign, createVerify } from "node:crypto";

export const UPLOAD_TICKET_AUD = "rubrica-mcp-upload";
export const UPLOAD_TICKET_TTL_SECONDS = 15 * 60;

export interface UploadTicketPayload {
  sub: string;
  connectionId: string;
  iss: string;
  aud: typeof UPLOAD_TICKET_AUD;
  iat: number;
  exp: number;
  role?: string;
  name?: string;
  folder?: string;
  alt?: Record<string, string>;
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/**
 * O Convex Auth grava o `JWT_PRIVATE_KEY` com espaços no lugar das quebras de linha
 * (o `jose` dele aceita; o `node:crypto` não). Remonta o PEM com o corpo em linhas.
 */
export function normalizePem(key: string): string {
  const match = key.trim().match(/^(-----BEGIN [A-Z ]+-----)\s*([\s\S]+?)\s*(-----END [A-Z ]+-----)$/);
  if (!match) return key;
  const body = (match[2] ?? "").replace(/\s+/g, "").match(/.{1,64}/g)?.join("\n") ?? "";
  return `${match[1]}\n${body}\n${match[3]}\n`;
}

export function mintUploadTicket(opts: {
  userId: string;
  connectionId: string;
  privateKey: string;
  issuer: string;
  role?: string;
  name?: string;
  folder?: string;
  alt?: Record<string, string>;
  now?: number;
  ttlSeconds?: number;
}): string {
  const iat = Math.floor((opts.now ?? Date.now()) / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const payload: UploadTicketPayload = {
    sub: opts.userId,
    connectionId: opts.connectionId,
    iss: opts.issuer,
    aud: UPLOAD_TICKET_AUD,
    iat,
    exp: iat + (opts.ttlSeconds ?? UPLOAD_TICKET_TTL_SECONDS),
    ...(opts.role ? { role: opts.role } : {}),
    ...(opts.name ? { name: opts.name } : {}),
    ...(opts.folder ? { folder: opts.folder } : {}),
    ...(opts.alt && Object.keys(opts.alt).length ? { alt: opts.alt } : {}),
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signature = createSign("RSA-SHA256").update(unsigned).end().sign(createPrivateKey(normalizePem(opts.privateKey)));
  return `${unsigned}.${base64url(signature)}`;
}

export class UploadTicketError extends Error {
  constructor(
    message: string,
    readonly code: "invalid" | "expired" = "invalid",
  ) {
    super(message);
    this.name = "UploadTicketError";
  }
}

export function verifyUploadTicket(
  ticket: string,
  opts: { privateKey: string; issuer: string; now?: number },
): UploadTicketPayload {
  const parts = ticket.trim().split(".");
  if (parts.length !== 3) throw new UploadTicketError("Link de envio inválido.");
  const [headerPart, payloadPart, sigPart] = parts;
  let header: { alg?: unknown; typ?: unknown };
  let payload: Partial<UploadTicketPayload>;
  try {
    header = JSON.parse(Buffer.from(headerPart!, "base64url").toString("utf8")) as { alg?: unknown; typ?: unknown };
    payload = JSON.parse(Buffer.from(payloadPart!, "base64url").toString("utf8")) as Partial<UploadTicketPayload>;
  } catch {
    throw new UploadTicketError("Link de envio inválido.");
  }
  if (header.alg !== "RS256") throw new UploadTicketError("Link de envio inválido.");
  const publicKey = createPublicKey(createPrivateKey(normalizePem(opts.privateKey)));
  const ok = createVerify("RSA-SHA256")
    .update(`${headerPart}.${payloadPart}`)
    .verify(publicKey, Buffer.from(sigPart!, "base64url"));
  if (!ok) throw new UploadTicketError("Link de envio inválido.");
  if (payload.aud !== UPLOAD_TICKET_AUD || payload.iss !== opts.issuer) {
    throw new UploadTicketError("Link de envio inválido.");
  }
  if (typeof payload.sub !== "string" || !payload.sub || typeof payload.connectionId !== "string" || !payload.connectionId) {
    throw new UploadTicketError("Link de envio inválido.");
  }
  const nowSec = Math.floor((opts.now ?? Date.now()) / 1000);
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    throw new UploadTicketError("Este link de envio expirou. Peça um novo link na conversa.", "expired");
  }
  return payload as UploadTicketPayload;
}
