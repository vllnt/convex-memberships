// @vitest-environment node
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("convex/react", () => ({
  useQuery: vi.fn(),
}));

import { useQuery } from "convex/react";
import {
  useIsMember,
  useListMembers,
  useMembers,
  type IsMemberRef,
  type ListMembersRef,
  type MembersRef,
} from "./index";

const mockUseQuery = vi.mocked(useQuery);

/**
 * Render `hook` once inside a component and capture what it returned. These
 * hooks only call the mocked `useQuery`, so one server render runs them fully
 * and needs no DOM. If a hook ever adds an effect, go back to a DOM render:
 * a server render never runs effects.
 */
function renderHook<T>(hook: () => T): { result: { current: T } } {
  const result: { current?: T } = {};
  function Probe(): null {
    result.current = hook();
    return null;
  }
  renderToString(createElement(Probe));
  return { result: result as { current: T } };
}

const isMemberRef = "isMember" as unknown as IsMemberRef;
const membersRef = "members" as unknown as MembersRef;
const listMembersRef = "listMembers" as unknown as ListMembersRef;

describe("useIsMember", () => {
  it("forwards the ref and args verbatim and returns the loaded value", () => {
    mockUseQuery.mockReturnValue(true);
    const args = { memberRef: "user:1", resourceRef: "org:1", relation: "admin" };
    const { result } = renderHook(() => useIsMember(isMemberRef, args));
    expect(mockUseQuery).toHaveBeenCalledWith(isMemberRef, args);
    expect(result.current).toBe(true);
  });

  it("returns undefined while the query is loading", () => {
    mockUseQuery.mockReturnValue(undefined);
    const args = { memberRef: "user:2", resourceRef: "org:2" };
    const { result } = renderHook(() => useIsMember(isMemberRef, args));
    expect(mockUseQuery).toHaveBeenCalledWith(isMemberRef, args);
    expect(result.current).toBeUndefined();
  });
});

describe("useMembers", () => {
  it("requests the first page for the member and returns the loaded page", () => {
    const page = { page: [], isDone: true, continueCursor: "" };
    mockUseQuery.mockReturnValue(page);
    const { result } = renderHook(() => useMembers(membersRef, { memberRef: "user:1" }));
    expect(mockUseQuery).toHaveBeenCalledWith(membersRef, {
      memberRef: "user:1",
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(result.current).toBe(page);
  });

  it("returns undefined while the query is loading", () => {
    mockUseQuery.mockReturnValue(undefined);
    const { result } = renderHook(() => useMembers(membersRef, { memberRef: "user:2" }));
    expect(mockUseQuery).toHaveBeenCalledWith(membersRef, {
      memberRef: "user:2",
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(result.current).toBeUndefined();
  });
});

describe("useListMembers", () => {
  it("forwards the relation filter when provided and returns the loaded page", () => {
    const page = { page: [], isDone: true, continueCursor: "" };
    mockUseQuery.mockReturnValue(page);
    const { result } = renderHook(() =>
      useListMembers(listMembersRef, { resourceRef: "org:1", relation: "admin" }),
    );
    expect(mockUseQuery).toHaveBeenCalledWith(listMembersRef, {
      resourceRef: "org:1",
      relation: "admin",
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(result.current).toBe(page);
  });

  it("omits the relation (undefined) when not provided and returns undefined while loading", () => {
    mockUseQuery.mockReturnValue(undefined);
    const { result } = renderHook(() =>
      useListMembers(listMembersRef, { resourceRef: "org:2" }),
    );
    expect(mockUseQuery).toHaveBeenCalledWith(listMembersRef, {
      resourceRef: "org:2",
      relation: undefined,
      paginationOpts: { numItems: 100, cursor: null },
    });
    expect(result.current).toBeUndefined();
  });
});

describe("useIsMember — deny render path", () => {
  it("loaded FALSE: renders the deny path (false returned, not undefined)", () => {
    mockUseQuery.mockReturnValue(false);
    const args = { memberRef: "user:1", resourceRef: "org:1", relation: "admin" };
    const { result } = renderHook(() => useIsMember(isMemberRef, args));
    expect(mockUseQuery).toHaveBeenCalledWith(isMemberRef, args);
    expect(result.current).toBe(false);
  });
});

describe("useMembers — page shape fields", () => {
  it("returns a page with page, isDone, and continueCursor fields", () => {
    const page = {
      page: [{ resourceRef: "org:1", relation: "member" }],
      isDone: true,
      continueCursor: "cursor_abc",
    };
    mockUseQuery.mockReturnValue(page);
    const { result } = renderHook(() => useMembers(membersRef, { memberRef: "user:1" }));
    expect(result.current).not.toBeUndefined();
    expect(Array.isArray(result.current?.page)).toBe(true);
    expect(typeof result.current?.isDone).toBe("boolean");
    expect(typeof result.current?.continueCursor).toBe("string");
    expect(result.current?.continueCursor).toBe("cursor_abc");
  });
});

describe("useListMembers — page shape fields", () => {
  it("returns a page with page, isDone, and continueCursor fields", () => {
    const page = {
      page: [{ memberRef: "user:1", memberKind: "user", relation: "admin" }],
      isDone: false,
      continueCursor: "cursor_xyz",
    };
    mockUseQuery.mockReturnValue(page);
    const { result } = renderHook(() =>
      useListMembers(listMembersRef, { resourceRef: "org:1", relation: "admin" }),
    );
    expect(result.current).not.toBeUndefined();
    expect(Array.isArray(result.current?.page)).toBe(true);
    expect(typeof result.current?.isDone).toBe("boolean");
    expect(result.current?.isDone).toBe(false);
    expect(typeof result.current?.continueCursor).toBe("string");
    expect(result.current?.continueCursor).toBe("cursor_xyz");
  });
});
