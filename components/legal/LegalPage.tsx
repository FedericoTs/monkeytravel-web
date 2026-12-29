import type { Metadata } from "next";
import Footer from "@/components/Footer";
import Navbar from "@/components/Navbar";
import { Link } from "@/lib/i18n/routing";
import { inlineParts, LEGAL, LEGAL_WORDS, legalLocale, type LegalDocument } from "@/lib/legal";
import type { LegalBlock } from "@/lib/legal/types";
import { buildAlternates } from "@/lib/seo/canonical";

type LegalPageProps = { params: Promise<{ locale: string }> };

const LINK =
  "text-[var(--foreground)] underline decoration-[var(--primary)] underline-offset-2 hover:decoration-2";

/** No brand in the title: the root template "%s | MonkeyTravel" adds it. */
export function legalMetadata(doc: LegalDocument) {
  return async function generateMetadata({ params }: LegalPageProps): Promise<Metadata> {
    const locale = legalLocale((await params).locale);
    const { path, text } = LEGAL[doc];
    return {
      title: text[locale].title,
      description: text[locale].description,
      alternates: buildAlternates(path, { locale }),
    };
  };
}

function Inline({ text }: { text: string }) {
  return inlineParts(text).map((part, i) => {
    if (part.bold) return <strong key={i}>{part.text}</strong>;
    if (!part.href) return part.text;
    return part.href.startsWith("/") ? (
      <Link key={i} href={part.href} className={LINK}>
        {part.text}
      </Link>
    ) : (
      <a key={i} href={part.href} className={LINK}>
        {part.text}
      </a>
    );
  });
}

function Block({ block }: { block: LegalBlock }) {
  if (typeof block === "string") {
    return (
      <p className="text-[var(--foreground-muted)] mb-4">
        <Inline text={block} />
      </p>
    );
  }
  if ("heading" in block) {
    return <h3 className="text-lg font-semibold text-[var(--foreground)] mt-6 mb-2">{block.heading}</h3>;
  }
  return (
    <ul className={`${block.plain ? "" : "list-disc pl-6 "}text-[var(--foreground-muted)] mb-4 space-y-2`}>
      {block.list.map((item) => (
        <li key={item}>
          <Inline text={item} />
        </li>
      ))}
    </ul>
  );
}

/** The privacy policy or the terms, in the reader's language. */
export async function LegalPage({ doc, params }: LegalPageProps & { doc: LegalDocument }) {
  const locale = legalLocale((await params).locale);
  const { path, updated, text } = LEGAL[doc];
  const { title, sections } = text[locale];
  const words = LEGAL_WORDS[locale];
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(updated));

  return (
    <>
      <Navbar />
      <main className="pt-24 pb-16">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <Link href="/" className="text-[var(--foreground)] hover:underline inline-flex items-center gap-2 mb-4">
              <svg aria-hidden="true" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
              {words.back}
            </Link>
            <h1 className="text-3xl sm:text-4xl font-bold text-[var(--foreground)] mb-2">{title}</h1>
            <p className="text-[var(--foreground-muted)]">
              {words.updated}: {date}
            </p>
            {words.translation && (
              <p className="mt-2 text-[var(--foreground-muted)]">
                {words.translation.note}{" "}
                <Link href={path} locale="en" className={LINK}>
                  {words.translation.link}
                </Link>
              </p>
            )}
          </div>
          <div className="prose prose-lg max-w-none">
            {sections.map((section) => (
              <section key={section.title} className="mb-8">
                <h2 className="text-xl font-bold text-[var(--foreground)] mb-4">{section.title}</h2>
                {section.blocks.map((block, i) => (
                  <Block key={i} block={block} />
                ))}
              </section>
            ))}
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
