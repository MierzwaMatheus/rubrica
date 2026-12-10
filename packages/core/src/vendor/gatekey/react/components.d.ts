export type UserMenuProps = {
    className?: string;
    /** Substitui o logout padrão (`useGateKey().logout()`). */
    onLogout?: () => void;
};
export declare function UserMenu({ className, onLogout }: UserMenuProps): import("react").JSX.Element | null;
export type NotificationBellProps = {
    className?: string;
    /** Abre o link da notificação. Padrão: `window.location.assign(link)`. */
    onNavigate?: (link: string) => void;
};
export declare function NotificationBell({ className, onNavigate }: NotificationBellProps): import("react").JSX.Element | null;
export type WhatsNewProps = {
    className?: string;
};
/** Abre sozinho quando há novidade não vista para o usuário neste app. */
export declare function WhatsNew({ className }: WhatsNewProps): import("react").JSX.Element | null;
//# sourceMappingURL=components.d.ts.map