import React, { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { useAuthStore } from '../store/auth.store';
import Modal from './Modal';
import { toast } from 'sonner';
import { Loader2, Plane, Plus, X, Sparkles, Layers, Building2 } from 'lucide-react';
import { OFFICIAL_DEFAULT_RATES, AL_SULTAN_DEFAULT_RATES } from '../pages/Catalog';
import { sortFlightsChronologically } from '../utils/flightSorting';

// Canonical unified sectors map across all vendors
const CANONICAL_SECTORS: Record<string, { unified: string; aliases: string[] }> = {
  JED_MKH: {
    unified: 'JEDDAH AIRPORT TO MAKKAH',
    aliases: ['JED-MKH', 'JEDDAH AIRPORT TO MAKKAH', 'JED TO MKH'],
  },
  MKH_JED: {
    unified: 'MAKKAH TO JEDDAH AIRPORT',
    aliases: ['MKH-JED', 'MAKKAH TO JEDDAH', 'MKH TO JED'],
  },
  MKH_MED: {
    unified: 'MAKKAH TO MADINAH',
    aliases: ['MAKAH TO MADINA', 'MAKKAH TO MADINAH', 'MKH TO MED'],
  },
  JED_MED: {
    unified: 'JEDDAH AIRPORT TO MADINAH',
    aliases: ['JED APT TO MED HTL', 'JEDDAH TO MADINAH', 'JED TO MED'],
  },
  MKH_JED_CITY: {
    unified: 'MAKKAH TO JEDDAH CITY / AIRPORT',
    aliases: ['MAKKAH TO JEDDAH APT/CITY'],
  },
  MKH_ZIYARAT: {
    unified: 'MAKKAH ZIYARAT',
    aliases: ['MAKAH ZIYARAT', 'MAKKAH ZIARAT'],
  },
  MED_ZIYARAT: {
    unified: 'MADINAH ZIYARAT',
    aliases: ['MADINA ZIYARAT', 'MADINAH ZIARAT'],
  },
  MED_APT_HTL: {
    unified: 'MADINAH AIRPORT TO MADINAH HOTEL',
    aliases: ['MADINAH APT-MADINAH HTL', 'MADINAH AIRPORT TO MADINAH HOTEL'],
  },
  MED_HTL_APT: {
    unified: 'MADINAH HOTEL TO MADINAH AIRPORT',
    aliases: ['MADINAH HOTEL TO MADINAH AIRPORT'],
  },
  JED_CITY: {
    unified: 'JEDDAH AIRPORT TO JEDDAH CITY',
    aliases: ['JEDDAH AIRPORT-JEDDAH CITY', 'JEDDAH AIRPORT TO JEDDAH CITY TO JEDDAH AIRPORT'],
  },
  MKH_STN: {
    unified: 'MAKKAH HOTEL TO MAKKAH TRAIN STATION',
    aliases: ['MKH HTL TO MKH STN', 'MAK HOTEL TO MAK TRS', 'MAKKAH HOTEL TO MAKKAH TRAIN STATION'],
  },
  MED_STN: {
    unified: 'MADINAH TRAIN STATION TO MADINAH HOTEL',
    aliases: ['MED STN TO MED HTL', 'MAD HOTEL TO MAD TRS', 'MADINAH TRAIN STATION TO MADINAH HOTEL'],
  },
  MKH_TAIF: {
    unified: 'MAKKAH TO TAIF VISIT',
    aliases: ['MKH TO TAIF VISIT'],
  },
  MKH_MED_BADR: {
    unified: 'MAKKAH TO MADINAH VIA BADAR (EXTRA)',
    aliases: ['MKH TO MED VIA BADAR EXTRA'],
  },
  MKH_JURANA: {
    unified: 'MAKKAH ZIYARAT WITH JURANA',
    aliases: ['MKH ZIYARAT WITH JURANA'],
  },
  MED_APT_MKH: {
    unified: 'MADINAH AIRPORT TO MAKKAH HOTEL',
    aliases: ['MED APT TO MKH HTL'],
  },
  TAIF_MKH: {
    unified: 'TAIF AIRPORT TO MAKKAH HOTEL',
    aliases: ['TAIF AIRPORT TO MKH HTL'],
  },
  ROUND_TRIP_1: {
    unified: 'ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO JEDDAH AIRPORT',
    aliases: ['ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO JEDDAH AIRPORT'],
  },
  ROUND_TRIP_2: {
    unified: 'ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO JEDDAH AIRPORT WITH MAZARAT',
    aliases: ['ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO JEDDAH AIRPORT WITH MAZARAT', 'ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO JEDDAH AIRPORT WITH ZIYARAT'],
  },
  ROUND_TRIP_3: {
    unified: 'ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO MADINAH AIRPORT',
    aliases: ['ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO MADINAH AIRPORT'],
  },
  ROUND_TRIP_4: {
    unified: 'ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO MADINAH AIRPORT WITH MAZARAT',
    aliases: ['ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO MADINAH AIRPORT WITH MAZARAT', 'ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO MADINAH AIRPORT WITH ZIYARAT'],
  },
  ROUND_TRIP_5: {
    unified: 'ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO MAKKAH TO JEDDAH',
    aliases: ['ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO MAKKAH TO JEDDAH'],
  },
  ROUND_TRIP_6: {
    unified: 'ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO MAKKAH TO JEDDAH WITH MAZARAT',
    aliases: ['ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO MAKKAH TO JEDDAH WITH MAZARAT', 'ROUND TRIP JEDDAH TO MAKKAH TO MADINAH TO MAKKAH TO JEDDAH WITH ZIYARAT'],
  },
};

function getVehicleIndex(vehicleName: string): number {
  const v = (vehicleName || '').toUpperCase();
  if (v.includes('GMC') || v.includes('YUKON')) return 1;
  if (v.includes('STARIA') || v.includes('H1') || v.includes('H-1') || v.includes('6 PERSON') || v.includes('6 PAX')) return 2;
  if (v.includes('HIACE') || v.includes('MINI BUS') || v.includes('09 SEATER') || v.includes('9 SEATER')) return 3;
  if (v.includes('COASTER') || v.includes('15 SEATER')) return 4;
  if (v.includes('BUS NEW') || v.includes('49')) return 6;
  if (v.includes('BUS') || v.includes('47')) return 5;
  return 0; // Default Ford / Equiv 3 Seater / Car
}

function detectSectorKey(routeName?: string, dep?: string, arr?: string): string {
  const r = (routeName || '').toUpperCase().trim();
  const d = (dep || '').toUpperCase().trim();
  const a = (arr || '').toUpperCase().trim();

  // Direct route name match in CANONICAL_SECTORS
  for (const [key, sec] of Object.entries(CANONICAL_SECTORS)) {
    if (r === sec.unified.toUpperCase() || sec.aliases.some((al) => r === al.toUpperCase())) {
      return key;
    }
  }

  // Round trip routes
  if (r.includes('ROUND TRIP') || d.includes('ROUND TRIP') || a.includes('ROUND TRIP')) {
    if (r.includes('MAKKAH TO JEDDAH') && (r.includes('MAZARAT') || r.includes('ZIYARAT'))) return 'ROUND_TRIP_6';
    if (r.includes('MAKKAH TO JEDDAH')) return 'ROUND_TRIP_5';
    if (r.includes('MADINAH AIRPORT') && (r.includes('MAZARAT') || r.includes('ZIYARAT'))) return 'ROUND_TRIP_4';
    if (r.includes('MADINAH AIRPORT')) return 'ROUND_TRIP_3';
    if (r.includes('MAZARAT') || r.includes('ZIYARAT')) return 'ROUND_TRIP_2';
    return 'ROUND_TRIP_1';
  }

  // Match by departure & arrival destinations
  const isJedDep = d.includes('JED') || d.includes('JEDDAH');
  const isJedArr = a.includes('JED') || a.includes('JEDDAH');
  const isMkhDep = d.includes('MKH') || d.includes('MAKKAH') || d.includes('MECCA');
  const isMkhArr = a.includes('MKH') || a.includes('MAKKAH') || a.includes('MECCA');
  const isMedDep = d.includes('MED') || d.includes('MADINAH') || d.includes('MADINA');
  const isMedArr = a.includes('MED') || a.includes('MADINAH') || a.includes('MADINA');
  const isTaifDep = d.includes('TAIF') || d.includes('TIF');
  const isTaifArr = a.includes('TAIF') || a.includes('TIF');
  const isStnDep = d.includes('STN') || d.includes('STATION') || d.includes('TRS') || d.includes('TRAIN');
  const isStnArr = a.includes('STN') || a.includes('STATION') || a.includes('TRS') || a.includes('TRAIN');
  const isZiyarat = r.includes('ZIYARAT') || r.includes('ZIARAT') || d.includes('ZIYARAT') || a.includes('ZIYARAT');

  if (isTaifDep || isTaifArr) return 'MKH_TAIF';
  if (isMkhDep && isStnArr) return 'MKH_STN';
  if (isStnDep && isMkhArr) return 'MKH_STN';
  if (isMedDep && isStnArr) return 'MED_STN';
  if (isStnDep && isMedArr) return 'MED_STN';

  if (isZiyarat) {
    if (isMedDep || isMedArr) return 'MED_ZIYARAT';
    return 'MKH_ZIYARAT';
  }

  if (isJedDep && isMedArr) return 'JED_MED';
  if (isMedDep && isJedArr) return 'JED_MED';
  if (isMkhDep && isMedArr) return 'MKH_MED';
  if (isMedDep && isMkhArr) return 'MKH_MED';
  if (isJedDep && isMkhArr) return 'JED_MKH';
  if (isMkhDep && isJedArr) return 'MKH_JED';

  if (isMedDep && (a.includes('AIRPORT') || a.includes('APT'))) return 'MED_HTL_APT';
  if ((d.includes('AIRPORT') || d.includes('APT')) && isMedArr) return 'MED_APT_HTL';
  if (isJedDep && isJedArr) return 'JED_CITY';

  return 'JED_MKH'; // Default standard sector
}

function getVendorRateForSectorAndVehicle(
  vendorName: string,
  sectorKey: string,
  vehicleIdx: number
): { rateSAR: number; routeLabel: string } | null {
  const isSultan = (vendorName || '').toLowerCase().includes('sultan');
  const rateTable = isSultan ? AL_SULTAN_DEFAULT_RATES : OFFICIAL_DEFAULT_RATES;
  const sec = CANONICAL_SECTORS[sectorKey];
  const rName = sec?.unified || 'JEDDAH AIRPORT TO MAKKAH';
  const rates = rateTable[rName] || rateTable['JEDDAH AIRPORT TO MAKKAH'];

  return {
    rateSAR: rates[vehicleIdx] !== undefined ? rates[vehicleIdx] : rates[0],
    routeLabel: rName,
  };
}


interface TransportReservationModalProps {
  isOpen: boolean;
  onClose: () => void;
  bookingId: string;
  booking: any;
  onSuccess: () => void;
  transportToEdit?: any | null;
}

export default function TransportReservationModal({
  isOpen,
  onClose,
  bookingId,
  booking,
  onSuccess,
  transportToEdit = null
}: TransportReservationModalProps) {
  const user = useAuthStore((state) => state.user);
  const isAdmin = user?.roles?.some(r => ['ADMIN', 'SUPER_ADMIN', 'Admin', 'Super Admin'].includes(r));
  const isPriceDisabled = !!transportToEdit && !isAdmin;

  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form States
  const [vendorId, setVendorId] = useState('');
  const [date, setDate] = useState('');
  const [vehicleType, setVehicleType] = useState('');
  const [departureDestination, setDepartureDestination] = useState('');
  const [arrivalDestination, setArrivalDestination] = useState('');
  const [departureTime, setDepartureTime] = useState('');
  const [arrivalTime, setArrivalTime] = useState('');
  const [selectedCatalogVehicleType, setSelectedCatalogVehicleType] = useState('');
  const [selectedCatalogTransportId, setSelectedCatalogTransportId] = useState('');
  
  // Flight selection states (supports multiple flights)
  const [selectedFlights, setSelectedFlights] = useState<string[]>([]);
  const [customFlightInput, setCustomFlightInput] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [isReturnFlight, setIsReturnFlight] = useState(false);

  // Passenger selection states
  const [passengerId, setPassengerId] = useState('');
  const [passengerName, setPassengerName] = useState('');

  const [price, setPrice] = useState('0');
  const [agentQuotedPrice, setAgentQuotedPrice] = useState('');
  const [confirmationNumber, setConfirmationNumber] = useState('');
  const [lastCancellationDate, setLastCancellationDate] = useState('');
  const [currency, setCurrency] = useState('GBP');
  const [otherCurrencyType, setOtherCurrencyType] = useState('SAR');
  const [otherCurrencyAmount, setOtherCurrencyAmount] = useState('');
  const [conversionRate, setConversionRate] = useState('');

  const [refundAmount, setRefundAmount] = useState('0.0');
  const [fineAmount, setFineAmount] = useState('0.0');
  const [issueDate, setIssueDate] = useState('');

  // Format Helper: date object -> YYYY-MM-DD
  const formatDateToInput = (dateVal: any) => {
    if (!dateVal) return '';
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return '';
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };

  // Populate form on Edit/Reset on Add
  useEffect(() => {
    if (isOpen) {
      if (transportToEdit) {
        setVendorId(transportToEdit.vendorId || '');
        setDate(formatDateToInput(transportToEdit.date));
        setVehicleType(transportToEdit.vehicleType || '');
        setSelectedCatalogVehicleType('');
        setSelectedCatalogTransportId('');
        setDepartureDestination(transportToEdit.departureDestination || '');
        setArrivalDestination(transportToEdit.arrivalDestination || '');
        setDepartureTime(transportToEdit.departureTime || '');
        setArrivalTime(transportToEdit.arrivalTime || '');

        // Parse flight number(s) on edit (supports multiple flights, e.g. "TK 137 / TK 1980")
        if (transportToEdit.flightNo) {
          const parsed = transportToEdit.flightNo
            .split(/[\/,]/)
            .map((s: string) => s.trim())
            .filter(Boolean);
          setSelectedFlights(parsed);

          // Check if this transport matches return flight pattern
          const matchedFlight = booking?.flightServices?.find(
            (f: any) => parsed.some((p: string) => p.toUpperCase() === f.flightNo?.toUpperCase())
          );
          if (matchedFlight) {
            const isRet = transportToEdit.arrivalDestination?.toUpperCase() === matchedFlight.departedFrom?.toUpperCase();
            setIsReturnFlight(isRet);
          } else {
            setIsReturnFlight(false);
          }
        } else {
          setSelectedFlights([]);
          setIsReturnFlight(false);
        }
        setCustomFlightInput('');
        setShowCustomInput(false);

        setPrice(String(transportToEdit.price || '0'));
        setAgentQuotedPrice(transportToEdit.agentQuotedPrice !== undefined && transportToEdit.agentQuotedPrice !== null ? String(transportToEdit.agentQuotedPrice) : '');
        setConfirmationNumber(transportToEdit.confirmationNumber || '');
        setLastCancellationDate(transportToEdit.lastCancellationDate ? formatDateToInput(transportToEdit.lastCancellationDate) : '');
        setCurrency(transportToEdit.currency || '');
        setOtherCurrencyType(transportToEdit.otherCurrencyType || transportToEdit.otherCurrency || 'SAR');
        setOtherCurrencyAmount(transportToEdit.otherCurrencyAmount ? String(transportToEdit.otherCurrencyAmount) : (transportToEdit.otherCurrency && !isNaN(Number(transportToEdit.otherCurrency)) ? transportToEdit.otherCurrency : ''));
        setConversionRate(transportToEdit.conversionRate ? String(transportToEdit.conversionRate) : '');
        setPassengerId(transportToEdit.passengerId || '');
        setPassengerName(transportToEdit.passengerName || '');
        setRefundAmount(String(transportToEdit.refundAmount ?? '0.0'));
        setFineAmount(String(transportToEdit.fineAmount ?? '0.0'));
        setIssueDate(formatDateToInput(transportToEdit.issueDate));
      } else {
        // Reset states to defaults
        setVendorId('');
        setDate('');
        setVehicleType('');
        setDepartureDestination('');
        setArrivalDestination('');
        setDepartureTime('');
        setArrivalTime('');
        setSelectedFlights([]);
        setCustomFlightInput('');
        setShowCustomInput(false);
        setIsReturnFlight(false);
        setPrice('0');
        setAgentQuotedPrice('');
        setConfirmationNumber('');
        setLastCancellationDate('');
        setCurrency('GBP');
        setOtherCurrencyType('SAR');
        setOtherCurrencyAmount('');
        setConversionRate('');
        setPassengerId('');
        setPassengerName('');
        setRefundAmount('0.0');
        setFineAmount('0.0');
        setIssueDate('');
        setSelectedCatalogVehicleType('');
        setSelectedCatalogTransportId('');
      }
    } else {
      setSelectedCatalogVehicleType('');
      setSelectedCatalogTransportId('');
    }
  }, [isOpen, transportToEdit, booking]);

  // Fetch Catalog Transport Options (Rate Matrix) for selected vendor
  const { data: catalogTransportOptions } = useQuery({
    queryKey: ['catalog-transport-options', vendorId],
    queryFn: async () => {
      const url = vendorId
        ? `/catalog/transport-options?vendorId=${encodeURIComponent(vendorId)}`
        : '/catalog/transport-options';
      const res = await apiClient.get(url);
      return res.data.data || [];
    },
    enabled: isOpen,
  });

  // Strictly hotels added by the agent in the booking accommodations section
  const bookingHotels: string[] = Array.from(
    new Set(
      (booking?.accommodations || [])
        .map((acc: any) => acc.hotelName?.trim())
        .filter(Boolean)
    )
  );

  // Saudi destination airports from flight booking (e.g. JED, MED)
  const isKsaAirport = (codeOrName: string) => {
    if (!codeOrName) return false;
    const u = codeOrName.toUpperCase();
    return u.includes('JED') || u.includes('MED') || u.includes('JEDDAH') || u.includes('MADINAH') || u.includes('MEDINA') || u.includes('RUH') || u.includes('RIYADH') || u.includes('TIF') || u.includes('TAIF');
  };

  const bookingArrivalAirports: string[] = Array.from(
    new Set(
      (booking?.flightServices || [])
        .map((f: any) => f.arrivedAt?.trim())
        .filter(isKsaAirport)
    )
  );

  const bookingDepartureAirports: string[] = Array.from(
    new Set(
      (booking?.flightServices || [])
        .map((f: any) => f.departedFrom?.trim())
        .filter(isKsaAirport)
    )
  );

  // Primary arrival airport in KSA (defaulting to JED)
  const primaryKsaAirport = bookingArrivalAirports[0] || bookingDepartureAirports[0] || 'JED';

  // Unique vehicle types from catalog
  const availableVehicles = useMemo(() => {
    if (!catalogTransportOptions || !catalogTransportOptions.length) return [];
    const seen = new Set<string>();
    const list: { id: string; name: string; capacity?: string }[] = [];
    for (const opt of catalogTransportOptions) {
      const name = opt.vehicleName?.trim();
      if (name && !seen.has(name.toUpperCase())) {
        seen.add(name.toUpperCase());
        list.push({
          id: opt.vehicleId || name,
          name: name,
          capacity: opt.capacity,
        });
      }
    }
    return list;
  }, [catalogTransportOptions]);

  // Routes strictly filtered to the chosen vehicle / transport type
  const availableRoutesForVehicle = useMemo(() => {
    if (!selectedCatalogVehicleType || !catalogTransportOptions) return [];
    const target = selectedCatalogVehicleType.trim().toUpperCase();
    return catalogTransportOptions.filter(
      (opt: any) => opt.vehicleName && opt.vehicleName.trim().toUpperCase() === target
    );
  }, [selectedCatalogVehicleType, catalogTransportOptions]);

  const handleSelectCatalogVehicle = (chosenVehicle: string) => {
    setSelectedCatalogVehicleType(chosenVehicle);
    if (chosenVehicle) {
      setVehicleType(chosenVehicle);

      // If route or destinations are present, update rate for currently selected vendor
      if (!isPriceDisabled && (departureDestination || arrivalDestination || selectedCatalogTransportId)) {
        const chosenVendor =
          vendorsData?.find((v: any) => v.id === vendorId) ||
          transportVendors.find((v: any) => v.id === vendorId);
        if (chosenVendor) {
          const vIdx = getVehicleIndex(chosenVehicle);
          const opt = catalogTransportOptions?.find((o: any) => o.id === selectedCatalogTransportId);
          const secKey = detectSectorKey(opt?.routeName, departureDestination, arrivalDestination);
          const rateInfo = getVendorRateForSectorAndVehicle(chosenVendor.name, secKey, vIdx);
          if (rateInfo && rateInfo.rateSAR > 0) {
            const savedRate = Number(localStorage.getItem('tms_catalog_exchange_rate')) || 4.8;
            const currentRate = Number(conversionRate) > 0 ? Number(conversionRate) : savedRate;

            setCurrency('GBP');
            setOtherCurrencyType('SAR');
            setOtherCurrencyAmount(String(rateInfo.rateSAR));
            setConversionRate(String(currentRate));
            const gbpPrice = (rateInfo.rateSAR / currentRate).toFixed(2);
            setPrice(gbpPrice);
          }
        }
      }
    }
    setSelectedCatalogTransportId('');
  };

  const handleVendorChange = (newVendorId: string) => {
    setVendorId(newVendorId);
    if (!newVendorId) return;

    const chosenVendor =
      vendorsData?.find((v: any) => v.id === newVendorId) ||
      transportVendors.find((v: any) => v.id === newVendorId);
    if (!chosenVendor) return;

    if (isPriceDisabled) return;

    // Detect vehicle index
    const activeVehicleName = vehicleType || selectedCatalogVehicleType || 'FORD OR EQUIVALENT 3 SEATER';
    const vIdx = getVehicleIndex(activeVehicleName);

    // Detect sector
    const opt = catalogTransportOptions?.find((o: any) => o.id === selectedCatalogTransportId);
    const secKey = detectSectorKey(opt?.routeName, departureDestination, arrivalDestination);

    const rateInfo = getVendorRateForSectorAndVehicle(chosenVendor.name, secKey, vIdx);
    if (rateInfo && rateInfo.rateSAR > 0) {
      const savedRate = Number(localStorage.getItem('tms_catalog_exchange_rate')) || 4.8;
      const currentRate = Number(conversionRate) > 0 ? Number(conversionRate) : savedRate;

      setCurrency('GBP');
      setOtherCurrencyType('SAR');
      setOtherCurrencyAmount(String(rateInfo.rateSAR));
      setConversionRate(String(currentRate));
      const gbpPrice = (rateInfo.rateSAR / currentRate).toFixed(2);
      setPrice(gbpPrice);

      toast.success(
        `Rate updated for ${chosenVendor.name}: ${rateInfo.rateSAR} SAR (£${gbpPrice}) [${rateInfo.routeLabel}]`
      );
    }
  };

  const handleSelectCatalogTransport = (rateId: string, explicitVehicleName?: string) => {
    setSelectedCatalogTransportId(rateId);
    if (!rateId) return;

    const opt = catalogTransportOptions?.find((o: any) => o.id === rateId);
    if (!opt) return;

    // Fill vehicle
    const vName = explicitVehicleName || opt.vehicleName;
    if (vName) {
      setVehicleType(vName);
      setSelectedCatalogVehicleType(vName);
    }

    // Auto-fill route departure / arrival strictly using the booked hotel
    const route = (opt.routeName || '').trim().toUpperCase();
    const primaryHotel = bookingHotels[0] || '';

    if (route === 'JED-MKH' || route === 'JED APT TO MKH HTL' || route === 'JEDDAH TO MAKKAH') {
      setDepartureDestination(primaryKsaAirport);
      if (primaryHotel) {
        setArrivalDestination(primaryHotel);
      } else {
        setArrivalDestination('MKH');
      }
    } else if (route === 'MKH-JED' || route === 'MAKKAH TO JEDDAH APT/CITY' || route === 'MAKKAH TO JEDDAH') {
      if (primaryHotel) {
        setDepartureDestination(primaryHotel);
      } else {
        setDepartureDestination('MKH');
      }
      setArrivalDestination(primaryKsaAirport);
    } else if (opt.defaultDeparture || opt.defaultArrival) {
      if (opt.defaultDeparture) setDepartureDestination(opt.defaultDeparture);
      if (opt.defaultArrival) setArrivalDestination(opt.defaultArrival);
    } else if (opt.routeName && opt.routeName.includes('-')) {
      const parts = opt.routeName.split('-');
      setDepartureDestination(parts[0].trim());
      setArrivalDestination(parts.slice(1).join('-').trim());
    } else if (opt.fromLocation || opt.toLocation) {
      if (opt.fromLocation) setDepartureDestination(opt.fromLocation);
      if (opt.toLocation) setArrivalDestination(opt.toLocation);
    }

    // Auto-fill currency and amount: SAR goes into Other Currency Amount, GBP into Price
    const sarAmount = Number(opt.price || 0);
    const savedRate = Number(localStorage.getItem('tms_catalog_exchange_rate')) || 4.8;
    const currentRate = Number(conversionRate) > 0 ? Number(conversionRate) : savedRate;

    setCurrency('GBP');
    setOtherCurrencyType('SAR');
    setOtherCurrencyAmount(String(sarAmount));
    setConversionRate(String(currentRate));
    setPrice((sarAmount / currentRate).toFixed(2));

    // Auto-fill Vendor automatically
    const basmaVendor = transportVendors.find((v: any) => v.name?.toLowerCase().includes('basma transport')) ||
                        transportVendors.find((v: any) => v.name?.toLowerCase().includes('basma'));

    if (opt.vendorId) {
      setVendorId(opt.vendorId);
    } else if (vendorId) {
      // Keep existing selected vendor
    } else if (basmaVendor) {
      setVendorId(basmaVendor.id);
    } else if (transportVendors.length > 0) {
      setVendorId(transportVendors[0].id);
    } else if (vendorsData && vendorsData.length > 0) {
      setVendorId(vendorsData[0].id);
    }

    toast.success(`Selected: ${opt.routeName} (${opt.vehicleName}) — ${opt.price} SAR${opt.vendorName ? ` • Vendor: ${opt.vendorName}` : ''}`);
  };

  // Fetch Vendors
  const { data: vendorsData, isLoading: isLoadingVendors } = useQuery({
    queryKey: ['vendors'],
    queryFn: async () => {
      const res = await apiClient.get('/vendors?limit=100');
      return res.data.data.items || [];
    },
    enabled: isOpen
  });

  // Filter vendors that are not flights/hotels (i.e. transport/other) and prioritize Basma Transport
  const transportVendors = useMemo(() => {
    const list = (vendorsData || []).filter((v: any) => {
      const type = v.vendorType?.toLowerCase() || '';
      return type !== 'flight' && type !== 'accommodation' && type !== 'hotel';
    });
    return [...list].sort((a: any, b: any) => {
      const aBasma = a.name?.toLowerCase().includes('basma transport') ? 2 : a.name?.toLowerCase().includes('basma') ? 1 : 0;
      const bBasma = b.name?.toLowerCase().includes('basma transport') ? 2 : b.name?.toLowerCase().includes('basma') ? 1 : 0;
      return bBasma - aBasma;
    });
  }, [vendorsData]);

  // Default vendor to Basma Transport when adding a new transport reservation
  useEffect(() => {
    if (isOpen && !transportToEdit && (!vendorId || vendorId === '') && transportVendors.length > 0) {
      const basma = transportVendors.find((v: any) => v.name?.toLowerCase().includes('basma transport')) ||
                    transportVendors.find((v: any) => v.name?.toLowerCase().includes('basma'));
      if (basma) {
        setVendorId(basma.id);
      }
    }
  }, [isOpen, transportToEdit, vendorId, transportVendors]);

  const handleAddFlight = (fn: string) => {
    if (!fn) return;
    const clean = fn.trim();
    if (!clean) return;
    if (selectedFlights.some(f => f.toUpperCase() === clean.toUpperCase())) {
      toast.info(`Flight ${clean} is already added`);
      return;
    }

    const updated = [...selectedFlights, clean];
    setSelectedFlights(updated);

    // Auto-fill route info from the added flight if fields are empty
    const matchedFlight = booking?.flightServices?.find(
      (f: any) => f.flightNo?.toUpperCase() === clean.toUpperCase()
    );
    if (matchedFlight) {
      if (!date) setDate(formatDateToInput(matchedFlight.date));

      const flightIdx = booking?.flightServices?.findIndex(
        (f: any) => f.flightNo?.toUpperCase() === clean.toUpperCase()
      );
      const isRet = flightIdx > 0;

      // If this is the first flight being selected, auto-fill destinations & times
      if (selectedFlights.length === 0) {
        setIsReturnFlight(isRet);
        const hotelName = bookingHotels[0] || '';
        const ksaAirport = isKsaAirport(matchedFlight.arrivedAt)
          ? matchedFlight.arrivedAt
          : isKsaAirport(matchedFlight.departedFrom)
          ? matchedFlight.departedFrom
          : primaryKsaAirport;

        if (isRet) {
          if (hotelName) setDepartureDestination(hotelName);
          setArrivalDestination(ksaAirport);
          if (!arrivalTime) setArrivalTime(matchedFlight.departTime || '');
        } else {
          setDepartureDestination(ksaAirport);
          if (hotelName) setArrivalDestination(hotelName);
          if (!departureTime) setDepartureTime(matchedFlight.arrivalTime || matchedFlight.departTime || '');
        }
      }
    }
  };

  const handleRemoveFlight = (idxToRemove: number) => {
    setSelectedFlights(prev => prev.filter((_, idx) => idx !== idxToRemove));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!vendorId || !vehicleType || !departureDestination || !arrivalDestination || !date) {
      toast.error('Please fill in all required fields (Vendor, Vehicle Type, Departure & Arrival destinations, Date)');
      return;
    }

    const finalFlightNo = selectedFlights.length > 0 ? selectedFlights.join(' / ') : null;

    setIsSubmitting(true);
    try {
      const payload = {
        vendorId,
        vehicleType,
        departureDestination,
        arrivalDestination,
        date: new Date(date).toISOString(),
        departureTime: departureTime || '',
        arrivalTime: arrivalTime || '',
        flightNo: finalFlightNo || null,
        passengerId: passengerId || null,
        passengerName: passengerName || null,
        price: Number(price) || 0,
        currency: currency || 'GBP',
        otherCurrencyAmount: otherCurrencyAmount ? Number(otherCurrencyAmount) : null,
        otherCurrencyType: otherCurrencyType || null,
        otherCurrency: otherCurrencyAmount ? String(otherCurrencyAmount) : (otherCurrencyType || null),
        conversionRate: conversionRate ? Number(conversionRate) : null,
        issueDate: issueDate ? new Date(issueDate).toISOString() : null,
        refundAmount: Number(refundAmount) || 0,
        fineAmount: Number(fineAmount) || 0,
        agentQuotedPrice: agentQuotedPrice ? Number(agentQuotedPrice) : null,
        confirmationNumber: confirmationNumber || null,
        lastCancellationDate: lastCancellationDate ? new Date(lastCancellationDate).toISOString() : null,
      };

      if (transportToEdit) {
        await apiClient.patch(`/bookings/${bookingId}/transports/${transportToEdit.id}`, payload);
        toast.success('Transport service updated successfully!');
      } else {
        await apiClient.post(`/bookings/${bookingId}/transports`, payload);
        toast.success('Transport service added successfully!');
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to save transport service');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Format flight display for select options
  const formatFlightOptionLabel = (f: any) => {
    const dateStr = f.date
      ? new Date(f.date).toLocaleDateString('en-US', { month: 'short', day: '2-digit' })
      : '';
    return `${f.flightNo} (${f.departedFrom} ➔ ${f.arrivedAt}${dateStr ? `, ${dateStr}` : ''})`;
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={transportToEdit ? 'Edit Transport Service' : 'Add Transport Service'}
      maxWidth="4xl"
    >
      {isLoadingVendors ? (
        <div className="flex flex-col items-center justify-center py-12 space-y-2">
          <Loader2 className="animate-spin text-primary w-8 h-8" />
          <p className="text-xs font-bold text-muted-foreground">Loading transport vendors...</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-6 font-sans text-xs max-h-[75vh] overflow-y-auto overflow-x-hidden px-1">
          
          {/* Section 1: Transport Service Details */}
          <div className="space-y-4">
            <h3 className="text-xs font-bold text-primary uppercase border-b border-border pb-1.5 tracking-wider">
              Transport Service Details
            </h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              
              {/* Quick Select from Official Rate Sheet Catalog */}
              <div className="col-span-1 md:col-span-2 p-3 bg-gradient-to-r from-emerald-500/10 via-background to-secondary/30 border border-emerald-500/30 rounded-xl space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded border border-emerald-500/30">
                      ⚡ 1448H RATE CATALOG
                    </span>
                    <span className="text-xs font-bold text-foreground">
                      Select Sector & Vehicle from Standard Sheet
                    </span>
                  </div>
                  <span className="text-[10px] text-muted-foreground">
                    Auto-populates Route, Vehicle, Price in SAR & Vendor
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {/* Step 1: Transport Type (Vehicle) */}
                  <div className="flex flex-col gap-1">
                    <label className="text-[10.5px] font-bold text-foreground flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <span className="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center text-[10px] font-bold">1</span>
                        <span>Transport / Vehicle Type</span>
                      </span>
                      {selectedCatalogVehicleType && (
                        <span className="text-[9.5px] font-medium text-emerald-600 dark:text-emerald-400">
                          {availableRoutesForVehicle.length} Routes
                        </span>
                      )}
                    </label>
                    <select
                      value={selectedCatalogVehicleType}
                      onChange={(e) => handleSelectCatalogVehicle(e.target.value)}
                      className="w-full text-xs py-2 px-3 bg-background border border-emerald-500/40 rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium cursor-pointer"
                    >
                      <option value="">
                        {availableVehicles.length > 0
                          ? `-- 1. Select Transport Type (${availableVehicles.length} Types) --`
                          : '-- Loading Transport Types... --'}
                      </option>
                      {availableVehicles.map((v) => (
                        <option key={v.name} value={v.name}>
                          {v.name} {v.capacity ? `(${v.capacity})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Step 2: Route / Sector for Selected Vehicle */}
                  <div className="flex flex-col gap-1">
                    <label className="text-[10.5px] font-bold text-foreground flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold ${selectedCatalogVehicleType ? 'bg-emerald-600 text-white' : 'bg-muted text-muted-foreground'}`}>2</span>
                        <span>Route / Sector</span>
                      </span>
                      {selectedCatalogTransportId && (
                        <button
                          type="button"
                          onClick={() => setSelectedCatalogTransportId('')}
                          className="text-[9.5px] text-muted-foreground hover:text-foreground underline"
                        >
                          Clear Selection
                        </button>
                      )}
                    </label>
                    <select
                      value={selectedCatalogTransportId}
                      disabled={!selectedCatalogVehicleType}
                      onChange={(e) => handleSelectCatalogTransport(e.target.value, selectedCatalogVehicleType)}
                      className={`w-full text-xs py-2 px-3 bg-background border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium cursor-pointer ${
                        !selectedCatalogVehicleType
                          ? 'opacity-60 cursor-not-allowed border-border'
                          : 'border-emerald-500/40'
                      }`}
                    >
                      <option value="">
                        {!selectedCatalogVehicleType
                          ? '← Select Transport Type first in Step 1'
                          : availableRoutesForVehicle.length > 0
                          ? `-- 2. Select Route (${availableRoutesForVehicle.length} Routes) --`
                          : '-- No routes available for this type --'}
                      </option>
                      {availableRoutesForVehicle.map((opt: any) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.routeName} — {opt.price} {opt.currency}{opt.vendorName ? ` [${opt.vendorName}]` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedCatalogTransportId && (() => {
                  const opt = catalogTransportOptions?.find((o: any) => o.id === selectedCatalogTransportId);
                  if (!opt) return null;
                  return (
                    <div className="p-2 bg-background/90 rounded-lg border border-border text-[11px] flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                      <span className="text-muted-foreground">
                        Sector: <strong className="text-foreground">{opt.routeName}</strong> | Vehicle: <strong className="text-foreground">{opt.vehicleName}</strong> | Price: <strong className="text-emerald-600 dark:text-emerald-400 font-bold">{opt.price} SAR</strong>
                      </span>
                      {opt.vendorName && (
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold text-[11px] flex items-center gap-1">
                          <Building2 className="w-3 h-3 inline" />
                          Assigned Vendor: <strong>{opt.vendorName}</strong>
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Transport Date */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Date *
                </label>
                <input
                  required
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Vehicle Type */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Vehicle Type *
                </label>
                <input
                  required
                  type="text"
                  placeholder="e.g. Hiace, GMC, Bus"
                  value={vehicleType}
                  list="catalog-vehicle-types"
                  onChange={(e) => {
                    const val = e.target.value;
                    setVehicleType(val);
                    const match = availableVehicles.find(
                      v => v.name.toLowerCase() === val.trim().toLowerCase()
                    );
                    if (match) {
                      handleSelectCatalogVehicle(match.name);
                    }
                  }}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
                <datalist id="catalog-vehicle-types">
                  {availableVehicles.map((v) => (
                    <option key={v.name} value={v.name} />
                  ))}
                </datalist>
              </div>

              {/* Departure Destination */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Departure Destination *
                  </label>
                  {(bookingHotels.length > 0 || bookingArrivalAirports.length > 0 || bookingDepartureAirports.length > 0) && (
                    <span className="text-[9px] text-muted-foreground italic">
                      Pick Hotel or Airport ➔
                    </span>
                  )}
                </div>
                <div className="relative flex items-center">
                  <input
                    required
                    type="text"
                    placeholder="e.g. Jeddah Airport or Hotel"
                    value={departureDestination}
                    onChange={(e) => setDepartureDestination(e.target.value)}
                    className={`w-full text-xs py-1.5 pl-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary ${
                      (bookingHotels.length > 0 || bookingArrivalAirports.length > 0 || bookingDepartureAirports.length > 0)
                        ? 'pr-[135px]'
                        : 'pr-3'
                    }`}
                  />
                  {(bookingHotels.length > 0 || bookingArrivalAirports.length > 0 || bookingDepartureAirports.length > 0) && (
                    <select
                      onChange={(e) => {
                        if (e.target.value) {
                          setDepartureDestination(e.target.value);
                        }
                      }}
                      className="absolute right-1.5 py-0.5 px-1 bg-secondary/90 border border-border rounded text-[9.5px] font-semibold text-foreground focus:outline-none cursor-pointer hover:bg-secondary transition-colors max-w-[125px] truncate"
                      defaultValue=""
                    >
                      <option value="" disabled>-- Pick Location --</option>
                      {bookingHotels.length > 0 ? (
                        <optgroup label="🏨 Booked Hotels">
                          {bookingHotels.map((h, i) => (
                            <option key={`h-${i}`} value={h}>
                              {h}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                      <optgroup label="✈️ Airport (KSA)">
                        {bookingArrivalAirports.map((apt, i) => (
                          <option key={`apt-arr-${i}`} value={apt}>
                            {apt}
                          </option>
                        ))}
                        {bookingDepartureAirports.map((apt, i) => (
                          <option key={`apt-dep-${i}`} value={apt}>
                            {apt}
                          </option>
                        ))}
                        <option value="JED">JED (Jeddah Airport)</option>
                        <option value="MED">MED (Madinah Airport)</option>
                      </optgroup>
                    </select>
                  )}
                </div>
              </div>

              {/* Arrival Destination */}
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Arrival Destination *
                  </label>
                  {(bookingHotels.length > 0 || bookingArrivalAirports.length > 0 || bookingDepartureAirports.length > 0) && (
                    <span className="text-[9px] text-muted-foreground italic">
                      Pick Hotel or Airport ➔
                    </span>
                  )}
                </div>
                <div className="relative flex items-center">
                  <input
                    required
                    type="text"
                    placeholder="e.g. Hotel from Booking or Airport"
                    value={arrivalDestination}
                    onChange={(e) => setArrivalDestination(e.target.value)}
                    className={`w-full text-xs py-1.5 pl-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary ${
                      (bookingHotels.length > 0 || bookingArrivalAirports.length > 0 || bookingDepartureAirports.length > 0)
                        ? 'pr-[135px]'
                        : 'pr-3'
                    }`}
                  />
                  {(bookingHotels.length > 0 || bookingArrivalAirports.length > 0 || bookingDepartureAirports.length > 0) && (
                    <select
                      onChange={(e) => {
                        if (e.target.value) {
                          setArrivalDestination(e.target.value);
                        }
                      }}
                      className="absolute right-1.5 py-0.5 px-1 bg-secondary/90 border border-border rounded text-[9.5px] font-semibold text-foreground focus:outline-none cursor-pointer hover:bg-secondary transition-colors max-w-[125px] truncate"
                      defaultValue=""
                    >
                      <option value="" disabled>-- Pick Location --</option>
                      {bookingHotels.length > 0 ? (
                        <optgroup label="🏨 Booked Hotels">
                          {bookingHotels.map((h, i) => (
                            <option key={`ah-${i}`} value={h}>
                              {h}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                      <optgroup label="✈️ Airport (KSA)">
                        {bookingArrivalAirports.map((apt, i) => (
                          <option key={`aapt-arr-${i}`} value={apt}>
                            {apt}
                          </option>
                        ))}
                        {bookingDepartureAirports.map((apt, i) => (
                          <option key={`aapt-dep-${i}`} value={apt}>
                            {apt}
                          </option>
                        ))}
                        <option value="JED">JED (Jeddah Airport)</option>
                        <option value="MED">MED (Madinah Airport)</option>
                      </optgroup>
                    </select>
                  )}
                </div>
              </div>

              {/* Departure Time */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Departure Time
                </label>
                <input
                  type="text"
                  placeholder="e.g. 2315 or 11:15 PM"
                  value={departureTime}
                  onChange={(e) => setDepartureTime(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Arrival Time */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Arrival Time
                </label>
                <input
                  type="text"
                  placeholder="e.g. 0230 or 02:30 AM"
                  value={arrivalTime}
                  onChange={(e) => setArrivalTime(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Flight Number Selector & Badges (Supports Multiple Flights) */}
              <div className="flex flex-col gap-1.5 col-span-1">
                <div className="flex items-center justify-between">
                  <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                    <span>Flight No(s)</span>
                    {selectedFlights.length > 0 && (
                      <span className="text-[10px] font-bold text-primary px-1.5 py-0.5 rounded bg-primary/10 border border-primary/20">
                        {selectedFlights.length} {selectedFlights.length === 1 ? 'Flight' : 'Flights'}
                      </span>
                    )}
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowCustomInput(prev => !prev)}
                    className="text-[10px] font-semibold text-primary hover:underline"
                  >
                    {showCustomInput ? 'Select from Booking' : '+ Custom Flight'}
                  </button>
                </div>

                {/* Selected Flight Badges */}
                {selectedFlights.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 p-2 bg-secondary/40 border border-border/80 rounded-lg">
                    {selectedFlights.map((fn, idx) => {
                      const matched = booking?.flightServices?.find(
                        (f: any) => f.flightNo?.toUpperCase() === fn.toUpperCase()
                      );
                      return (
                        <span
                          key={idx}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-background text-primary border border-primary/30 text-[11px] font-bold shadow-xs"
                        >
                          <Plane size={11} className="text-primary shrink-0" />
                          <span>{fn}</span>
                          {matched && (
                            <span className="text-[9.5px] font-medium text-muted-foreground">
                              ({matched.departedFrom} ➔ {matched.arrivedAt})
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveFlight(idx)}
                            className="ml-1 text-muted-foreground hover:text-rose-600 rounded p-0.5 transition-colors"
                            title="Remove flight"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                )}

                {/* Dropdown to add flight from booking */}
                {!showCustomInput ? (
                  <div className="relative">
                    <select
                      value=""
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__CUSTOM__') {
                          setShowCustomInput(true);
                        } else if (val) {
                          handleAddFlight(val);
                        }
                      }}
                      className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary cursor-pointer"
                    >
                      <option value="">
                        {selectedFlights.length === 0
                          ? '-- Select Booking Flight to Add --'
                          : '+ Add Another Flight from Booking...'}
                      </option>
                      {sortFlightsChronologically(booking?.flightServices || []).map((f: any) => {
                        const isAlreadySelected = selectedFlights.some(
                          sf => sf.toUpperCase() === f.flightNo?.toUpperCase()
                        );
                        return (
                          <option
                            key={f.id}
                            value={f.flightNo}
                            disabled={isAlreadySelected}
                          >
                            {formatFlightOptionLabel(f)} {isAlreadySelected ? '✓ (Added)' : ''}
                          </option>
                        );
                      })}
                      <option value="__CUSTOM__">+ Enter Custom Flight No...</option>
                    </select>
                  </div>
                ) : (
                  /* Custom flight text entry */
                  <div className="flex gap-1.5 items-center">
                    <input
                      type="text"
                      placeholder="e.g. TK 137 or SV 821"
                      value={customFlightInput}
                      onChange={(e) => setCustomFlightInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (customFlightInput.trim()) {
                            handleAddFlight(customFlightInput.trim());
                            setCustomFlightInput('');
                          }
                        }
                      }}
                      className="flex-1 text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (customFlightInput.trim()) {
                          handleAddFlight(customFlightInput.trim());
                          setCustomFlightInput('');
                        }
                      }}
                      className="px-3 py-1.5 bg-primary text-primary-foreground text-xs font-semibold rounded-lg hover:bg-primary/90 transition-colors shrink-0"
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowCustomInput(false);
                        setCustomFlightInput('');
                      }}
                      className="px-2 py-1.5 text-muted-foreground hover:text-foreground text-xs font-medium"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {selectedFlights.length > 1 && (
                  <p className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1">
                    <span>✓ Both flights ({selectedFlights.join(' & ')}) will be included on the Transport Voucher.</span>
                  </p>
                )}
              </div>

              {/* Passenger Selector */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Passenger Name
                </label>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Search or Select Passenger..."
                    value={passengerName}
                    onChange={(e) => {
                      setPassengerName(e.target.value);
                      setPassengerId('');
                    }}
                    className="w-full text-xs py-1.5 pr-8 pl-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                  />
                  {booking?.passengers?.length > 0 && (
                    <select
                      onChange={(e) => {
                        const selectedId = e.target.value;
                        const p = booking.passengers.find((pass: any) => pass.id === selectedId);
                        if (p) {
                          setPassengerId(p.id);
                          setPassengerName(`${p.firstName} ${p.lastName}`);
                        } else {
                          setPassengerId('');
                          setPassengerName('');
                        }
                      }}
                      className="absolute right-0 top-0 bottom-0 w-8 opacity-0 cursor-pointer z-10"
                      value=""
                    >
                      <option value="" disabled>Select</option>
                      {booking.passengers.map((p: any) => (
                        <option key={p.id} value={p.id}>
                          {p.firstName} {p.lastName} ({p.age || p.role})
                        </option>
                      ))}
                    </select>
                  )}
                  {/* Dropdown icon overlay */}
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none text-muted-foreground">
                    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6"/></svg>
                  </div>
                </div>
              </div>

              {/* Is Return Flight Toggle */}
              {selectedFlights.length > 0 && (
                <div className="flex items-center gap-2 col-span-2 py-1">
                  <input
                    type="checkbox"
                    id="isReturnFlight"
                    checked={isReturnFlight}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setIsReturnFlight(checked);
                      
                      const primaryFlightNo = selectedFlights[0];
                      const selectedFlight = booking?.flightServices?.find(
                        (f: any) => f.flightNo?.toUpperCase() === primaryFlightNo?.toUpperCase()
                      );
                      if (selectedFlight) {
                        const hotelName = bookingHotels[0] || '';
                        const ksaAirport = isKsaAirport(selectedFlight.arrivedAt)
                          ? selectedFlight.arrivedAt
                          : isKsaAirport(selectedFlight.departedFrom)
                          ? selectedFlight.departedFrom
                          : primaryKsaAirport;

                        if (checked) {
                          if (hotelName) setDepartureDestination(hotelName);
                          setArrivalDestination(ksaAirport);
                          setDepartureTime('');
                          setArrivalTime(selectedFlight.departTime || '');
                        } else {
                          setDepartureDestination(ksaAirport);
                          if (hotelName) setArrivalDestination(hotelName);
                          setDepartureTime(selectedFlight.arrivalTime || selectedFlight.departTime || '');
                          setArrivalTime('');
                        }
                      }
                    }}
                    className="rounded border-border text-primary focus:ring-primary w-3.5 h-3.5 cursor-pointer"
                  />
                  <label htmlFor="isReturnFlight" className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider cursor-pointer select-none">
                    This is a return flight transport (Hotel ➔ Airport)
                  </label>
                </div>
              )}

            </div>
          </div>

          {/* Section 2: Pricing & Reservation Information */}
          <div className="space-y-4">
            <h3 className="text-xs font-bold text-primary uppercase border-b border-border pb-1.5 tracking-wider">
              Pricing & Reservation Information
            </h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              
              {/* Price */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Price *
                </label>
                <input
                  required
                  type="number"
                  step="any"
                  disabled={isPriceDisabled}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className={`w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary ${
                    isPriceDisabled ? 'opacity-65 cursor-not-allowed bg-secondary/30' : ''
                  }`}
                />
                {isPriceDisabled && (
                  <span className="text-[9px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
                    🔒 Price can only be edited by Admin / Super Admin
                  </span>
                )}
              </div>

              {/* Agent Quoted Price */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Agent Quoted Price
                </label>
                <input
                  type="number"
                  step="any"
                  placeholder="0.00"
                  value={agentQuotedPrice}
                  onChange={(e) => setAgentQuotedPrice(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Confirmation Number */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Confirmation Number
                </label>
                <input
                  type="text"
                  placeholder="Enter Confirmation Number"
                  value={confirmationNumber}
                  onChange={(e) => setConfirmationNumber(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Last Cancellation Date */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Last Cancellation Date (Free Cancellation)
                </label>
                <input
                  type="date"
                  value={lastCancellationDate}
                  onChange={(e) => setLastCancellationDate(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Currency */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Currency
                </label>
                <select
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                >
                  <option value="GBP">GBP</option>
                  <option value="SAR">SAR</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                </select>
              </div>

              {/* Other Currency Type */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Other Currency Type
                </label>
                <select
                  value={otherCurrencyType}
                  onChange={(e) => setOtherCurrencyType(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                >
                  <option value="SAR">SAR</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                </select>
              </div>

              {/* Other Currency Amount */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Other Currency Amount
                </label>
                <input
                  type="number"
                  step="any"
                  placeholder="0.00"
                  value={otherCurrencyAmount}
                  onChange={(e) => {
                    const val = e.target.value;
                    setOtherCurrencyAmount(val);
                    const rate = Number(conversionRate) > 0 ? Number(conversionRate) : (Number(localStorage.getItem('tms_catalog_exchange_rate')) || 4.8);
                    if (val && rate > 0 && currency === 'GBP' && !isPriceDisabled) {
                      setPrice((Number(val) / rate).toFixed(2));
                    }
                  }}
                  className="text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Conversion Rate */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Conversion Rate
                </label>
                <input
                  type="number"
                  step="any"
                  placeholder="e.g. 4.8"
                  value={conversionRate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setConversionRate(val);
                    const rate = Number(val);
                    if (rate > 0 && otherCurrencyAmount && currency === 'GBP' && !isPriceDisabled) {
                      setPrice((Number(otherCurrencyAmount) / rate).toFixed(2));
                    }
                  }}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

            </div>
          </div>

          {/* Section 3: Financial & Administrative Details */}
          <div className="space-y-4">
            <h3 className="text-xs font-bold text-primary uppercase border-b border-border pb-1.5 tracking-wider">
              Financial & Administrative Details
            </h3>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              
              {/* Refund Amount */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Refund Amount
                </label>
                <input
                  type="number"
                  step="any"
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Fine Amount */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Fine Amount
                </label>
                <input
                  type="number"
                  step="any"
                  value={fineAmount}
                  onChange={(e) => setFineAmount(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Issue Date */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Issue Date
                </label>
                <input
                  type="date"
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                />
              </div>

              {/* Vendor */}
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                  Vendor *
                </label>
                <select
                  required
                  value={vendorId}
                  onChange={(e) => handleVendorChange(e.target.value)}
                  className="w-full text-xs py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary"
                >
                  <option value="">-- Select Transport Vendor --</option>
                  {transportVendors.map((v: any) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.vendorType || 'Transport'})
                    </option>
                  ))}
                  {/* Also render any other vendors so selected vendor is never unrepresented */}
                  {vendorsData
                    ?.filter((v: any) => !transportVendors.some((tv: any) => tv.id === v.id))
                    .map((v: any) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.vendorType || 'Vendor'})
                      </option>
                    ))}
                </select>
              </div>

            </div>
          </div>

          {/* Form Actions */}
          <div className="sticky -bottom-5 bg-card flex justify-end gap-3 py-3 px-5 border-t border-border -mx-5 z-10">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 border border-border text-foreground hover:bg-secondary rounded-lg font-bold transition-all disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-1 px-4 py-2 bg-primary text-primary-foreground hover:bg-primary/95 rounded-lg font-bold transition-all disabled:opacity-50"
            >
              {isSubmitting && <Loader2 className="animate-spin w-3 h-3" />}
              {transportToEdit ? 'Save Changes' : 'Add Transport'}
            </button>
          </div>

        </form>
      )}
    </Modal>
  );
}
