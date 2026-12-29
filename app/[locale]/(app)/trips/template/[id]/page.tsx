import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import TemplatePreviewClient from "./TemplatePreviewClient";
import { refreshItineraryPhotos } from "@/lib/places/refreshItineraryPhotos";
import { countryName, templateItinerary, templateMeta, templatePacking, templateText } from "@/lib/templates/text";
import { buildAlternates } from "@/lib/seo/canonical";
import { publicTripAlternates } from "@/lib/seo/public-trip";
import { logReadError } from "@/lib/supabase/log-read-error";
import { isNoRow } from "@/lib/supabase/no-row";
import { shownPhoto } from "@/lib/images/shown-photo";

interface TemplatePageProps {
  params: Promise<{ id: string; locale: string }>;
}

export async function generateMetadata({ params }: TemplatePageProps) {
  const { id, locale } = await params;
  const supabase = await createClient();

  const { data: template } = logReadError("template metadata", await supabase
    .from("trips")
    .select("id, title, description, template_destination, template_short_description, public_slug, visibility, trip_meta")
    .eq("id", id)
    .eq("is_template", true)
    .single());

  if (!template) {
    return { title: "Template Not Found" };
  }

  const text = templateText(template.id, locale, {
    title: template.title,
    short: template.template_short_description || "",
    full: template.description || "",
  });

  // The template repeats its public trip page, which is the URL to index.
  const publicSlug: string | null = template.visibility === "public" ? template.public_slug : null;
  const { canonical } = publicSlug
    ? publicTripAlternates(publicSlug, template.trip_meta)
    : buildAlternates(`/trips/template/${template.id}`, { locale });

  return {
    // Strip brand suffix — root layout's title.template adds it. Other
    // languages take the translated template title: "{dest} Trip" is English.
    title: locale === "en" ? `${template.template_destination} Trip` : text.title,
    description: text.short || `Explore our curated ${template.template_destination} itinerary`,
    alternates: { canonical },
    ...(publicSlug ? {} : { robots: { index: false, follow: true } }),
  };
}

export default async function TemplatePage({ params }: TemplatePageProps) {
  const { id, locale } = await params;
  const supabase = await createClient();

  const { data: template, error } = await supabase
    .from("trips")
    .select(`
      id,
      title,
      description,
      start_date,
      end_date,
      cover_image_url,
      tags,
      budget,
      itinerary,
      trip_meta,
      packing_list,
      template_mood_tags,
      template_duration_days,
      template_budget_tier,
      template_destination,
      template_country,
      template_country_code,
      template_copy_count,
      template_short_description
    `)
    .eq("id", id)
    .eq("is_template", true)
    .eq("visibility", "public")
    .single();

  if (error && !isNoRow(error)) throw error;
  if (!template) {
    notFound();
  }

  // Calculate date range for display (generic, will be customized on save)
  const durationDays = template.template_duration_days || template.itinerary?.length || 7;

  // Only photos the site may show (lib/places/refreshItineraryPhotos.ts).
  const refreshedItinerary = await refreshItineraryPhotos(
    Array.isArray(template.itinerary) ? template.itinerary : []
  );

  const text = templateText(template.id, locale, {
    title: template.title,
    short: template.template_short_description || template.description,
    full: template.description,
  });

  return (
    <TemplatePreviewClient
      template={{
        id: template.id,
        title: text.title,
        description: text.short,
        fullDescription: text.full,
        destination: template.template_destination || template.title.replace(/ Trip$/, ""),
        country: countryName(template.template_country_code || "", locale, template.template_country || ""),
        countryCode: template.template_country_code || "",
        coverImageUrl: shownPhoto(template.cover_image_url) ?? undefined,
        durationDays,
        budgetTier: template.template_budget_tier || "moderate",
        moodTags: template.template_mood_tags || [],
        tags: template.tags || [],
        copyCount: template.template_copy_count || 0,
        itinerary: templateItinerary(template.id, locale, refreshedItinerary),
        meta: templateMeta(template.id, locale, template.trip_meta ?? {}),
        budget: template.budget,
        packingList: templatePacking(template.id, locale, template.packing_list || []),
      }}
    />
  );
}
