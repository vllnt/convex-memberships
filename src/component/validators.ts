import { v } from "convex/values";

/**
 * What a tuple's `memberRef` points at — an opaque, host-classified string
 * (e.g. `"user"`, `"group"`, `"resource"`, or any host-defined kind). The
 * component never interprets it and requires it on every write; the
 * `Memberships` client defaults it to `"user"` (`defaultMemberKind`).
 */
export const memberKind = v.string();

/** A full membership edge as stored — returned by document-shaped queries. */
// eslint-disable-next-line unicorn/prevent-abbreviations -- matches the published `MembershipDoc` type name; renaming waits for the next major
export const membershipDoc = v.object({
  createdAt: v.number(),
  memberKind,
  memberRef: v.string(),
  relation: v.string(),
  resourceRef: v.string(),
  status: v.optional(v.string()),
});

/** Projection returned by `listMembers` — who relates to a resource, and how. */
export const memberEntry = v.object({
  memberKind,
  memberRef: v.string(),
  relation: v.string(),
});

/** Projection returned by `members` — which resources a member relates to, and how. */
export const resourceEntry = v.object({
  relation: v.string(),
  resourceRef: v.string(),
});

/** A stable code-tag explaining why a `setRelation` was rejected. */
export const setRelationReason = v.union(
  v.literal("NOT_FOUND"),
  v.literal("EXISTS"),
);

/**
 * Result of `setRelation`. `reason` carries a stable code-tag (`NOT_FOUND`,
 * `EXISTS`) when `ok` is false.
 */
export const setRelationResult = v.object({
  ok: v.boolean(),
  reason: v.optional(setRelationReason),
});

/** Result of `remove` — `removed` is true when an edge was actually deleted. */
export const removeResult = v.object({
  removed: v.boolean(),
});

/** A page of `MemberEntry` rows, as returned by a paginated `listMembers`. */
export const memberEntryPage = v.object({
  continueCursor: v.string(),
  isDone: v.boolean(),
  page: v.array(memberEntry),
});

/** A page of `ResourceEntry` rows, as returned by a paginated `members`. */
export const resourceEntryPage = v.object({
  continueCursor: v.string(),
  isDone: v.boolean(),
  page: v.array(resourceEntry),
});

/** A page of full membership docs, as returned by the paginated `documents`. */
// eslint-disable-next-line unicorn/prevent-abbreviations -- matches the published `MembershipDoc` type name; renaming waits for the next major
export const membershipDocPage = v.object({
  continueCursor: v.string(),
  isDone: v.boolean(),
  page: v.array(membershipDoc),
});
