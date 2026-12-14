import { GateKeyError } from "./client";
export function createUserManagementClient(config) {
    const base = `${config.issuer.replace(/\/+$/, "")}/api/user-management`;
    const doFetch = config.fetch ?? globalThis.fetch;
    async function request(method, path, body) {
        const token = await config.getAccessToken();
        if (!token)
            throw new GateKeyError("unauthenticated", "Token de acesso ausente.");
        const res = await doFetch(`${base}${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
            },
            body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const data = (await res.json().catch(() => ({})));
        if (!res.ok) {
            throw new GateKeyError(typeof data.error === "string" ? data.error : `http_${res.status}`, typeof data.message === "string" ? data.message : "Erro na API de gestão de usuários.");
        }
        return data;
    }
    return {
        listUsers: async () => {
            const res = await request("GET", "/users");
            return res.users;
        },
        listInvites: async () => {
            const res = await request("GET", "/invites");
            return res.invites;
        },
        listEntities: async () => {
            const res = await request("GET", "/entities");
            return res.entities;
        },
        inviteOrGrant: async (input) => await request("POST", "/users/invite", input),
        setUserGrants: async (userId, grants) => await request("PUT", `/users/${encodeURIComponent(userId)}/grants`, { grants }),
        setInviteGrants: async (inviteId, grants) => await request("PUT", `/invites/${encodeURIComponent(inviteId)}/grants`, { grants }),
    };
}
//# sourceMappingURL=userManagement.js.map