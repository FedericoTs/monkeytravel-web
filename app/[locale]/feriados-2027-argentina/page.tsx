import LongWeekendsPage, { longWeekendsMetadata } from "@/components/long-weekends/LongWeekendsPage";

const SLUG = "feriados-2027-argentina";

export const generateMetadata = () => longWeekendsMetadata(SLUG);

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <LongWeekendsPage slug={SLUG} locale={locale} />;
}
