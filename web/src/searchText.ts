// How the gear search compares text, the same way as the server
// (searchWords in backend/handlers/handlers.go): case, whitespace and the
// separators - _ . : / make no difference.

/** The most words of one search that are looked for, as on the server. */
const MAX_WORDS = 8

/** Lower case without whitespace and separators: "AB-12 c" becomes "ab12c". */
export const searchText = (text: string): string => text.toLowerCase().replace(/[\s_.:/-]+/g, '')

/** The words of a search text, each as `searchText`; words of separators only are left out. */
export const searchWords = (text: string): string[] =>
  text.split(/\s+/).map(searchText).filter(Boolean).slice(0, MAX_WORDS)

/** Whether every word of the search occurs in one of the texts, in any order. */
export function matchesSearch(words: string[], ...texts: string[]): boolean {
  const haystacks = texts.map(searchText)
  return words.every((word) => haystacks.some((text) => text.includes(word)))
}
