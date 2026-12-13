export type DelegatedGrantInput = {
    profile: string;
    permissions?: string[];
    dimensions?: {
        dimension: string;
        entityId: string;
    }[];
};
export type DelegatedUser = {
    userId: string;
    email: string | null;
    name: string | null;
    suspended: boolean;
    grants: {
        _id: string;
        profile: string;
        permissions: string[];
        dimensions: {
            dimension: string;
            entityId: string;
        }[];
    }[];
};
export type DelegatedInvite = {
    inviteId: string;
    email: string;
    name: string | null;
    expiresAt: number;
    grants: DelegatedGrantInput[];
};
export type DelegatedEntity = {
    _id: string;
    name: string;
    type: string;
    parentId?: string;
};
export type UserManagementClientConfig = {
    issuer: string;
    getAccessToken: () => Promise<string | null> | string | null;
    fetch?: typeof fetch;
};
export declare function createUserManagementClient(config: UserManagementClientConfig): {
    listUsers: () => Promise<DelegatedUser[]>;
    listInvites: () => Promise<DelegatedInvite[]>;
    listEntities: () => Promise<DelegatedEntity[]>;
    inviteOrGrant: (input: {
        email: string;
        name?: string;
        grants: DelegatedGrantInput[];
    }) => Promise<{
        kind: "granted";
        userId: string;
    } | {
        kind: "invited";
        inviteId: string;
        link: string | null;
        emailSent: boolean;
    }>;
    setUserGrants: (userId: string, grants: DelegatedGrantInput[]) => Promise<{
        gv: number;
    }>;
    setInviteGrants: (inviteId: string, grants: DelegatedGrantInput[]) => Promise<{
        ok: boolean;
    }>;
};
//# sourceMappingURL=userManagement.d.ts.map