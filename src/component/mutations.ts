import type { Infer } from "convex/values";
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { mutation, type MutationCtx } from "./_generated/server";
import { requireMaxLength, requireNonEmpty } from "./guards.js";
import { memberKind, removeResult, setRelationResult } from "./validators.js";

type SetRelationResult = Infer<typeof setRelationResult>;

/** The stored edge `(memberRef, resourceRef, relation)`, or `null`. */
function findEdge(
  ctx: MutationCtx,
  edge: { memberRef: string; relation: string; resourceRef: string },
) {
  return ctx.db
    .query("memberships")
    .withIndex("by_tuple", (q) =>
      q
        .eq("memberRef", edge.memberRef)
        .eq("resourceRef", edge.resourceRef)
        .eq("relation", edge.relation),
    )
    .first();
}

/** Brings a stored edge's `memberKind` and `status` in line with a repeated `add`. */
async function refreshEdge(
  ctx: MutationCtx,
  existing: Doc<"memberships">,
  args: { memberKind: string; status?: string },
): Promise<void> {
  if (
    existing.memberKind !== args.memberKind ||
    existing.status !== args.status
  ) {
    // An omitted `status` clears the stored one.
    await ctx.db.patch("memberships", existing._id, {
      memberKind: args.memberKind,
      status: args.status,
    });
  }
}

export const add = mutation({
  args: {
    memberKind,
    memberRef: v.string(),
    relation: v.string(),
    resourceRef: v.string(),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const fields: readonly (readonly [string, string | undefined])[] = [
      ["memberRef", args.memberRef],
      ["memberKind", args.memberKind],
      ["resourceRef", args.resourceRef],
      ["relation", args.relation],
      ["status", args.status],
    ];
    requireNonEmpty(fields);
    requireMaxLength(fields);
    const existing = await findEdge(ctx, args);
    if (existing !== null) {
      await refreshEdge(ctx, existing, args);
      return existing._id;
    }
    return await ctx.db.insert("memberships", {
      createdAt: Date.now(),
      memberKind: args.memberKind,
      memberRef: args.memberRef,
      relation: args.relation,
      resourceRef: args.resourceRef,
      ...(args.status === undefined ? {} : { status: args.status }),
    });
  },
  returns: v.id("memberships"),
});

export const remove = mutation({
  args: {
    memberRef: v.string(),
    relation: v.string(),
    resourceRef: v.string(),
  },
  handler: async (ctx, args) => {
    requireNonEmpty([
      ["memberRef", args.memberRef],
      ["resourceRef", args.resourceRef],
      ["relation", args.relation],
    ]);
    const existing = await findEdge(ctx, args);
    if (existing === null) {
      return { removed: false };
    }
    await ctx.db.delete("memberships", existing._id);
    return { removed: true };
  },
  returns: removeResult,
});

export const setRelation = mutation({
  args: {
    fromRelation: v.string(),
    memberRef: v.string(),
    resourceRef: v.string(),
    toRelation: v.string(),
  },
  handler: async (ctx, args): Promise<SetRelationResult> => {
    requireNonEmpty([
      ["memberRef", args.memberRef],
      ["resourceRef", args.resourceRef],
      ["fromRelation", args.fromRelation],
      ["toRelation", args.toRelation],
    ]);
    requireMaxLength([["toRelation", args.toRelation]]);
    const from = await findEdge(ctx, { ...args, relation: args.fromRelation });
    if (from === null) {
      return { ok: false, reason: "NOT_FOUND" };
    }
    if (args.fromRelation === args.toRelation) {
      return { ok: true };
    }
    const taken = await findEdge(ctx, { ...args, relation: args.toRelation });
    if (taken !== null) {
      return { ok: false, reason: "EXISTS" };
    }
    await ctx.db.patch("memberships", from._id, { relation: args.toRelation });
    return { ok: true };
  },
  returns: setRelationResult,
});
