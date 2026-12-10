import { createLocalJWKSet, createRemoteJWKSet, decodeJwt, jwtVerify, } from "jose";
function normalizeIssuer(issuer) {
    return issuer.replace(/\/+$/, "");
}
function createFetchBackedJwks(jwksUri, customFetch) {
    let cached = null;
    return async (protectedHeader, token) => {
        if (!cached) {
            const response = await customFetch(jwksUri, {
                headers: { Accept: "application/json" },
            });
            if (!response.ok) {
                throw new Error(`Falha ao buscar JWKS (${response.status})`);
            }
            const keySet = (await response.json());
            cached = createLocalJWKSet(keySet);
        }
        return cached(protectedHeader, token);
    };
}
export function createJwksKeyResolver(options) {
    if (options.jwksResolver)
        return options.jwksResolver;
    if (options.jwks)
        return createLocalJWKSet(options.jwks);
    const jwksUri = options.jwksUri ?? `${normalizeIssuer(options.issuer)}/jwks`;
    if (options.fetch) {
        return createFetchBackedJwks(jwksUri, options.fetch);
    }
    return createRemoteJWKSet(new URL(jwksUri));
}
export async function verifyIdToken(idToken, options) {
    const issuer = normalizeIssuer(options.issuer);
    const keyResolver = createJwksKeyResolver(options);
    const { payload } = await jwtVerify(idToken, keyResolver, {
        issuer,
        audience: options.clientId,
        algorithms: ["RS256"],
        clockTolerance: options.clockToleranceSeconds ?? 5,
    });
    if (typeof payload.sub !== "string" || payload.sub.length === 0) {
        throw new Error("id_token sem claim sub válida.");
    }
    if (options.expectedNonce !== undefined) {
        if (typeof payload.nonce !== "string" || payload.nonce !== options.expectedNonce) {
            throw new Error("id_token com nonce inválido ou ausente.");
        }
    }
    return payload;
}
export function decodeTokenClaims(token) {
    return decodeJwt(token);
}
//# sourceMappingURL=idToken.js.map