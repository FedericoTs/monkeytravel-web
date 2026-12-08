import LongWeekendsPage, { longWeekendsMetadata } from "@/components/long-weekends/LongWeekendsPage";

const SLUG = "festivos-2027-colombia";

export const generateMetadata = () => longWeekendsMetadata(SLUG);

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <LongWeekendsPage slug={SLUG} locale={locale} />;
}
