import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { query } from "./_generated/server";
import { groupMemberships, memberships } from "./clients";
import {
  memberEntryPage,
  membershipDocumentPage,
  resourceEntryPage,
} from "./validators";

export const listMembers = query({
  args: {
    paginationOpts: paginationOptsValidator,
    relation: v.optional(v.string()),
    resourceRef: v.string(),
  },
  handler: (ctx, a) =>
    memberships.listMembers(ctx, a.resourceRef, a.paginationOpts, a.relation),
  returns: memberEntryPage,
});

export const members = query({
  args: { memberRef: v.string(), paginationOpts: paginationOptsValidator },
  handler: (ctx, a) => memberships.members(ctx, a.memberRef, a.paginationOpts),
  returns: resourceEntryPage,
});

export const isMember = query({
  args: {
    memberRef: v.string(),
    relation: v.optional(v.string()),
    resourceRef: v.string(),
  },
  handler: (ctx, a) =>
    memberships.isMember(ctx, a.memberRef, a.resourceRef, a.relation),
  returns: v.boolean(),
});

export const documents = query({
  args: {
    memberRef: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
    resourceRef: v.optional(v.string()),
  },
  handler: (ctx, a) =>
    memberships.documents(ctx, a.paginationOpts, {
      ...(a.memberRef === undefined ? {} : { memberRef: a.memberRef }),
      ...(a.resourceRef === undefined ? {} : { resourceRef: a.resourceRef }),
    }),
  returns: membershipDocumentPage,
});

export const listOwners = query({
  args: { paginationOpts: paginationOptsValidator, resourceRef: v.string() },
  handler: (ctx, a) =>
    groupMemberships.listMembers(ctx, a.resourceRef, a.paginationOpts, "owner"),
  returns: memberEntryPage,
});
