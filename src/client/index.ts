import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
  PaginationOptions,
} from "convex/server";

import { DEFAULT_MEMBER_KIND, DEFAULT_RELATION } from "../shared.js";

import type {
  MemberEntry,
  MemberKind,
  // eslint-disable-next-line unicorn/prevent-abbreviations -- the published `MembershipDoc` type; renaming waits for the next major
  MembershipDoc,
  MembershipsOptions,
  Page,
  RemoveResult,
  ResourceEntry,
  SetRelationResult,
} from "./types.js";

/**
 * The memberships component's function references, as exposed on the host via
 * `components.memberships`.
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- published interface; a type alias would drop declaration merging for consumers
export interface MembershipsComponent {
  mutations: {
    add: FunctionReference<
      "mutation",
      "internal",
      {
        memberKind: MemberKind;
        memberRef: string;
        relation: string;
        resourceRef: string;
        status?: string;
      },
      string
    >;
    remove: FunctionReference<
      "mutation",
      "internal",
      { memberRef: string; relation: string; resourceRef: string },
      RemoveResult
    >;
    setRelation: FunctionReference<
      "mutation",
      "internal",
      {
        fromRelation: string;
        memberRef: string;
        resourceRef: string;
        toRelation: string;
      },
      SetRelationResult
    >;
  };
  queries: {
    documents: FunctionReference<
      "query",
      "internal",
      {
        memberRef?: string;
        paginationOpts: PaginationOptions;
        resourceRef?: string;
      },
      Page<MembershipDoc>
    >;
    isMember: FunctionReference<
      "query",
      "internal",
      { memberRef: string; relation?: string; resourceRef: string },
      boolean
    >;
    listMembers: FunctionReference<
      "query",
      "internal",
      {
        paginationOpts: PaginationOptions;
        relation?: string;
        resourceRef: string;
      },
      Page<MemberEntry>
    >;
    members: FunctionReference<
      "query",
      "internal",
      { memberRef: string; paginationOpts: PaginationOptions },
      Page<ResourceEntry>
    >;
  };
}

type RunQueryCtx = {
  runQuery<TQuery extends FunctionReference<"query", "internal">>(
    reference: TQuery,
    args: FunctionArgs<TQuery>,
  ): Promise<FunctionReturnType<TQuery>>;
};

type RunMutationCtx = {
  runMutation<TMutation extends FunctionReference<"mutation", "internal">>(
    reference: TMutation,
    args: FunctionArgs<TMutation>,
  ): Promise<FunctionReturnType<TMutation>>;
};

/**
 * Consumer-facing client for the flat ReBAC relationship graph. The host owns
 * identity, the rich entity, and auth; it passes opaque `memberRef` /
 * `resourceRef` strings and an optional `relation` into the client.
 *
 * @see https://oss.vllnt.com/packages/convex-memberships
 */
export class Memberships {
  private readonly defaultRelation: string;
  private readonly defaultMemberKind: MemberKind;

  constructor(
    private readonly component: MembershipsComponent,
    options: MembershipsOptions = {},
  ) {
    this.defaultRelation = options.defaultRelation ?? DEFAULT_RELATION;
    this.defaultMemberKind = options.defaultMemberKind ?? DEFAULT_MEMBER_KIND;
  }

  private relationOf(relation: string | undefined): string {
    return relation ?? this.defaultRelation;
  }

  private kindOf(kind: MemberKind | undefined): MemberKind {
    return kind ?? this.defaultMemberKind;
  }

  /**
   * Add the edge `(memberRef, resourceRef, relation)`, classified by
   * `memberKind` and optionally stamped with an opaque `status`. Idempotent on
   * the tuple: if it already exists, returns the existing id and sets
   * `memberKind` and `status` to the incoming values (omitting `status` clears
   * a stored one).
   */
  // eslint-disable-next-line max-params -- published positional signature; an options object waits for the next major
  add(
    ctx: RunMutationCtx,
    memberRef: string,
    resourceRef: string,
    relation?: string,
    memberKind?: MemberKind,
    status?: string,
  ): Promise<string> {
    return ctx.runMutation(this.component.mutations.add, {
      memberKind: this.kindOf(memberKind),
      memberRef,
      relation: this.relationOf(relation),
      resourceRef,
      ...(status === undefined ? {} : { status }),
    });
  }

  /**
   * Remove the edge `(memberRef, resourceRef, relation)`. Idempotent — returns
   * `{ removed: false }` when the edge was absent, `{ removed: true }` otherwise.
   */
  // eslint-disable-next-line max-params -- published positional signature; an options object waits for the next major
  remove(
    ctx: RunMutationCtx,
    memberRef: string,
    resourceRef: string,
    relation?: string,
  ): Promise<RemoveResult> {
    return ctx.runMutation(this.component.mutations.remove, {
      memberRef,
      relation: this.relationOf(relation),
      resourceRef,
    });
  }

  /** Change a member's relation on a resource from `fromRelation` to `toRelation`. */
  // eslint-disable-next-line max-params -- published positional signature; an options object waits for the next major
  setRelation(
    ctx: RunMutationCtx,
    memberRef: string,
    resourceRef: string,
    fromRelation: string,
    toRelation: string,
  ): Promise<SetRelationResult> {
    return ctx.runMutation(this.component.mutations.setRelation, {
      fromRelation,
      memberRef,
      resourceRef,
      toRelation,
    });
  }

  /**
   * One page of members of `resourceRef`, optionally filtered to a single
   * `relation`. Pass `paginationOpts` (`{ numItems, cursor }`); feed the
   * returned `continueCursor` back to load the next page.
   */
  // eslint-disable-next-line max-params -- published positional signature; an options object waits for the next major
  listMembers(
    ctx: RunQueryCtx,
    resourceRef: string,
    paginationOpts: PaginationOptions,
    relation?: string,
  ): Promise<Page<MemberEntry>> {
    return ctx.runQuery(this.component.queries.listMembers, {
      paginationOpts,
      ...(relation === undefined ? {} : { relation }),
      resourceRef,
    });
  }

  /** One page of resources that `memberRef` relates to, with each relation. */
  members(
    ctx: RunQueryCtx,
    memberRef: string,
    paginationOpts: PaginationOptions,
  ): Promise<Page<ResourceEntry>> {
    return ctx.runQuery(this.component.queries.members, {
      memberRef,
      paginationOpts,
    });
  }

  /**
   * Whether `memberRef` relates to `resourceRef`. With `relation`, checks that
   * exact edge; without, checks any relation between the two.
   *
   * @remarks
   * **Security warning — unscoped path.** When `relation` is omitted this
   * method returns `true` for **any** relation stored between the pair
   * (e.g. `"invited"`, `"suspended"`, `"banned"`). Do **not** use the
   * unscoped path as an authorization gate without first listing every
   * relation your policy accepts for the guarded action. Use the
   * scoped path (`relation` provided) for authz checks, or list the
   * accepted relations explicitly before calling.
   */
  // eslint-disable-next-line max-params -- published positional signature; an options object waits for the next major
  isMember(
    ctx: RunQueryCtx,
    memberRef: string,
    resourceRef: string,
    relation?: string,
  ): Promise<boolean> {
    return ctx.runQuery(this.component.queries.isMember, {
      memberRef,
      ...(relation === undefined ? {} : { relation }),
      resourceRef,
    });
  }

  /**
   * One page of full membership docs (`memberRef`, `memberKind`, `resourceRef`,
   * `relation`, `status?`, `createdAt`). Optionally scoped by `resourceRef` or
   * `memberRef` (resource wins if both are given); unscoped paginates all edges.
   */
  documents(
    ctx: RunQueryCtx,
    paginationOpts: PaginationOptions,
    filter: { memberRef?: string; resourceRef?: string } = {},
  ): Promise<Page<MembershipDoc>> {
    return ctx.runQuery(this.component.queries.documents, {
      ...(filter.memberRef === undefined
        ? {}
        : { memberRef: filter.memberRef }),
      paginationOpts,
      ...(filter.resourceRef === undefined
        ? {}
        : { resourceRef: filter.resourceRef }),
    });
  }
}

export type {
  MemberEntry,
  MemberKind,
  MembershipDoc,
  MembershipsOptions,
  Page,
  PaginationOptions,
  RemoveResult,
  ResourceEntry,
  SetRelationReason,
  SetRelationResult,
} from "./types.js";
