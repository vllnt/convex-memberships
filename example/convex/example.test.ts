import type { FunctionReference, PaginationOptions } from "convex/server";
import {
  internalMutationGeneric,
  makeFunctionReference,
  mutationGeneric,
} from "convex/server";
import { v } from "convex/values";
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";

import type { MembershipsOptions } from "../../src/client";
import { Memberships } from "../../src/client";
import componentSchema from "../../src/component/schema";
import { register } from "../../src/test";

import { api, components } from "./_generated/api";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

const PAGE = { cursor: null, numItems: 50 };

function setup() {
  const t = convexTest(schema, modules);
  register(t);
  return t;
}

/** Every membership row, read with one `documents` page. */
async function allDocuments(t: ReturnType<typeof setup>) {
  const { page } = await t.query(api.queries.documents, {
    paginationOpts: PAGE,
  });
  return page;
}

/** The rows of a query that returns one page. */
async function pageOf<T>(pending: Promise<{ page: T[] }>): Promise<T[]> {
  const { page } = await pending;
  return page;
}

/** Page numbers 1 to 20: `allPages` gives up after 20 pages. */
const PAGE_NUMBERS = Array.from({ length: 20 }, (_, index) => index + 1);

/** Follow `continueCursor` until `isDone`, returning every row in page order. */
async function allPages<T>(
  fetchPage: (
    cursor: null | string,
  ) => Promise<{ continueCursor: string; isDone: boolean; page: T[] }>,
): Promise<{ pages: number; rows: T[] }> {
  const rows: T[] = [];
  let cursor: null | string = null;
  for (const pages of PAGE_NUMBERS) {
    const result = await fetchPage(cursor);
    rows.push(...result.page);
    if (result.isDone) return { pages, rows };
    cursor = result.continueCursor;
  }
  throw new Error("pagination did not finish in 20 pages");
}

describe("memberships — add", () => {
  test("add a new edge then read it back (happy path)", async () => {
    const t = setup();
    const id = await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    expect(typeof id).toBe("string");
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        relation: "member",
        resourceRef: "org_1",
      }),
    ).toBe(true);
  });

  test("adding a duplicate tuple is idempotent — same id, no second row", async () => {
    const t = setup();
    const a = await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    const b = await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    expect(b).toBe(a);
    const list = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(list.page).toHaveLength(1);
  });

  test("concurrent identical adds yield exactly one row", async () => {
    const t = setup();
    const args = {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    };
    const ids = await Promise.all([
      t.mutation(api.mutations.add, args),
      t.mutation(api.mutations.add, args),
      t.mutation(api.mutations.add, args),
    ]);
    expect(new Set(ids).size).toBe(1);
    const list = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(list.page).toHaveLength(1);
  });

  test("add classifies the member kind", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberKind: "group",
      memberRef: "group_1",
      relation: "member",
      resourceRef: "org_1",
    });
    const list = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(list.page).toEqual([
      { memberKind: "group", memberRef: "group_1", relation: "member" },
    ]);
  });

  test("add accepts an arbitrary opaque memberKind (no closed union)", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberKind: "service-account",
      memberRef: "svc_1",
      relation: "member",
      resourceRef: "org_1",
    });
    const documents = await t.query(api.queries.documents, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(documents.page[0]?.memberKind).toBe("service-account");
  });

  test("add stamps an opaque status and exposes it via documents", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
      status: "invited",
    });
    const documents = await t.query(api.queries.documents, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(documents.page[0]?.status).toBe("invited");
    expect(typeof documents.page[0]?.createdAt).toBe("number");
  });

  test("re-adding without status clears a stored status and keeps the id", async () => {
    const t = setup();
    const edge = {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    };
    const id = await t.mutation(api.mutations.add, {
      ...edge,
      status: "invited",
    });
    expect(await t.mutation(api.mutations.add, edge)).toBe(id);
    const documents = await t.query(api.queries.documents, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(documents.page).toHaveLength(1);
    expect(documents.page[0]?.status).toBeUndefined();
  });
});

describe("memberships — remove", () => {
  test("remove an existing edge clears it and reports removed", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    expect(
      await t.mutation(api.mutations.remove, {
        memberRef: "user_1",
        relation: "member",
        resourceRef: "org_1",
      }),
    ).toEqual({ removed: true });
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        relation: "member",
        resourceRef: "org_1",
      }),
    ).toBe(false);
  });

  test("removing a missing edge is an idempotent no-op (removed: false)", async () => {
    const t = setup();
    expect(
      await t.mutation(api.mutations.remove, {
        memberRef: "ghost",
        relation: "member",
        resourceRef: "org_1",
      }),
    ).toEqual({ removed: false });
  });

  test("remove misses on another relation of the same pair and keeps the stored edge", async () => {
    const t = setup();
    const edge = {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    };
    await t.mutation(api.mutations.add, edge);
    expect(
      await t.mutation(api.mutations.remove, { ...edge, relation: "admin" }),
    ).toEqual({
      removed: false,
    });
    expect(await t.query(api.queries.isMember, edge)).toBe(true);
  });
});

describe("memberships — setRelation", () => {
  test("setRelation moves the edge to the new relation (ok)", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    const r = await t.mutation(api.mutations.setRelation, {
      fromRelation: "member",
      memberRef: "user_1",
      resourceRef: "org_1",
      toRelation: "admin",
    });
    expect(r).toEqual({ ok: true });
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        relation: "admin",
        resourceRef: "org_1",
      }),
    ).toBe(true);
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        relation: "member",
        resourceRef: "org_1",
      }),
    ).toBe(false);
  });

  test("setRelation leaves exactly one tuple — no stale row", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.setRelation, {
      fromRelation: "member",
      memberRef: "user_1",
      resourceRef: "org_1",
      toRelation: "admin",
    });
    const list = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(list.page).toHaveLength(1);
    expect(list.page[0]?.relation).toBe("admin");
  });

  test("setRelation where from === to is a no-op ok (no false EXISTS)", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    const r = await t.mutation(api.mutations.setRelation, {
      fromRelation: "member",
      memberRef: "user_1",
      resourceRef: "org_1",
      toRelation: "member",
    });
    expect(r).toEqual({ ok: true });
    const list = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(list.page).toHaveLength(1);
    expect(list.page[0]?.relation).toBe("member");
  });

  test("setRelation on a missing edge is rejected (NOT_FOUND)", async () => {
    const t = setup();
    const r = await t.mutation(api.mutations.setRelation, {
      fromRelation: "member",
      memberRef: "user_1",
      resourceRef: "org_1",
      toRelation: "admin",
    });
    expect(r).toEqual({ ok: false, reason: "NOT_FOUND" });
  });

  test("setRelation onto an existing relation is rejected (EXISTS)", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "admin",
      resourceRef: "org_1",
    });
    const r = await t.mutation(api.mutations.setRelation, {
      fromRelation: "member",
      memberRef: "user_1",
      resourceRef: "org_1",
      toRelation: "admin",
    });
    expect(r).toEqual({ ok: false, reason: "EXISTS" });
  });

  test("setRelation rejected with EXISTS writes nothing: both edges keep every field", async () => {
    const t = setup();
    const pair = { memberRef: "user_1", resourceRef: "org_1" };
    await t.mutation(api.mutations.add, {
      ...pair,
      memberKind: "group",
      relation: "member",
      status: "invited",
    });
    await t.mutation(api.mutations.add, {
      ...pair,
      relation: "admin",
      status: "active",
    });
    const before = await pageOf(
      t.query(api.queries.documents, { paginationOpts: PAGE }),
    );
    expect(before).toHaveLength(2);
    expect(
      await t.mutation(api.mutations.setRelation, {
        ...pair,
        fromRelation: "member",
        toRelation: "admin",
      }),
    ).toEqual({ ok: false, reason: "EXISTS" });
    expect(
      await pageOf(t.query(api.queries.documents, { paginationOpts: PAGE })),
    ).toEqual(before);
  });
});

describe("memberships — listMembers", () => {
  test("lists every member of a resource when no relation is given", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_2",
      relation: "admin",
      resourceRef: "org_1",
    });
    const list = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(list.page).toHaveLength(2);
    expect(list.isDone).toBe(true);
    expect(list.page).toContainEqual({
      memberKind: "user",
      memberRef: "user_1",
      relation: "member",
    });
    expect(list.page).toContainEqual({
      memberKind: "user",
      memberRef: "user_2",
      relation: "admin",
    });
  });

  test("filters to a single relation when given", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_2",
      relation: "admin",
      resourceRef: "org_1",
    });
    const admins = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      relation: "admin",
      resourceRef: "org_1",
    });
    expect(admins.page).toEqual([
      { memberKind: "user", memberRef: "user_2", relation: "admin" },
    ]);
  });

  test("paginates across pages — every member seen exactly once", async () => {
    const t = setup();
    for (const index of [0, 1, 2, 3, 4]) {
      await t.mutation(api.mutations.add, {
        memberRef: `user_${index}`,
        relation: "member",
        resourceRef: "org_1",
      });
    }
    const { rows } = await allPages((cursor) =>
      t.query(api.queries.listMembers, {
        paginationOpts: { cursor, numItems: 2 },
        resourceRef: "org_1",
      }),
    );
    const seen = rows.map((row) => row.memberRef);
    expect(seen.sort()).toEqual([
      "user_0",
      "user_1",
      "user_2",
      "user_3",
      "user_4",
    ]);
    expect(new Set(seen).size).toBe(5);
  });

  test("empty when the resource has no members", async () => {
    const t = setup();
    const result = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "void",
    });
    expect(result.page).toEqual([]);
    expect(result.isDone).toBe(true);
  });

  test("respects the custom-option client (listOwners)", async () => {
    const t = setup();
    await t.mutation(api.mutations.addDefault, {
      memberRef: "team_1",
      resourceRef: "org_1",
    });
    const owners = await t.query(api.queries.listOwners, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(owners.page).toEqual([
      { memberKind: "group", memberRef: "team_1", relation: "owner" },
    ]);
  });
});

describe("memberships — members", () => {
  test("lists every resource a member relates to", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "admin",
      resourceRef: "org_2",
    });
    const resources = await t.query(api.queries.members, {
      memberRef: "user_1",
      paginationOpts: PAGE,
    });
    expect(resources.page).toHaveLength(2);
    expect(resources.page).toContainEqual({
      relation: "member",
      resourceRef: "org_1",
    });
    expect(resources.page).toContainEqual({
      relation: "admin",
      resourceRef: "org_2",
    });
  });

  test("paginates a member's resources across pages", async () => {
    const t = setup();
    for (const index of [0, 1, 2, 3, 4]) {
      await t.mutation(api.mutations.add, {
        memberRef: "user_1",
        relation: "member",
        resourceRef: `org_${index}`,
      });
    }
    const { rows } = await allPages((cursor) =>
      t.query(api.queries.members, {
        memberRef: "user_1",
        paginationOpts: { cursor, numItems: 2 },
      }),
    );
    const seen = rows.map((row) => row.resourceRef);
    expect(new Set(seen).size).toBe(5);
  });

  test("empty when the member relates to nothing", async () => {
    const t = setup();
    const result = await t.query(api.queries.members, {
      memberRef: "loner",
      paginationOpts: PAGE,
    });
    expect(result.page).toEqual([]);
  });
});

describe("memberships — isMember", () => {
  test("with relation: true for the exact edge, false otherwise", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        relation: "member",
        resourceRef: "org_1",
      }),
    ).toBe(true);
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        relation: "admin",
        resourceRef: "org_1",
      }),
    ).toBe(false);
  });

  test("without relation: bounded lookup is exact across multiple resources", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "admin",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_2",
    });
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        resourceRef: "org_1",
      }),
    ).toBe(true);
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        resourceRef: "org_2",
      }),
    ).toBe(true);
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        resourceRef: "org_3",
      }),
    ).toBe(false);
  });

  test("without relation: true for ANY stored relation, even 'banned' (the documented footgun)", async () => {
    const t = setup();
    const pair = { memberRef: "user_1", resourceRef: "org_1" };
    await t.mutation(api.mutations.add, {
      ...pair,
      relation: "banned",
      status: "suspended",
    });
    expect(await t.query(api.queries.isMember, pair)).toBe(true);
    expect(
      await t.query(api.queries.isMember, { ...pair, relation: "member" }),
    ).toBe(false);
    expect(
      await t.query(api.queries.isMember, { ...pair, relation: "banned" }),
    ).toBe(true);
  });
});

describe("memberships — documents", () => {
  test("scopes by member when only memberRef is given", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_2",
      relation: "member",
      resourceRef: "org_1",
    });
    const documents = await t.query(api.queries.documents, {
      memberRef: "user_1",
      paginationOpts: PAGE,
    });
    expect(documents.page).toHaveLength(1);
    expect(documents.page[0]?.memberRef).toBe("user_1");
  });

  test("paginates all edges when unscoped", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_2",
      relation: "member",
      resourceRef: "org_2",
    });
    const documents = await t.query(api.queries.documents, {
      paginationOpts: PAGE,
    });
    expect(documents.page).toHaveLength(2);
    expect(documents.isDone).toBe(true);
  });
});

describe("memberships — client defaults (no options)", () => {
  test("add without relation or kind stores relation 'member' and kind 'user'", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
    });
    const list = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(list.page).toEqual([
      { memberKind: "user", memberRef: "user_1", relation: "member" },
    ]);
  });
});

describe("memberships — client options (custom relation + kind)", () => {
  test("default relation 'owner' and kind 'group' are applied", async () => {
    const t = setup();
    const id = await t.mutation(api.mutations.addDefault, {
      memberRef: "team_1",
      resourceRef: "org_1",
    });
    expect(typeof id).toBe("string");
    const owners = await t.query(api.queries.listOwners, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(owners.page).toEqual([
      { memberKind: "group", memberRef: "team_1", relation: "owner" },
    ]);
  });
});

describe("memberships — isMember DENY proofs", () => {
  test("(a) wrong subject: user_2 has no tuple → false", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_2",
        relation: "member",
        resourceRef: "org_1",
      }),
    ).toBe(false);
  });

  test("(b) wrong resource: org_2 not tupled → false", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        relation: "member",
        resourceRef: "org_2",
      }),
    ).toBe(false);
  });

  test("(c) standalone post-remove → false", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.remove, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        relation: "member",
        resourceRef: "org_1",
      }),
    ).toBe(false);
  });
});

describe("memberships — add re-add with different memberKind patches the row", () => {
  test("re-add with a different memberKind updates the stored kind (patch contract)", async () => {
    const t = setup();
    const id = await t.mutation(api.mutations.add, {
      memberKind: "user",
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    const id2 = await t.mutation(api.mutations.add, {
      memberKind: "service-account",
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    expect(id2).toBe(id);
    const list = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(list.page).toHaveLength(1);
    expect(list.page[0]?.memberKind).toBe("service-account");
  });
});

describe("memberships — setRelation on non-existent edge", () => {
  test("setRelation(m,r,'x','x') on a non-existent edge → NOT_FOUND (not ok:true)", async () => {
    const t = setup();
    const r = await t.mutation(api.mutations.setRelation, {
      fromRelation: "x",
      memberRef: "user_1",
      resourceRef: "org_1",
      toRelation: "x",
    });
    expect(r).toEqual({ ok: false, reason: "NOT_FOUND" });
  });

  test("setRelation rejected-EXISTS leaves the original fromRelation edge intact", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "admin",
      resourceRef: "org_1",
    });
    const r = await t.mutation(api.mutations.setRelation, {
      fromRelation: "member",
      memberRef: "user_1",
      resourceRef: "org_1",
      toRelation: "admin",
    });
    expect(r).toEqual({ ok: false, reason: "EXISTS" });
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "user_1",
        relation: "member",
        resourceRef: "org_1",
      }),
    ).toBe(true);
  });
});

describe("memberships — isolation: listMembers and members scoped per resource/member", () => {
  test("listMembers(org_2) excludes org_1's members", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_2",
      relation: "admin",
      resourceRef: "org_2",
    });
    const org2Members = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_2",
    });
    expect(org2Members.page).toHaveLength(1);
    expect(org2Members.page[0]?.memberRef).toBe("user_2");
    const org1Members = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(org1Members.page).toHaveLength(1);
    expect(org1Members.page[0]?.memberRef).toBe("user_1");
  });

  test("members(user_2) excludes user_1's resources", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_2",
      relation: "admin",
      resourceRef: "org_2",
    });
    const user2Resources = await t.query(api.queries.members, {
      memberRef: "user_2",
      paginationOpts: PAGE,
    });
    expect(user2Resources.page).toHaveLength(1);
    expect(user2Resources.page[0]?.resourceRef).toBe("org_2");
  });
});

describe("memberships — pagination bounds", () => {
  test.each([0, 1001, 1.5, Number.POSITIVE_INFINITY])(
    "listMembers rejects an invalid page size (%s)",
    async (numItems) => {
      const t = setup();
      await expect(
        t.query(api.queries.listMembers, {
          paginationOpts: { cursor: null, numItems },
          resourceRef: "org_1",
        }),
      ).rejects.toMatchObject({ data: { code: "INVALID_PAGE_SIZE" } });
    },
  );

  test.each([0, 1.5, Number.POSITIVE_INFINITY])(
    "rejects an invalid maximumRowsRead (%s)",
    async (maximumRowsRead) => {
      const t = setup();
      await expect(
        t.query(api.queries.listMembers, {
          paginationOpts: { cursor: null, maximumRowsRead, numItems: 1 },
          resourceRef: "org_1",
        }),
      ).rejects.toMatchObject({ data: { code: "INVALID_PAGE_SIZE" } });
    },
  );

  test("members and documents enforce the same maximum", async () => {
    const t = setup();
    await expect(
      t.query(api.queries.members, {
        memberRef: "user_1",
        paginationOpts: { cursor: null, numItems: 1001 },
      }),
    ).rejects.toMatchObject({ data: { code: "INVALID_PAGE_SIZE" } });
    await expect(
      t.query(api.queries.documents, {
        paginationOpts: { cursor: null, numItems: 1001 },
      }),
    ).rejects.toMatchObject({ data: { code: "INVALID_PAGE_SIZE" } });
  });

  test("all listing queries accept the maximum page size", async () => {
    const t = setup();
    const paginationOpts = {
      cursor: null,
      maximumRowsRead: 5000,
      numItems: 1000,
    };
    expect(
      await pageOf(
        t.query(api.queries.listMembers, {
          paginationOpts,
          resourceRef: "org_1",
        }),
      ),
    ).toEqual([]);
    expect(
      await pageOf(
        t.query(api.queries.members, {
          memberRef: "user_1",
          paginationOpts,
        }),
      ),
    ).toEqual([]);
    expect(
      await pageOf(t.query(api.queries.documents, { paginationOpts })),
    ).toEqual([]);
  });

  type ListingQuery = "documents" | "listMembers" | "members";
  const LISTING_QUERIES: ListingQuery[] = [
    "listMembers",
    "members",
    "documents",
  ];

  function queryPage(
    t: ReturnType<typeof setup>,
    name: ListingQuery,
    paginationOpts: PaginationOptions,
  ): Promise<{ continueCursor: string; isDone: boolean; page: unknown[] }> {
    switch (name) {
      case "listMembers":
        return t.query(api.queries.listMembers, {
          paginationOpts,
          resourceRef: "org_1",
        });
      case "members":
        return t.query(api.queries.members, {
          memberRef: "user_1",
          paginationOpts,
        });
      case "documents":
        return t.query(api.queries.documents, { paginationOpts });
    }
  }

  test.each(
    (["members", "documents"] as const).flatMap((name) =>
      [0, 1001, 1.5, Number.POSITIVE_INFINITY].map(
        (numItems) => [name, numItems] as const,
      ),
    ),
  )("%s rejects an invalid page size (%s)", async (name, numItems) => {
    const t = setup();
    await expect(
      queryPage(t, name, { cursor: null, numItems }),
    ).rejects.toMatchObject({
      data: { code: "INVALID_PAGE_SIZE" },
    });
  });

  test.each(
    (["members", "documents"] as const).flatMap((name) =>
      [0, 1.5, Number.POSITIVE_INFINITY].map(
        (maximumRowsRead) => [name, maximumRowsRead] as const,
      ),
    ),
  )(
    "%s rejects an invalid maximumRowsRead (%s)",
    async (name, maximumRowsRead) => {
      const t = setup();
      await expect(
        queryPage(t, name, { cursor: null, maximumRowsRead, numItems: 1 }),
      ).rejects.toMatchObject({ data: { code: "INVALID_PAGE_SIZE" } });
    },
  );

  test("a re-run with endCursor reads its whole range, past maximumRowsRead", async () => {
    const t = setup();
    for (const memberRef of ["user_1", "user_2", "user_3"]) {
      await t.mutation(api.mutations.add, {
        memberRef,
        relation: "member",
        resourceRef: "org_1",
      });
    }
    const first = await queryPage(t, "listMembers", {
      cursor: null,
      numItems: 3,
    });
    expect(first.page).toHaveLength(3);
    // A reactive client re-runs a loaded page with its end cursor; Convex then
    // returns the whole range and does not apply maximumRowsRead.
    const rerun = await queryPage(t, "listMembers", {
      cursor: null,
      endCursor: first.continueCursor,
      maximumRowsRead: 1,
      numItems: 1,
    });
    expect(rerun.page).toHaveLength(3);
  });

  test.each(LISTING_QUERIES)(
    "%s accepts the minimum page size (1) and returns one row per page",
    async (name) => {
      const t = setup();
      await t.mutation(api.mutations.add, {
        memberRef: "user_1",
        relation: "admin",
        resourceRef: "org_1",
      });
      await t.mutation(api.mutations.add, {
        memberRef: "user_1",
        relation: "member",
        resourceRef: "org_1",
      });
      const first = await queryPage(t, name, { cursor: null, numItems: 1 });
      expect(first.page).toHaveLength(1);
      const { pages, rows } = await allPages((cursor) =>
        queryPage(t, name, { cursor, numItems: 1 }),
      );
      expect(rows).toHaveLength(2);
      expect(pages).toBeGreaterThanOrEqual(2);
    },
  );
});

async function seedResource(t: ReturnType<typeof setup>) {
  // Inserted out of relation order on purpose.
  for (const [memberRef, relation] of [
    ["user_3", "member"],
    ["user_1", "admin"],
    ["user_2", "member"],
    ["user_4", "admin"],
    ["user_0", "viewer"],
    ["user_5", "member"],
  ] as const) {
    await t.mutation(api.mutations.add, {
      memberRef,
      relation,
      resourceRef: "org_1",
    });
  }
}

async function seedMember(t: ReturnType<typeof setup>) {
  // Inserted out of resource order on purpose.
  for (const [resourceRef, relation] of [
    ["org_c", "member"],
    ["org_a", "viewer"],
    ["org_b", "admin"],
    ["org_a", "admin"],
    ["org_b", "member"],
  ] as const) {
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation,
      resourceRef,
    });
  }
}

describe("memberships — page order across pages", () => {
  const PAGE_OF_2 = 2;

  const BY_RELATION_THEN_INSERTION = [
    "user_1:admin",
    "user_4:admin",
    "user_3:member",
    "user_2:member",
    "user_5:member",
    "user_0:viewer",
  ];
  const BY_RESOURCE_THEN_RELATION = [
    "org_a:admin",
    "org_a:viewer",
    "org_b:admin",
    "org_b:member",
    "org_c:member",
  ];

  test("listMembers without relation: by relation, then insertion time", async () => {
    const t = setup();
    await seedResource(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.queries.listMembers, {
        paginationOpts: { cursor, numItems: PAGE_OF_2 },
        resourceRef: "org_1",
      }),
    );
    expect(rows.map((r) => `${r.memberRef}:${r.relation}`)).toEqual(
      BY_RELATION_THEN_INSERTION,
    );
  });

  test("listMembers with relation: by insertion time", async () => {
    const t = setup();
    await seedResource(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.queries.listMembers, {
        paginationOpts: { cursor, numItems: PAGE_OF_2 },
        relation: "member",
        resourceRef: "org_1",
      }),
    );
    expect(rows.map((r) => r.memberRef)).toEqual([
      "user_3",
      "user_2",
      "user_5",
    ]);
  });

  test("members: by resource, then relation", async () => {
    const t = setup();
    await seedMember(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.queries.members, {
        memberRef: "user_1",
        paginationOpts: { cursor, numItems: PAGE_OF_2 },
      }),
    );
    expect(rows.map((r) => `${r.resourceRef}:${r.relation}`)).toEqual(
      BY_RESOURCE_THEN_RELATION,
    );
  });

  test("documents with resourceRef: by relation, then insertion time", async () => {
    const t = setup();
    await seedResource(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.queries.documents, {
        paginationOpts: { cursor, numItems: PAGE_OF_2 },
        resourceRef: "org_1",
      }),
    );
    expect(rows.map((r) => `${r.memberRef}:${r.relation}`)).toEqual(
      BY_RELATION_THEN_INSERTION,
    );
  });

  test("documents with only memberRef: by resource, then relation", async () => {
    const t = setup();
    await seedMember(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.queries.documents, {
        memberRef: "user_1",
        paginationOpts: { cursor, numItems: PAGE_OF_2 },
      }),
    );
    expect(rows.map((r) => `${r.resourceRef}:${r.relation}`)).toEqual(
      BY_RESOURCE_THEN_RELATION,
    );
  });

  test("documents with no filter: by insertion time", async () => {
    const t = setup();
    await seedMember(t);
    await seedResource(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.queries.documents, {
        paginationOpts: { cursor, numItems: PAGE_OF_2 },
      }),
    );
    expect(
      rows.map((r) => `${r.memberRef}:${r.resourceRef}:${r.relation}`),
    ).toEqual([
      "user_1:org_c:member",
      "user_1:org_a:viewer",
      "user_1:org_b:admin",
      "user_1:org_a:admin",
      "user_1:org_b:member",
      "user_3:org_1:member",
      "user_1:org_1:admin",
      "user_2:org_1:member",
      "user_4:org_1:admin",
      "user_0:org_1:viewer",
      "user_5:org_1:member",
    ]);
    const createdAt = rows.map((r) => r.createdAt);
    expect(createdAt).toEqual([...createdAt].sort((a, b) => a - b));
  });
});

describe("memberships — client options used by add and remove", () => {
  const edgeArgs = { memberRef: v.string(), resourceRef: v.string() };
  const addRef = makeFunctionReference<
    "mutation",
    { memberRef: string; resourceRef: string },
    string
  >("optionsHost:add");
  const removeRef = makeFunctionReference<
    "mutation",
    { memberRef: string; resourceRef: string },
    { removed: boolean }
  >("optionsHost:remove");

  // A host module built per test around a client with the given options.
  function setupWithOptions(options: MembershipsOptions) {
    const client = new Memberships(components.memberships, options);
    const t = convexTest(schema, {
      ...modules,
      // eslint-disable-next-line @typescript-eslint/naming-convention -- convex-test module keys are file paths
      "./optionsHost.ts": () =>
        Promise.resolve({
          add: mutationGeneric({
            args: edgeArgs,
            handler: (ctx, a) => client.add(ctx, a.memberRef, a.resourceRef),
            returns: v.string(),
          }),
          remove: mutationGeneric({
            args: edgeArgs,
            handler: (ctx, a) => client.remove(ctx, a.memberRef, a.resourceRef),
            returns: v.object({ removed: v.boolean() }),
          }),
        }),
    });
    register(t);
    return t;
  }

  const edge = { memberRef: "team_1", resourceRef: "org_1" };

  test("add and remove without relation use the custom defaultRelation; add uses the custom defaultMemberKind", async () => {
    const t = setupWithOptions({
      defaultMemberKind: "group",
      defaultRelation: "owner",
    });
    await t.mutation(addRef, edge);
    const documents = await pageOf(
      t.query(api.queries.documents, { paginationOpts: PAGE }),
    );
    expect(documents).toMatchObject([
      { ...edge, memberKind: "group", relation: "owner" },
    ]);
    // An edge under the built-in default relation is not touched by the custom one.
    await t.mutation(api.mutations.add, { ...edge, relation: "member" });
    expect(await t.mutation(removeRef, edge)).toEqual({ removed: true });
    expect(
      await t.query(api.queries.isMember, { ...edge, relation: "owner" }),
    ).toBe(false);
    expect(
      await t.query(api.queries.isMember, { ...edge, relation: "member" }),
    ).toBe(true);
    expect(await t.mutation(removeRef, edge)).toEqual({ removed: false });
  });

  test.each([
    ["an empty defaultRelation", { defaultRelation: "" }],
    ["an empty defaultMemberKind", { defaultMemberKind: "" }],
    [
      "a defaultRelation over 512 code units",
      { defaultRelation: "r".repeat(513) },
    ],
    [
      "a defaultMemberKind over 512 code units",
      { defaultMemberKind: "k".repeat(513) },
    ],
  ] as const)(
    "add with %s throws INVALID_ARGUMENT and stores nothing",
    async (_label, options) => {
      const t = setupWithOptions(options);
      await expect(t.mutation(addRef, edge)).rejects.toMatchObject({
        data: { code: "INVALID_ARGUMENT" },
      });
      expect(
        await pageOf(t.query(api.queries.documents, { paginationOpts: PAGE })),
      ).toEqual([]);
    },
  );

  test("remove with an empty defaultRelation throws INVALID_ARGUMENT and keeps the edge", async () => {
    const t = setupWithOptions({ defaultRelation: "" });
    await t.mutation(api.mutations.add, { ...edge, relation: "member" });
    await expect(t.mutation(removeRef, edge)).rejects.toMatchObject({
      data: { code: "INVALID_ARGUMENT" },
    });
    expect(await t.query(api.queries.isMember, edge)).toBe(true);
  });
});

describe("memberships — documents branching", () => {
  test("with both resourceRef and memberRef: resource wins (resource-scoped result)", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_2",
      relation: "admin",
      resourceRef: "org_2",
    });
    const documents = await t.query(api.queries.documents, {
      memberRef: "user_2",
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(documents.page).toHaveLength(1);
    expect(documents.page[0]?.resourceRef).toBe("org_1");
    expect(documents.page[0]?.memberRef).toBe("user_1");
  });

  test("resourceRef-only branch: returns docs scoped to that resource", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    await t.mutation(api.mutations.add, {
      memberRef: "user_2",
      relation: "member",
      resourceRef: "org_2",
    });
    const documents = await t.query(api.queries.documents, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(documents.page).toHaveLength(1);
    expect(documents.page[0]?.resourceRef).toBe("org_1");
  });

  test("listMembers page shape: has page, isDone, continueCursor fields", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    const result = await t.query(api.queries.listMembers, {
      paginationOpts: PAGE,
      resourceRef: "org_1",
    });
    expect(Array.isArray(result.page)).toBe(true);
    expect(typeof result.isDone).toBe("boolean");
    expect(typeof result.continueCursor).toBe("string");
    expect(result.page[0]).toMatchObject({
      memberKind: expect.any(String) as string,
      memberRef: expect.any(String) as string,
      relation: expect.any(String) as string,
    });
  });

  test("members page shape: has page, isDone, continueCursor fields", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, {
      memberRef: "user_1",
      relation: "member",
      resourceRef: "org_1",
    });
    const result = await t.query(api.queries.members, {
      memberRef: "user_1",
      paginationOpts: PAGE,
    });
    expect(Array.isArray(result.page)).toBe(true);
    expect(typeof result.isDone).toBe("boolean");
    expect(typeof result.continueCursor).toBe("string");
    expect(result.page[0]).toMatchObject({
      relation: expect.any(String) as string,
      resourceRef: expect.any(String) as string,
    });
  });
});

describe("memberships — index layout", () => {
  test("no index is a prefix of another (each write updates only the indexes it needs)", () => {
    const exported = JSON.parse(
      (componentSchema as unknown as { export(): string }).export(),
    ) as {
      tables: {
        indexes: { fields: string[]; indexDescriptor: string }[];
      }[];
    };
    const indexes = exported.tables.flatMap((table) => table.indexes);
    expect(indexes.map((index) => index.indexDescriptor).sort()).toEqual([
      "by_resource_relation",
      "by_tuple",
    ]);
    for (const a of indexes) {
      for (const b of indexes) {
        const isPrefix =
          a !== b &&
          a.fields.every((field, index) => b.fields[index] === field);
        expect(isPrefix).toBe(false);
      }
    }
  });
});

describe("memberships — argument validation", () => {
  const base = {
    memberRef: "user_1",
    relation: "member",
    resourceRef: "org_1",
  };
  // A computed `[field]` key goes after this spread so it overrides the default.
  const userBase = { ...base, memberKind: "user" };

  test.each([
    "memberRef",
    "resourceRef",
    "relation",
    "memberKind",
    "status",
  ] as const)("add rejects an empty %s and stores nothing", async (field) => {
    const t = setup();
    await expect(
      t.mutation(api.mutations.add, { ...userBase, [field]: "" }),
    ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    const all = await t.query(api.queries.documents, { paginationOpts: PAGE });
    expect(all.page).toHaveLength(0);
  });

  test.each(["memberRef", "resourceRef", "relation"] as const)(
    "remove rejects an empty %s and keeps the edge",
    async (field) => {
      const t = setup();
      await t.mutation(api.mutations.add, base);
      await expect(
        t.mutation(api.mutations.remove, { ...base, [field]: "" }),
      ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
      expect(await t.query(api.queries.isMember, base)).toBe(true);
    },
  );

  test.each([
    "memberRef",
    "resourceRef",
    "fromRelation",
    "toRelation",
  ] as const)(
    "setRelation rejects an empty %s and leaves the edge untouched",
    async (field) => {
      const t = setup();
      await t.mutation(api.mutations.add, base);
      const move = {
        fromRelation: "member",
        memberRef: "user_1",
        resourceRef: "org_1",
        toRelation: "admin",
      };
      await expect(
        t.mutation(api.mutations.setRelation, { ...move, [field]: "" }),
      ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
      expect(await t.query(api.queries.isMember, base)).toBe(true);
    },
  );

  test("with several bad fields, the error names the first in argument order", async () => {
    const t = setup();
    const empty = {
      memberKind: "",
      memberRef: "",
      relation: "",
      resourceRef: "",
      status: "",
    };
    await expect(t.mutation(api.mutations.add, empty)).rejects.toMatchObject({
      data: { message: "memberRef must not be empty" },
    });
    const long = "x".repeat(513);
    await expect(
      t.mutation(api.mutations.add, {
        ...userBase,
        memberKind: long,
        memberRef: long,
      }),
    ).rejects.toMatchObject({
      data: { message: "memberRef must be at most 512 UTF-16 code units" },
    });
    await expect(
      t.mutation(api.mutations.remove, {
        memberRef: "user_1",
        relation: "",
        resourceRef: "",
      }),
    ).rejects.toMatchObject({
      data: { message: "resourceRef must not be empty" },
    });
    await expect(
      t.mutation(api.mutations.setRelation, {
        fromRelation: "",
        memberRef: "",
        resourceRef: "",
        toRelation: "",
      }),
    ).rejects.toMatchObject({
      data: { message: "memberRef must not be empty" },
    });
  });

  test("reactive queries stay permissive on placeholder (empty) values", async () => {
    const t = setup();
    expect(
      await t.query(api.queries.isMember, { memberRef: "", resourceRef: "" }),
    ).toBe(false);
    expect(
      await t.query(api.queries.isMember, {
        memberRef: "",
        relation: "",
        resourceRef: "",
      }),
    ).toBe(false);
    const empty = {
      continueCursor: expect.any(String),
      isDone: true,
      page: [],
    };
    expect(
      await t.query(api.queries.listMembers, {
        paginationOpts: PAGE,
        resourceRef: "",
      }),
    ).toMatchObject(empty);
    expect(
      await t.query(api.queries.members, {
        memberRef: "",
        paginationOpts: PAGE,
      }),
    ).toMatchObject(empty);
    expect(
      await t.query(api.queries.documents, {
        memberRef: "",
        paginationOpts: PAGE,
      }),
    ).toMatchObject(empty);
  });

  test("setRelation never overwrites an existing target edge (no silent role merge)", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, { ...base, relation: "member" });
    await t.mutation(api.mutations.add, { ...base, relation: "owner" });
    expect(
      await t.mutation(api.mutations.setRelation, {
        fromRelation: "member",
        memberRef: "user_1",
        resourceRef: "org_1",
        toRelation: "owner",
      }),
    ).toEqual({ ok: false, reason: "EXISTS" });
    expect(
      await t.query(api.queries.isMember, { ...base, relation: "member" }),
    ).toBe(true);
  });
});

const ADD_FIELDS = [
  "memberRef",
  "resourceRef",
  "relation",
  "memberKind",
  "status",
] as const;
const LIMIT = 512;
// "😀" is outside the Basic Multilingual Plane: `"😀".length === 2`.
const EMOJI = "\u{1F600}";

describe("memberships — length limit (512 UTF-16 code units)", () => {
  const base = {
    memberRef: "user_1",
    relation: "member",
    resourceRef: "org_1",
  };
  // A computed `[field]` key goes after this spread so it overrides the default.
  const userBase = { ...base, memberKind: "user" };
  const move = {
    fromRelation: "member",
    memberRef: base.memberRef,
    resourceRef: base.resourceRef,
  };

  test.each(ADD_FIELDS)(
    "add accepts a %s of exactly 512 code units",
    async (field) => {
      const t = setup();
      const value = "x".repeat(LIMIT);
      await t.mutation(api.mutations.add, { ...userBase, [field]: value });
      const documents = await allDocuments(t);
      expect(documents).toHaveLength(1);
      expect(documents[0]?.[field]).toBe(value);
    },
  );

  test.each(ADD_FIELDS)(
    "add rejects a %s of 513 code units and stores nothing",
    async (field) => {
      const t = setup();
      await expect(
        t.mutation(api.mutations.add, {
          ...userBase,
          [field]: "x".repeat(LIMIT + 1),
        }),
      ).rejects.toMatchObject({
        data: {
          code: "INVALID_ARGUMENT",
          message: `${field} must be at most 512 UTF-16 code units`,
        },
      });
      expect(await allDocuments(t)).toHaveLength(0);
    },
  );

  test.each(ADD_FIELDS)(
    "add counts UTF-16 code units for %s: 256 emoji pass, 256 emoji plus one ASCII character fail",
    async (field) => {
      const t = setup();
      const atLimit = EMOJI.repeat(LIMIT / 2);
      expect(atLimit.length).toBe(LIMIT);
      await expect(
        t.mutation(api.mutations.add, { ...userBase, [field]: `${atLimit}x` }),
      ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
      expect(await allDocuments(t)).toHaveLength(0);
      await t.mutation(api.mutations.add, { ...userBase, [field]: atLimit });
      const [first] = await allDocuments(t);
      expect(first?.[field]).toBe(atLimit);
    },
  );

  test("setRelation accepts a toRelation of exactly 512 code units", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, base);
    const toRelation = "x".repeat(LIMIT);
    expect(
      await t.mutation(api.mutations.setRelation, { ...move, toRelation }),
    ).toEqual({ ok: true });
    expect(
      await t.query(api.queries.isMember, { ...base, relation: toRelation }),
    ).toBe(true);
  });

  test("setRelation rejects a toRelation of 513 code units and leaves the edge unchanged", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, base);
    const before = await allDocuments(t);
    await expect(
      t.mutation(api.mutations.setRelation, {
        ...move,
        toRelation: "x".repeat(LIMIT + 1),
      }),
    ).rejects.toMatchObject({
      data: {
        code: "INVALID_ARGUMENT",
        message: "toRelation must be at most 512 UTF-16 code units",
      },
    });
    expect(await allDocuments(t)).toEqual(before);
  });

  test("setRelation counts UTF-16 code units: 256 emoji pass, 256 emoji plus one ASCII character fail", async () => {
    const t = setup();
    await t.mutation(api.mutations.add, base);
    const before = await allDocuments(t);
    const atLimit = EMOJI.repeat(LIMIT / 2);
    await expect(
      t.mutation(api.mutations.setRelation, {
        ...move,
        toRelation: `${atLimit}x`,
      }),
    ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect(await allDocuments(t)).toEqual(before);
    expect(
      await t.mutation(api.mutations.setRelation, {
        ...move,
        toRelation: atLimit,
      }),
    ).toEqual({
      ok: true,
    });
    expect(
      await t.query(api.queries.isMember, { ...base, relation: atLimit }),
    ).toBe(true);
  });
});

describe("memberships — edges stored before 0.2.0 with a value over the limit", () => {
  const LONG_MEMBER = "m".repeat(600);
  const LONG_RELATION = "r".repeat(600);
  const legacy = {
    createdAt: 1,
    memberKind: "user",
    memberRef: LONG_MEMBER,
    relation: LONG_RELATION,
    resourceRef: "org_1",
    status: "active",
  };
  const edge = { memberRef: LONG_MEMBER, resourceRef: "org_1" };

  type SeedApi = {
    legacySeed: {
      insert: FunctionReference<
        "mutation",
        "internal",
        Record<string, never>,
        string
      >;
    };
  };

  // Simulates a row an older version wrote: a test-only module mounted inside the
  // component inserts straight into its `memberships` table, bypassing `add`.
  async function setupWithLegacyRow() {
    const t = convexTest(schema, modules);
    const component = t.registerComponent<SeedApi>(
      "memberships",
      componentSchema,
      {
        ...import.meta.glob("../../src/component/**/*.ts"),
        // eslint-disable-next-line @typescript-eslint/naming-convention -- convex-test module keys are file paths
        "../../src/component/legacySeed.ts": () =>
          Promise.resolve({
            insert: internalMutationGeneric({
              args: {},
              handler: (ctx) => ctx.db.insert("memberships", legacy),
            }),
          }),
      },
    );
    await t.mutation(component.legacySeed.insert, {});
    return t;
  }

  test("every query returns the long edge", async () => {
    const t = await setupWithLegacyRow();
    expect(
      await t.query(api.queries.isMember, { ...edge, relation: LONG_RELATION }),
    ).toBe(true);
    expect(await t.query(api.queries.isMember, edge)).toBe(true);
    const entry = {
      memberKind: "user",
      memberRef: LONG_MEMBER,
      relation: LONG_RELATION,
    };
    expect(
      await pageOf(
        t.query(api.queries.listMembers, {
          paginationOpts: PAGE,
          resourceRef: "org_1",
        }),
      ),
    ).toEqual([entry]);
    expect(
      await pageOf(
        t.query(api.queries.listMembers, {
          paginationOpts: PAGE,
          relation: LONG_RELATION,
          resourceRef: "org_1",
        }),
      ),
    ).toEqual([entry]);
    expect(
      await pageOf(
        t.query(api.queries.members, {
          memberRef: LONG_MEMBER,
          paginationOpts: PAGE,
        }),
      ),
    ).toEqual([{ relation: LONG_RELATION, resourceRef: "org_1" }]);
    expect(await allDocuments(t)).toEqual([legacy]);
    expect(
      await pageOf(
        t.query(api.queries.documents, {
          paginationOpts: PAGE,
          resourceRef: "org_1",
        }),
      ),
    ).toEqual([legacy]);
    expect(
      await pageOf(
        t.query(api.queries.documents, {
          memberRef: LONG_MEMBER,
          paginationOpts: PAGE,
        }),
      ),
    ).toEqual([legacy]);
  });

  test("remove removes the long edge", async () => {
    const t = await setupWithLegacyRow();
    expect(
      await t.mutation(api.mutations.remove, {
        ...edge,
        relation: LONG_RELATION,
      }),
    ).toEqual({
      removed: true,
    });
    expect(await allDocuments(t)).toHaveLength(0);
  });

  test("setRelation moves the long edge to a short relation", async () => {
    const t = await setupWithLegacyRow();
    expect(
      await t.mutation(api.mutations.setRelation, {
        ...edge,
        fromRelation: LONG_RELATION,
        toRelation: "member",
      }),
    ).toEqual({ ok: true });
    expect(await allDocuments(t)).toEqual([{ ...legacy, relation: "member" }]);
  });

  test("re-add of the exact long tuple throws INVALID_ARGUMENT and leaves the row unchanged", async () => {
    const t = await setupWithLegacyRow();
    await expect(
      t.mutation(api.mutations.add, {
        ...edge,
        memberKind: "group",
        relation: LONG_RELATION,
        status: "suspended",
      }),
    ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect(await allDocuments(t)).toEqual([legacy]);
  });
});
