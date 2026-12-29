import { LegalPage, legalMetadata } from "@/components/legal/LegalPage";

export const generateMetadata = legalMetadata("terms");

export default function TermsOfService({ params }: { params: Promise<{ locale: string }> }) {
  return <LegalPage doc="terms" params={params} />;
}
