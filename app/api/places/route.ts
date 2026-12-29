import { NextRequest } from "next/server";
import { errors, apiSuccess } from "@/lib/api/response-wrapper";
import { destinationPhotos, readNear } from "@/lib/images/destination-photos";

// A destination's cover and gallery for the hero: its Wikimedia photos, free and credited, else none, and the
// hero asks for a stock cover (/api/images/destination). Open to signed-out visitors: DestinationHero on
// /trips/new shows this cover to everyone before they save. `near`: where the trip is, for names two places share.
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const destination = searchParams.get("destination");
  if (!destination) return errors.badRequest("Destination is required");

  const wiki = await destinationPhotos(destination, request, readNear(searchParams.get("near"))).catch((error) => {
    console.error("[Places Destination] Error:", error);
    return null;
  });
  return apiSuccess({
    placeId: "",
    name: destination,
    address: "",
    location: { latitude: 0, longitude: 0 },
    coverImageUrl: wiki?.cover ?? null,
    galleryPhotos: (wiki?.gallery ?? []).map((url) => ({ url, thumbnailUrl: url })),
    source: wiki ? "wikimedia" : "none",
  });
}
