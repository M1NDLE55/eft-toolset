import { USER_LIMITS } from "@/app/lib/durable/limits";

/** The most builds a browser saves: what an account holds, so a browser's builds always fit in one. */
export const MAX_BUILDS = USER_LIMITS.builds;
/**
 * The most builds read back from browser storage: the cap before it matched the account's. A browser
 * that saved more then keeps every one; it just can't add another until it's under MAX_BUILDS.
 */
export const MAX_STORED_BUILDS = 500;
export const MAX_BUILD_NAME_LENGTH = 120;
export const MAX_BUILD_ID_LENGTH = 160;
export const MAX_BUILD_TREE_DEPTH = 64;
export const MAX_BUILD_TREE_NODES = 1_000;
export const MAX_SLOTS_PER_NODE = 64;
