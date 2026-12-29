import { LegalPage, legalMetadata } from "@/components/legal/LegalPage";

export const generateMetadata = legalMetadata("privacy");

export default function PrivacyPolicy({ params }: { params: Promise<{ locale: string }> }) {
  return <LegalPage doc="privacy" params={params} />;
}
