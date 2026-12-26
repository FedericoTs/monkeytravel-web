import LongWeekendsPage, { longWeekendsMetadata } from "@/components/long-weekends/LongWeekendsPage";

const SLUG = "long-weekends-2027-australia";

export const generateMetadata = () => longWeekendsMetadata(SLUG);

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <LongWeekendsPage slug={SLUG} locale={locale} />;
}
