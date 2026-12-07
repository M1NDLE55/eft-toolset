import { writeStore, type StoreDefinition } from "@/app/lib/storage/versioned-store";
import { useStore } from "@/app/lib/storage/use-store";

/** How many items a group's table shows per page; 0 shows them all on one page. Kept in this browser. */
export const GROUP_PAGE_SIZES = [5, 10, 25, 50, 100, 0] as const;

export type GroupPageSize = (typeof GROUP_PAGE_SIZES)[number];

export const DEFAULT_GROUP_PAGE_SIZE: GroupPageSize = 5;

export function isGroupPageSize(value: unknown): value is GroupPageSize {
  return GROUP_PAGE_SIZES.some((size) => size === value);
}

export const GROUP_PAGE_SIZE_STORE: StoreDefinition<GroupPageSize> = {
  key: "eft-toolset:item-groups:page-size",
  version: 1,
  defaultValue: () => DEFAULT_GROUP_PAGE_SIZE,
  validate: isGroupPageSize,
};

export function useGroupPageSize() {
  return useStore(GROUP_PAGE_SIZE_STORE);
}

export function setGroupPageSize(size: GroupPageSize) {
  writeStore(GROUP_PAGE_SIZE_STORE, size);
}

/** The page to show and its slice of `count` rows, keeping `page` within range as rows come and go. */
export function pageWindow(count: number, size: GroupPageSize, page: number) {
  const pages = size === 0 ? 1 : Math.max(1, Math.ceil(count / size));
  const current = Math.min(Math.max(1, page), pages);
  const start = size === 0 ? 0 : (current - 1) * size;
  const end = size === 0 ? count : Math.min(count, start + size);
  return { pages, current, start, end };
}
