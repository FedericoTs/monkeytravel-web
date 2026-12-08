// The h2 that opens a post's questions section, in each language posts are written in, and what follows it up to
// the next rule.
const FAQ_SECTION =
  /<h2[^>]*>[^<]*?(?:FAQ|Frequently Asked Questions|Common Questions|Preguntas frecuentes|Domande frequenti|Perguntas frequentes)[^<]*?<\/h2>([\s\S]*?)(?=<hr|$)/i;

// A question is an h3 answered by everything after it up to the next heading or bold question, or a bold question
// that opens its own answer's paragraph. Search engines get the whole answer, not its first paragraph.
const QUESTION =
  /<h3[^>]*>(.*?)<\/h3>([\s\S]*?)(?=<h[23][\s>]|<p>\s*<strong>[^<]*\?<\/strong>|$)|<p>\s*<strong>([^<]*\?)<\/strong>\s*(?:<br\s*\/?>)?([\s\S]*?)<\/p>/gi;

const text = (html: string) => html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

// An answer's paragraphs one after another, and a list's items separated by semicolons.
const answerText = (html: string) =>
  text(html.replace(/<\/li>\s*(?=<li[\s>])/gi, "; ").replace(/<\/(?:p|li|ul|ol|blockquote|tr|td|th)>/gi, " "));

/**
 * The questions and answers of a post's questions section, read from its rendered HTML. An h3 that names a topic
 * ("Money", "Tipping") rather than asking is not a question.
 */
export function extractFAQs(html: string): { question: string; answer: string }[] {
  const faqs: { question: string; answer: string }[] = [];
  const section = html.match(FAQ_SECTION);
  if (!section) return faqs;

  for (const match of section[1].matchAll(QUESTION)) {
    const heading = match[1] !== undefined;
    const question = text(heading ? match[1] : match[3]);
    const answer = heading ? answerText(match[2]) : text(match[4]);
    if (question.includes("?") && answer) faqs.push({ question, answer });
  }
  return faqs;
}
