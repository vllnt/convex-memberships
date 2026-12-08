/** Public TypeScript surface for the memberships client. */

import type { PaginationResult } from "convex/server";

/**
 * What a tuple's member points at — an opaque, host-classified string
 * (e.g. `"user"`, `"group"`, `"resource"`, or any host-defined kind).
 */
export type MemberKind = string;

/** A member of a resource, as returned by {@link Memberships.listMembers}. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- published interface; a type alias would drop declaration merging for consumers
export interface MemberEntry {
  memberKind: MemberKind;
  memberRef: string;
  relation: string;
}

/** A resource a member relates to, as returned by {@link Memberships.members}. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- published interface; a type alias would drop declaration merging for consumers
export interface ResourceEntry {
  relation: string;
  resourceRef: string;
}

/** A full membership edge, as returned by {@link Memberships.documents}. */
// eslint-disable-next-line unicorn/prevent-abbreviations, @typescript-eslint/consistent-type-definitions -- matches the published `MembershipDoc` type name; renaming waits for the next major; published interface; a type alias would drop declaration merging for consumers
export interface MembershipDoc {
  /** Epoch milliseconds the edge was first inserted. */
  createdAt: number;
  memberKind: MemberKind;
  memberRef: string;
  relation: string;
  resourceRef: string;
  /** Opaque host-stamped lifecycle marker, if any. */
  status?: string;
}

/** Stable code-tag explaining why a {@link Memberships.setRelation} was rejected. */
export type SetRelationReason = "EXISTS" | "NOT_FOUND";

/** Result of {@link Memberships.setRelation} — may be rejected. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- published interface; a type alias would drop declaration merging for consumers
export interface SetRelationResult {
  ok: boolean;
  /** Stable code-tag when `ok` is false. */
  reason?: SetRelationReason;
}

/** Result of {@link Memberships.remove} — `removed` is true if an edge was deleted. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- published interface; a type alias would drop declaration merging for consumers
export interface RemoveResult {
  removed: boolean;
}

/**
 * A page of results, mirroring Convex's `PaginationResult`. `continueCursor`
 * feeds the next call's `paginationOpts.cursor`; `isDone` is true on the last page.
 */
export type Page<T> = Pick<
  PaginationResult<T>,
  "continueCursor" | "isDone" | "page"
>;

/** Pagination options, as accepted by the paginated client methods. */
export { type PaginationOptions } from "convex/server";

/** Construction options for the {@link Memberships} client. */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- published interface; a type alias would drop declaration merging for consumers
export interface MembershipsOptions {
  /** Member kind `add` uses when `memberKind` is omitted. Default `"user"`. */
  defaultMemberKind?: MemberKind;
  /** Relation `add` and `remove` use when `relation` is omitted. Default `"member"`. */
  defaultRelation?: string;
}
