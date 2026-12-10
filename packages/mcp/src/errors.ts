/** Erro das chamadas ao Convex e ao GateKey, com o tipo que decide a dica ao agente. */
export type ErrorKind = "auth" | "forbidden" | "scope" | "missing-function" | "validation" | "server" | "network";

export class RubricaError extends Error {
  constructor(
    message: string,
    readonly kind: ErrorKind = "server",
  ) {
    super(message);
    this.name = "RubricaError";
  }
}
