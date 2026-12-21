import { parsePrRef, prKey, type Item, type PrRef } from "@realm/contracts";

/** The request a Pull request tab shows, from the `owner/repo#n` its title was made with. */
export const prRefOfItem = (item: Pick<Item, "title">): PrRef | null => parsePrRef(item.title);

export const prKeyOfItem = (item: Pick<Item, "title">): string | null => {
  const ref = prRefOfItem(item);
  return ref ? prKey(ref) : null;
};

/** A Pull request tab's label: its number, which is how the request is named in a strip. */
export const prTabTitle = (item: Pick<Item, "title">): string => {
  const ref = prRefOfItem(item);
  return ref ? `#${ref.number}` : item.title;
};
