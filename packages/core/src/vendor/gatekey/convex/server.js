import { createRemoteJWKSet, jwtVerify } from "jose";
export class GateKeyAuthError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = "GateKeyAuthError";
        this.code = code;
    }
}
function normalizeIssuer(issuer) {
    return issuer.replace(/\/+$/, "");
}
/**
 * Gera a entrada `customJwt` (RS256) para `convex/auth.config.ts` apontando para o tenant do GateKey.
 */
export function gateKeyAuthProvider(options) {
    const issuer = normalizeIssuer(options.issuer);
    return {
        type: "customJwt",
        applicationID: options.clientId,
        issuer,
        jwks: options.jwksUrl ?? `${issuer}/jwks`,
        algorithm: "RS256",
    };
}
/**
 * Gera o objeto completo para exportar como default em `convex/auth.config.ts`.
 */
export function createGateKeyAuthConfig(options) {
    const provider = gateKeyAuthProvider(options);
    return {
        providers: [provider, ...(options.extraProviders ?? [])],
    };
}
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
        scopes: asStringArray(obj.scopes),
        modifiers: asStringArray(obj.modifiers),
        dimensions,
    };
}
function parseMaybeJson(value) {
    if (typeof value !== "string")
        return value;
    try {
        return JSON.parse(value);
    }
    catch {
        return value;
    }
}
/**
 * Extrai `gv`, `access`, `roles` e `grants` do objeto retornado por `ctx.auth.getUserIdentity()`.
 * Suporta tanto objetos aninhados quanto chaves achatadas com ponto (`access.profiles`, etc.)
 * produzidas pelo provedor `customJwt` do Convex.
 */
export function getAccessFromIdentity(identity) {
    if (!identity) {
        return {
            gv: null,
            access: { profiles: [], scopes: [], modifiers: [] },
            roles: [],
            grants: [],
            hasGrantsClaim: false,
            truncated: false,
        };
    }
    const gv = typeof identity.gv === "number" ? identity.gv : null;
    const truncated = identity.gk_truncated === true;
    const rawAccess = asRecord(parseMaybeJson(identity.access));
    const accessProfiles = asStringArray(rawAccess?.profiles ?? parseMaybeJson(identity["access.profiles"]));
    const accessScopes = asStringArray(rawAccess?.scopes ?? parseMaybeJson(identity["access.scopes"]));
    const accessModifiers = asStringArray(rawAccess?.modifiers ?? parseMaybeJson(identity["access.modifiers"]));
    const rawRoles = asStringArray(parseMaybeJson(identity.roles));
    const rawGrants = parseMaybeJson(identity.grants);
    const hasGrantsClaim = Array.isArray(rawGrants);
    const grants = hasGrantsClaim
        ? rawGrants.map(parseGrant).filter((grant) => grant !== null)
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
            scopes: accessScopes.length > 0
                ? accessScopes
                : [...new Set(grants.flatMap((g) => g.scopes))].sort(),
            modifiers: accessModifiers.length > 0
                ? accessModifiers
                : [...new Set(grants.flatMap((g) => g.modifiers))].sort(),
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
export function hasAccess(parsed, requirement) {
    const { profile, scope, modifier, dimension } = requirement;
    const requiredDims = normalizeDimensionMatch(dimension);
    if (parsed.hasGrantsClaim) {
        return parsed.grants.some((grant) => {
            if (profile && grant.profile !== profile)
                return false;
            if (scope && !grant.scopes.includes(scope))
                return false;
            if (modifier && !grant.modifiers.includes(modifier))
                return false;
            for (const [dimKey, dimId] of requiredDims) {
                if (grant.dimensions[dimKey]?.id !== dimId)
                    return false;
            }
            return true;
        });
    }
    if (requiredDims.length > 0)
        return false;
    if (profile && !parsed.access.profiles.includes(profile) && !parsed.roles.includes(profile)) {
        return false;
    }
    if (scope && !parsed.access.scopes.includes(scope))
        return false;
    if (modifier && !parsed.access.modifiers.includes(modifier))
        return false;
    if (!profile && !scope && !modifier) {
        return parsed.access.profiles.length > 0 || parsed.roles.length > 0;
    }
    return true;
}
/**
 * Garante que a chamada Convex está autenticada e devolve `identity`.
 */
export async function requireAuth(ctx) {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
        throw new GateKeyAuthError("UNAUTHENTICATED", "Autenticação obrigatória.");
    }
    return identity;
}
/**
 * Garante autenticação e verifica `profile`, `scope`, `modifier` e/ou `dimension`
 * contra as claims emitidas pelo GateKey no JWT (`ctx.auth.getUserIdentity()`).
 */
export async function requireAccess(ctx, requirement = {}) {
    const identity = await requireAuth(ctx);
    const access = getAccessFromIdentity(identity);
    if (!hasAccess(access, requirement)) {
        throw new GateKeyAuthError("FORBIDDEN", "Permissão insuficiente para executar esta operação.");
    }
    return { identity, access };
}
// ---- Corte imediato: OIDC Back-Channel Logout ---------------------------------------------
const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";
export class GateKeyLogoutTokenError extends Error {
    code = "INVALID_LOGOUT_TOKEN";
    constructor(message, options) {
        super(message, options);
        this.name = "GateKeyLogoutTokenError";
    }
}
const jwksCache = new Map();
function remoteJwks(url) {
    let jwks = jwksCache.get(url);
    if (!jwks) {
        jwks = createRemoteJWKSet(new URL(url));
        jwksCache.set(url, jwks);
    }
    return jwks;
}
/**
 * Valida o `logout_token` do GateKey (OIDC Back-Channel Logout 1.0): assinatura RS256 pelo JWKS
 * do tenant, `iss`, `aud`, `exp`, `typ: logout+jwt`, o evento de logout e a ausência de `nonce`.
 * Devolve `{ sub, gv, iat, jti }` ou lança `GateKeyLogoutTokenError`.
 */
export async function verifyLogoutToken(options) {
    const issuer = normalizeIssuer(options.issuer);
    const jwksUrl = options.jwksUrl ?? `${issuer}/jwks`;
    let payload;
    try {
        ({ payload } = await jwtVerify(options.token, remoteJwks(jwksUrl), {
            issuer,
            audience: options.clientId,
            algorithms: ["RS256"],
            typ: "logout+jwt",
            requiredClaims: ["iss", "aud", "sub", "iat", "exp", "jti"],
            clockTolerance: options.clockToleranceSeconds ?? 5,
        }));
    }
    catch (cause) {
        throw new GateKeyLogoutTokenError("logout_token inválido.", { cause });
    }
    const events = asRecord(payload.events);
    if (!events || !asRecord(events[BACKCHANNEL_LOGOUT_EVENT])) {
        throw new GateKeyLogoutTokenError("logout_token sem o evento de back-channel logout.");
    }
    if ("nonce" in payload) {
        throw new GateKeyLogoutTokenError("logout_token não pode ter nonce.");
    }
    const { sub, iat, jti, gv } = payload;
    if (typeof sub !== "string" ||
        typeof jti !== "string" ||
        typeof iat !== "number" ||
        typeof gv !== "number" ||
        !Number.isFinite(gv)) {
        throw new GateKeyLogoutTokenError("logout_token sem sub, jti, iat ou gv válidos.");
    }
    return { sub, gv, iat, jti };
}
/**
 * Conferência pura para o app: `true` quando o access token da pessoa deve ser recusado.
 * `tokenGv` vem do token (`getAccessFromIdentity(identity).gv`); `tokenIat` (segundos) só
 * entra quando o token não traz `gv`. Sem aviso gravado (`revocation` vazio), nada é recusado.
 */
export function isTokenRevoked(token, revocation) {
    if (!revocation)
        return false;
    if (typeof token.tokenGv === "number")
        return token.tokenGv < revocation.gv;
    if (typeof token.tokenIat === "number")
        return token.tokenIat * 1000 <= revocation.revokedAt;
    return true;
}
//# sourceMappingURL=server.js.map