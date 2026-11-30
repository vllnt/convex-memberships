import { convexTest } from "convex-test";
import type { FunctionReference, FunctionReturnType, PaginationOptions } from "convex/server";
import { internalMutationGeneric, makeFunctionReference, mutationGeneric } from "convex/server";
import { v } from "convex/values";
import { describe, expect, test } from "vitest";
import { api, components } from "./_generated/api";
import schema from "./schema";
import { Memberships } from "../../src/client";
import type { MembershipsOptions } from "../../src/client";
import { register } from "../../src/test";
import componentSchema from "../../src/component/schema";

const modules = import.meta.glob("./**/*.ts");

const PAGE = { numItems: 50, cursor: null };

function setup() {
  const t = convexTest(schema, modules);
  register(t);
  return t;
}

/** Follow `continueCursor` until `isDone`, returning every row in page order. */
async function allPages<T>(
  fetchPage: (cursor: string | null) => Promise<{ page: T[]; isDone: boolean; continueCursor: string }>,
): Promise<{ rows: T[]; pages: number }> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (let pages = 1; pages <= 20; pages++) {
    const res = await fetchPage(cursor);
    rows.push(...res.page);
    if (res.isDone) return { rows, pages };
    cursor = res.continueCursor;
  }
  throw new Error("pagination did not finish in 20 pages");
}

describe("memberships — add", () => {
  test("add a new edge then read it back (happy path)", async () => {
    const t = setup();
    const id = await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    expect(typeof id).toBe("string");
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_1",
        relation: "member",
      }),
    ).toBe(true);
  });

  test("adding a duplicate tuple is idempotent — same id, no second row", async () => {
    const t = setup();
    const a = await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    const b = await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    expect(b).toBe(a);
    const list = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(list.page).toHaveLength(1);
  });

  test("concurrent identical adds yield exactly one row", async () => {
    const t = setup();
    const args = {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    };
    const ids = await Promise.all([
      t.mutation(api.example.add, args),
      t.mutation(api.example.add, args),
      t.mutation(api.example.add, args),
    ]);
    expect(new Set(ids).size).toBe(1);
    const list = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(list.page).toHaveLength(1);
  });

  test("add classifies the member kind", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "group_1",
      resourceRef: "org_1",
      relation: "member",
      memberKind: "group",
    });
    const list = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(list.page).toEqual([
      { memberRef: "group_1", memberKind: "group", relation: "member" },
    ]);
  });

  test("add accepts an arbitrary opaque memberKind (no closed union)", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "svc_1",
      resourceRef: "org_1",
      relation: "member",
      memberKind: "service-account",
    });
    const docs = await t.query(api.example.documents, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(docs.page[0]?.memberKind).toBe("service-account");
  });

  test("add stamps an opaque status and exposes it via documents", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
      status: "invited",
    });
    const docs = await t.query(api.example.documents, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(docs.page[0]?.status).toBe("invited");
    expect(typeof docs.page[0]?.createdAt).toBe("number");
  });

  test("re-adding without status clears a stored status and keeps the id", async () => {
    const t = setup();
    const edge = { memberRef: "user_1", resourceRef: "org_1", relation: "member" };
    const id = await t.mutation(api.example.add, { ...edge, status: "invited" });
    expect(await t.mutation(api.example.add, edge)).toBe(id);
    const docs = await t.query(api.example.documents, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(docs.page).toHaveLength(1);
    expect(docs.page[0]?.status).toBeUndefined();
  });
});

describe("memberships — remove", () => {
  test("remove an existing edge clears it and reports removed", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    expect(
      await t.mutation(api.example.remove, {
        memberRef: "user_1",
        resourceRef: "org_1",
        relation: "member",
      }),
    ).toEqual({ removed: true });
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_1",
        relation: "member",
      }),
    ).toBe(false);
  });

  test("removing a missing edge is an idempotent no-op (removed: false)", async () => {
    const t = setup();
    expect(
      await t.mutation(api.example.remove, {
        memberRef: "ghost",
        resourceRef: "org_1",
        relation: "member",
      }),
    ).toEqual({ removed: false });
  });

  test("remove misses on another relation of the same pair and keeps the stored edge", async () => {
    const t = setup();
    const edge = { memberRef: "user_1", resourceRef: "org_1", relation: "member" };
    await t.mutation(api.example.add, edge);
    expect(await t.mutation(api.example.remove, { ...edge, relation: "admin" })).toEqual({
      removed: false,
    });
    expect(await t.query(api.example.isMember, edge)).toBe(true);
  });
});

describe("memberships — setRelation", () => {
  test("setRelation moves the edge to the new relation (ok)", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    const r = await t.mutation(api.example.setRelation, {
      memberRef: "user_1",
      resourceRef: "org_1",
      fromRelation: "member",
      toRelation: "admin",
    });
    expect(r).toEqual({ ok: true });
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_1",
        relation: "admin",
      }),
    ).toBe(true);
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_1",
        relation: "member",
      }),
    ).toBe(false);
  });

  test("setRelation leaves exactly one tuple — no stale row", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.setRelation, {
      memberRef: "user_1",
      resourceRef: "org_1",
      fromRelation: "member",
      toRelation: "admin",
    });
    const list = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(list.page).toHaveLength(1);
    expect(list.page[0]?.relation).toBe("admin");
  });

  test("setRelation where from === to is a no-op ok (no false EXISTS)", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    const r = await t.mutation(api.example.setRelation, {
      memberRef: "user_1",
      resourceRef: "org_1",
      fromRelation: "member",
      toRelation: "member",
    });
    expect(r).toEqual({ ok: true });
    const list = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(list.page).toHaveLength(1);
    expect(list.page[0]?.relation).toBe("member");
  });

  test("setRelation on a missing edge is rejected (NOT_FOUND)", async () => {
    const t = setup();
    const r = await t.mutation(api.example.setRelation, {
      memberRef: "user_1",
      resourceRef: "org_1",
      fromRelation: "member",
      toRelation: "admin",
    });
    expect(r).toEqual({ ok: false, reason: "NOT_FOUND" });
  });

  test("setRelation onto an existing relation is rejected (EXISTS)", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "admin",
    });
    const r = await t.mutation(api.example.setRelation, {
      memberRef: "user_1",
      resourceRef: "org_1",
      fromRelation: "member",
      toRelation: "admin",
    });
    expect(r).toEqual({ ok: false, reason: "EXISTS" });
  });

  test("setRelation rejected with EXISTS writes nothing: both edges keep every field", async () => {
    const t = setup();
    const pair = { memberRef: "user_1", resourceRef: "org_1" };
    await t.mutation(api.example.add, { ...pair, relation: "member", memberKind: "group", status: "invited" });
    await t.mutation(api.example.add, { ...pair, relation: "admin", status: "active" });
    const before = (await t.query(api.example.documents, { paginationOpts: PAGE })).page;
    expect(before).toHaveLength(2);
    expect(
      await t.mutation(api.example.setRelation, { ...pair, fromRelation: "member", toRelation: "admin" }),
    ).toEqual({ ok: false, reason: "EXISTS" });
    expect((await t.query(api.example.documents, { paginationOpts: PAGE })).page).toEqual(before);
  });
});

describe("memberships — listMembers", () => {
  test("lists every member of a resource when no relation is given", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_2",
      resourceRef: "org_1",
      relation: "admin",
    });
    const list = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(list.page).toHaveLength(2);
    expect(list.isDone).toBe(true);
    expect(list.page).toContainEqual({
      memberRef: "user_1",
      memberKind: "user",
      relation: "member",
    });
    expect(list.page).toContainEqual({
      memberRef: "user_2",
      memberKind: "user",
      relation: "admin",
    });
  });

  test("filters to a single relation when given", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_2",
      resourceRef: "org_1",
      relation: "admin",
    });
    const admins = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      relation: "admin",
      paginationOpts: PAGE,
    });
    expect(admins.page).toEqual([
      { memberRef: "user_2", memberKind: "user", relation: "admin" },
    ]);
  });

  test("paginates across pages — every member seen exactly once", async () => {
    const t = setup();
    for (let i = 0; i < 5; i++) {
      await t.mutation(api.example.add, {
        memberRef: `user_${i}`,
        resourceRef: "org_1",
        relation: "member",
      });
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    let isDone = false;
    let guard = 0;
    while (!isDone && guard < 10) {
      type Page = FunctionReturnType<typeof api.example.listMembers>;
      const res: Page = await t.query(api.example.listMembers, {
        resourceRef: "org_1",
        paginationOpts: { numItems: 2, cursor },
      });
      for (const row of res.page) seen.push(row.memberRef);
      cursor = res.continueCursor;
      isDone = res.isDone;
      guard++;
    }
    expect(isDone).toBe(true);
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
    const res = await t.query(api.example.listMembers, {
      resourceRef: "void",
      paginationOpts: PAGE,
    });
    expect(res.page).toEqual([]);
    expect(res.isDone).toBe(true);
  });

  test("respects the custom-option client (listOwners)", async () => {
    const t = setup();
    await t.mutation(api.example.addDefault, {
      memberRef: "team_1",
      resourceRef: "org_1",
    });
    const owners = await t.query(api.example.listOwners, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(owners.page).toEqual([
      { memberRef: "team_1", memberKind: "group", relation: "owner" },
    ]);
  });
});

describe("memberships — members", () => {
  test("lists every resource a member relates to", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_2",
      relation: "admin",
    });
    const resources = await t.query(api.example.members, {
      memberRef: "user_1",
      paginationOpts: PAGE,
    });
    expect(resources.page).toHaveLength(2);
    expect(resources.page).toContainEqual({
      resourceRef: "org_1",
      relation: "member",
    });
    expect(resources.page).toContainEqual({
      resourceRef: "org_2",
      relation: "admin",
    });
  });

  test("paginates a member's resources across pages", async () => {
    const t = setup();
    for (let i = 0; i < 5; i++) {
      await t.mutation(api.example.add, {
        memberRef: "user_1",
        resourceRef: `org_${i}`,
        relation: "member",
      });
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    let isDone = false;
    let guard = 0;
    while (!isDone && guard < 10) {
      type Page = FunctionReturnType<typeof api.example.members>;
      const res: Page = await t.query(api.example.members, {
        memberRef: "user_1",
        paginationOpts: { numItems: 2, cursor },
      });
      for (const row of res.page) seen.push(row.resourceRef);
      cursor = res.continueCursor;
      isDone = res.isDone;
      guard++;
    }
    expect(isDone).toBe(true);
    expect(new Set(seen).size).toBe(5);
  });

  test("empty when the member relates to nothing", async () => {
    const t = setup();
    const res = await t.query(api.example.members, {
      memberRef: "loner",
      paginationOpts: PAGE,
    });
    expect(res.page).toEqual([]);
  });
});

describe("memberships — isMember", () => {
  test("with relation: true for the exact edge, false otherwise", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_1",
        relation: "member",
      }),
    ).toBe(true);
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_1",
        relation: "admin",
      }),
    ).toBe(false);
  });

  test("without relation: bounded lookup is exact across multiple resources", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "admin",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_2",
      relation: "member",
    });
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_1",
      }),
    ).toBe(true);
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_2",
      }),
    ).toBe(true);
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_3",
      }),
    ).toBe(false);
  });

  test("without relation: true for ANY stored relation, even 'banned' (the documented footgun)", async () => {
    const t = setup();
    const pair = { memberRef: "user_1", resourceRef: "org_1" };
    await t.mutation(api.example.add, { ...pair, relation: "banned", status: "suspended" });
    expect(await t.query(api.example.isMember, pair)).toBe(true);
    expect(await t.query(api.example.isMember, { ...pair, relation: "member" })).toBe(false);
    expect(await t.query(api.example.isMember, { ...pair, relation: "banned" })).toBe(true);
  });
});

describe("memberships — documents", () => {
  test("scopes by member when only memberRef is given", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_2",
      resourceRef: "org_1",
      relation: "member",
    });
    const docs = await t.query(api.example.documents, {
      memberRef: "user_1",
      paginationOpts: PAGE,
    });
    expect(docs.page).toHaveLength(1);
    expect(docs.page[0]?.memberRef).toBe("user_1");
  });

  test("paginates all edges when unscoped", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_2",
      resourceRef: "org_2",
      relation: "member",
    });
    const docs = await t.query(api.example.documents, { paginationOpts: PAGE });
    expect(docs.page).toHaveLength(2);
    expect(docs.isDone).toBe(true);
  });
});

describe("memberships — client defaults (no options)", () => {
  test("add without relation or kind stores relation 'member' and kind 'user'", async () => {
    const t = setup();
    await t.mutation(api.example.add, { memberRef: "user_1", resourceRef: "org_1" });
    const list = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(list.page).toEqual([
      { memberRef: "user_1", memberKind: "user", relation: "member" },
    ]);
  });
});

describe("memberships — client options (custom relation + kind)", () => {
  test("default relation 'owner' and kind 'group' are applied", async () => {
    const t = setup();
    const id = await t.mutation(api.example.addDefault, {
      memberRef: "team_1",
      resourceRef: "org_1",
    });
    expect(typeof id).toBe("string");
    const owners = await t.query(api.example.listOwners, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(owners.page).toEqual([
      { memberRef: "team_1", memberKind: "group", relation: "owner" },
    ]);
  });
});

describe("memberships — isMember DENY proofs", () => {
  test("(a) wrong subject: user_2 has no tuple → false", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_2",
        resourceRef: "org_1",
        relation: "member",
      }),
    ).toBe(false);
  });

  test("(b) wrong resource: org_2 not tupled → false", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_2",
        relation: "member",
      }),
    ).toBe(false);
  });

  test("(c) standalone post-remove → false", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.remove, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_1",
        relation: "member",
      }),
    ).toBe(false);
  });
});

describe("memberships — add re-add with different memberKind patches the row", () => {
  test("re-add with a different memberKind updates the stored kind (patch contract)", async () => {
    const t = setup();
    const id = await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
      memberKind: "user",
    });
    const id2 = await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
      memberKind: "service-account",
    });
    expect(id2).toBe(id);
    const list = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(list.page).toHaveLength(1);
    expect(list.page[0]?.memberKind).toBe("service-account");
  });
});

describe("memberships — setRelation on non-existent edge", () => {
  test("setRelation(m,r,'x','x') on a non-existent edge → NOT_FOUND (not ok:true)", async () => {
    const t = setup();
    const r = await t.mutation(api.example.setRelation, {
      memberRef: "user_1",
      resourceRef: "org_1",
      fromRelation: "x",
      toRelation: "x",
    });
    expect(r).toEqual({ ok: false, reason: "NOT_FOUND" });
  });

  test("setRelation rejected-EXISTS leaves the original fromRelation edge intact", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "admin",
    });
    const r = await t.mutation(api.example.setRelation, {
      memberRef: "user_1",
      resourceRef: "org_1",
      fromRelation: "member",
      toRelation: "admin",
    });
    expect(r).toEqual({ ok: false, reason: "EXISTS" });
    expect(
      await t.query(api.example.isMember, {
        memberRef: "user_1",
        resourceRef: "org_1",
        relation: "member",
      }),
    ).toBe(true);
  });
});

describe("memberships — isolation: listMembers and members scoped per resource/member", () => {
  test("listMembers(org_2) excludes org_1's members", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_2",
      resourceRef: "org_2",
      relation: "admin",
    });
    const org2Members = await t.query(api.example.listMembers, {
      resourceRef: "org_2",
      paginationOpts: PAGE,
    });
    expect(org2Members.page).toHaveLength(1);
    expect(org2Members.page[0]?.memberRef).toBe("user_2");
    const org1Members = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(org1Members.page).toHaveLength(1);
    expect(org1Members.page[0]?.memberRef).toBe("user_1");
  });

  test("members(user_2) excludes user_1's resources", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_2",
      resourceRef: "org_2",
      relation: "admin",
    });
    const user2Resources = await t.query(api.example.members, {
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
        t.query(api.example.listMembers, {
          resourceRef: "org_1",
          paginationOpts: { cursor: null, numItems },
        }),
      ).rejects.toMatchObject({ data: { code: "INVALID_PAGE_SIZE" } });
    },
  );

  test.each([0, 1.5, Number.POSITIVE_INFINITY])(
    "rejects an invalid maximumRowsRead (%s)",
    async (maximumRowsRead) => {
      const t = setup();
      await expect(
        t.query(api.example.listMembers, {
          resourceRef: "org_1",
          paginationOpts: { cursor: null, numItems: 1, maximumRowsRead },
        }),
      ).rejects.toMatchObject({ data: { code: "INVALID_PAGE_SIZE" } });
    },
  );

  test("members and documents enforce the same maximum", async () => {
    const t = setup();
    await expect(
      t.query(api.example.members, {
        memberRef: "user_1",
        paginationOpts: { cursor: null, numItems: 1001 },
      }),
    ).rejects.toMatchObject({ data: { code: "INVALID_PAGE_SIZE" } });
    await expect(
      t.query(api.example.documents, {
        paginationOpts: { cursor: null, numItems: 1001 },
      }),
    ).rejects.toMatchObject({ data: { code: "INVALID_PAGE_SIZE" } });
  });

  test("all listing queries accept the maximum page size", async () => {
    const t = setup();
    const paginationOpts = {
      cursor: null,
      numItems: 1000,
      maximumRowsRead: 5000,
    };
    expect(
      (await t.query(api.example.listMembers, { resourceRef: "org_1", paginationOpts }))
        .page,
    ).toEqual([]);
    expect(
      (await t.query(api.example.members, { memberRef: "user_1", paginationOpts })).page,
    ).toEqual([]);
    expect((await t.query(api.example.documents, { paginationOpts })).page).toEqual([]);
  });

  type ListingQuery = "listMembers" | "members" | "documents";
  const LISTING_QUERIES: ListingQuery[] = ["listMembers", "members", "documents"];

  function queryPage(
    t: ReturnType<typeof setup>,
    name: ListingQuery,
    paginationOpts: PaginationOptions,
  ): Promise<{ page: unknown[]; isDone: boolean; continueCursor: string }> {
    switch (name) {
      case "listMembers":
        return t.query(api.example.listMembers, { resourceRef: "org_1", paginationOpts });
      case "members":
        return t.query(api.example.members, { memberRef: "user_1", paginationOpts });
      case "documents":
        return t.query(api.example.documents, { paginationOpts });
    }
  }

  test.each(
    (["members", "documents"] as const).flatMap((name) =>
      [0, 1001, 1.5, Number.POSITIVE_INFINITY].map((numItems) => [name, numItems] as const),
    ),
  )("%s rejects an invalid page size (%s)", async (name, numItems) => {
    const t = setup();
    await expect(queryPage(t, name, { cursor: null, numItems })).rejects.toMatchObject({
      data: { code: "INVALID_PAGE_SIZE" },
    });
  });

  test.each(
    (["members", "documents"] as const).flatMap((name) =>
      [0, 1.5, Number.POSITIVE_INFINITY].map((maximumRowsRead) => [name, maximumRowsRead] as const),
    ),
  )("%s rejects an invalid maximumRowsRead (%s)", async (name, maximumRowsRead) => {
    const t = setup();
    await expect(
      queryPage(t, name, { cursor: null, numItems: 1, maximumRowsRead }),
    ).rejects.toMatchObject({ data: { code: "INVALID_PAGE_SIZE" } });
  });

  test("a re-run with endCursor reads its whole range, past maximumRowsRead", async () => {
    const t = setup();
    for (const memberRef of ["user_1", "user_2", "user_3"]) {
      await t.mutation(api.example.add, { memberRef, resourceRef: "org_1", relation: "member" });
    }
    const first = await queryPage(t, "listMembers", { cursor: null, numItems: 3 });
    expect(first.page).toHaveLength(3);
    // A reactive client re-runs a loaded page with its end cursor; Convex then
    // returns the whole range and does not apply maximumRowsRead.
    const rerun = await queryPage(t, "listMembers", {
      cursor: null,
      endCursor: first.continueCursor,
      numItems: 1,
      maximumRowsRead: 1,
    });
    expect(rerun.page).toHaveLength(3);
  });

  test.each(LISTING_QUERIES)("%s accepts the minimum page size (1) and returns one row per page", async (name) => {
    const t = setup();
    await t.mutation(api.example.add, { memberRef: "user_1", resourceRef: "org_1", relation: "admin" });
    await t.mutation(api.example.add, { memberRef: "user_1", resourceRef: "org_1", relation: "member" });
    const first = await queryPage(t, name, { cursor: null, numItems: 1 });
    expect(first.page).toHaveLength(1);
    const { rows, pages } = await allPages((cursor) => queryPage(t, name, { cursor, numItems: 1 }));
    expect(rows).toHaveLength(2);
    expect(pages).toBeGreaterThanOrEqual(2);
  });
});

describe("memberships — page order across pages", () => {
  const PAGE_OF_2 = 2;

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
      await t.mutation(api.example.add, { memberRef, resourceRef: "org_1", relation });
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
      await t.mutation(api.example.add, { memberRef: "user_1", resourceRef, relation });
    }
  }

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
      t.query(api.example.listMembers, {
        resourceRef: "org_1",
        paginationOpts: { numItems: PAGE_OF_2, cursor },
      }),
    );
    expect(rows.map((r) => `${r.memberRef}:${r.relation}`)).toEqual(BY_RELATION_THEN_INSERTION);
  });

  test("listMembers with relation: by insertion time", async () => {
    const t = setup();
    await seedResource(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.example.listMembers, {
        resourceRef: "org_1",
        relation: "member",
        paginationOpts: { numItems: PAGE_OF_2, cursor },
      }),
    );
    expect(rows.map((r) => r.memberRef)).toEqual(["user_3", "user_2", "user_5"]);
  });

  test("members: by resource, then relation", async () => {
    const t = setup();
    await seedMember(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.example.members, {
        memberRef: "user_1",
        paginationOpts: { numItems: PAGE_OF_2, cursor },
      }),
    );
    expect(rows.map((r) => `${r.resourceRef}:${r.relation}`)).toEqual(BY_RESOURCE_THEN_RELATION);
  });

  test("documents with resourceRef: by relation, then insertion time", async () => {
    const t = setup();
    await seedResource(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.example.documents, {
        resourceRef: "org_1",
        paginationOpts: { numItems: PAGE_OF_2, cursor },
      }),
    );
    expect(rows.map((r) => `${r.memberRef}:${r.relation}`)).toEqual(BY_RELATION_THEN_INSERTION);
  });

  test("documents with only memberRef: by resource, then relation", async () => {
    const t = setup();
    await seedMember(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.example.documents, {
        memberRef: "user_1",
        paginationOpts: { numItems: PAGE_OF_2, cursor },
      }),
    );
    expect(rows.map((r) => `${r.resourceRef}:${r.relation}`)).toEqual(BY_RESOURCE_THEN_RELATION);
  });

  test("documents with no filter: by insertion time", async () => {
    const t = setup();
    await seedMember(t);
    await seedResource(t);
    const { rows } = await allPages((cursor) =>
      t.query(api.example.documents, { paginationOpts: { numItems: PAGE_OF_2, cursor } }),
    );
    expect(rows.map((r) => `${r.memberRef}:${r.resourceRef}:${r.relation}`)).toEqual([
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
  const addRef = makeFunctionReference<"mutation", { memberRef: string; resourceRef: string }, string>(
    "optionsHost:add",
  );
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
      "./optionsHost.ts": () =>
        Promise.resolve({
          add: mutationGeneric({
            args: edgeArgs,
            returns: v.string(),
            handler: (ctx, a) => client.add(ctx, a.memberRef, a.resourceRef),
          }),
          remove: mutationGeneric({
            args: edgeArgs,
            returns: v.object({ removed: v.boolean() }),
            handler: (ctx, a) => client.remove(ctx, a.memberRef, a.resourceRef),
          }),
        }),
    });
    register(t);
    return t;
  }

  const edge = { memberRef: "team_1", resourceRef: "org_1" };

  test("add and remove without relation use the custom defaultRelation; add uses the custom defaultMemberKind", async () => {
    const t = setupWithOptions({ defaultRelation: "owner", defaultMemberKind: "group" });
    await t.mutation(addRef, edge);
    const docs = (await t.query(api.example.documents, { paginationOpts: PAGE })).page;
    expect(docs).toMatchObject([{ ...edge, relation: "owner", memberKind: "group" }]);
    // An edge under the built-in default relation is not touched by the custom one.
    await t.mutation(api.example.add, { ...edge, relation: "member" });
    expect(await t.mutation(removeRef, edge)).toEqual({ removed: true });
    expect(await t.query(api.example.isMember, { ...edge, relation: "owner" })).toBe(false);
    expect(await t.query(api.example.isMember, { ...edge, relation: "member" })).toBe(true);
    expect(await t.mutation(removeRef, edge)).toEqual({ removed: false });
  });

  test.each([
    ["an empty defaultRelation", { defaultRelation: "" }],
    ["an empty defaultMemberKind", { defaultMemberKind: "" }],
    ["a defaultRelation over 512 code units", { defaultRelation: "r".repeat(513) }],
    ["a defaultMemberKind over 512 code units", { defaultMemberKind: "k".repeat(513) }],
  ] as const)("add with %s throws INVALID_ARGUMENT and stores nothing", async (_label, options) => {
    const t = setupWithOptions(options);
    await expect(t.mutation(addRef, edge)).rejects.toMatchObject({
      data: { code: "INVALID_ARGUMENT" },
    });
    expect((await t.query(api.example.documents, { paginationOpts: PAGE })).page).toEqual([]);
  });

  test("remove with an empty defaultRelation throws INVALID_ARGUMENT and keeps the edge", async () => {
    const t = setupWithOptions({ defaultRelation: "" });
    await t.mutation(api.example.add, { ...edge, relation: "member" });
    await expect(t.mutation(removeRef, edge)).rejects.toMatchObject({
      data: { code: "INVALID_ARGUMENT" },
    });
    expect(await t.query(api.example.isMember, edge)).toBe(true);
  });
});

describe("memberships — documents branching", () => {
  test("with both resourceRef and memberRef: resource wins (resource-scoped result)", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_2",
      resourceRef: "org_2",
      relation: "admin",
    });
    const docs = await t.query(api.example.documents, {
      resourceRef: "org_1",
      memberRef: "user_2",
      paginationOpts: PAGE,
    });
    expect(docs.page).toHaveLength(1);
    expect(docs.page[0]?.resourceRef).toBe("org_1");
    expect(docs.page[0]?.memberRef).toBe("user_1");
  });

  test("resourceRef-only branch: returns docs scoped to that resource", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    await t.mutation(api.example.add, {
      memberRef: "user_2",
      resourceRef: "org_2",
      relation: "member",
    });
    const docs = await t.query(api.example.documents, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(docs.page).toHaveLength(1);
    expect(docs.page[0]?.resourceRef).toBe("org_1");
  });

  test("listMembers page shape: has page, isDone, continueCursor fields", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    const result = await t.query(api.example.listMembers, {
      resourceRef: "org_1",
      paginationOpts: PAGE,
    });
    expect(Array.isArray(result.page)).toBe(true);
    expect(typeof result.isDone).toBe("boolean");
    expect(typeof result.continueCursor).toBe("string");
    expect(result.page[0]).toMatchObject({
      memberRef: expect.any(String) as string,
      memberKind: expect.any(String) as string,
      relation: expect.any(String) as string,
    });
  });

  test("members page shape: has page, isDone, continueCursor fields", async () => {
    const t = setup();
    await t.mutation(api.example.add, {
      memberRef: "user_1",
      resourceRef: "org_1",
      relation: "member",
    });
    const result = await t.query(api.example.members, {
      memberRef: "user_1",
      paginationOpts: PAGE,
    });
    expect(Array.isArray(result.page)).toBe(true);
    expect(typeof result.isDone).toBe("boolean");
    expect(typeof result.continueCursor).toBe("string");
    expect(result.page[0]).toMatchObject({
      resourceRef: expect.any(String) as string,
      relation: expect.any(String) as string,
    });
  });
});

describe("memberships — index layout", () => {
  test("no index is a prefix of another (each write updates only the indexes it needs)", () => {
    const exported = JSON.parse(
      (componentSchema as unknown as { export(): string }).export(),
    ) as { tables: Array<{ indexes: Array<{ indexDescriptor: string; fields: string[] }> }> };
    const indexes = exported.tables.flatMap((table) => table.indexes);
    expect(indexes.map((index) => index.indexDescriptor).sort()).toEqual([
      "by_resource_relation",
      "by_tuple",
    ]);
    for (const a of indexes) {
      for (const b of indexes) {
        const isPrefix =
          a !== b && a.fields.every((field, i) => b.fields[i] === field);
        expect(isPrefix).toBe(false);
      }
    }
  });
});

describe("memberships — argument validation", () => {
  const base = { memberRef: "user_1", resourceRef: "org_1", relation: "member" };

  test.each(["memberRef", "resourceRef", "relation", "memberKind", "status"] as const)(
    "add rejects an empty %s and stores nothing",
    async (field) => {
      const t = setup();
      await expect(
        t.mutation(api.example.add, { ...base, memberKind: "user", [field]: "" }),
      ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
      const all = await t.query(api.example.documents, { paginationOpts: PAGE });
      expect(all.page).toHaveLength(0);
    },
  );

  test.each(["memberRef", "resourceRef", "relation"] as const)(
    "remove rejects an empty %s and keeps the edge",
    async (field) => {
      const t = setup();
      await t.mutation(api.example.add, base);
      await expect(
        t.mutation(api.example.remove, { ...base, [field]: "" }),
      ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
      expect(await t.query(api.example.isMember, base)).toBe(true);
    },
  );

  test.each(["memberRef", "resourceRef", "fromRelation", "toRelation"] as const)(
    "setRelation rejects an empty %s and leaves the edge untouched",
    async (field) => {
      const t = setup();
      await t.mutation(api.example.add, base);
      await expect(
        t.mutation(api.example.setRelation, {
          memberRef: "user_1",
          resourceRef: "org_1",
          fromRelation: "member",
          toRelation: "admin",
          [field]: "",
        }),
      ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
      expect(await t.query(api.example.isMember, base)).toBe(true);
    },
  );

  test("reactive queries stay permissive on placeholder (empty) values", async () => {
    const t = setup();
    expect(
      await t.query(api.example.isMember, { memberRef: "", resourceRef: "" }),
    ).toBe(false);
    expect(
      await t.query(api.example.isMember, {
        memberRef: "",
        resourceRef: "",
        relation: "",
      }),
    ).toBe(false);
    const empty = { page: [], isDone: true, continueCursor: expect.any(String) };
    expect(
      await t.query(api.example.listMembers, { resourceRef: "", paginationOpts: PAGE }),
    ).toMatchObject(empty);
    expect(
      await t.query(api.example.members, { memberRef: "", paginationOpts: PAGE }),
    ).toMatchObject(empty);
    expect(
      await t.query(api.example.documents, { memberRef: "", paginationOpts: PAGE }),
    ).toMatchObject(empty);
  });

  test("setRelation never overwrites an existing target edge (no silent role merge)", async () => {
    const t = setup();
    await t.mutation(api.example.add, { ...base, relation: "member" });
    await t.mutation(api.example.add, { ...base, relation: "owner" });
    expect(
      await t.mutation(api.example.setRelation, {
        memberRef: "user_1",
        resourceRef: "org_1",
        fromRelation: "member",
        toRelation: "owner",
      }),
    ).toEqual({ ok: false, reason: "EXISTS" });
    expect(await t.query(api.example.isMember, { ...base, relation: "member" })).toBe(true);
  });
});

const ADD_FIELDS = ["memberRef", "resourceRef", "relation", "memberKind", "status"] as const;
const LIMIT = 512;
// "😀" is outside the Basic Multilingual Plane: `"😀".length === 2`.
const EMOJI = "\u{1F600}";

describe("memberships — length limit (512 UTF-16 code units)", () => {
  const base = { memberRef: "user_1", resourceRef: "org_1", relation: "member" };
  const move = { memberRef: base.memberRef, resourceRef: base.resourceRef, fromRelation: "member" };

  async function allDocs(t: ReturnType<typeof setup>) {
    return (await t.query(api.example.documents, { paginationOpts: PAGE })).page;
  }

  test.each(ADD_FIELDS)("add accepts a %s of exactly 512 code units", async (field) => {
    const t = setup();
    const value = "x".repeat(LIMIT);
    await t.mutation(api.example.add, { ...base, memberKind: "user", [field]: value });
    const docs = await allDocs(t);
    expect(docs).toHaveLength(1);
    expect(docs[0]?.[field]).toBe(value);
  });

  test.each(ADD_FIELDS)("add rejects a %s of 513 code units and stores nothing", async (field) => {
    const t = setup();
    await expect(
      t.mutation(api.example.add, { ...base, memberKind: "user", [field]: "x".repeat(LIMIT + 1) }),
    ).rejects.toMatchObject({
      data: { code: "INVALID_ARGUMENT", message: `${field} must be at most 512 UTF-16 code units` },
    });
    expect(await allDocs(t)).toHaveLength(0);
  });

  test.each(ADD_FIELDS)(
    "add counts UTF-16 code units for %s: 256 emoji pass, 256 emoji plus one ASCII character fail",
    async (field) => {
      const t = setup();
      const atLimit = EMOJI.repeat(LIMIT / 2);
      expect(atLimit.length).toBe(LIMIT);
      await expect(
        t.mutation(api.example.add, { ...base, memberKind: "user", [field]: `${atLimit}x` }),
      ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
      expect(await allDocs(t)).toHaveLength(0);
      await t.mutation(api.example.add, { ...base, memberKind: "user", [field]: atLimit });
      expect((await allDocs(t))[0]?.[field]).toBe(atLimit);
    },
  );

  test("setRelation accepts a toRelation of exactly 512 code units", async () => {
    const t = setup();
    await t.mutation(api.example.add, base);
    const toRelation = "x".repeat(LIMIT);
    expect(await t.mutation(api.example.setRelation, { ...move, toRelation })).toEqual({ ok: true });
    expect(await t.query(api.example.isMember, { ...base, relation: toRelation })).toBe(true);
  });

  test("setRelation rejects a toRelation of 513 code units and leaves the edge unchanged", async () => {
    const t = setup();
    await t.mutation(api.example.add, base);
    const before = await allDocs(t);
    await expect(
      t.mutation(api.example.setRelation, { ...move, toRelation: "x".repeat(LIMIT + 1) }),
    ).rejects.toMatchObject({
      data: { code: "INVALID_ARGUMENT", message: "toRelation must be at most 512 UTF-16 code units" },
    });
    expect(await allDocs(t)).toEqual(before);
  });

  test("setRelation counts UTF-16 code units: 256 emoji pass, 256 emoji plus one ASCII character fail", async () => {
    const t = setup();
    await t.mutation(api.example.add, base);
    const before = await allDocs(t);
    const atLimit = EMOJI.repeat(LIMIT / 2);
    await expect(
      t.mutation(api.example.setRelation, { ...move, toRelation: `${atLimit}x` }),
    ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect(await allDocs(t)).toEqual(before);
    expect(await t.mutation(api.example.setRelation, { ...move, toRelation: atLimit })).toEqual({
      ok: true,
    });
    expect(await t.query(api.example.isMember, { ...base, relation: atLimit })).toBe(true);
  });
});

describe("memberships — edges stored before 0.2.0 with a value over the limit", () => {
  const LONG_MEMBER = "m".repeat(600);
  const LONG_RELATION = "r".repeat(600);
  const legacy = {
    memberRef: LONG_MEMBER,
    memberKind: "user",
    resourceRef: "org_1",
    relation: LONG_RELATION,
    status: "active",
    createdAt: 1,
  };
  const edge = { memberRef: LONG_MEMBER, resourceRef: "org_1" };

  type SeedApi = {
    legacySeed: { insert: FunctionReference<"mutation", "internal", Record<string, never>, string> };
  };

  // Simulates a row an older version wrote: a test-only module mounted inside the
  // component inserts straight into its `memberships` table, bypassing `add`.
  async function setupWithLegacyRow() {
    const t = convexTest(schema, modules);
    const component = t.registerComponent<SeedApi>("memberships", componentSchema, {
      ...import.meta.glob("../../src/component/**/*.ts"),
      "../../src/component/legacySeed.ts": () =>
        Promise.resolve({
          insert: internalMutationGeneric({
            args: {},
            handler: (ctx) => ctx.db.insert("memberships", legacy),
          }),
        }),
    });
    await t.mutation(component.legacySeed.insert, {});
    return t;
  }

  async function allDocs(t: ReturnType<typeof setup>) {
    return (await t.query(api.example.documents, { paginationOpts: PAGE })).page;
  }

  test("every query returns the long edge", async () => {
    const t = await setupWithLegacyRow();
    expect(await t.query(api.example.isMember, { ...edge, relation: LONG_RELATION })).toBe(true);
    expect(await t.query(api.example.isMember, edge)).toBe(true);
    const entry = { memberRef: LONG_MEMBER, memberKind: "user", relation: LONG_RELATION };
    expect(
      (await t.query(api.example.listMembers, { resourceRef: "org_1", paginationOpts: PAGE })).page,
    ).toEqual([entry]);
    expect(
      (
        await t.query(api.example.listMembers, {
          resourceRef: "org_1",
          relation: LONG_RELATION,
          paginationOpts: PAGE,
        })
      ).page,
    ).toEqual([entry]);
    expect(
      (await t.query(api.example.members, { memberRef: LONG_MEMBER, paginationOpts: PAGE })).page,
    ).toEqual([{ resourceRef: "org_1", relation: LONG_RELATION }]);
    expect(await allDocs(t)).toEqual([legacy]);
    expect(
      (await t.query(api.example.documents, { resourceRef: "org_1", paginationOpts: PAGE })).page,
    ).toEqual([legacy]);
    expect(
      (await t.query(api.example.documents, { memberRef: LONG_MEMBER, paginationOpts: PAGE })).page,
    ).toEqual([legacy]);
  });

  test("remove removes the long edge", async () => {
    const t = await setupWithLegacyRow();
    expect(await t.mutation(api.example.remove, { ...edge, relation: LONG_RELATION })).toEqual({
      removed: true,
    });
    expect(await allDocs(t)).toHaveLength(0);
  });

  test("setRelation moves the long edge to a short relation", async () => {
    const t = await setupWithLegacyRow();
    expect(
      await t.mutation(api.example.setRelation, {
        ...edge,
        fromRelation: LONG_RELATION,
        toRelation: "member",
      }),
    ).toEqual({ ok: true });
    expect(await allDocs(t)).toEqual([{ ...legacy, relation: "member" }]);
  });

  test("re-add of the exact long tuple throws INVALID_ARGUMENT and leaves the row unchanged", async () => {
    const t = await setupWithLegacyRow();
    await expect(
      t.mutation(api.example.add, {
        ...edge,
        relation: LONG_RELATION,
        memberKind: "group",
        status: "suspended",
      }),
    ).rejects.toMatchObject({ data: { code: "INVALID_ARGUMENT" } });
    expect(await allDocs(t)).toEqual([legacy]);
  });
});
