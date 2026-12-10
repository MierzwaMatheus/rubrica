import { type ReactNode } from "react";
import { type CanOptions, type DimensionMatch, type GateKeyAccessSummary, type GateKeyGrant } from "./access";
import { GateKeyClient, type GateKeyClientConfig, type GateKeyStatus, type GateKeyUser } from "./client";
export type GateKeyProviderProps = GateKeyClientConfig & {
    children: ReactNode;
    /** Instância opcional já criada (útil para testes ou compartilhamento fora do React). */
    client?: GateKeyClient;
};
export declare function GateKeyProvider({ children, client: externalClient, issuer, clientId, redirectUri, postLogoutRedirectUri, scopes, refreshBufferSeconds, refreshStorage, jwks, jwksResolver, fetch: customFetch, onNavigate, silentSignIn, }: GateKeyProviderProps): import("react").JSX.Element;
export type UseGateKeyResult = {
    status: GateKeyStatus;
    isLoading: boolean;
    isAuthenticated: boolean;
    user: GateKeyUser | null;
    accessToken: string | null;
    error: Error | null;
    login: (options?: {
        scope?: string;
        extraParams?: Record<string, string>;
    }) => Promise<void>;
    logout: (options?: {
        postLogoutRedirectUri?: string;
        revoke?: boolean;
    }) => Promise<void>;
    refresh: () => Promise<string | null>;
    getAccessToken: (options?: {
        forceRefresh?: boolean;
    }) => Promise<string | null>;
    notifyUnauthorized: () => Promise<string | null>;
    fetchWithAuth: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
};
export declare function useGateKey(): UseGateKeyResult;
export type UseAccessResult = {
    gv: number | null;
    access: GateKeyAccessSummary;
    roles: string[];
    grants: GateKeyGrant[];
    truncated: boolean;
    can: (profile?: string | null, options?: CanOptions) => boolean;
    hasRole: (role: string) => boolean;
    hasScope: (scope: string) => boolean;
    hasModifier: (modifier: string) => boolean;
};
export declare function useAccess(): UseAccessResult;
export type RequireAccessProps = {
    profile?: string;
    scope?: string;
    modifier?: string;
    dimension?: DimensionMatch;
    fallback?: ReactNode;
    loadingFallback?: ReactNode;
    children: ReactNode;
};
export declare function RequireAccess({ profile, scope, modifier, dimension, fallback, loadingFallback, children, }: RequireAccessProps): import("react").JSX.Element;
//# sourceMappingURL=GateKeyProvider.d.ts.map