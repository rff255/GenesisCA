/** Text as the searches for nodes compare it: small letters, and one spelling. Several names
 *  were "Behaviour", "Neighbour" or "Colour" once, and whoever types that still finds them.
 *  Ask it for both sides, what is typed and what is searched. */
export function searchable(text: string): string {
  return text.toLowerCase().replace(/(behavi|neighb|col)ou(?=r|$)/g, '$1o').replace(/centre/g, 'center');
}
