/** O mínimo que os componentes precisam de uma conexão em tempo real. */
export type GateKeyRealtimeClient = {
    onUpdate(name: string, args: Record<string, unknown>, callback: (value: unknown) => void, onError?: (error: Error) => void): () => void;
    mutation(name: string, args: Record<string, unknown>): Promise<unknown>;
    close?(): void | Promise<void>;
};
/** Nomes das funções públicas do GateKey usadas pelo SDK. */
export declare const GATEKEY_FUNCTIONS: {
    readonly prefsGet: "sdk/prefs:get";
    readonly prefsUpdate: "sdk/prefs:update";
    readonly prefsUploadUrl: "sdk/prefs:generatePhotoUploadUrl";
    readonly prefsSetPhoto: "sdk/prefs:setPhoto";
    readonly prefsRemovePhoto: "sdk/prefs:removePhoto";
    readonly notificationsList: "sdk/notifications:list";
    readonly notificationsMarkRead: "sdk/notifications:markRead";
    readonly notificationsMarkAllRead: "sdk/notifications:markAllRead";
    readonly announcementsListUnread: "sdk/announcements:listUnread";
    readonly announcementsMarkRead: "sdk/announcements:markRead";
};
/** Conexão real com o deployment Convex do GateKey (`https://<deployment>.convex.cloud`). */
export declare function createConvexRealtimeClient(url: string): GateKeyRealtimeClient;
//# sourceMappingURL=realtime.d.ts.map