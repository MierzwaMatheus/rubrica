export function base64UrlEncode(bytes) {
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function generateRandomString(byteLength = 32) {
    const bytes = new Uint8Array(byteLength);
    globalThis.crypto.getRandomValues(bytes);
    return base64UrlEncode(bytes);
}
export async function computeCodeChallengeS256(verifier) {
    const data = new TextEncoder().encode(verifier);
    const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
    return base64UrlEncode(new Uint8Array(digest));
}
export async function createPkcePair() {
    const codeVerifier = generateRandomString(32);
    const codeChallenge = await computeCodeChallengeS256(codeVerifier);
    return {
        codeVerifier,
        codeChallenge,
        codeChallengeMethod: "S256",
    };
}
export function createAuthState() {
    return {
        state: generateRandomString(24),
        nonce: generateRandomString(24),
    };
}
//# sourceMappingURL=pkce.js.map