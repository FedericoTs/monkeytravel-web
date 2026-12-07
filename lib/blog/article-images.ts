/**
 * The pictures a post's BlogPosting names. Google Discover shows a large picture only from one at least 1200 px wide
 * in 16:9; a cover is 1200x630, whose 16:9 crop is 1120 wide. A post with a 1600x900 copy of its cover (`imageWide`)
 * names that first. The cover itself stays the social card (og:image), at 1200x630.
 */
export function articleImages(
  frontmatter: { image?: string; imageWide?: string },
  siteUrl: string
): string | string[] | undefined {
  const cover = frontmatter.image ? `${siteUrl}${frontmatter.image}` : undefined;
  if (!frontmatter.imageWide) return cover;
  const wide = `${siteUrl}${frontmatter.imageWide}`;
  return cover ? [wide, cover] : [wide];
}
