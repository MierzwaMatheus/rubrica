import { jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, } from "react";
import { evaluateAccess, } from "./access";
import { GateKeyClient, } from "./client";
const GateKeyContext = createContext(null);
export function GateKeyProvider({ children, client: externalClient, issuer, clientId, redirectUri, postLogoutRedirectUri, scopes, refreshBufferSeconds, refreshStorage, jwks, jwksResolver, fetch: customFetch, onNavigate, silentSignIn, }) {
    const scopesKey = scopes?.join(" ") ?? "";
    const client = useMemo(() => {
        if (externalClient)
            return externalClient;
        return new GateKeyClient({
            issuer,
            clientId,
            redirectUri,
            postLogoutRedirectUri,
            scopes: scopesKey ? scopesKey.split(" ") : undefined,
            refreshBufferSeconds,
            refreshStorage,
            jwks,
            jwksResolver,
            fetch: customFetch,
            onNavigate,
        });
    }, [
        externalClient,
        issuer,
        clientId,
        redirectUri,
        postLogoutRedirectUri,
        scopesKey,
        refreshBufferSeconds,
        refreshStorage,
        jwks,
        jwksResolver,
        customFetch,
        onNavigate,
    ]);
    // Fora das dependências do client: a função pode mudar a cada render sem recriá-lo.
    useEffect(() => {
        if (silentSignIn !== undefined)
            client.setSilentSignIn(silentSignIn);
    }, [client, silentSignIn]);
    useEffect(() => {
        const detach = client.attachWindowListeners();
        if (!externalClient) {
            void client.initialize();
        }
        return () => {
            detach();
            if (!externalClient) {
                client.dispose();
            }
        };
    }, [client, externalClient]);
    const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
    const value = useMemo(() => ({ client, snapshot }), [client, snapshot]);
    return _jsx(GateKeyContext.Provider, { value: value, children: children });
}
function useGateKeyContext() {
    const ctx = useContext(GateKeyContext);
    if (!ctx) {
        throw new Error("useGateKey/useAccess deve ser usado dentro de <GateKeyProvider>.");
    }
    return ctx;
}
export function useGateKey() {
    const { client, snapshot } = useGateKeyContext();
    const login = useCallback((options) => client.login(options), [client]);
    const logout = useCallback((options) => client.logout(options), [client]);
    const refresh = useCallback(() => client.refresh(), [client]);
    const getAccessToken = useCallback((options) => client.getAccessToken(options), [client]);
    const notifyUnauthorized = useCallback(() => client.notifyUnauthorized(), [client]);
    const fetchWithAuth = useCallback((input, init) => client.fetchWithAuth(input, init), [client]);
    return useMemo(() => ({
        status: snapshot.status,
        isLoading: snapshot.status === "loading",
        isAuthenticated: snapshot.status === "authenticated",
        user: snapshot.user,
        accessToken: snapshot.accessToken,
        error: snapshot.error,
        login,
        logout,
        refresh,
        getAccessToken,
        notifyUnauthorized,
        fetchWithAuth,
    }), [snapshot, login, logout, refresh, getAccessToken, notifyUnauthorized, fetchWithAuth]);
}
export function useAccess() {
    const { snapshot } = useGateKeyContext();
    const parsed = snapshot.access;
    const can = useCallback((profile, options) => evaluateAccess(parsed, profile, options), [parsed]);
    const hasRole = useCallback((role) => parsed.roles.includes(role) || parsed.access.profiles.includes(role), [parsed]);
    const hasScope = useCallback((scope) => parsed.access.scopes.includes(scope), [parsed]);
    const hasModifier = useCallback((modifier) => parsed.access.modifiers.includes(modifier), [parsed]);
    return useMemo(() => ({
        gv: parsed.gv,
        access: parsed.access,
        roles: parsed.roles,
        grants: parsed.grants,
        truncated: parsed.truncated,
        can,
        hasRole,
        hasScope,
        hasModifier,
    }), [parsed, can, hasRole, hasScope, hasModifier]);
}
export function RequireAccess({ profile, scope, modifier, dimension, fallback = null, loadingFallback = null, children, }) {
    const { status, isAuthenticated } = useGateKey();
    const { can } = useAccess();
    if (status === "loading") {
        return _jsx(_Fragment, { children: loadingFallback });
    }
    if (!isAuthenticated || !can(profile, { scope, modifier, dimension })) {
        return _jsx(_Fragment, { children: fallback });
    }
    return _jsx(_Fragment, { children: children });
}
//# sourceMappingURL=GateKeyProvider.js.map