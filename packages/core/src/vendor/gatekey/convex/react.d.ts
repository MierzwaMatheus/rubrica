import { Component, type ReactNode } from "react";
export type ConvexAuthFromGateKey = {
    isLoading: boolean;
    isAuthenticated: boolean;
    fetchAccessToken: (args: {
        forceRefreshToken: boolean;
    }) => Promise<string | null>;
};
/**
 * Adaptador para `<ConvexProviderWithAuth client={convex} useAuth={useConvexAuthFromGateKey}>`.
 * O app mantém sua própria conexão/deployment Convex; o GateKey apenas emite e renova o JWT.
 */
export declare function useConvexAuthFromGateKey(): ConvexAuthFromGateKey;
/** `true` quando o servidor do app recusou a pessoa (acesso cortado ou sem login). */
export declare function isGateKeyAccessError(error: unknown): boolean;
type BoundaryProps = {
    children?: ReactNode;
    onAccessError: () => Promise<unknown>;
};
declare class AccessBoundary extends Component<BoundaryProps, {
    error: unknown;
}> {
    state: {
        error: unknown;
    };
    static getDerivedStateFromError(error: unknown): {
        error: unknown;
    };
    componentDidCatch(error: unknown): void;
    render(): ReactNode;
}
/**
 * Envolve o app (dentro do `ConvexProviderWithAuth`). Quando uma query ou mutation é recusada
 * porque o acesso foi cortado (back-channel logout, suspensão), o app volta à tela de entrada
 * com a mensagem do GateKey, em vez de quebrar a tela.
 */
export declare function GateKeyAccessBoundary({ children }: {
    children: ReactNode;
}): import("react").CElement<BoundaryProps, AccessBoundary>;
export {};
//# sourceMappingURL=react.d.ts.map