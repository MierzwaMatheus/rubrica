export declare function base64UrlEncode(bytes: Uint8Array): string;
export declare function generateRandomString(byteLength?: number): string;
export declare function computeCodeChallengeS256(verifier: string): Promise<string>;
export type PkcePair = {
    codeVerifier: string;
    codeChallenge: string;
    codeChallengeMethod: "S256";
};
export declare function createPkcePair(): Promise<PkcePair>;
export type AuthStatePair = {
    state: string;
    nonce: string;
};
export declare function createAuthState(): AuthStatePair;
//# sourceMappingURL=pkce.d.ts.map