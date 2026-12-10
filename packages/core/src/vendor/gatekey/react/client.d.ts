import type { JSONWebKeySet, JWTVerifyGetKey } from "jose";
import { type ParsedAccess } from "./access";
export type GateKeyStatus = "loading" | "authenticated" | "unauthenticated";
export type GateKeyUser = {
    sub: string;
    email?: string;
    emailVerified?: boolean;
    name?: string;
    picture?: string;
    claims: Record<string, unknown>;
};
export type RefreshTokenStorage = {
    get(): string | null;
    set(token: string): void;
    clear(): void;
};
/**
 * Armazenamento padrão do refresh token: closure privada em memória.
 * Nunca grava em `localStorage` nem `sessionStorage`, reduzindo a janela de exfiltração via XSS.
 */
export declare function createMemoryRefreshStore(): RefreshTokenStorage;
/**
 * Alternativa opcional com escopo de aba (`sessionStorage`), apagada ao fechar a aba.
 * Ainda assim nunca utiliza `localStorage`.
 */
export declare function createSessionStorageRefreshStore(storageKey?: string): RefreshTokenStorage;
export type GateKeyClientConfig = {
    issuer: string;
    clientId: string;
    redirectUri: string;
    postLogoutRedirectUri?: string;
    scopes?: string[];
    /** Segundos antes do `exp` para disparar renovação proativa (padrão: 30s). */
    refreshBufferSeconds?: number;
    refreshStorage?: RefreshTokenStorage;
    jwks?: JSONWebKeySet;
    jwksResolver?: JWTVerifyGetKey;
    fetch?: typeof fetch;
    onNavigate?: (url: string) => void;
    /**
     * Ao abrir o app sem refresh token (aba nova, navegador reaberto), confere a sessão
     * no GateKey com `prompt=none` antes de mostrar a tela de entrada. Padrão: `true`.
     * Passe uma função para escolher por URL (ex.: não tentar em páginas públicas).
     */
    silentSignIn?: boolean | ((url: URL) => boolean);
};
export type GateKeySnapshot = {
    status: GateKeyStatus;
    user: GateKeyUser | null;
    accessToken: string | null;
    idToken: string | null;
    expiresAt: number | null;
    access: ParsedAccess;
    error: Error | null;
};
/**
 * Erro do login. `message` já vem em pt-BR e amigável (pode ir direto para a tela);
 * `code` é o código técnico e `detail` guarda o texto técnico original (só para log).
 * Para um texto com o nome do app, use `describeGateKeyError(error, { appName })`.
 */
export declare class GateKeyError extends Error {
    readonly code: string;
    readonly detail: string;
    readonly stateVerified: boolean;
    constructor(code: string, message: string, options?: {
        stateVerified?: boolean;
    });
}
export declare class GateKeyClient {
    private readonly issuer;
    private readonly clientId;
    private readonly redirectUri;
    private readonly postLogoutRedirectUri?;
    private readonly scopes;
    private readonly refreshBufferMs;
    private readonly refreshStorage;
    private readonly fetchImpl;
    private readonly navigate;
    private readonly jwksResolver;
    private readonly txStorageKey;
    private readonly silentStorageKey;
    private silentSignIn;
    private memoryTx;
    private snapshot;
    private readonly listeners;
    private refreshTimer;
    private inFlightRefresh;
    private detachListeners;
    private disposed;
    constructor(config: GateKeyClientConfig);
    getSnapshot: () => GateKeySnapshot;
    subscribe: (listener: () => void) => (() => void);
    private updateSnapshot;
    private saveTransaction;
    private consumeTransaction;
    login(options?: {
        scope?: string;
        extraParams?: Record<string, string>;
    }): Promise<void>;
    /** Troca a regra da entrada silenciosa (o `GateKeyProvider` usa isto). */
    setSilentSignIn(value: boolean | ((url: URL) => boolean)): void;
    /** Marca a tentativa silenciosa nesta aba; devolve `false` se houve uma há pouco. */
    private claimSilentAttempt;
    private startAuthorize;
    isCallbackUrl(urlString?: string): boolean;
    handleCallback(urlString?: string): Promise<GateKeySnapshot>;
    initialize(): Promise<void>;
    refresh(): Promise<string | null>;
    getAccessToken(options?: {
        forceRefresh?: boolean;
    }): Promise<string | null>;
    notifyUnauthorized(): Promise<string | null>;
    fetchWithAuth(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
    logout(options?: {
        postLogoutRedirectUri?: string;
        revoke?: boolean;
    }): Promise<void>;
    attachWindowListeners(): () => void;
    dispose(): void;
    private postToken;
    private applyTokenResponse;
    private prepareTokenResponse;
    private commitTokenResponse;
    private schedulePreExpiryRefresh;
    private clearRefreshTimer;
    private clearLocalSession;
}
//# sourceMappingURL=client.d.ts.map