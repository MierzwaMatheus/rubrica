import { friendlyMessageFor, looksLikeNetworkError } from "./errors";
import { EMPTY_ACCESS, extractAccessFromClaims } from "./access";
import { createJwksKeyResolver, decodeTokenClaims, verifyIdToken } from "./idToken";
import { createAuthState, createPkcePair } from "./pkce";
/**
 * Armazenamento padrão do refresh token: closure privada em memória.
 * Nunca grava em `localStorage` nem `sessionStorage`, reduzindo a janela de exfiltração via XSS.
 */
export function createMemoryRefreshStore() {
    let token = null;
    return {
        get: () => token,
        set: (value) => {
            token = value;
        },
        clear: () => {
            token = null;
        },
    };
}
/**
 * Alternativa opcional com escopo de aba (`sessionStorage`), apagada ao fechar a aba.
 * Ainda assim nunca utiliza `localStorage`.
 */
export function createSessionStorageRefreshStore(storageKey = "gatekey:rt") {
    return {
        get: () => {
            try {
                return typeof window !== "undefined" ? window.sessionStorage.getItem(storageKey) : null;
            }
            catch {
                return null;
            }
        },
        set: (value) => {
            try {
                if (typeof window !== "undefined") {
                    window.sessionStorage.setItem(storageKey, value);
                }
            }
            catch {
                // Ignora ambientes sem sessionStorage disponível
            }
        },
        clear: () => {
            try {
                if (typeof window !== "undefined") {
                    window.sessionStorage.removeItem(storageKey);
                }
            }
            catch {
                // Ignora ambientes sem sessionStorage disponível
            }
        },
    };
}
/** Erros do `prompt=none` que só dizem "precisa entrar": viram tela de entrada, sem erro. */
const SILENT_SOFT_ERRORS = new Set([
    "login_required",
    "consent_required",
    "interaction_required",
    "account_selection_required",
]);
/** Intervalo mínimo entre tentativas silenciosas na mesma aba (evita laço de redirecionamento). */
const SILENT_RETRY_MS = 60_000;
/**
 * Erro do login. `message` já vem em pt-BR e amigável (pode ir direto para a tela);
 * `code` é o código técnico e `detail` guarda o texto técnico original (só para log).
 * Para um texto com o nome do app, use `describeGateKeyError(error, { appName })`.
 */
export class GateKeyError extends Error {
    code;
    detail;
    stateVerified;
    constructor(code, message, options) {
        const stateVerified = options?.stateVerified === true;
        super(friendlyMessageFor(code, message, { stateVerified }));
        this.name = "GateKeyError";
        this.code = code;
        this.detail = message;
        this.stateVerified = stateVerified;
    }
}
function toGateKeyError(cause, fallbackCode) {
    if (cause instanceof GateKeyError)
        return cause;
    const detail = cause instanceof Error ? cause.message : String(cause ?? "");
    return new GateKeyError(looksLikeNetworkError(cause) ? "network_error" : fallbackCode, detail);
}
const DEFAULT_SCOPES = ["openid", "profile", "email", "offline_access"];
const DEFAULT_REFRESH_BUFFER_SECONDS = 30;
function normalizeIssuer(issuer) {
    return issuer.replace(/\/+$/, "");
}
function buildUserFromClaims(idClaims, accessClaims) {
    const sub = (typeof idClaims?.sub === "string" ? idClaims.sub : undefined) ??
        (typeof accessClaims.sub === "string" ? accessClaims.sub : undefined);
    if (!sub)
        return null;
    const accessProfile = accessClaims.profile && typeof accessClaims.profile === "object"
        ? accessClaims.profile
        : {};
    const email = (typeof idClaims?.email === "string" ? idClaims.email : undefined) ??
        (typeof accessProfile.email === "string" ? accessProfile.email : undefined);
    const emailVerified = (typeof idClaims?.email_verified === "boolean" ? idClaims.email_verified : undefined) ??
        (typeof accessProfile.email_verified === "boolean" ? accessProfile.email_verified : undefined);
    const name = (typeof idClaims?.name === "string" ? idClaims.name : undefined) ??
        (typeof accessProfile.name === "string" ? accessProfile.name : undefined);
    const picture = (typeof idClaims?.picture === "string" ? idClaims.picture : undefined) ??
        (typeof accessProfile.picture === "string" ? accessProfile.picture : undefined);
    return {
        sub,
        email,
        emailVerified,
        name,
        picture,
        claims: { ...accessClaims, ...(idClaims ?? {}) },
    };
}
export class GateKeyClient {
    issuer;
    clientId;
    redirectUri;
    postLogoutRedirectUri;
    scopes;
    refreshBufferMs;
    refreshStorage;
    fetchImpl;
    navigate;
    jwksResolver;
    txStorageKey;
    silentStorageKey;
    silentSignIn;
    memoryTx = null;
    snapshot = {
        status: "unauthenticated",
        user: null,
        accessToken: null,
        idToken: null,
        expiresAt: null,
        access: EMPTY_ACCESS,
        error: null,
    };
    listeners = new Set();
    refreshTimer = null;
    inFlightRefresh = null;
    detachListeners = null;
    disposed = false;
    constructor(config) {
        this.issuer = normalizeIssuer(config.issuer);
        this.clientId = config.clientId;
        this.redirectUri = config.redirectUri;
        this.postLogoutRedirectUri = config.postLogoutRedirectUri;
        this.scopes = config.scopes ?? DEFAULT_SCOPES;
        this.refreshBufferMs =
            Math.max(0, config.refreshBufferSeconds ?? DEFAULT_REFRESH_BUFFER_SECONDS) * 1000;
        this.refreshStorage = config.refreshStorage ?? createMemoryRefreshStore();
        this.fetchImpl = config.fetch ?? globalThis.fetch.bind(globalThis);
        this.navigate =
            config.onNavigate ??
                ((url) => {
                    if (typeof window !== "undefined") {
                        window.location.assign(url);
                    }
                });
        this.jwksResolver = createJwksKeyResolver({
            issuer: this.issuer,
            jwks: config.jwks,
            jwksResolver: config.jwksResolver,
            fetch: config.fetch,
        });
        this.txStorageKey = `gatekey:tx:${this.clientId}`;
        this.silentStorageKey = `gatekey:silent:${this.clientId}`;
        this.silentSignIn = config.silentSignIn ?? true;
    }
    getSnapshot = () => this.snapshot;
    subscribe = (listener) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };
    updateSnapshot(next) {
        this.snapshot = { ...this.snapshot, ...next };
        for (const listener of this.listeners) {
            listener();
        }
    }
    saveTransaction(tx) {
        this.memoryTx = tx;
        try {
            if (typeof window !== "undefined") {
                window.sessionStorage.setItem(this.txStorageKey, JSON.stringify(tx));
            }
        }
        catch {
            // Fallback em memória já preenchido
        }
    }
    consumeTransaction() {
        let tx = null;
        try {
            if (typeof window !== "undefined") {
                const raw = window.sessionStorage.getItem(this.txStorageKey);
                window.sessionStorage.removeItem(this.txStorageKey);
                if (raw) {
                    tx = JSON.parse(raw);
                }
            }
        }
        catch {
            // Fallback abaixo
        }
        const resolved = tx ?? this.memoryTx;
        this.memoryTx = null;
        return resolved;
    }
    async login(options) {
        await this.startAuthorize(options, false);
    }
    /** Troca a regra da entrada silenciosa (o `GateKeyProvider` usa isto). */
    setSilentSignIn(value) {
        this.silentSignIn = value;
    }
    /** Marca a tentativa silenciosa nesta aba; devolve `false` se houve uma há pouco. */
    claimSilentAttempt() {
        if (!this.silentSignIn || typeof window === "undefined")
            return false;
        try {
            if (typeof this.silentSignIn === "function" &&
                !this.silentSignIn(new URL(window.location.href))) {
                return false;
            }
            const last = Number(window.sessionStorage.getItem(this.silentStorageKey) ?? 0);
            if (Date.now() - last < SILENT_RETRY_MS)
                return false;
            window.sessionStorage.setItem(this.silentStorageKey, String(Date.now()));
            return true;
        }
        catch {
            return false;
        }
    }
    async startAuthorize(options, silent) {
        const pkce = await createPkcePair();
        const { state, nonce } = createAuthState();
        this.saveTransaction({
            codeVerifier: pkce.codeVerifier,
            state,
            nonce,
            redirectUri: this.redirectUri,
            ...(silent ? { silent: true } : {}),
        });
        const authorizeUrl = new URL(`${this.issuer}/authorize`);
        authorizeUrl.searchParams.set("response_type", "code");
        authorizeUrl.searchParams.set("client_id", this.clientId);
        authorizeUrl.searchParams.set("redirect_uri", this.redirectUri);
        authorizeUrl.searchParams.set("scope", options?.scope ?? this.scopes.join(" "));
        authorizeUrl.searchParams.set("code_challenge", pkce.codeChallenge);
        authorizeUrl.searchParams.set("code_challenge_method", pkce.codeChallengeMethod);
        authorizeUrl.searchParams.set("state", state);
        authorizeUrl.searchParams.set("nonce", nonce);
        if (options?.extraParams) {
            for (const [key, value] of Object.entries(options.extraParams)) {
                authorizeUrl.searchParams.set(key, value);
            }
        }
        if (silent)
            authorizeUrl.searchParams.set("prompt", "none");
        this.navigate(authorizeUrl.toString());
    }
    isCallbackUrl(urlString) {
        const href = urlString ?? (typeof window !== "undefined" ? window.location.href : "");
        if (!href)
            return false;
        try {
            const current = new URL(href);
            const target = new URL(this.redirectUri);
            if (current.origin !== target.origin || current.pathname !== target.pathname) {
                return false;
            }
            return current.searchParams.has("code") || current.searchParams.has("error");
        }
        catch {
            return false;
        }
    }
    async handleCallback(urlString) {
        const href = urlString ?? (typeof window !== "undefined" ? window.location.href : "");
        const url = new URL(href);
        const error = url.searchParams.get("error");
        const code = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        const tx = this.consumeTransaction();
        if (!state || !tx) {
            const err = new GateKeyError("invalid_callback", "Parâmetros de callback ausentes ou transação PKCE não encontrada.");
            this.updateSnapshot({ status: "unauthenticated", error: err });
            throw err;
        }
        if (tx.state !== state) {
            const err = new GateKeyError("state_mismatch", "Parâmetro state do callback não confere.");
            this.updateSnapshot({ status: "unauthenticated", error: err });
            throw err;
        }
        if (error) {
            if (tx.silent && SILENT_SOFT_ERRORS.has(error)) {
                // Sem sessão no GateKey: só mostra a tela de entrada.
                this.updateSnapshot({ status: "unauthenticated", error: null });
                return this.snapshot;
            }
            const desc = url.searchParams.get("error_description") ?? error;
            const err = new GateKeyError(error, desc, { stateVerified: true });
            this.updateSnapshot({ status: "unauthenticated", error: err });
            throw err;
        }
        if (!code) {
            const err = new GateKeyError("invalid_callback", "Parâmetros de callback ausentes ou transação PKCE não encontrada.");
            this.updateSnapshot({ status: "unauthenticated", error: err });
            throw err;
        }
        this.updateSnapshot({ status: "loading", error: null });
        try {
            const body = new URLSearchParams({
                grant_type: "authorization_code",
                client_id: this.clientId,
                redirect_uri: tx.redirectUri,
                code,
                code_verifier: tx.codeVerifier,
            });
            const tokens = await this.postToken(body);
            await this.applyTokenResponse(tokens, tx.nonce);
            return this.snapshot;
        }
        catch (cause) {
            const err = toGateKeyError(cause, "token_error");
            this.clearLocalSession(err);
            throw err;
        }
    }
    async initialize() {
        if (this.isCallbackUrl()) {
            await this.handleCallback();
            if (typeof window !== "undefined") {
                const cleanUrl = new URL(window.location.href);
                cleanUrl.searchParams.delete("code");
                cleanUrl.searchParams.delete("state");
                cleanUrl.searchParams.delete("error");
                cleanUrl.searchParams.delete("error_description");
                window.history.replaceState({}, "", cleanUrl.toString());
            }
            return;
        }
        if (this.refreshStorage.get()) {
            this.updateSnapshot({ status: "loading", error: null });
            await this.refresh();
            return;
        }
        if (this.claimSilentAttempt()) {
            this.updateSnapshot({ status: "loading", error: null });
            await this.startAuthorize(undefined, true);
            return;
        }
        this.updateSnapshot({ status: "unauthenticated", error: null });
    }
    async refresh() {
        if (this.inFlightRefresh) {
            return this.inFlightRefresh;
        }
        const refreshToken = this.refreshStorage.get();
        if (!refreshToken) {
            if (this.snapshot.status === "loading") {
                this.updateSnapshot({ status: "unauthenticated" });
            }
            return null;
        }
        let promise = null;
        promise = (async () => {
            try {
                const body = new URLSearchParams({
                    grant_type: "refresh_token",
                    client_id: this.clientId,
                    refresh_token: refreshToken,
                });
                const tokens = await this.postToken(body);
                const prepared = await this.prepareTokenResponse(tokens);
                if (this.inFlightRefresh === promise) {
                    this.inFlightRefresh = null;
                }
                this.commitTokenResponse(prepared);
                return this.snapshot.accessToken;
            }
            catch (cause) {
                if (this.inFlightRefresh === promise) {
                    this.inFlightRefresh = null;
                }
                const raw = toGateKeyError(cause, "refresh_failed");
                // invalid_grant aqui é o refresh recusado (sessão encerrada, acesso cortado), não o código do login.
                const err = raw instanceof GateKeyError && raw.code === "invalid_grant"
                    ? new GateKeyError("refresh_failed", raw.detail)
                    : raw;
                this.clearLocalSession(err);
                return null;
            }
        })();
        this.inFlightRefresh = promise;
        return promise;
    }
    async getAccessToken(options) {
        if (options?.forceRefresh) {
            return this.refresh();
        }
        const { accessToken, expiresAt } = this.snapshot;
        if (accessToken && expiresAt !== null && Date.now() < expiresAt - this.refreshBufferMs) {
            return accessToken;
        }
        if (this.refreshStorage.get()) {
            return this.refresh();
        }
        if (accessToken && (expiresAt === null || Date.now() < expiresAt)) {
            return accessToken;
        }
        return null;
    }
    async notifyUnauthorized() {
        return this.refresh();
    }
    async fetchWithAuth(input, init) {
        const token = await this.getAccessToken();
        const withAuth = (bearer) => {
            const headers = new Headers(init?.headers);
            if (bearer) {
                headers.set("Authorization", `Bearer ${bearer}`);
            }
            return { ...init, headers };
        };
        const response = await this.fetchImpl(input, withAuth(token));
        if (response.status !== 401) {
            return response;
        }
        const refreshed = await this.notifyUnauthorized();
        if (!refreshed) {
            return response;
        }
        return this.fetchImpl(input, withAuth(refreshed));
    }
    async logout(options) {
        const idTokenHint = this.snapshot.idToken;
        const refreshToken = this.refreshStorage.get();
        this.clearLocalSession(null);
        if (options?.revoke !== false && refreshToken) {
            try {
                await this.fetchImpl(`${this.issuer}/revoke`, {
                    method: "POST",
                    headers: { "Content-Type": "application/x-www-form-urlencoded" },
                    body: new URLSearchParams({
                        client_id: this.clientId,
                        token: refreshToken,
                        token_type_hint: "refresh_token",
                    }).toString(),
                });
            }
            catch {
                // Revogação é best-effort; end_session no GateKey também revoga a sessão SSO e os refresh tokens
            }
        }
        const logoutUrl = new URL(`${this.issuer}/logout`);
        logoutUrl.searchParams.set("client_id", this.clientId);
        if (idTokenHint) {
            logoutUrl.searchParams.set("id_token_hint", idTokenHint);
        }
        const postLogout = options?.postLogoutRedirectUri ?? this.postLogoutRedirectUri;
        if (postLogout) {
            logoutUrl.searchParams.set("post_logout_redirect_uri", postLogout);
        }
        this.navigate(logoutUrl.toString());
    }
    attachWindowListeners() {
        if (this.detachListeners)
            return this.detachListeners;
        if (typeof window === "undefined")
            return () => { };
        const handleFocus = () => {
            if (this.snapshot.status === "authenticated" && this.refreshStorage.get()) {
                void this.refresh();
            }
        };
        const handleVisibilityChange = () => {
            if (typeof document !== "undefined" &&
                document.visibilityState === "visible" &&
                this.snapshot.status === "authenticated" &&
                this.refreshStorage.get()) {
                void this.refresh();
            }
        };
        window.addEventListener("focus", handleFocus);
        if (typeof document !== "undefined") {
            document.addEventListener("visibilitychange", handleVisibilityChange);
        }
        this.detachListeners = () => {
            window.removeEventListener("focus", handleFocus);
            if (typeof document !== "undefined") {
                document.removeEventListener("visibilitychange", handleVisibilityChange);
            }
            this.detachListeners = null;
        };
        return this.detachListeners;
    }
    dispose() {
        this.disposed = true;
        this.clearRefreshTimer();
        this.detachListeners?.();
        this.listeners.clear();
    }
    async postToken(body) {
        const response = await this.fetchImpl(`${this.issuer}/token`, {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                Accept: "application/json",
            },
            body: body.toString(),
        });
        const data = (await response.json().catch(() => ({})));
        if (!response.ok) {
            const code = typeof data.error === "string" ? data.error : `http_${response.status}`;
            const message = typeof data.error_description === "string"
                ? data.error_description
                : `Erro no endpoint /token (${response.status})`;
            throw new GateKeyError(code, message);
        }
        if (typeof data.access_token !== "string" || !data.access_token) {
            throw new GateKeyError("invalid_token_response", "Resposta de /token sem access_token.");
        }
        return data;
    }
    async applyTokenResponse(tokens, expectedNonce) {
        const prepared = await this.prepareTokenResponse(tokens, expectedNonce);
        this.commitTokenResponse(prepared);
    }
    async prepareTokenResponse(tokens, expectedNonce) {
        let verifiedIdClaims = null;
        if (tokens.id_token) {
            verifiedIdClaims = await verifyIdToken(tokens.id_token, {
                issuer: this.issuer,
                clientId: this.clientId,
                expectedNonce,
                jwksResolver: this.jwksResolver,
            });
        }
        else if (expectedNonce !== undefined) {
            throw new GateKeyError("missing_id_token", "Resposta de login sem id_token.");
        }
        const accessClaims = decodeTokenClaims(tokens.access_token);
        const access = extractAccessFromClaims(accessClaims);
        const user = buildUserFromClaims(verifiedIdClaims, accessClaims);
        const expSeconds = typeof accessClaims.exp === "number"
            ? accessClaims.exp
            : tokens.expires_in !== undefined
                ? Math.floor(Date.now() / 1000) + tokens.expires_in
                : null;
        const expiresAt = expSeconds !== null ? expSeconds * 1000 : null;
        return {
            user,
            accessToken: tokens.access_token,
            idToken: tokens.id_token ?? this.snapshot.idToken,
            refreshToken: tokens.refresh_token,
            expiresAt,
            access,
        };
    }
    commitTokenResponse(prepared) {
        if (prepared.refreshToken) {
            this.refreshStorage.set(prepared.refreshToken);
        }
        this.updateSnapshot({
            status: "authenticated",
            user: prepared.user,
            accessToken: prepared.accessToken,
            idToken: prepared.idToken,
            expiresAt: prepared.expiresAt,
            access: prepared.access,
            error: null,
        });
        this.schedulePreExpiryRefresh(prepared.expiresAt);
    }
    schedulePreExpiryRefresh(expiresAt) {
        this.clearRefreshTimer();
        if (this.disposed || expiresAt === null || !this.refreshStorage.get())
            return;
        const delayMs = Math.max(0, expiresAt - Date.now() - this.refreshBufferMs);
        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = null;
            void this.refresh();
        }, delayMs);
    }
    clearRefreshTimer() {
        if (this.refreshTimer !== null) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
    }
    clearLocalSession(error) {
        this.clearRefreshTimer();
        this.refreshStorage.clear();
        this.updateSnapshot({
            status: "unauthenticated",
            user: null,
            accessToken: null,
            idToken: null,
            expiresAt: null,
            access: EMPTY_ACCESS,
            error,
        });
    }
}
//# sourceMappingURL=client.js.map