export type BookingClassification =
  | "UMRAH"
  | "HOLIDAY"
  | "HOTEL"
  | "FLIGHT"
  | "TRANSPORTATION"
  | "VISA"
  | null;

export const BOOKING_TYPE_OPTIONS: {
  value: Exclude<BookingClassification, null>;
  label: string;
  shortLabel: string;
  badgeClass: string;
  pillActiveClass: string;
}[] = [
  {
    value: "UMRAH",
    label: "Umrah",
    shortLabel: "Umrah",
    badgeClass:
      "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30",
    pillActiveClass:
      "bg-emerald-600 text-white border-emerald-600 shadow-sm",
  },
  {
    value: "HOLIDAY",
    label: "Holiday",
    shortLabel: "Holiday",
    badgeClass:
      "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30",
    pillActiveClass:
      "bg-amber-600 text-white border-amber-600 shadow-sm",
  },
  {
    value: "HOTEL",
    label: "Hotel",
    shortLabel: "Hotel",
    badgeClass:
      "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/30",
    pillActiveClass:
      "bg-indigo-600 text-white border-indigo-600 shadow-sm",
  },
  {
    value: "FLIGHT",
    label: "Flight",
    shortLabel: "Flight",
    badgeClass:
      "bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30",
    pillActiveClass:
      "bg-sky-600 text-white border-sky-600 shadow-sm",
  },
  {
    value: "TRANSPORTATION",
    label: "Transportation",
    shortLabel: "Transport",
    badgeClass:
      "bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/30",
    pillActiveClass:
      "bg-violet-600 text-white border-violet-600 shadow-sm",
  },
  {
    value: "VISA",
    label: "Visa",
    shortLabel: "Visa",
    badgeClass:
      "bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30",
    pillActiveClass:
      "bg-rose-600 text-white border-rose-600 shadow-sm",
  },
];

export const BOOKING_TYPE_MAP = Object.fromEntries(
  BOOKING_TYPE_OPTIONS.map((opt) => [opt.value, opt]),
) as Record<
  Exclude<BookingClassification, null>,
  (typeof BOOKING_TYPE_OPTIONS)[number]
>;

const SAUDI_AIRPORT_CODES = new Set([
  "JED",
  "MED",
  "RUH",
  "DMM",
  "TIF",
  "AHB",
  "GIZ",
  "ELQ",
  "TUU",
  "YNB",
  "ULH",
  "HAS",
  "ABT",
  "AJF",
  "EAM",
  "BHH",
  "HOF",
  "NUM",
]);

const SAUDI_FLIGHT_TEXT_REGEX =
  /\b(jeddah|madinah|medina|madina|makkah|mecca|makka|saudi|riyadh|dammam|taif|yanbu|ksa|king abdulaziz|prince mohamm[ae]d)\b/i;

const MAKKAH_MADINAH_HOTEL_REGEX =
  /\b(makkah|mecca|makka|madinah|medina|madina|haram|abraj al bait|clock tower|aziziyah|azizia|masjid al[\s-]?haram|masjid al[\s-]?nabawi|al[\s-]?masjid)\b/i;

function textHasSaudiAirportCode(value?: string | null): boolean {
  if (!value) return false;
  const upper = value.toUpperCase();
  const tokens = upper.match(/\b[A-Z]{3}\b/g);
  if (tokens && tokens.some((code) => SAUDI_AIRPORT_CODES.has(code))) {
    return true;
  }
  return SAUDI_FLIGHT_TEXT_REGEX.test(value);
}

function isSaudiFlight(flight: any): boolean {
  if (!flight) return false;
  return (
    textHasSaudiAirportCode(flight.departedFrom) ||
    textHasSaudiAirportCode(flight.arrivedAt)
  );
}

function isMakkahOrMadinahHotel(acc: any): boolean {
  if (!acc) return false;
  const combined = [acc.city, acc.hotelName, acc.hotelAddress]
    .filter(Boolean)
    .join(" ");
  return MAKKAH_MADINAH_HOTEL_REGEX.test(combined);
}

export function classifyBooking(booking: {
  bookingType?: BookingClassification;
  flightServices?: any[] | null;
  accommodations?: any[] | null;
  transportServices?: any[] | null;
  visaServices?: any[] | null;
}): BookingClassification {
  if (!booking) return null;

  const flights = Array.isArray(booking.flightServices) ? booking.flightServices : [];
  const hotels = Array.isArray(booking.accommodations) ? booking.accommodations : [];
  const transports = Array.isArray(booking.transportServices) ? booking.transportServices : [];
  const visas = Array.isArray(booking.visaServices) ? booking.visaServices : [];

  const hasFlight = flights.length > 0;
  const hasHotel = hotels.length > 0;
  const hasTransport = transports.length > 0;
  const hasVisa = visas.length > 0;

  if (!hasFlight && !hasHotel && !hasTransport && !hasVisa) {
    return booking.bookingType || null;
  }

  const hasSaudiFlight = hasFlight && flights.some(isSaudiFlight);
  const hasMakkahMadinahHotel = hasHotel && hotels.some(isMakkahOrMadinahHotel);

  if (
    (hasSaudiFlight && hasMakkahMadinahHotel) ||
    (hasSaudiFlight && hasTransport) ||
    (hasMakkahMadinahHotel && hasTransport)
  ) {
    return "UMRAH";
  }

  if (
    (hasHotel && hasFlight) ||
    (hasHotel && hasTransport) ||
    (hasFlight && hasTransport)
  ) {
    return "HOLIDAY";
  }

  if (hasHotel) return "HOTEL";
  if (hasFlight) return "FLIGHT";
  if (hasTransport) return "TRANSPORTATION";
  if (hasVisa) return "VISA";

  return null;
}
