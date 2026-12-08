import { ConvexError } from "convex/values";

/**
 * Reject empty host-supplied strings on write paths. Reactive queries never call
 * this: UIs may pass placeholder values (e.g. `""`) while an id is still loading,
 * and a read of an unknown tuple finds nothing.
 */
export function requireNonEmpty(
  fields: readonly (readonly [name: string, value: string | undefined])[],
): void {
  for (const [name, value] of fields) {
    if (value === "") {
      throw new ConvexError({
        code: "INVALID_ARGUMENT",
        message: `${name} must not be empty`,
      });
    }
  }
}

/** Longest accepted write value, in UTF-16 code units (JavaScript `string.length`). */
export const MAX_REF_LENGTH = 512;

/**
 * Reject host-supplied strings longer than `MAX_REF_LENGTH` on the paths that
 * store a value (`add`, the `toRelation` of `setRelation`). Lookups, `remove`
 * and `fromRelation` stay uncapped so edges stored before the cap stay reachable.
 */
export function requireMaxLength(
  fields: readonly (readonly [name: string, value: string | undefined])[],
): void {
  for (const [name, value] of fields) {
    if (value !== undefined && value.length > MAX_REF_LENGTH) {
      throw new ConvexError({
        code: "INVALID_ARGUMENT",
        message: `${name} must be at most ${MAX_REF_LENGTH} UTF-16 code units`,
      });
    }
  }
}
