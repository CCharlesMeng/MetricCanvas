export declare function isRecord(value: unknown): value is Record<string, unknown>;
/** Array.isArray establishes the container shape only. Callers still have to inspect each member. */
export declare function isInputArray(value: unknown): value is unknown[];
export declare function stringArray(value: unknown): string[] | undefined;
