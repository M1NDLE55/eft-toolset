import { USER_LIMITS } from "@/app/lib/durable/limits";

/** The most item groups a browser saves: what an account holds, so a browser's groups always fit in one. */
export const MAX_GROUPS = USER_LIMITS.itemGroups;
/** The most groups read back from browser storage: the cap before it matched the account's (see MAX_STORED_BUILDS). */
export const MAX_STORED_GROUPS = 200;
export const MAX_GROUP_NAME_LENGTH = 120;
export const MAX_GROUP_ITEMS = 500;
export const MAX_GROUP_ITEM_NAME_LENGTH = 240;
