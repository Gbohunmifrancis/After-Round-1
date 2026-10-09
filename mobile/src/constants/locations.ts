/** The room locations from the brand pack (the same art as the web's room backdrops, assets/generated/locations). */
export const LOCATIONS = {
  "lagos-night-rooftop": { name: "Lagos Night Rooftop", full: require("@/assets/locations/lagos-night-rooftop.webp"), thumb: require("@/assets/locations/lagos-night-rooftop-thumb.webp") },
  "yard-game-day": { name: "Yard Game Day", full: require("@/assets/locations/yard-game-day.webp"), thumb: require("@/assets/locations/yard-game-day-thumb.webp") },
  "owambe-gold-hall": { name: "Owambe Gold Hall", full: require("@/assets/locations/owambe-gold-hall.webp"), thumb: require("@/assets/locations/owambe-gold-hall-thumb.webp") },
  "abuja-zuma-rock": { name: "Abuja Zuma Rock", full: require("@/assets/locations/abuja-zuma-rock.webp"), thumb: require("@/assets/locations/abuja-zuma-rock-thumb.webp") },
  "abeokuta-olumo-rock": { name: "Abeokuta Olumo Rock", full: require("@/assets/locations/abeokuta-olumo-rock.webp"), thumb: require("@/assets/locations/abeokuta-olumo-rock-thumb.webp") },
  "kano-city-gate": { name: "Kano City Gate", full: require("@/assets/locations/kano-city-gate.webp"), thumb: require("@/assets/locations/kano-city-gate-thumb.webp") },
  "calabar-carnival-street": { name: "Calabar Carnival", full: require("@/assets/locations/calabar-carnival-street.webp"), thumb: require("@/assets/locations/calabar-carnival-street-thumb.webp") },
  "lagos-lagoon-boardwalk": { name: "Lagos Lagoon", full: require("@/assets/locations/lagos-lagoon-boardwalk.webp"), thumb: require("@/assets/locations/lagos-lagoon-boardwalk-thumb.webp") },
  "benin-city-bronze-court": { name: "Benin Bronze Court", full: require("@/assets/locations/benin-city-bronze-court.webp"), thumb: require("@/assets/locations/benin-city-bronze-court-thumb.webp") },
  "ibadan-cocoa-hill": { name: "Ibadan Cocoa Hill", full: require("@/assets/locations/ibadan-cocoa-hill.webp"), thumb: require("@/assets/locations/ibadan-cocoa-hill-thumb.webp") },
  "enugu-udu-hills": { name: "Enugu Udu Hills", full: require("@/assets/locations/enugu-udu-hills.webp"), thumb: require("@/assets/locations/enugu-udu-hills-thumb.webp") },
  "jos-plateau-night": { name: "Jos Plateau Night", full: require("@/assets/locations/jos-plateau-night.webp"), thumb: require("@/assets/locations/jos-plateau-night-thumb.webp") },
  "port-harcourt-riverside": { name: "Port Harcourt Riverside", full: require("@/assets/locations/port-harcourt-riverside.webp"), thumb: require("@/assets/locations/port-harcourt-riverside-thumb.webp") },
} as const;

export type LocationKey = keyof typeof LOCATIONS;

/** A web backdrop URL (…/locations/<key>.webp) → its location, when it is one of these. */
export function locationFromUrl(url: string | null | undefined): LocationKey | null {
  const key = url?.match(/locations\/([a-z-]+?)(?:-thumb)?\.webp/)?.[1];
  return key && key in LOCATIONS ? (key as LocationKey) : null;
}
