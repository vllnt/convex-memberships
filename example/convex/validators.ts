import { v } from "convex/values";

export const memberEntry = v.object({
  memberKind: v.string(),
  memberRef: v.string(),
  relation: v.string(),
});
export const resourceEntry = v.object({
  relation: v.string(),
  resourceRef: v.string(),
});
export const membershipDocument = v.object({
  createdAt: v.number(),
  memberKind: v.string(),
  memberRef: v.string(),
  relation: v.string(),
  resourceRef: v.string(),
  status: v.optional(v.string()),
});
export const setRelationResult = v.object({
  ok: v.boolean(),
  reason: v.optional(v.union(v.literal("NOT_FOUND"), v.literal("EXISTS"))),
});
export const removeResult = v.object({ removed: v.boolean() });
export const memberEntryPage = v.object({
  continueCursor: v.string(),
  isDone: v.boolean(),
  page: v.array(memberEntry),
});
export const resourceEntryPage = v.object({
  continueCursor: v.string(),
  isDone: v.boolean(),
  page: v.array(resourceEntry),
});
export const membershipDocumentPage = v.object({
  continueCursor: v.string(),
  isDone: v.boolean(),
  page: v.array(membershipDocument),
});
