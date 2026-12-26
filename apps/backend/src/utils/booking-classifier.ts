export type BookingClassification =
  | 'UMRAH'
  | 'HOLIDAY'
  | 'HOTEL'
  | 'FLIGHT'
  | 'TRANSPORTATION'
  | 'VISA'
  | null;

const SAUDI_AIRPORT_CODES = new Set([
  'JED', // Jeddah
  'MED', // Madinah
  'RUH', // Riyadh
  'DMM', // Dammam
  'TIF', // Taif
  'AHB', // Abha
  'GIZ', // Jizan
  'ELQ', // Qassim / Buraidah
  'TUU', // Tabuk
  'YNB', // Yanbu
  'ULH', // AlUla
  'HAS', // Hail
  'ABT', // Al Baha
  'AJF', // Al Jouf
  'EAM', // Najran
  'BHH', // Bisha
  'HOF', // Al-Ahsa
  'NUM', // Neom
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
    .join(' ');
  return MAKKAH_MADINAH_HOTEL_REGEX.test(combined);
}

/**
 * Classifies a booking in strict priority order:
 * 1. UMRAH:
 *    - Saudi Flight + Makkah/Madinah Hotel (+ optional Transport)
 *    - Saudi Flight + Transportation
 *    - Makkah/Madinah Hotel + Transportation
 * 2. HOLIDAY:
 *    - Hotel + Flight
 *    - Hotel + Transportation
 *    - Flight + Transportation
 * 3. Single Service / Standalone:
 *    - HOTEL -> FLIGHT -> TRANSPORTATION -> VISA
 */
export function classifyBooking(booking: {
  flightServices?: any[] | null;
  accommodations?: any[] | null;
  transportServices?: any[] | null;
  visaServices?: any[] | null;
}): BookingClassification {
  const flights = Array.isArray(booking?.flightServices) ? booking.flightServices : [];
  const hotels = Array.isArray(booking?.accommodations) ? booking.accommodations : [];
  const transports = Array.isArray(booking?.transportServices) ? booking.transportServices : [];
  const visas = Array.isArray(booking?.visaServices) ? booking.visaServices : [];

  const hasFlight = flights.length > 0;
  const hasHotel = hotels.length > 0;
  const hasTransport = transports.length > 0;
  const hasVisa = visas.length > 0;

  const hasSaudiFlight = hasFlight && flights.some(isSaudiFlight);
  const hasMakkahMadinahHotel = hasHotel && hotels.some(isMakkahOrMadinahHotel);

  // A. Umrah Booking (requires Saudi Arabia / Makkah / Madinah + 2+ qualifying items)
  if (
    (hasSaudiFlight && hasMakkahMadinahHotel) ||
    (hasSaudiFlight && hasTransport) ||
    (hasMakkahMadinahHotel && hasTransport)
  ) {
    return 'UMRAH';
  }

  // B. Holiday Booking (any 2+ combination of Hotel / Flight / Transportation)
  if (
    (hasHotel && hasFlight) ||
    (hasHotel && hasTransport) ||
    (hasFlight && hasTransport)
  ) {
    return 'HOLIDAY';
  }

  // C. Standalone / Single Service
  if (hasHotel) return 'HOTEL';
  if (hasFlight) return 'FLIGHT';
  if (hasTransport) return 'TRANSPORTATION';
  if (hasVisa) return 'VISA';

  return null;
}
