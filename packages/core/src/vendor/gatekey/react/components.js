import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
// Componentes de user-prefs do SDK (#22), portados do `packages/user-prefs`: `UserMenu`,
// `NotificationBell` e `WhatsNew`. Sem dependência de design system: classes `gk-*` para o app
// estilizar, estilos inline mínimos e a cor de destaque em `--gk-accent`.
import { useId, useState } from "react";
import { useGateKey } from "./GateKeyProvider";
import { useAnnouncements, useNotifications, useUserPrefs, } from "./GateKeyRealtimeProvider";
const accent = "var(--gk-accent, #b670f8)";
const styles = {
    wrapper: { position: "relative", display: "inline-block" },
    avatar: {
        width: 36,
        height: 36,
        borderRadius: "50%",
        border: `2px solid ${accent}`,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        fontWeight: 600,
        cursor: "pointer",
        background: "transparent",
        color: "inherit",
        padding: 0,
    },
    avatarImg: { width: "100%", height: "100%", objectFit: "cover" },
    panel: {
        position: "absolute",
        right: 0,
        top: "calc(100% + 8px)",
        minWidth: 260,
        maxWidth: 360,
        padding: 12,
        borderRadius: 8,
        border: "1px solid rgba(127,127,127,.3)",
        background: "var(--gk-surface, #141414)",
        color: "var(--gk-fg, #f5f5f5)",
        boxShadow: "0 8px 24px rgba(0,0,0,.35)",
        zIndex: 50,
        display: "grid",
        gap: 8,
    },
    badge: {
        position: "absolute",
        top: -4,
        right: -4,
        minWidth: 18,
        height: 18,
        borderRadius: 9,
        background: accent,
        color: "#0a0a0a",
        fontSize: 11,
        fontWeight: 700,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "0 4px",
    },
    overlay: {
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,.6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 100,
    },
    dialog: {
        width: "min(520px, 92vw)",
        padding: 20,
        borderRadius: 12,
        background: "var(--gk-surface, #141414)",
        color: "var(--gk-fg, #f5f5f5)",
        border: `1px solid ${accent}`,
        display: "grid",
        gap: 12,
    },
};
function initials(name) {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    return parts
        .slice(0, 2)
        .map((p) => p[0].toUpperCase())
        .join("");
}
export function UserMenu({ className, onLogout }) {
    const { isAuthenticated, user, logout } = useGateKey();
    const { prefs, update, uploadPhoto, removePhoto } = useUserPrefs();
    const [open, setOpen] = useState(false);
    const [nameDraft, setNameDraft] = useState(null);
    const [error, setError] = useState(null);
    const ids = useId();
    if (!isAuthenticated)
        return null;
    const displayName = prefs?.name ?? user?.name ?? user?.email ?? "Usuário";
    const email = prefs?.email ?? user?.email;
    const photoUrl = prefs ? prefs.photoUrl : (user?.picture ?? null);
    const editable = prefs !== undefined && prefs.mode !== "off";
    const run = (p) => p.then(() => setError(null), (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar."));
    const onPhoto = (event) => {
        const file = event.target.files?.[0];
        if (file)
            void run(uploadPhoto(file));
        event.target.value = "";
    };
    return (_jsxs("div", { className: ["gk-user-menu", className].filter(Boolean).join(" "), style: styles.wrapper, children: [_jsx("button", { type: "button", "aria-label": "Menu do usu\u00E1rio", "aria-expanded": open, style: styles.avatar, onClick: () => setOpen((o) => !o), children: photoUrl ? (_jsx("img", { src: photoUrl, alt: displayName, style: styles.avatarImg })) : (_jsx("span", { "aria-hidden": "true", children: initials(displayName) })) }), open ? (_jsxs("div", { className: "gk-user-menu-panel", style: styles.panel, children: [_jsxs("div", { children: [_jsx("strong", { children: displayName }), email ? _jsx("div", { style: { fontSize: 12, opacity: 0.7 }, children: email }) : null] }), editable ? (_jsxs(_Fragment, { children: [_jsx("label", { htmlFor: `${ids}-name`, children: "Nome" }), _jsxs("div", { style: { display: "flex", gap: 6 }, children: [_jsx("input", { id: `${ids}-name`, value: nameDraft ?? prefs?.name ?? "", maxLength: 80, onChange: (e) => setNameDraft(e.target.value) }), _jsx("button", { type: "button", disabled: nameDraft === null || nameDraft.trim() === "", onClick: () => {
                                            if (nameDraft === null)
                                                return;
                                            void run(update({ name: nameDraft }).then(() => setNameDraft(null)));
                                        }, children: "Salvar nome" })] }), _jsx("label", { htmlFor: `${ids}-theme`, children: "Tema" }), _jsxs("select", { id: `${ids}-theme`, value: prefs?.theme ?? "system", onChange: (e) => void run(update({ theme: e.target.value })), children: [_jsx("option", { value: "system", children: "Sistema" }), _jsx("option", { value: "light", children: "Claro" }), _jsx("option", { value: "dark", children: "Escuro" })] }), _jsx("label", { htmlFor: `${ids}-accent`, children: "Cor de destaque" }), _jsx("input", { id: `${ids}-accent`, type: "color", value: prefs?.accentColor ?? "#b670f8", onChange: (e) => void run(update({ accentColor: e.target.value })) }), _jsx("label", { htmlFor: `${ids}-photo`, children: "Foto" }), _jsx("input", { id: `${ids}-photo`, type: "file", accept: "image/*", onChange: onPhoto }), prefs?.photoUrl ? (_jsx("button", { type: "button", onClick: () => void run(removePhoto()), children: "Remover foto" })) : null] })) : null, error ? (_jsx("p", { role: "alert", style: { color: "#f87171", fontSize: 12, margin: 0 }, children: error })) : null, _jsx("button", { type: "button", onClick: () => (onLogout ? onLogout() : void logout()), children: "Sair" })] })) : null] }));
}
export function NotificationBell({ className, onNavigate }) {
    const { isAuthenticated } = useGateKey();
    const { items, unreadCount, markRead, markAllRead } = useNotifications();
    const [open, setOpen] = useState(false);
    if (!isAuthenticated)
        return null;
    const label = unreadCount > 0 ? `Notificações (${unreadCount} não lidas)` : "Notificações";
    const navigate = onNavigate ?? ((link) => window.location.assign(link));
    return (_jsxs("div", { className: ["gk-notification-bell", className].filter(Boolean).join(" "), style: styles.wrapper, children: [_jsxs("button", { type: "button", "aria-label": label, "aria-expanded": open, style: { ...styles.avatar, border: "none", position: "relative" }, onClick: () => setOpen((o) => !o), children: [_jsxs("svg", { width: "20", height: "20", viewBox: "0 0 24 24", "aria-hidden": "true", fill: "none", stroke: "currentColor", strokeWidth: "2", children: [_jsx("path", { d: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" }), _jsx("path", { d: "M10.3 21a1.94 1.94 0 0 0 3.4 0" })] }), unreadCount > 0 ? (_jsx("span", { "data-testid": "gk-badge", style: styles.badge, children: unreadCount > 99 ? "99+" : unreadCount })) : null] }), open ? (_jsxs("div", { className: "gk-notification-panel", style: styles.panel, children: [_jsxs("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" }, children: [_jsx("strong", { children: "Notifica\u00E7\u00F5es" }), unreadCount > 0 ? (_jsx("button", { type: "button", onClick: () => void markAllRead(), children: "Marcar todas como lidas" })) : null] }), !items || items.length === 0 ? (_jsx("p", { style: { margin: 0, opacity: 0.7 }, children: "Nenhuma notifica\u00E7\u00E3o." })) : (_jsx("ul", { style: { listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 4 }, children: items.map((n) => (_jsx("li", { children: _jsxs("button", { type: "button", className: n.isRead ? "gk-notification" : "gk-notification gk-unread", style: {
                                    width: "100%",
                                    textAlign: "left",
                                    background: "transparent",
                                    color: "inherit",
                                    border: "none",
                                    borderLeft: `3px solid ${n.isRead ? "transparent" : accent}`,
                                    padding: "6px 8px",
                                    cursor: "pointer",
                                }, onClick: () => {
                                    if (!n.isRead)
                                        void markRead(n._id);
                                    if (n.link)
                                        navigate(n.link);
                                }, children: [_jsx("div", { style: { fontWeight: n.isRead ? 400 : 600 }, children: n.title }), _jsx("div", { style: { fontSize: 12, opacity: 0.8 }, children: n.body })] }) }, n._id))) }))] })) : null] }));
}
/** Abre sozinho quando há novidade não vista para o usuário neste app. */
export function WhatsNew({ className }) {
    const { isAuthenticated } = useGateKey();
    const { unread, markRead } = useAnnouncements();
    const [dismissed, setDismissed] = useState([]);
    const titleId = useId();
    if (!isAuthenticated)
        return null;
    const pending = (unread ?? []).filter((a) => !dismissed.includes(a._id));
    const current = pending[0];
    if (!current)
        return null;
    const position = dismissed.length + 1;
    const total = dismissed.length + pending.length;
    const advance = (ids) => {
        setDismissed((d) => [...d, ...ids]);
        for (const id of ids)
            void markRead(id);
    };
    return (_jsx("div", { className: ["gk-whats-new", className].filter(Boolean).join(" "), style: styles.overlay, children: _jsxs("div", { role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, style: styles.dialog, children: [_jsxs("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" }, children: [_jsx("h2", { id: titleId, style: { margin: 0, fontSize: 18 }, children: "Novidades" }), _jsx("button", { type: "button", "aria-label": "Fechar", onClick: () => advance(pending.map((a) => a._id)), children: "\u00D7" })] }), current.imageUrls.map((src, i) => (_jsx("img", { src: src, alt: i === 0 ? current.title : `${current.title} (imagem ${i + 1})`, style: { width: "100%", borderRadius: 8, maxHeight: 280, objectFit: "cover" } }, src))), _jsx("h3", { style: { margin: 0 }, children: current.title }), _jsx("p", { style: { margin: 0, whiteSpace: "pre-line" }, children: current.description }), current.link ? (_jsx("a", { href: current.link, target: "_blank", rel: "noreferrer", style: { color: accent }, children: "Saiba mais" })) : null, _jsxs("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" }, children: [_jsxs("span", { style: { fontSize: 12, opacity: 0.7 }, children: [position, " de ", total] }), _jsx("button", { type: "button", onClick: () => advance([current._id]), children: pending.length > 1 ? "Próxima" : "Entendi" })] })] }) }));
}
//# sourceMappingURL=components.js.map