import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Sandboxed table — the relationship graph's own concern. A row is one flat
 * ReBAC edge `(memberRef, resourceRef, relation)`. `memberRef`, `resourceRef`,
 * `relation`, and `memberKind` are opaque host strings (never assume their
 * shape). `status` is an opaque, optional lifecycle marker the host may stamp
 * (e.g. `"active"`, `"invited"`); the component never inspects it. FLAT edges
 * only — no transitive expansion in this version.
 */
export default defineSchema({
  memberships: defineTable({
    createdAt: v.number(),
    memberKind: v.string(),
    memberRef: v.string(),
    relation: v.string(),
    resourceRef: v.string(),
    status: v.optional(v.string()),
  })
    .index("by_resource_relation", ["resourceRef", "relation"])
    .index("by_tuple", ["memberRef", "resourceRef", "relation"]),
});
