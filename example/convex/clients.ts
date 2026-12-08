import { Memberships } from "../../src/client";

import { components } from "./_generated/api";

/**
 * Host-app clients. The host owns auth + identity: resolve them here, then pass
 * opaque `memberRef` / `resourceRef` strings into the memberships client.
 */
export const memberships = new Memberships(components.memberships);

/** A second client with non-default options — exercises the option branches. */
export const groupMemberships = new Memberships(components.memberships, {
  defaultMemberKind: "group",
  defaultRelation: "owner",
});
