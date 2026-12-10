import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, } from "react";
import { useGateKey } from "./GateKeyProvider";
import { createConvexRealtimeClient, GATEKEY_FUNCTIONS as F, } from "./realtime";
const RealtimeContext = createContext(null);
/**
 * Conexão em tempo real com o GateKey para `UserMenu`, `NotificationBell` e `WhatsNew`. Fica dentro
 * do `<GateKeyProvider>`: as funções são autenticadas pelo access token do usuário (renovado por
 * evento, a assinatura troca de token sozinha).
 */
export function GateKeyRealtimeProvider({ url, client, applyPrefs = true, children, }) {
    const realtime = useMemo(() => {
        if (client)
            return client;
        if (!url)
            throw new Error("GateKeyRealtimeProvider: informe `url` (deployment do GateKey).");
        return createConvexRealtimeClient(url);
    }, [client, url]);
    useEffect(() => () => {
        if (!client)
            void realtime.close?.();
    }, [realtime, client]);
    return (_jsxs(RealtimeContext.Provider, { value: realtime, children: [applyPrefs ? _jsx(ApplyUserPrefs, {}) : null, children] }));
}
function useRealtime() {
    const ctx = useContext(RealtimeContext);
    if (!ctx)
        throw new Error("Use os componentes do GateKey dentro de <GateKeyRealtimeProvider>.");
    return ctx;
}
/**
 * Assina uma query pública do GateKey com o access token atual. Ao renovar o token a assinatura
 * troca e o último valor continua na tela até o novo chegar.
 */
export function useGateKeyQuery(name, extraArgs) {
    const { accessToken } = useGateKey();
    const realtime = useRealtime();
    const [state, setState] = useState({ token: null, data: undefined, error: null });
    const extraKey = JSON.stringify(extraArgs ?? {});
    useEffect(() => {
        if (!accessToken)
            return;
        const args = { ...JSON.parse(extraKey), token: accessToken };
        return realtime.onUpdate(name, args, (value) => setState({ token: accessToken, data: value, error: null }), (error) => setState((s) => ({ ...s, error })));
    }, [realtime, name, accessToken, extraKey]);
    if (!accessToken)
        return { data: undefined, error: null };
    return { data: state.data, error: state.error };
}
/** Mutation pública do GateKey com o access token injetado. */
export function useGateKeyMutation(name) {
    const { getAccessToken } = useGateKey();
    const realtime = useRealtime();
    return useCallback(async (args = {}) => {
        const token = await getAccessToken();
        if (!token)
            throw new Error("Sessão do GateKey ausente.");
        return (await realtime.mutation(name, { ...args, token }));
    }, [getAccessToken, realtime, name]);
}
export function useUserPrefs() {
    const { data, error } = useGateKeyQuery(F.prefsGet);
    const update = useGateKeyMutation(F.prefsUpdate);
    const generateUploadUrl = useGateKeyMutation(F.prefsUploadUrl);
    const setPhoto = useGateKeyMutation(F.prefsSetPhoto);
    const removePhoto = useGateKeyMutation(F.prefsRemovePhoto);
    const uploadPhoto = useCallback(async (file) => {
        const uploadUrl = await generateUploadUrl();
        const res = await fetch(uploadUrl, {
            method: "POST",
            headers: { "Content-Type": file.type || "application/octet-stream" },
            body: file,
        });
        if (!res.ok)
            throw new Error(`Falha no envio da foto (${res.status}).`);
        const { storageId } = (await res.json());
        return await setPhoto({ storageId });
    }, [generateUploadUrl, setPhoto]);
    return {
        prefs: data,
        error,
        update: (patch) => update(patch),
        uploadPhoto,
        removePhoto: () => removePhoto(),
    };
}
function ApplyUserPrefs() {
    const { prefs } = useUserPrefs();
    const theme = prefs?.theme;
    const accent = prefs?.accentColor;
    useEffect(() => {
        const root = document.documentElement;
        if (theme)
            root.setAttribute("data-gk-theme", theme);
        if (accent)
            root.style.setProperty("--gk-accent", accent);
    }, [theme, accent]);
    return null;
}
export function useNotifications() {
    const { data, error } = useGateKeyQuery(F.notificationsList);
    const markReadMutation = useGateKeyMutation(F.notificationsMarkRead);
    const markAllReadMutation = useGateKeyMutation(F.notificationsMarkAllRead);
    return {
        items: data?.items,
        unreadCount: data?.unreadCount ?? 0,
        error,
        markRead: (notificationId, isRead) => markReadMutation(isRead === undefined ? { notificationId } : { notificationId, isRead }),
        markAllRead: () => markAllReadMutation(),
    };
}
export function useAnnouncements() {
    const { data, error } = useGateKeyQuery(F.announcementsListUnread);
    const markReadMutation = useGateKeyMutation(F.announcementsMarkRead);
    return {
        unread: data,
        error,
        markRead: (announcementId) => markReadMutation({ announcementId }),
    };
}
//# sourceMappingURL=GateKeyRealtimeProvider.js.map