/** Content-addressed catalogs before v22 were a single array. Both forms
 * remain readable without rewriting a historical release. */
export function expandCatalog<T>(root: T[] | {pages:string[]}, load:(key:string)=>T[]):T[] {
  return Array.isArray(root) ? root : root.pages.flatMap(load);
}
