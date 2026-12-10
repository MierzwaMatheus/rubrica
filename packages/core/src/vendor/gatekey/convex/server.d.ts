export type GateKeyAuthProviderOptions = {
    /** Issuer do tenant, ex.: `https://auth.mmlo.app/t/<slug>`. */
    issuer: string;
    /** `clientId` do app no GateKey (usado como `applicationID` / `aud`). */
    clientId: string;
    /** Opcional: sobrescreve a URL do JWKS (padrão: `<issuer>/jwks`). */
    jwksUrl?: string;
};
export type GateKeyCustomJwtProvider = {
    type: "customJwt";
    applicationID: string;
    issuer: string;
    jwks: string;
    algorithm: "RS256";
};
export type GateKeyAuthConfigOptions<TExtraProvider = Record<string, unknown>> = GateKeyAuthProviderOptions & {
    /** Provedores extras (ex.: convivência durante migração do login antigo). */
    extraProviders?: TExtraProvider[];
};
export type GateKeyGrantDimension = {
    id: string;
    type?: string;
    name?: string;
};
export type GateKeyGrant = {
    profile: string;
    scopes: string[];
    modifiers: string[];
    dimensions: Record<string, GateKeyGrantDimension>;
};
export type GateKeyAccessSummary = {
    profiles: string[];
    scopes: string[];
    modifiers: string[];
};
export type ParsedGateKeyAccess = {
    gv: number | null;
    access: GateKeyAccessSummary;
    roles: string[];
    grants: GateKeyGrant[];
    hasGrantsClaim: boolean;
    truncated: boolean;
};
export type DimensionMatch = Record<string, string> | {
    key: string;
    id: string;
};
export type RequireAccessOptions = {
    profile?: string;
    scope?: string;
    modifier?: string;
    dimension?: DimensionMatch;
};
export type ConvexUserIdentityLike = Record<string, unknown> & {
    tokenIdentifier: string;
    subject: string;
    issuer: string;
    email?: string;
    name?: string;
};
export type ConvexAuthCtxLike = {
    auth: {
        getUserIdentity(): Promise<ConvexUserIdentityLike | null>;
    };
};
export type GateKeyAuthErrorCode = "UNAUTHENTICATED" | "FORBIDDEN";
export declare class GateKeyAuthError extends Error {
    readonly code: GateKeyAuthErrorCode;
    constructor(code: GateKeyAuthErrorCode, message: string);
}
/**
 * Gera a entrada `customJwt` (RS256) para `convex/auth.config.ts` apontando para o tenant do GateKey.
 */
export declare function gateKeyAuthProvider(options: GateKeyAuthProviderOptions): GateKeyCustomJwtProvider;
/**
 * Gera o objeto completo para exportar como default em `convex/auth.config.ts`.
 */
export declare function createGateKeyAuthConfig<TExtraProvider = Record<string, unknown>>(options: GateKeyAuthConfigOptions<TExtraProvider>): {
    providers: Array<GateKeyCustomJwtProvider | TExtraProvider>;
};
/**
 * Extrai `gv`, `access`, `roles` e `grants` do objeto retornado por `ctx.auth.getUserIdentity()`.
 * Suporta tanto objetos aninhados quanto chaves achatadas com ponto (`access.profiles`, etc.)
 * produzidas pelo provedor `customJwt` do Convex.
 */
export declare function getAccessFromIdentity(identity: Record<string, unknown> | null | undefined): ParsedGateKeyAccess;
export declare function hasAccess(parsed: ParsedGateKeyAccess, requirement: RequireAccessOptions): boolean;
/**
 * Garante que a chamada Convex está autenticada e devolve `identity`.
 */
export declare function requireAuth(ctx: ConvexAuthCtxLike): Promise<ConvexUserIdentityLike>;
/**
 * Garante autenticação e verifica `profile`, `scope`, `modifier` e/ou `dimension`
 * contra as claims emitidas pelo GateKey no JWT (`ctx.auth.getUserIdentity()`).
 */
export declare function requireAccess(ctx: ConvexAuthCtxLike, requirement?: RequireAccessOptions): Promise<{
    identity: ConvexUserIdentityLike;
    access: ParsedGateKeyAccess;
}>;
export type VerifyLogoutTokenOptions = {
    /** O `logout_token` recebido no POST (campo `logout_token` do formulário). */
    token: string;
    /** Issuer do tenant, ex.: `https://auth.mmlo.app/t/<slug>`. */
    issuer: string;
    /** `clientId` do app no GateKey (precisa bater com o `aud`). */
    clientId: string;
    /** Opcional: sobrescreve a URL do JWKS (padrão: `<issuer>/jwks`). */
    jwksUrl?: string;
    /** Tolerância de relógio em segundos (padrão 5). */
    clockToleranceSeconds?: number;
};
export type GateKeyLogoutClaims = {
    /** Id da pessoa no GateKey (o mesmo `identity.subject` do Convex). */
    sub: string;
    /** Versão do acesso da pessoa neste app; tokens com `gv` menor devem ser recusados. */
    gv: number;
    iat: number;
    jti: string;
};
export declare class GateKeyLogoutTokenError extends Error {
    readonly code: "INVALID_LOGOUT_TOKEN";
    constructor(message: string, options?: {
        cause?: unknown;
    });
}
/**
 * Valida o `logout_token` do GateKey (OIDC Back-Channel Logout 1.0): assinatura RS256 pelo JWKS
 * do tenant, `iss`, `aud`, `exp`, `typ: logout+jwt`, o evento de logout e a ausência de `nonce`.
 * Devolve `{ sub, gv, iat, jti }` ou lança `GateKeyLogoutTokenError`.
 */
export declare function verifyLogoutToken(options: VerifyLogoutTokenOptions): Promise<GateKeyLogoutClaims>;
export type RevocationRecord = {
    /** `gv` do último logout_token recebido para a pessoa. */
    gv: number;
    /** Quando o app gravou o aviso (ms, `Date.now()`). */
    revokedAt: number;
};
/**
 * Conferência pura para o app: `true` quando o access token da pessoa deve ser recusado.
 * `tokenGv` vem do token (`getAccessFromIdentity(identity).gv`); `tokenIat` (segundos) só
 * entra quando o token não traz `gv`. Sem aviso gravado (`revocation` vazio), nada é recusado.
 */
export declare function isTokenRevoked(token: {
    tokenGv?: number | null;
    tokenIat?: number | null;
}, revocation: RevocationRecord | null | undefined): boolean;
//# sourceMappingURL=server.d.ts.map