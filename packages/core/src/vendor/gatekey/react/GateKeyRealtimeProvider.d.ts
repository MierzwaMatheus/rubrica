import { type ReactNode } from "react";
import { type GateKeyRealtimeClient } from "./realtime";
export type GateKeyRealtimeProviderProps = {
    /** URL do deployment Convex do GateKey (`https://<deployment>.convex.cloud`). */
    url?: string;
    /** Conexão já criada (testes ou compartilhamento). Tem prioridade sobre `url`. */
    client?: GateKeyRealtimeClient;
    /** Aplica tema (`data-gk-theme`) e cor (`--gk-accent`) do usuário no `<html>`. Padrão: true. */
    applyPrefs?: boolean;
    children: ReactNode;
};
/**
 * Conexão em tempo real com o GateKey para `UserMenu`, `NotificationBell` e `WhatsNew`. Fica dentro
 * do `<GateKeyProvider>`: as funções são autenticadas pelo access token do usuário (renovado por
 * evento, a assinatura troca de token sozinha).
 */
export declare function GateKeyRealtimeProvider({ url, client, applyPrefs, children, }: GateKeyRealtimeProviderProps): import("react").JSX.Element;
/**
 * Assina uma query pública do GateKey com o access token atual. Ao renovar o token a assinatura
 * troca e o último valor continua na tela até o novo chegar.
 */
export declare function useGateKeyQuery<T>(name: string, extraArgs?: Record<string, unknown>): {
    data: T | undefined;
    error: Error | null;
};
/** Mutation pública do GateKey com o access token injetado. */
export declare function useGateKeyMutation<R = unknown>(name: string): (args?: Record<string, unknown>) => Promise<R>;
export type GateKeyTheme = "light" | "dark" | "system";
export type GateKeyUserPrefs = {
    mode: "shared" | "own" | "off";
    name?: string;
    email?: string | null;
    photoUrl: string | null;
    theme?: GateKeyTheme;
    accentColor?: string;
};
export type GateKeyPrefsPatch = {
    name?: string | null;
    theme?: GateKeyTheme | null;
    accentColor?: string | null;
};
export declare function useUserPrefs(): {
    prefs: GateKeyUserPrefs | undefined;
    error: Error | null;
    update: (patch: GateKeyPrefsPatch) => Promise<void>;
    uploadPhoto: (file: Blob) => Promise<string | null>;
    removePhoto: () => Promise<void>;
};
export type GateKeyNotification = {
    _id: string;
    title: string;
    body: string;
    link?: string;
    createdAt: number;
    isRead: boolean;
};
export declare function useNotifications(): {
    items: GateKeyNotification[] | undefined;
    unreadCount: number;
    error: Error | null;
    markRead: (notificationId: string, isRead?: boolean) => Promise<void>;
    markAllRead: () => Promise<{
        marked: number;
    }>;
};
export type GateKeyAnnouncement = {
    _id: string;
    title: string;
    description: string;
    link?: string;
    imageUrls: string[];
    createdAt: number;
};
export declare function useAnnouncements(): {
    unread: GateKeyAnnouncement[] | undefined;
    error: Error | null;
    markRead: (announcementId: string) => Promise<void>;
};
//# sourceMappingURL=GateKeyRealtimeProvider.d.ts.map