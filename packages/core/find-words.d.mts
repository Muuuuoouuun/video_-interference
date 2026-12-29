/** `texts` gives what an item is found by, its name first. */
export function createFinder<Item>(items: readonly Item[], texts: (item: Item) => (string | null | undefined)[]): (query: string | null | undefined) => Item[];
