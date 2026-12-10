export type GateKeyGrantDimension = {
    id: string;
    type?: string;
    name?: string;
};
export type GateKeyGrant = {
    profile: string;
    scopes: string[];
    modifiers: string[];
    dimensions: Record<string, GateKeyGrantDimension>;
};
export type GateKeyAccessSummary = {
    profiles: string[];
    scopes: string[];
    modifiers: string[];
};
export type ParsedAccess = {
    gv: number | null;
    access: GateKeyAccessSummary;
    roles: string[];
    grants: GateKeyGrant[];
    hasGrantsClaim: boolean;
    truncated: boolean;
};
export type DimensionMatch = Record<string, string> | {
    key: string;
    id: string;
};
export type CanOptions = {
    scope?: string;
    modifier?: string;
    dimension?: DimensionMatch;
};
export declare const EMPTY_ACCESS: ParsedAccess;
export declare function extractAccessFromClaims(claims: Record<string, unknown> | null | undefined): ParsedAccess;
export declare function evaluateAccess(parsed: ParsedAccess, profile?: string | null, options?: CanOptions): boolean;
//# sourceMappingURL=access.d.ts.map