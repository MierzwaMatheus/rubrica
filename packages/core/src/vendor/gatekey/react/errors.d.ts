/**
 * Erros do login em texto amigável (pt-BR) para o app mostrar à pessoa.
 * Cobre o retorno OIDC (`?error=...`), a troca do code, a renovação da sessão e falhas de rede.
 */
export type GateKeyErrorDescription = {
    /** Frase curta em pt-BR: o que aconteceu e o que a pessoa pode fazer. */
    message: string;
    /** Código técnico (ex.: `access_denied`), para um detalhe discreto ou o suporte. */
    code?: string;
};
export type DescribeGateKeyErrorOptions = {
    /** Nome do app, usado quando a frase fala dele. */
    appName?: string;
};
export declare function looksLikeNetworkError(error: unknown): boolean;
/**
 * Transforma o erro do login (o `error` de `useGateKey()`, ou o que `handleCallback` lança)
 * numa frase pt-BR amigável, mantendo o código técnico à parte.
 *
 * `access_denied` só usa a frase enviada pelo GateKey quando `stateVerified` for `true`
 * (ou seja, quando o `state` do callback bateu com a transação pendente); caso contrário,
 * cai na frase fixa do mapa para impedir injeção de texto via URL.
 */
export declare function describeGateKeyError(error: unknown, options?: DescribeGateKeyErrorOptions): GateKeyErrorDescription;
/** Mensagem que o `GateKeyError` carrega: já amigável, com o texto técnico guardado em `detail`. */
export declare function friendlyMessageFor(code: string, rawMessage: string, options?: {
    stateVerified?: boolean;
}): string;
//# sourceMappingURL=errors.d.ts.map