export const EMPTY_ACCESS = {
    gv: null,
    access: { profiles: [], permissions: [] },
    roles: [],
    grants: [],
    hasGrantsClaim: false,
    truncated: false,
};
function asStringArray(value) {
    if (!Array.isArray(value))
        return [];
    return value.filter((item) => typeof item === "string");
}
function asRecord(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return null;
    return value;
}
function parseGrant(raw) {
    const obj = asRecord(raw);
    if (!obj || typeof obj.profile !== "string")
        return null;
    const dimensions = {};
    const rawDims = asRecord(obj.dimensions);
    if (rawDims) {
        for (const [key, val] of Object.entries(rawDims)) {
            const dimObj = asRecord(val);
            if (dimObj && typeof dimObj.id === "string") {
                const entry = { id: dimObj.id };
                if (typeof dimObj.type === "string")
                    entry.type = dimObj.type;
                if (typeof dimObj.name === "string")
                    entry.name = dimObj.name;
                dimensions[key] = entry;
            }
            else if (typeof val === "string") {
                dimensions[key] = { id: val };
            }
        }
    }
    return {
        profile: obj.profile,
        permissions: asStringArray(obj.permissions),
        dimensions,
    };
}
export function extractAccessFromClaims(claims) {
    if (!claims)
        return EMPTY_ACCESS;
    const gv = typeof claims.gv === "number" ? claims.gv : null;
    const truncated = claims.gk_truncated === true;
    const rawAccess = asRecord(claims.access);
    const accessProfiles = asStringArray(rawAccess?.profiles ?? claims["access.profiles"]);
    const accessPermissions = asStringArray(rawAccess?.permissions ?? claims["access.permissions"]);
    const rawRoles = asStringArray(claims.roles);
    const hasGrantsClaim = Array.isArray(claims.grants);
    const grants = hasGrantsClaim
        ? claims.grants
            .map(parseGrant)
            .filter((grant) => grant !== null)
        : [];
    const roles = rawRoles.length > 0
        ? rawRoles
        : accessProfiles.length > 0
            ? accessProfiles
            : [...new Set(grants.map((g) => g.profile))].sort();
    const profiles = accessProfiles.length > 0 ? accessProfiles : roles;
    return {
        gv,
        access: {
            profiles,
            permissions: accessPermissions.length > 0
                ? accessPermissions
                : [...new Set(grants.flatMap((g) => g.permissions))].sort(),
        },
        roles,
        grants,
        hasGrantsClaim,
        truncated,
    };
}
function normalizeDimensionMatch(dimension) {
    if (!dimension)
        return [];
    if ("key" in dimension &&
        "id" in dimension &&
        typeof dimension.key === "string" &&
        typeof dimension.id === "string" &&
        Object.keys(dimension).length === 2) {
        return [[dimension.key, dimension.id]];
    }
    return Object.entries(dimension).filter((entry) => typeof entry[1] === "string");
}
export function evaluateAccess(parsed, profile, options) {
    const requiredDims = normalizeDimensionMatch(options?.dimension);
    const requiredPermission = options?.permission;
    if (parsed.hasGrantsClaim) {
        return parsed.grants.some((grant) => {
            if (profile && grant.profile !== profile)
                return false;
            if (requiredPermission && !grant.permissions.includes(requiredPermission))
                return false;
            for (const [dimKey, dimId] of requiredDims) {
                if (grant.dimensions[dimKey]?.id !== dimId)
                    return false;
            }
            return true;
        });
    }
    // Fallback para tokens reduzidos (gk_truncated) ou sem bloco `grants`
    if (requiredDims.length > 0)
        return false;
    if (profile && !parsed.access.profiles.includes(profile) && !parsed.roles.includes(profile)) {
        return false;
    }
    if (requiredPermission && !parsed.access.permissions.includes(requiredPermission))
        return false;
    if (!profile && !requiredPermission) {
        return parsed.access.profiles.length > 0 || parsed.roles.length > 0;
    }
    return true;
}
//# sourceMappingURL=access.js.map