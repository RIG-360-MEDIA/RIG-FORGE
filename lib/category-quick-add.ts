// What the "+ Category" box in a project's Task List offers in Quick add.
//
// Categories belong to the whole company (TaskCategory is per organisation),
// but a project only shows the ones it has items in. So a category made on one
// project ("Follow Ups", say) was missing from every other project's Quick add,
// which only listed the fixed suggestions (Trijya issue, 10 Dec 2026).
// Now Quick add lists the company's own categories first, then the suggestions
// the company does not have yet.

export interface QuickAddCategory {
  id: string
  name: string
}

function key(name: string): string {
  return name.trim().toLowerCase()
}

/**
 * @param categories  the company's active categories, in display order
 * @param shownIds    ids of the categories this project is already showing
 * @param suggestions the built-in starter names
 */
export function quickAddChoices<C extends QuickAddCategory>(
  categories: readonly C[],
  shownIds: Iterable<string>,
  suggestions: readonly string[],
): { existing: C[]; suggested: string[] } {
  const shown = new Set(shownIds)
  const taken = new Set(categories.map((c) => key(c.name)))
  return {
    existing: categories.filter((c) => !shown.has(c.id)),
    suggested: suggestions.filter((s) => !taken.has(key(s))),
  }
}
