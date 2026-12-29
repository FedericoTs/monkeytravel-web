/**
 * The privacy policy and the terms as data, one file per language: components/legal/LegalPage.tsx renders them all, and
 * lib/legal/legal.vitest.ts holds the languages to the same sections, links and figures. English is the text that
 * applies: change it first, then the others, and the date in all of them.
 *
 * In a paragraph or a list item, **bold** and [text](address) are the only marks.
 */
export type LegalBlock = string | { heading: string } | { list: string[]; plain?: true };

export interface LegalText {
  /** The page's title and its heading. */
  title: string;
  description: string;
  sections: { title: string; blocks: LegalBlock[] }[];
}
