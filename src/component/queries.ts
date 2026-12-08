import type { PaginationOptions } from "convex/server";
import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";

import { query, type QueryCtx } from "./_generated/server";
import {
  memberEntryPage,
  // eslint-disable-next-line unicorn/prevent-abbreviations -- matches the published `MembershipDoc` type name; renaming waits for the next major
  membershipDocPage,
  resourceEntryPage,
} from "./validators.js";

const MAX_PAGE_SIZE = 1000;

function requireMaximumRowsRead(maximumRowsRead: number | undefined): void {
  if (
    maximumRowsRead !== undefined &&
    (!Number.isFinite(maximumRowsRead) ||
      !Number.isInteger(maximumRowsRead) ||
      maximumRowsRead < 1)
  ) {
    throw new ConvexError({
      code: "INVALID_PAGE_SIZE",
      message:
        "paginationOpts.maximumRowsRead must be a positive finite integer",
    });
  }
}

function boundedPaginationOptions(
  paginationOpts: PaginationOptions,
): PaginationOptions {
  const { maximumRowsRead, numItems } = paginationOpts;
  if (
    !Number.isFinite(numItems) ||
    !Number.isInteger(numItems) ||
    numItems < 1 ||
    numItems > MAX_PAGE_SIZE
  ) {
    throw new ConvexError({
      code: "INVALID_PAGE_SIZE",
      message: `paginationOpts.numItems must be an integer between 1 and ${MAX_PAGE_SIZE}`,
    });
  }
  requireMaximumRowsRead(maximumRowsRead);
  return {
    ...paginationOpts,
    maximumRowsRead: Math.min(maximumRowsRead ?? MAX_PAGE_SIZE, MAX_PAGE_SIZE),
  };
}

export const listMembers = query({
  args: {
    paginationOpts: paginationOptsValidator,
    relation: v.optional(v.string()),
    resourceRef: v.string(),
  },
  handler: async (ctx, args) => {
    const paginationOpts = boundedPaginationOptions(args.paginationOpts);
    const relation = args.relation;
    const result =
      relation === undefined
        ? await ctx.db
            .query("memberships")
            .withIndex("by_resource_relation", (q) =>
              q.eq("resourceRef", args.resourceRef),
            )
            .paginate(paginationOpts)
        : await ctx.db
            .query("memberships")
            .withIndex("by_resource_relation", (q) =>
              q.eq("resourceRef", args.resourceRef).eq("relation", relation),
            )
            .paginate(paginationOpts);
    return {
      continueCursor: result.continueCursor,
      isDone: result.isDone,
      page: result.page.map((row) => ({
        memberKind: row.memberKind,
        memberRef: row.memberRef,
        relation: row.relation,
      })),
    };
  },
  returns: memberEntryPage,
});

export const members = query({
  args: { memberRef: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const paginationOpts = boundedPaginationOptions(args.paginationOpts);
    const result = await ctx.db
      .query("memberships")
      .withIndex("by_tuple", (q) => q.eq("memberRef", args.memberRef))
      .paginate(paginationOpts);
    return {
      continueCursor: result.continueCursor,
      isDone: result.isDone,
      page: result.page.map((row) => ({
        relation: row.relation,
        resourceRef: row.resourceRef,
      })),
    };
  },
  returns: resourceEntryPage,
});

/** Memberships of `resourceRef`, else of `memberRef`, else every membership. */
function documentsQuery(
  ctx: QueryCtx,
  filter: { memberRef?: string; resourceRef?: string },
) {
  const { memberRef, resourceRef } = filter;
  const memberships = ctx.db.query("memberships");
  if (resourceRef !== undefined) {
    return memberships.withIndex("by_resource_relation", (q) =>
      q.eq("resourceRef", resourceRef),
    );
  }
  if (memberRef !== undefined) {
    return memberships.withIndex("by_tuple", (q) =>
      q.eq("memberRef", memberRef),
    );
  }
  return memberships;
}

/**
 * Whether `memberRef` relates to `resourceRef` under the given `relation`, or
 * under **any** stored relation when `relation` is omitted.
 *
 * @remarks
 * **Security warning — unscoped path.** When `relation` is omitted this
 * function returns `true` for **any** relation stored between the pair
 * (e.g. `"invited"`, `"suspended"`, `"banned"`). Do **not** use the
 * unscoped path as an authorization gate without first listing every
 * relation your policy accepts for the guarded action. Use the
 * scoped path (`relation` provided) for authz checks, or list the
 * accepted relations explicitly before calling.
 */
export const isMember = query({
  args: {
    memberRef: v.string(),
    relation: v.optional(v.string()),
    resourceRef: v.string(),
  },
  handler: async (ctx, args) => {
    const relation = args.relation;
    if (relation !== undefined) {
      const row = await ctx.db
        .query("memberships")
        .withIndex("by_tuple", (q) =>
          q
            .eq("memberRef", args.memberRef)
            .eq("resourceRef", args.resourceRef)
            .eq("relation", relation),
        )
        .first();
      return row !== null;
    }
    const row = await ctx.db
      .query("memberships")
      .withIndex("by_tuple", (q) =>
        q.eq("memberRef", args.memberRef).eq("resourceRef", args.resourceRef),
      )
      .first();
    return row !== null;
  },
  returns: v.boolean(),
});

export const documents = query({
  args: {
    memberRef: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    resourceRef: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const paginationOpts = boundedPaginationOptions(args.paginationOpts);
    const result = await documentsQuery(ctx, args).paginate(paginationOpts);
    return {
      continueCursor: result.continueCursor,
      isDone: result.isDone,
      page: result.page.map((row) => ({
        createdAt: row.createdAt,
        memberKind: row.memberKind,
        memberRef: row.memberRef,
        relation: row.relation,
        resourceRef: row.resourceRef,
        ...(row.status === undefined ? {} : { status: row.status }),
      })),
    };
  },
  returns: membershipDocPage,
});
