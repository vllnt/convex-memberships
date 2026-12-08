import { v } from "convex/values";

import { mutation } from "./_generated/server";
import { groupMemberships, memberships } from "./clients";
import { removeResult, setRelationResult } from "./validators";

export const add = mutation({
  args: {
    memberKind: v.optional(v.string()),
    memberRef: v.string(),
    relation: v.optional(v.string()),
    resourceRef: v.string(),
    status: v.optional(v.string()),
  },
  handler: (ctx, a) =>
    memberships.add(
      ctx,
      a.memberRef,
      a.resourceRef,
      a.relation,
      a.memberKind,
      a.status,
    ),
  returns: v.string(),
});

export const remove = mutation({
  args: {
    memberRef: v.string(),
    relation: v.optional(v.string()),
    resourceRef: v.string(),
  },
  handler: (ctx, a) =>
    memberships.remove(ctx, a.memberRef, a.resourceRef, a.relation),
  returns: removeResult,
});

export const setRelation = mutation({
  args: {
    fromRelation: v.string(),
    memberRef: v.string(),
    resourceRef: v.string(),
    toRelation: v.string(),
  },
  handler: (ctx, a) =>
    memberships.setRelation(
      ctx,
      a.memberRef,
      a.resourceRef,
      a.fromRelation,
      a.toRelation,
    ),
  returns: setRelationResult,
});

/** Default-relation, group-kind variant — exercises the client's option branches. */
export const addDefault = mutation({
  args: { memberRef: v.string(), resourceRef: v.string() },
  handler: (ctx, a) => groupMemberships.add(ctx, a.memberRef, a.resourceRef),
  returns: v.string(),
});
