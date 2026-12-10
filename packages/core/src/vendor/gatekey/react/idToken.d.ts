import { type JSONWebKeySet, type JWTPayload, type JWTVerifyGetKey } from "jose";
export type VerifyIdTokenOptions = {
    issuer: string;
    clientId: string;
    expectedNonce?: string;
    jwks?: JSONWebKeySet;
    jwksUri?: string;
    jwksResolver?: JWTVerifyGetKey;
    fetch?: typeof fetch;
    clockToleranceSeconds?: number;
};
export type VerifiedIdTokenPayload = JWTPayload & {
    sub: string;
    nonce?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
};
export declare function createJwksKeyResolver(options: {
    issuer: string;
    jwks?: JSONWebKeySet;
    jwksUri?: string;
    jwksResolver?: JWTVerifyGetKey;
    fetch?: typeof fetch;
}): JWTVerifyGetKey;
export declare function verifyIdToken(idToken: string, options: VerifyIdTokenOptions): Promise<VerifiedIdTokenPayload>;
export declare function decodeTokenClaims(token: string): Record<string, unknown>;
//# sourceMappingURL=idToken.d.ts.map