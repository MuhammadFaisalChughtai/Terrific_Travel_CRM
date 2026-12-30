import React, { useState, useEffect, useRef, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import Modal from "./Modal";
import { useAuthStore } from "../store/auth.store";
import { toast } from "sonner";
import {
  Loader2,
  Copy,
  Check,
  User,
  FileText,
  Trash2,
  Plus,
  Eye,
  ScanLine,
  Upload,
  X,
} from "lucide-react";
import Tesseract from "tesseract.js";
import { NationalitySelect } from "./NationalitySelect";

interface PassengerModalProps {
  isOpen: boolean;
  onClose: () => void;
  bookingId: string;
  onSuccess: () => void;
  passengerToEdit?: any | null;
  bookingPassengers?: any[];
}

const TITLES = ["Mr", "Mrs", "Ms", "Miss", "MSTR", "Dr", "Prof"];
const ROLES = ["Leader", "Family Member", "Passenger"];

function deriveAgeCategory(dob: string): string {
  if (!dob) return "";
  const birth = new Date(dob);
  if (isNaN(birth.getTime())) return "";
  const today = new Date();
  let years = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) years--;
  if (years < 2) return "Infant (0-2)";
  if (years < 12) return "Child (2-12)";
  if (years < 15) return "Youth (12-15)";
  return "Adult (15+)";
}

function ageBadgeColor(cat: string) {
  if (cat.startsWith("Infant"))
    return "bg-pink-100 text-pink-700 border-pink-200";
  if (cat.startsWith("Child"))
    return "bg-blue-100 text-blue-700 border-blue-200";
  if (cat.startsWith("Youth"))
    return "bg-amber-100 text-amber-700 border-amber-200";
  return "bg-emerald-100 text-emerald-700 border-emerald-200";
}

function fmt(iso?: string | null) {
  return iso ? iso.substring(0, 10) : "";
}

// ─── Passport OCR helpers (identical logic to PassengerForm) ─────────────────

const countryCodeMap: Record<string, string> = {
  GBR: "United Kingdom",
  USA: "United States",
  CAN: "Canada",
  AUS: "Australia",
  NZL: "New Zealand",
  IND: "India",
  PAK: "Pakistan",
  BGD: "Bangladesh",
  LKA: "Sri Lanka",
  ZAF: "South Africa",
  FRA: "France",
  DEU: "Germany",
  ITA: "Italy",
  ESP: "Spain",
  PRT: "Portugal",
  NLD: "Netherlands",
  BEL: "Belgium",
  CHE: "Switzerland",
  SWE: "Sweden",
  NOR: "Norway",
  DNK: "Denmark",
  FIN: "Finland",
  IRL: "Ireland",
  POL: "Poland",
  TUR: "Turkey",
  ARE: "United Arab Emirates",
  SAU: "Saudi Arabia",
  SGP: "Singapore",
  MYS: "Malaysia",
  HKG: "Hong Kong",
  CHN: "China",
  JPN: "Japan",
  KOR: "South Korea",
  THA: "Thailand",
  VNM: "Vietnam",
  PHL: "Philippines",
  IDN: "Indonesia",
  BRA: "Brazil",
  MEX: "Mexico",
  ARG: "Argentina",
  EGY: "Egypt",
  NGA: "Nigeria",
  KEN: "Kenya",
};

function cleanOcrDigits(str: string): string {
  return str
    .replace(/[OQ]/g, "0")
    .replace(/[IL]/g, "1")
    .replace(/Z/g, "2")
    .replace(/S/g, "5")
    .replace(/B/g, "8")
    .replace(/G/g, "6")
    .replace(/[^0-9]/g, "");
}

function parsePassportOcr(text: string) {
  const parseOcrDate = (str: string): Date | null => {
    if (!str) return null;
    const cleanStr = str.trim().toUpperCase();

    const monthNames = [
      "JAN",
      "FEB",
      "MAR",
      "APR",
      "MAY",
      "JUN",
      "JUL",
      "AUG",
      "SEP",
      "OCT",
      "NOV",
      "DEC",
    ];
    const alphaMatch = cleanStr.match(
      /^(\d{1,2})\s*([A-Z]{3,9})(?:\s*\/[A-Z]{3,9})?\s*(\d{2,4})/,
    );
    if (alphaMatch) {
      const day = parseInt(alphaMatch[1], 10);
      const monthStr = alphaMatch[2].substring(0, 3);
      let yy = parseInt(alphaMatch[3], 10);
      const monthIndex = monthNames.indexOf(monthStr);
      if (monthIndex !== -1 && day >= 1 && day <= 31) {
        if (yy < 100) {
          const currentYear = new Date().getFullYear() % 100;
          yy = yy > currentYear + 15 ? 1900 + yy : 2000 + yy;
        }
        return new Date(Date.UTC(yy, monthIndex, day));
      }
    }

    const numericMatch = cleanStr.match(
      /^(\d{2,4})[./-]\s*(\d{1,2})[./-]\s*(\d{2,4})/,
    );
    if (numericMatch) {
      let p1 = parseInt(numericMatch[1], 10);
      let p2 = parseInt(numericMatch[2], 10);
      let p3 = parseInt(numericMatch[3], 10);

      let year = 0,
        month = 0,
        day = 0;
      if (p1 > 31) {
        year = p1;
        month = p2;
        day = p3;
      } else {
        day = p1;
        month = p2;
        year = p3;
      }

      if (year < 100) {
        const currentYear = new Date().getFullYear() % 100;
        year = year > currentYear + 15 ? 1900 + year : 2000 + year;
      }

      const monthIndex = month - 1;
      if (monthIndex >= 0 && monthIndex < 12 && day >= 1 && day <= 31) {
        return new Date(Date.UTC(year, monthIndex, day));
      }
    }

    return null;
  };

  const result: {
    passportNumber?: string;
    nationality?: string;
    firstName?: string;
    lastName?: string;
    dateOfBirth?: string;
    passportExpiryDate?: string;
    passportIssuingCountry?: string;
  } = {};

  // Clean lines
  const lines = text
    .split("\n")
    .map((line) => line.replace(/\s+/g, "").toUpperCase())
    .filter((line) => line.length > 15);

  let mrzLine1 = "";
  let mrzLine2 = "";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Normalize potential chevron misreads
    let normalized = line
      .replace(/[{}[\]()|\\/*]/g, "<")
      .replace(/K{2,}/g, (match) => "<".repeat(match.length));

    // Sometimes a single 'K' at index 1 is a misread chevron in 'P<'
    if (
      normalized.startsWith("PK") ||
      normalized.startsWith("PX") ||
      normalized.startsWith("PC")
    ) {
      normalized = "P<" + normalized.substring(2);
    }

    const chevronCount = (normalized.match(/</g) || []).length;
    const isPLine =
      normalized.startsWith("P<") ||
      normalized.includes("P<") ||
      /^[PIOQ<]/.test(normalized);

    if (
      normalized.length >= 30 &&
      (chevronCount >= 5 || normalized.includes("P<")) &&
      isPLine
    ) {
      let startIdx = normalized.indexOf("P<");
      if (startIdx === -1) {
        const matchP = normalized.match(/P[A-Z<]{10,}/);
        if (matchP && matchP.index !== undefined) {
          startIdx = matchP.index;
        } else {
          startIdx = 0;
        }
      }

      mrzLine1 = normalized.substring(startIdx);

      // Look for mrzLine2 in the next few lines
      for (let j = i + 1; j <= Math.min(i + 2, lines.length - 1); j++) {
        const nextLine = lines[j];
        const normalizedNext = nextLine
          .replace(/[{}[\]()|\\/*]/g, "<")
          .replace(/K{2,}/g, (match) => "<".repeat(match.length));
        if (normalizedNext.length >= 30) {
          mrzLine2 = normalizedNext.substring(
            Math.min(startIdx, normalizedNext.length - 1),
          );
          break;
        }
      }
      break;
    }
  }

  if (mrzLine1 && mrzLine2) {
    console.log("PassengerModal OCR — MRZ Line 1:", mrzLine1);
    console.log("PassengerModal OCR — MRZ Line 2:", mrzLine2);

    try {
      const countryCode = mrzLine1.substring(2, 5).replace(/</g, "");
      result.passportIssuingCountry =
        countryCodeMap[countryCode] || countryCode;
      result.nationality = countryCodeMap[countryCode] || countryCode;

      const namePart = mrzLine1.substring(5);
      const nameSplit = namePart.split("<<");
      if (nameSplit.length >= 2) {
        result.lastName = nameSplit[0].replace(/</g, " ").trim();
        result.firstName = nameSplit[1].split("<")[0].replace(/</g, " ").trim();
      }

      const passportNo = mrzLine2.substring(0, 9).replace(/</g, "");
      if (passportNo) result.passportNumber = passportNo;

      const dobStr = cleanOcrDigits(mrzLine2.substring(13, 19));
      if (dobStr.length === 6) {
        const yy = parseInt(dobStr.substring(0, 2), 10);
        const mm = parseInt(dobStr.substring(2, 4), 10) - 1;
        const dd = parseInt(dobStr.substring(4, 6), 10);
        const currentYear = new Date().getFullYear() % 100;
        const year = yy > currentYear + 10 ? 1900 + yy : 2000 + yy;
        const dobDate = new Date(Date.UTC(year, mm, dd));
        if (!isNaN(dobDate.getTime())) {
          result.dateOfBirth = dobDate.toISOString().substring(0, 10);
        }
      }

      const expStr = cleanOcrDigits(mrzLine2.substring(21, 27));
      if (expStr.length === 6) {
        const yy = parseInt(expStr.substring(0, 2), 10);
        const mm = parseInt(expStr.substring(2, 4), 10) - 1;
        const dd = parseInt(expStr.substring(4, 6), 10);
        const year = 2000 + yy;
        const expDate = new Date(Date.UTC(year, mm, dd));
        if (!isNaN(expDate.getTime())) {
          result.passportExpiryDate = expDate.toISOString().substring(0, 10);
        }
      }
    } catch (e) {
      console.error("PassengerModal OCR — MRZ parse error:", e);
    }
  }

  // Fallback regex-based extraction from raw text if MRZ parsing yielded nothing or is incomplete
  const cleanRawText = text.replace(/\s+/g, " ");

  if (!result.passportNumber) {
    const pNoMatch = cleanRawText.match(
      /(?:passport|doc|document|passeport)\s*(?:no|number|num)?\s*[:.-]?\s*([A-Z0-9]{8,9})/i,
    );
    if (pNoMatch) {
      result.passportNumber = pNoMatch[1].toUpperCase();
    } else {
      // Find 9-digit passport number word (must contain at least one digit to avoid labels like "SIGNATURE")
      const words = text.split(/\s+/);
      for (const word of words) {
        const cleanWord = word.replace(/[^A-Z0-9]/gi, "");
        if (/^[A-Z0-9]{9}$/i.test(cleanWord) && /\d/.test(cleanWord)) {
          result.passportNumber = cleanWord.toUpperCase();
          break;
        }
      }
    }
  }

  // Parse lines for labeled fields
  const rawLines = text.split("\n");
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].toUpperCase();

    // A line is only a surname line if it doesn't contain given names descriptors to prevent overlap
    const isSurnameLine =
      (line.includes("SURNAME") ||
        line.includes("NOM") ||
        line.includes("SURNAME/NOM")) &&
      !(
        line.includes("GIVEN") ||
        line.includes("PRÉNOM") ||
        line.includes("PRENOM") ||
        line.includes("PRÉ-NOM")
      );

    if (isSurnameLine) {
      if (i + 1 < rawLines.length) {
        const cleanName = rawLines[i + 1]
          .split(/\s+/)[0]
          .replace(/[^A-Z]/gi, "");
        if (cleanName.length > 2) {
          result.lastName = cleanName.toUpperCase();
        }
      }
    }

    if (
      line.includes("GIVEN") ||
      line.includes("PRÉNOM") ||
      line.includes("PRENOM") ||
      line.includes("GIVEN NAMES")
    ) {
      if (i + 1 < rawLines.length) {
        const cleanName = rawLines[i + 1]
          .split(/\s+/)[0]
          .replace(/[^A-Z]/gi, "");
        if (cleanName.length > 2) {
          result.firstName = cleanName.toUpperCase();
        }
      }
    }

    if (
      line.includes("NATIONALITY") ||
      line.includes("NATIONALITÉ") ||
      line.includes("NATIONALITE")
    ) {
      if (i + 1 < rawLines.length) {
        const cleanNat = rawLines[i + 1]
          .split(/[|]/)[0]
          .replace(/[^A-Z\s]/gi, "")
          .trim();
        if (cleanNat.length > 3) {
          if (
            cleanNat.toUpperCase().includes("BRITISH") ||
            cleanNat.toUpperCase().includes("UNITED KINGDOM") ||
            cleanNat.toUpperCase().includes("GBR")
          ) {
            result.passportIssuingCountry = "United Kingdom";
            result.nationality = "United Kingdom";
          } else {
            result.nationality = cleanNat;
            result.passportIssuingCountry = cleanNat;
          }
        }
      }
    }

    if (
      line.includes("DATE OF BIRTH") ||
      line.includes("NAISSANCE") ||
      line.includes("BIRTH")
    ) {
      if (i + 1 < rawLines.length) {
        const dobDate = parseOcrDate(rawLines[i + 1]);
        if (dobDate) {
          result.dateOfBirth = dobDate.toISOString().substring(0, 10);
        }
      }
    }

    if (line.includes("EXPIRY") || line.includes("EXPIRATION")) {
      if (i + 1 < rawLines.length) {
        const expDate = parseOcrDate(rawLines[i + 1]);
        if (expDate) {
          result.passportExpiryDate = expDate.toISOString().substring(0, 10);
        }
      }
    }
  }

  // ParseDateFromText helper as additional fallback
  const parseDateFromText = (labelText: string): string | undefined => {
    const regex = new RegExp(
      `(?:${labelText})\\s*[:.-]?\\s*(?:DATE\\s*OF\\s*)?\\s*(\\d{1,2}[/-]\\d{1,2}[/-]\\d{2,4}|\\d{1,2}\\s+[A-Z]{3,10}\\s+\\d{2,4}|\\d{4}[/-]\\d{1,2}[/-]\\d{1,2})`,
      "i",
    );
    const match = cleanRawText.match(regex);
    if (match) {
      const dateStr = match[1];
      const parsedDate = parseOcrDate(dateStr);
      if (parsedDate) {
        return parsedDate.toISOString().substring(0, 10);
      }
    }
    return undefined;
  };

  if (!result.passportExpiryDate) {
    result.passportExpiryDate = parseDateFromText(
      "EXPIRY|EXP|VALID\\s+UNTIL|VAL",
    );
  }
  if (!result.dateOfBirth) {
    result.dateOfBirth = parseDateFromText("BIRTH|DOB|BORN");
  }

  return result;
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function PassengerModal({
  isOpen,
  onClose,
  bookingId,
  onSuccess,
  passengerToEdit = null,
  bookingPassengers = [],
}: PassengerModalProps) {
  const isEdit = !!passengerToEdit;

  // Personal info
  const [title, setTitle] = useState("Mr");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [email, setEmail] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [nationality, setNationality] = useState("");
  const [passportNumber, setPassportNumber] = useState("");
  const [passportExpiryDate, setPassportExpiryDate] = useState("");
  const [passportIssuingCountry, setPassportIssuingCountry] = useState("");
  const [eticket, setEticket] = useState("");
  const [specialAssistance, setSpecialAssistance] = useState("");
  const [airlineEtickets, setAirlineEtickets] = useState<Record<string, any>>({});
  const [role, setRole] = useState("Passenger");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [isSendingEmail, setIsSendingEmail] = useState(false);
  const [addMode, setAddMode] = useState<"link" | "manual">("link");
  const [collectPassport, setCollectPassport] = useState(true);
  const [collectAdditional, setCollectAdditional] = useState(false);

  // Query booking details to detect flight services / airlines
  const { data: bookingData } = useQuery({
    queryKey: ["booking", bookingId],
    queryFn: async () => {
      if (!bookingId) return null;
      const res = await apiClient.get(`/bookings/${bookingId}`);
      return res.data?.data || null;
    },
    enabled: isOpen && !!bookingId,
  });

  interface SectorBindingItem {
    key: string;
    airlineName: string;
    pnr: string;
    routeSummary: string;
  }

  const availableSectors = useMemo<SectorBindingItem[]>(() => {
    if (!bookingData?.flightServices || bookingData.flightServices.length === 0) {
      return [];
    }

    const airlinesDict: Record<string, string> = {
      TK: "Turkish Airlines",
      SV: "Saudi Arabian Airlines",
      EK: "Emirates",
      QR: "Qatar Airways",
      EY: "Etihad Airways",
      WY: "Oman Air",
      GF: "Gulf Air",
      BA: "British Airways",
      KU: "Kuwait Airways",
      MS: "EgyptAir",
      PK: "Pakistan International Airlines",
      AI: "Air India",
      FZ: "Flydubai",
      G9: "Air Arabia",
      XY: "Flynas",
      PA: "Airblue",
      ER: "Serene Air",
      NL: "Shaheen Air",
      PC: "Pegasus Airlines",
      BG: "Biman Bangladesh Airlines",
      J9: "Jazeera Airways",
    };

    const extractCode = (str?: string) => {
      if (!str) return "";
      const match = str.match(/\(([^)]+)\)/);
      return match ? match[1].toUpperCase() : str.trim().toUpperCase();
    };

    // Group flights by airline + PNR (or sector route if PNR is absent)
    const groups: { [groupKey: string]: any[] } = {};
    bookingData.flightServices.forEach((fs: any, idx: number) => {
      const flightCode = fs.flightNo ? fs.flightNo.trim().substring(0, 2).toUpperCase() : "";
      const airlineName = airlinesDict[flightCode] || (flightCode ? `${flightCode} Air` : "Airline Partner");
      const rawPnr = (fs.pnr || "").trim().toUpperCase();
      const pnrKey = rawPnr && rawPnr !== "PENDING" && rawPnr !== "N/A" ? rawPnr : "";

      const groupKey = pnrKey ? `${airlineName}___${pnrKey}` : `${airlineName}___SEC_${idx}`;
      if (!groups[groupKey]) groups[groupKey] = [];
      groups[groupKey].push({ ...fs, airlineName, pnrKey });
    });

    const totalGroups = Object.keys(groups).length;

    return Object.entries(groups).map(([_, flights]) => {
      const first = flights[0];
      const airlineName = first.airlineName;
      const pnr = first.pnrKey;

      let routeSummary = "";
      if (flights.length === 1) {
        const dep = extractCode(first.departedFrom);
        const arr = extractCode(first.arrivedAt);
        routeSummary = dep && arr ? `${dep} → ${arr}` : (first.departedFrom || first.arrivedAt || "Route");
      } else {
        const points: string[] = [];
        flights.forEach((f: any, i: number) => {
          const dep = extractCode(f.departedFrom);
          const arr = extractCode(f.arrivedAt);
          if (i === 0 && dep) points.push(dep);
          if (arr) points.push(arr);
        });
        routeSummary = points.join(" → ");
      }

      let key = airlineName;
      const sameAirlineCount = Object.keys(groups).filter((k) => k.startsWith(`${airlineName}___`)).length;
      if (sameAirlineCount > 1 || totalGroups > 1) {
        if (pnr) {
          key = `${airlineName} (${routeSummary} · PNR: ${pnr})`;
        } else {
          key = `${airlineName} (${routeSummary})`;
        }
      }

      return {
        key,
        airlineName,
        pnr,
        routeSummary,
      };
    });
  }, [bookingData?.flightServices]);

  const availableAirlines = useMemo(() => {
    return Array.from(new Set(availableSectors.map((s) => s.airlineName)));
  }, [availableSectors]);

  // Passport scan state
  const [passportScanKey, setPassportScanKey] = useState<string | null>(null);
  const [isOcrRunning, setIsOcrRunning] = useState(false);
  const [isUploadingPassport, setIsUploadingPassport] = useState(false);
  const [isDeletingPassport, setIsDeletingPassport] = useState(false);
  const passportFileRef = useRef<HTMLInputElement>(null);

  // Additional documents state
  const [documents, setDocuments] = useState<any[]>([]);
  const [docTitle, setDocTitle] = useState("");
  const [docDesc, setDocDesc] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [isAddingDoc, setIsAddingDoc] = useState(false);
  const docFileRef = useRef<HTMLInputElement>(null);

  // Local files/docs state for creation mode
  const [localPassportFile, setLocalPassportFile] = useState<File | null>(null);
  const [localDocuments, setLocalDocuments] = useState<any[]>([]);

  // Sub-modals visibility states
  const [isPassportScanModalOpen, setIsPassportScanModalOpen] = useState(false);
  const [isDocsModalOpen, setIsDocsModalOpen] = useState(false);

  // Passenger search states
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  const leaderPassenger = bookingPassengers?.find((p) => p.role === "Leader");
  const leaderEmail = leaderPassenger?.email || "";
  const leaderPhone = leaderPassenger?.phoneNumber || "";

  const ageCategory = deriveAgeCategory(dateOfBirth);

  useEffect(() => {
    if (isOpen) {
      setSearchQuery("");
      setSearchResults([]);
      setIsSearching(false);
      setShowSearchResults(false);
      if (passengerToEdit) {
        setTitle(passengerToEdit.title || "Mr");
        setFirstName(passengerToEdit.firstName || "");
        setLastName(passengerToEdit.lastName || "");
        setDateOfBirth(fmt(passengerToEdit.dateOfBirth));
        setEmail(passengerToEdit.email || "");
        setPhoneNumber(passengerToEdit.phoneNumber || "");
        setNationality(passengerToEdit.nationality || "");
        setPassportNumber(passengerToEdit.passportNumber || "");
        setPassportExpiryDate(fmt(passengerToEdit.passportExpiryDate));
        setPassportIssuingCountry(passengerToEdit.passportIssuingCountry || "");
        const rawEticket = passengerToEdit.eticket || passengerToEdit.ticketNo || "";
        setEticket(rawEticket);
        setSpecialAssistance(passengerToEdit.specialAssistance || "");
        if (rawEticket && rawEticket.trim().startsWith("{") && rawEticket.trim().endsWith("}")) {
          try {
            const parsed = JSON.parse(rawEticket);
            const res: Record<string, { eticket: string; pnr: string }> = {};
            Object.keys(parsed).forEach((k) => {
              const val = parsed[k];
              if (typeof val === "object" && val !== null) {
                res[k] = { eticket: val.eticket || "", pnr: val.pnr || "" };
              } else if (typeof val === "string") {
                res[k] = { eticket: val, pnr: "" };
              }
            });
            setAirlineEtickets(parsed);
          } catch (e) {
            setAirlineEtickets({});
          }
        } else {
          setAirlineEtickets({});
        }
        setRole(passengerToEdit.role || "Passenger");
        setCollectPassport(passengerToEdit.collectPassport !== false);
        setCollectAdditional(!!passengerToEdit.collectAdditional);
        setPassportScanKey(passengerToEdit.passportScanKey || null);
        setDocuments(passengerToEdit.documents || []);
        setLocalPassportFile(null);
        setLocalDocuments([]);
      } else {
        setTitle("Mr");
        setFirstName("");
        setLastName("");
        setDateOfBirth("");
        setEmail("");
        setPhoneNumber("");
        setNationality("");
        setPassportNumber("");
        setPassportExpiryDate("");
        setPassportIssuingCountry("");
        setEticket("");
        setSpecialAssistance("");
        setAirlineEtickets({});
        setRole("Passenger");
        setAddMode("link");
        setCollectPassport(true);
        setCollectAdditional(false);
        setPassportScanKey(null);
        setDocuments([]);
        setLocalPassportFile(null);
        setLocalDocuments([]);
      }
      setLinkCopied(false);
      setDocTitle("");
      setDocDesc("");
      setDocFile(null);
      setIsPassportScanModalOpen(false);
      setIsDocsModalOpen(false);
    }
  }, [isOpen, passengerToEdit]);

  // Click outside search container listener
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setShowSearchResults(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  // Autofill leader email & phone for family members
  useEffect(() => {
    if (role === "Family Member") {
      if (!email && leaderEmail) {
        setEmail(leaderEmail);
      }
      if (!phoneNumber && leaderPhone) {
        setPhoneNumber(leaderPhone);
      }
    }
  }, [role, leaderEmail, leaderPhone]);

  // ─── Passenger Search Handlers ─────────────────────────────────────────────

  const handlePassengerSearch = async (query: string) => {
    setSearchQuery(query);
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setShowSearchResults(false);
      return;
    }
    setIsSearching(true);
    setShowSearchResults(true);
    try {
      const res = await apiClient.get(
        `/bookings/passengers/global-search?q=${encodeURIComponent(trimmed)}`,
      );
      setSearchResults(res.data.data || []);
    } catch (err) {
      console.error("Failed to search passengers:", err);
    } finally {
      setIsSearching(false);
    }
  };

  const handleSelectSearchedPassenger = (p: any) => {
    setTitle(p.title || "Mr");
    setFirstName(p.firstName || "");
    setLastName(p.lastName || "");
    setDateOfBirth(p.dateOfBirth ? fmt(p.dateOfBirth) : "");
    setEmail(p.email || "");
    setPhoneNumber(p.phoneNumber || "");
    setNationality(p.nationality || "");
    setPassportNumber(p.passportNumber || "");
    setPassportExpiryDate(
      p.passportExpiryDate ? fmt(p.passportExpiryDate) : "",
    );
    setPassportIssuingCountry(p.passportIssuingCountry || "");

    // Hide search results and query
    setSearchQuery("");
    setSearchResults([]);
    setShowSearchResults(false);
    toast.success("Passenger details imported!");
  };

  // ─── OCR autofill ──────────────────────────────────────────────────────────

  const autofillFromOcr = (fields: Record<string, string>) => {
    if (fields.firstName) setFirstName(fields.firstName);
    if (fields.lastName) setLastName(fields.lastName);
    if (fields.nationality) setNationality(fields.nationality);
    if (fields.passportNumber)
      setPassportNumber(fields.passportNumber.toUpperCase());
    if (fields.passportExpiryDate)
      setPassportExpiryDate(fields.passportExpiryDate);
    if (fields.passportIssuingCountry)
      setPassportIssuingCountry(fields.passportIssuingCountry);
    if (fields.dateOfBirth) setDateOfBirth(fields.dateOfBirth);
  };

  const runOcr = async (file: File) => {
    if (file.type === "application/pdf") {
      toast.info(
        "OCR autofill works with image files (JPEG/PNG). PDF uploaded successfully but fields won't be auto-filled.",
      );
      return;
    }
    setIsOcrRunning(true);
    const toastId = toast.loading("Scanning passport with OCR…");
    try {
      const result = await Tesseract.recognize(file, "eng", {
        logger: (m) => {
          if (m.status === "recognizing text") {
            toast.loading(`OCR scanning: ${Math.round(m.progress * 100)}%`, {
              id: toastId,
            });
          }
        },
      });
      const rawText = result.data.text;
      const parsed = parsePassportOcr(rawText);
      const hasFields = Object.values(parsed).some((v) => v && v.trim() !== "");
      if (hasFields) {
        autofillFromOcr(parsed);
        toast.success("Passport fields autofilled from scan!", { id: toastId });
      } else {
        toast.info(
          "OCR completed but no fields detected. Please enter manually.",
          { id: toastId },
        );
      }
    } catch (err) {
      console.error("OCR error:", err);
      toast.error("OCR scan failed.", { id: toastId });
    } finally {
      setIsOcrRunning(false);
    }
  };

  // ─── Passport scan upload ───────────────────────────────────────────────────

  const handlePassportFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file || !passengerToEdit?.id) return;

    setIsUploadingPassport(true);
    const toastId = toast.loading("Uploading passport scan…");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await apiClient.post(
        `/bookings/${bookingId}/passengers/${passengerToEdit.id}/passport-scan`,
        form,
        { headers: { "Content-Type": "multipart/form-data" } },
      );
      setPassportScanKey(res.data.data.passportScanKey);
      toast.success("Passport scan uploaded!", { id: toastId });
      // Run OCR on the uploaded image
      if (file.type.startsWith("image/")) {
        await runOcr(file);
      }
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Upload failed", {
        id: toastId,
      });
    } finally {
      setIsUploadingPassport(false);
      if (passportFileRef.current) passportFileRef.current.value = "";
    }
  };

  const handleViewPassportScan = () => {
    if (!passengerToEdit?.id) return;
    const token = useAuthStore.getState().accessToken;
    window.open(
      `${apiClient.defaults.baseURL}/bookings/${bookingId}/passengers/${passengerToEdit.id}/passport-scan?token=${token}`,
      "_blank",
    );
  };

  const handleDeletePassportScan = async () => {
    if (!passengerToEdit?.id || !window.confirm("Remove passport scan?"))
      return;
    setIsDeletingPassport(true);
    try {
      await apiClient.delete(
        `/bookings/${bookingId}/passengers/${passengerToEdit.id}/passport-scan`,
      );
      setPassportScanKey(null);
      toast.success("Passport scan removed");
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to remove scan");
    } finally {
      setIsDeletingPassport(false);
    }
  };

  // ─── Additional documents ───────────────────────────────────────────────────

  const handleAddDocument = async () => {
    if (!docTitle.trim()) {
      toast.error("Document title is required");
      return;
    }
    if (!passengerToEdit?.id) {
      toast.error("Save the passenger first before adding documents");
      return;
    }

    setIsAddingDoc(true);
    const toastId = toast.loading("Adding document…");
    try {
      const form = new FormData();
      form.append("title", docTitle.trim());
      if (docDesc.trim()) form.append("description", docDesc.trim());
      if (docFile) form.append("file", docFile);

      const res = await apiClient.post(
        `/bookings/${bookingId}/passengers/${passengerToEdit.id}/documents`,
        form,
        { headers: { "Content-Type": "multipart/form-data" } },
      );
      setDocuments((prev) => [...prev, res.data.data]);
      setDocTitle("");
      setDocDesc("");
      setDocFile(null);
      if (docFileRef.current) docFileRef.current.value = "";
      toast.success("Document added!", { id: toastId });
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to add document", {
        id: toastId,
      });
    } finally {
      setIsAddingDoc(false);
    }
  };

  const handleViewDocument = (docId: string) => {
    const token = useAuthStore.getState().accessToken;
    window.open(
      `${apiClient.defaults.baseURL}/bookings/${bookingId}/documents/${docId}/file?token=${token}`,
      "_blank",
    );
  };

  const handleDeleteDocument = async (docId: string) => {
    if (!window.confirm("Remove this document?")) return;
    try {
      await apiClient.delete(`/bookings/${bookingId}/documents/${docId}`);
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      toast.success("Document removed");
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to remove document");
    }
  };

  // ─── Main form submit ───────────────────────────────────────────────────────

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !lastName.trim()) {
      toast.error("First and last name are required");
      return;
    }
    if (!email.trim()) {
      toast.error("Email is required");
      return;
    }
    setIsSubmitting(true);
    try {
      if (isEdit) {
        const payload = {
          title,
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          dateOfBirth: dateOfBirth || null,
          email: email.trim(),
          phoneNumber: phoneNumber || null,
          nationality: nationality || null,
          passportNumber: passportNumber || null,
          passportExpiryDate: passportExpiryDate || null,
          passportIssuingCountry: passportIssuingCountry || null,
          eticket: eticket || null,
          specialAssistance: specialAssistance.trim() || null,
          role,
          collectPassport,
          collectAdditional,
        };
        await apiClient.patch(
          `/bookings/${bookingId}/passengers/${passengerToEdit.id}`,
          payload,
        );
        toast.success("Passenger updated");
      } else {
        if (addMode === "link") {
          const payload = {
            title,
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            email: email.trim(),
            eticket: eticket || null,
            specialAssistance: specialAssistance.trim() || null,
            role,
            collectPassport,
            collectAdditional,
          };
          const res = await apiClient.post(
            `/bookings/${bookingId}/passengers`,
            payload,
          );
          const newPassenger = res.data.data;
          await apiClient.post(
            `/bookings/${bookingId}/passengers/${newPassenger.id}/send-link`,
          );
          toast.success("Passenger added and request link emailed!");
        } else {
          const payload = {
            title,
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            dateOfBirth: dateOfBirth || null,
            email: email.trim(),
            phoneNumber: phoneNumber || null,
            nationality: nationality || null,
            passportNumber: passportNumber || null,
            passportExpiryDate: passportExpiryDate || null,
            passportIssuingCountry: passportIssuingCountry || null,
            eticket: eticket || null,
            specialAssistance: specialAssistance.trim() || null,
            role,
            collectPassport,
            collectAdditional,
          };
          const res = await apiClient.post(
            `/bookings/${bookingId}/passengers`,
            payload,
          );
          const newPassenger = res.data.data;

          // Upload passport scan if selected
          if (localPassportFile) {
            try {
              const form = new FormData();
              form.append("file", localPassportFile);
              await apiClient.post(
                `/bookings/${bookingId}/passengers/${newPassenger.id}/passport-scan`,
                form,
                { headers: { "Content-Type": "multipart/form-data" } },
              );
            } catch (pErr) {
              console.error("Failed to upload passport scan:", pErr);
              toast.error(
                "Passenger added, but failed to upload passport scan.",
              );
            }
          }

          // Upload additional documents if any
          if (localDocuments.length > 0) {
            for (const doc of localDocuments) {
              try {
                const form = new FormData();
                form.append("title", doc.title);
                if (doc.description)
                  form.append("description", doc.description);
                if (doc.file) form.append("file", doc.file);
                await apiClient.post(
                  `/bookings/${bookingId}/passengers/${newPassenger.id}/documents`,
                  form,
                  { headers: { "Content-Type": "multipart/form-data" } },
                );
              } catch (dErr) {
                console.error("Failed to upload document:", doc.title, dErr);
                toast.error(`Failed to upload document "${doc.title}".`);
              }
            }
          }

          toast.success("Passenger added manually");
        }
      }
      onSuccess();
      onClose();
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to save passenger");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyLink = () => {
    if (!passengerToEdit?.formToken) return;
    const link = `${window.location.origin}/passenger-form/${passengerToEdit.formToken}`;
    navigator.clipboard.writeText(link).then(() => {
      setLinkCopied(true);
      toast.success("Form link copied!");
      setTimeout(() => setLinkCopied(false), 3000);
    });
  };

  const handleSendEmail = async () => {
    if (!passengerToEdit?.id) return;
    if (!email.trim()) {
      toast.error("Please provide an email address first.");
      return;
    }
    setIsSendingEmail(true);
    try {
      await apiClient.post(
        `/bookings/${bookingId}/passengers/${passengerToEdit.id}/send-link`,
      );
      toast.success(`Request link email sent to ${email}`);
    } catch (err: any) {
      toast.error(err.response?.data?.message || "Failed to send email");
    } finally {
      setIsSendingEmail(false);
    }
  };

  const lbl =
    "text-[10px] font-bold text-muted-foreground uppercase tracking-wider block mb-0.5";
  const inp =
    "text-[12px] py-1.5 px-3 bg-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-1 focus:ring-primary focus:border-primary w-full";
  const sectionHeader =
    "text-[11px] font-bold uppercase tracking-wider text-primary mb-2 flex items-center gap-1.5";

  const showPassportSection = isEdit || addMode === "manual";

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? "Edit Passenger" : "Add Passenger"}
      maxWidth="5xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4 font-sans">
        {/* Mode tabs */}
        {!isEdit && (
          <div className="flex bg-secondary/35 p-1 rounded-lg gap-1 border border-border/60 mb-2">
            {(["link", "manual"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setAddMode(mode)}
                className={`flex-1 py-1.5 text-center text-[11px] font-bold rounded-md transition-all ${
                  addMode === mode
                    ? "bg-background text-primary shadow-sm border border-border/40"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {mode === "link"
                  ? "Request details via Link"
                  : "Fill details Manually"}
              </button>
            ))}
          </div>
        )}

        {/* 2-Column Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column (Personal & Passport Info) */}
          <div className="lg:col-span-7 space-y-4">
            {/* Age badge */}
            {showPassportSection && dateOfBirth && ageCategory && (
              <div className="flex items-center gap-2 mb-2">
                <span
                  className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${ageBadgeColor(ageCategory)}`}
                >
                  {ageCategory}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  Auto-calculated from date of birth
                </span>
              </div>
            )}

            {/* Passenger Database Search */}
            {showPassportSection && (
              <div
                ref={searchContainerRef}
                className="relative bg-secondary/5 rounded-xl border border-border/40 p-4"
              >
                <p className={sectionHeader}>
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="mr-1.5"
                  >
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                  Import Existing Passenger
                </p>
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Search by first name, last name, email or passport..."
                    value={searchQuery}
                    onChange={(e) => handlePassengerSearch(e.target.value)}
                    onFocus={() => {
                      if (searchQuery.trim().length >= 2) {
                        setShowSearchResults(true);
                      }
                    }}
                    className={inp}
                  />
                  {isSearching && (
                    <div className="absolute right-3 top-2.5">
                      <Loader2
                        size={14}
                        className="animate-spin text-muted-foreground"
                      />
                    </div>
                  )}
                </div>

                {/* Dropdown list of results */}
                {showSearchResults && (
                  <div className="absolute left-0 right-0 mt-1 bg-background border border-border rounded-lg shadow-lg z-50 max-h-60 overflow-y-auto">
                    {searchResults.length === 0 ? (
                      <div className="p-3 text-center text-xs text-muted-foreground">
                        {isSearching
                          ? "Searching..."
                          : "No matching passengers found"}
                      </div>
                    ) : (
                      <div className="divide-y divide-border">
                        {searchResults.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => handleSelectSearchedPassenger(p)}
                            className="w-full text-left p-2.5 hover:bg-secondary/15 transition-all flex flex-col gap-0.5"
                          >
                            <div className="flex justify-between items-center">
                              <span className="text-xs font-bold text-foreground">
                                {p.title ? `${p.title} ` : ""}
                                {p.firstName} {p.lastName}
                              </span>
                              {p.passportNumber && (
                                <span className="text-[9px] bg-secondary px-1.5 py-0.5 rounded font-mono text-muted-foreground uppercase">
                                  {p.passportNumber}
                                </span>
                              )}
                            </div>
                            <div className="flex justify-between text-[10px] text-muted-foreground">
                              <span>{p.email}</span>
                              {p.dateOfBirth && (
                                <span>DOB: {fmt(p.dateOfBirth)}</span>
                              )}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Personal Information */}
            <div className="bg-secondary/5 rounded-xl border border-border/40 p-4 space-y-3">
              <p className={sectionHeader}>
                <User size={11} /> Personal Information
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={lbl}>Title</label>
                  <select
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className={inp}
                  >
                    {TITLES.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={lbl}>Role</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className={inp}
                  >
                    {ROLES.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={lbl}>First Name *</label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. Faisal"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className={inp}
                  />
                </div>
                <div>
                  <label className={lbl}>Last Name *</label>
                  <input
                    required
                    type="text"
                    placeholder="e.g. Chughtai"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className={inp}
                  />
                </div>

                {showPassportSection && (
                  <>
                    <div>
                      <label className={lbl}>Date of Birth</label>
                      <input
                        type="date"
                        value={dateOfBirth}
                        onChange={(e) => setDateOfBirth(e.target.value)}
                        className={inp}
                      />
                    </div>
                    <div>
                      <label className={lbl}>Nationality</label>
                      <NationalitySelect
                        value={nationality}
                        onChange={(val) => setNationality(val)}
                        className={inp}
                      />
                    </div>
                  </>
                )}

                <div>
                  <div className="flex justify-between items-center mb-0.5">
                    <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                      Email Address *
                    </label>
                    {leaderEmail && (
                      <button
                        type="button"
                        onClick={() => setEmail(leaderEmail)}
                        className="text-[9px] text-primary hover:underline font-bold"
                      >
                        Same as Leader
                      </button>
                    )}
                  </div>
                  <input
                    required
                    type="email"
                    placeholder="passenger@email.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={inp}
                  />
                </div>

                {showPassportSection && (
                  <div>
                    <div className="flex justify-between items-center mb-0.5">
                      <label className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                        Phone Number
                      </label>
                      {leaderPhone && (
                        <button
                          type="button"
                          onClick={() => setPhoneNumber(leaderPhone)}
                          className="text-[9px] text-primary hover:underline font-bold"
                        >
                          Same as Leader
                        </button>
                      )}
                    </div>
                    <input
                      type="tel"
                      placeholder="+44 7889 952013"
                      value={phoneNumber}
                      onChange={(e) => setPhoneNumber(e.target.value)}
                      className={inp}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Passport Information */}
            {showPassportSection && (
              <div className="bg-secondary/5 rounded-xl border border-border/40 p-4 space-y-3">
                <p className={sectionHeader}>
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <rect x="3" y="2" width="18" height="20" rx="2" />
                    <path d="M8 10h8M8 14h5" />
                    <circle cx="12" cy="7" r="2" />
                  </svg>
                  Passport Information
                </p>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={lbl}>Passport Number</label>
                    <input
                      type="text"
                      placeholder="e.g. GB123456"
                      value={passportNumber}
                      onChange={(e) =>
                        setPassportNumber(e.target.value.toUpperCase())
                      }
                      className={`${inp} font-mono uppercase`}
                    />
                  </div>
                  <div>
                    <label className={lbl}>Issuing Country</label>
                    <input
                      type="text"
                      placeholder="e.g. United Kingdom"
                      value={passportIssuingCountry}
                      onChange={(e) =>
                        setPassportIssuingCountry(e.target.value)
                      }
                      className={inp}
                    />
                  </div>
                  <div className="col-span-2">
                    <label className={lbl}>Passport Expiry Date</label>
                    <input
                      type="date"
                      value={passportExpiryDate}
                      onChange={(e) => setPassportExpiryDate(e.target.value)}
                      className={inp}
                    />
                    {passportExpiryDate &&
                      (() => {
                        const expDate = new Date(passportExpiryDate);
                        if (!isNaN(expDate.getTime())) {
                          const today = new Date();
                          const sixMonths = new Date();
                          sixMonths.setMonth(today.getMonth() + 6);
                          if (expDate < today) {
                            return (
                              <p className="text-[10px] text-rose-600 font-bold mt-1">
                                ⚠️ Passport has already expired!
                              </p>
                            );
                          } else if (expDate <= sixMonths) {
                            return (
                              <p className="text-[10px] text-amber-600 font-bold mt-1">
                                ⚠️ Passport expires in less than 6 months
                                (validity: {expDate.toLocaleDateString("en-GB")}
                                ).
                              </p>
                            );
                          }
                        }
                        return null;
                      })()}
                  </div>
                </div>
              </div>
            )}

            {/* E-Ticket Information */}
            <div className="bg-card p-4 rounded-xl border border-border/80 space-y-3">
              <div className="flex items-center justify-between">
                <p className={sectionHeader}>
                  <svg
                    width="12"
                    height="12"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-primary"
                  >
                    <path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z" />
                    <path d="M13 5v14" />
                  </svg>
                  E-Ticket Number(s)
                </p>
                {availableSectors.length > 1 && (
                  <span className="text-[9px] bg-primary/10 text-primary font-bold px-2 py-0.5 rounded-full uppercase border border-primary/20">
                    {availableSectors.length} Flight Sector(s) / PNR(s)
                  </span>
                )}
              </div>

              {availableSectors.length > 0 ? (
                <div className="space-y-3 bg-secondary/10 p-3 rounded-lg border border-border/50">
                  <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                    Bind Separate E-Ticket Numbers &amp; Passenger PNRs per Sector / Airline
                  </p>
                  {availableSectors.map((sector) => {
                    const existingEntry =
                      airlineEtickets[sector.key] ||
                      (sector.pnr ? airlineEtickets[sector.pnr] : null) ||
                      airlineEtickets[sector.airlineName];
                    const currentEticket =
                      typeof existingEntry === "object" && existingEntry !== null
                        ? existingEntry.eticket || ""
                        : typeof existingEntry === "string"
                        ? existingEntry
                        : "";
                    const currentPnr =
                      typeof existingEntry === "object" && existingEntry !== null
                        ? existingEntry.pnr || sector.pnr || ""
                        : sector.pnr || "";

                    return (
                      <div key={sector.key} className="p-3 bg-card rounded-lg border border-border/60 space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <label className="text-[11px] font-extrabold text-primary flex items-center gap-1.5 uppercase tracking-wide">
                            ✈️ {sector.airlineName} <span className="text-muted-foreground font-normal">({sector.routeSummary})</span>
                          </label>
                          {sector.pnr && (
                            <span className="text-[10px] bg-primary/10 text-primary border border-primary/20 font-mono font-bold px-2 py-0.5 rounded">
                              PNR: {sector.pnr}
                            </span>
                          )}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          <div>
                            <label className="text-[9px] font-bold text-muted-foreground uppercase">E-Ticket Number</label>
                            <input
                              type="text"
                              placeholder={`e.g. ${sector.airlineName.toLowerCase().includes("saudi") ? "065-1234567890" : "281-9876543210"}`}
                              value={currentEticket}
                              onChange={(e) => {
                                const updated = {
                                  ...airlineEtickets,
                                  [sector.key]: { eticket: e.target.value, pnr: currentPnr },
                                };
                                setAirlineEtickets(updated);
                                setEticket(JSON.stringify(updated));
                              }}
                              className={`${inp} font-mono text-xs mt-0.5`}
                            />
                          </div>
                          <div>
                            <label className="text-[9px] font-bold text-muted-foreground uppercase">Passenger PNR Code</label>
                            <input
                              type="text"
                              placeholder={`e.g. ${sector.pnr || "2A59JJ"}`}
                              value={currentPnr}
                              onChange={(e) => {
                                const updated = {
                                  ...airlineEtickets,
                                  [sector.key]: { eticket: currentEticket, pnr: e.target.value.toUpperCase() },
                                };
                                setAirlineEtickets(updated);
                                setEticket(JSON.stringify(updated));
                              }}
                              className={`${inp} font-mono text-xs mt-0.5 uppercase font-bold text-sky-700 dark:text-sky-400`}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <p className="text-[10px] text-muted-foreground mt-1">
                    Specific E-Ticket number and Passenger PNR will be printed directly for this passenger on their ticket per flight sector.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <div>
                    <label className={lbl}>E-Ticket / Ticket Number(s)</label>
                    <input
                      type="text"
                      placeholder="e.g. 176351172160, 07288492018"
                      value={eticket.startsWith("{") ? "" : eticket}
                      onChange={(e) => setEticket(e.target.value)}
                      className={`${inp} font-mono`}
                    />
                  </div>
                  <div>
                    <label className={lbl}>Passenger PNR Code</label>
                    <input
                      type="text"
                      placeholder="e.g. 2A59JJ"
                      value={(() => {
                        const existing = airlineEtickets["default"];
                        return typeof existing === "object" && existing !== null ? existing.pnr || "" : "";
                      })()}
                      onChange={(e) => {
                        const pnrVal = e.target.value.toUpperCase();
                        const existing = airlineEtickets["default"];
                        const currentEticket = typeof existing === "object" && existing !== null ? existing.eticket || "" : (typeof existing === "string" ? existing : eticket);
                        const updated = {
                          ...airlineEtickets,
                          default: { eticket: currentEticket, pnr: pnrVal },
                        };
                        setAirlineEtickets(updated);
                        setEticket(JSON.stringify(updated));
                      }}
                      className={`${inp} font-mono uppercase font-bold text-sky-700 dark:text-sky-400`}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Column (Special Assistance, Documents trigger, scan trigger, self-fill link) */}
          <div className="lg:col-span-5 space-y-4 flex flex-col justify-between">
            <div className="space-y-4">
              {/* Special Assistance */}
              <div className="bg-secondary/5 rounded-xl border border-border/40 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className={sectionHeader}>
                    Special Assistance
                  </p>
                  {specialAssistance.trim() && (
                    <button
                      type="button"
                      onClick={() => setSpecialAssistance("")}
                      className="text-[10px] font-bold text-rose-500 hover:text-rose-600"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  placeholder="e.g. Wheelchair Steps & Wheelchair Ramp"
                  value={specialAssistance}
                  onChange={(e) => setSpecialAssistance(e.target.value)}
                  className={inp}
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {[
                    "Wheelchair Steps & Wheelchair Ramp",
                    "Wheelchair Ramp (WCHR)",
                    "Wheelchair Steps (WCHS)",
                    "Wheelchair Cabin (WCHC)",
                    "Meet & Assist",
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSpecialAssistance(preset)}
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border transition-colors ${
                        specialAssistance === preset
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background text-muted-foreground border-border/70 hover:text-foreground hover:border-primary/50"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Printed directly under Special Assistance on the Flight Ticket / Itinerary.
                </p>
              </div>

              {/* Documents to Collect */}
              <div className="bg-secondary/5 rounded-xl border border-border/40 p-4 space-y-2.5">
                <p className={sectionHeader}>
                  <svg
                    width="11"
                    height="11"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                  </svg>
                  Documents to Collect
                </p>
                <div className="flex flex-col gap-2 bg-background p-2.5 rounded-lg border border-border/40">
                  <label className="flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-foreground select-none">
                    <input
                      type="checkbox"
                      checked={collectPassport}
                      onChange={(e) => setCollectPassport(e.target.checked)}
                      className="rounded border-border text-primary h-3.5 w-3.5"
                    />
                    Collect Passport details &amp; scan
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-[11px] font-semibold text-foreground select-none">
                    <input
                      type="checkbox"
                      checked={collectAdditional}
                      onChange={(e) => setCollectAdditional(e.target.checked)}
                      className="rounded border-border text-primary h-3.5 w-3.5"
                    />
                    Collect Additional documents
                  </label>
                </div>
              </div>

              {/* Passport Scan / Photo (Modal Trigger & Status) */}
              {(isEdit || addMode === "manual") && (
                <div className="bg-secondary/5 rounded-xl border border-border/40 p-4 space-y-2.5">
                  <p className={sectionHeader}>
                    <svg
                      width="11"
                      height="11"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <rect x="3" y="2" width="18" height="20" rx="2" />
                      <circle cx="12" cy="11" r="3" />
                      <path d="M12 2v2M12 18v2M2 12h2M18 12h2" />
                    </svg>
                    Passport Scan / Photo
                  </p>
                  <div className="mt-1">
                    {isEdit ? (
                      passportScanKey ? (
                        <div className="flex items-center justify-between border border-emerald-200 bg-emerald-50 rounded-lg p-2.5">
                          <div className="flex items-center gap-2 text-emerald-700 text-[11px] font-semibold">
                            <Check
                              size={12}
                              strokeWidth={3}
                              className="shrink-0"
                            />
                            <span>Passport Scan Uploaded</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={handleViewPassportScan}
                              className="flex items-center gap-1 text-[10px] text-orange-600 hover:text-orange-700 font-bold"
                            >
                              <Eye size={10} /> View
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsPassportScanModalOpen(true)}
                              className="text-[10px] text-blue-600 hover:text-blue-700 font-bold"
                            >
                              Replace
                            </button>
                            <button
                              type="button"
                              onClick={handleDeletePassportScan}
                              disabled={isDeletingPassport}
                              className="text-[10px] text-rose-600 hover:text-rose-700 font-bold flex items-center gap-1"
                            >
                              {isDeletingPassport ? (
                                <Loader2 size={10} className="animate-spin" />
                              ) : (
                                <Trash2 size={10} />
                              )}
                              Remove
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsPassportScanModalOpen(true)}
                          className="w-full flex items-center justify-center gap-1.5 border border-dashed border-border rounded-lg p-2.5 hover:border-primary hover:bg-primary/5 transition-all text-[11px] font-bold text-foreground"
                        >
                          <Upload size={12} className="text-muted-foreground" />
                          Upload &amp; Scan Passport
                        </button>
                      )
                    ) : // Adding new passenger manually
                    localPassportFile ? (
                      <div className="flex items-center justify-between border border-blue-200 bg-blue-50 rounded-lg p-2.5">
                        <div className="flex items-center gap-2 text-blue-700 text-[11px] font-semibold truncate max-w-[200px]">
                          <Check
                            size={12}
                            strokeWidth={3}
                            className="shrink-0"
                          />
                          <span className="truncate">
                            Selected: {localPassportFile.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setIsPassportScanModalOpen(true)}
                            className="text-[10px] text-blue-600 hover:text-blue-700 font-bold"
                          >
                            Manage Scan
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setLocalPassportFile(null);
                              if (passportFileRef.current)
                                passportFileRef.current.value = "";
                            }}
                            className="text-[10px] text-rose-600 hover:text-rose-700 font-bold flex items-center gap-1"
                          >
                            <Trash2 size={10} /> Remove
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setIsPassportScanModalOpen(true)}
                        className="w-full flex items-center justify-center gap-1.5 border border-dashed border-border rounded-lg p-2.5 hover:border-primary hover:bg-primary/5 transition-all text-[11px] font-bold text-foreground"
                      >
                        <Upload size={12} className="text-muted-foreground" />
                        Upload &amp; Scan Passport
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Additional Documents Trigger */}
              {(collectAdditional ||
                (isEdit && documents.length > 0) ||
                (!isEdit && localDocuments.length > 0)) && (
                <div className="bg-secondary/5 rounded-xl border border-border/40 p-4 space-y-2.5">
                  <p className={sectionHeader}>
                    <FileText size={11} /> Additional Documents
                  </p>
                  <div className="flex items-center justify-between border border-border bg-background hover:bg-secondary/10 rounded-lg p-2.5 transition-all">
                    <div className="flex items-center gap-2">
                      <FileText size={13} className="text-muted-foreground" />
                      <div>
                        <p className="text-[11px] font-bold text-foreground">
                          {isEdit
                            ? `${documents.length} Document(s)`
                            : `${localDocuments.length} Document(s)`}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Visas, vouchers, insurance, etc.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsDocsModalOpen(true)}
                      className="flex items-center gap-1 px-3 py-1.5 bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg text-[10px] font-bold transition-all shadow-sm"
                    >
                      <Plus size={10} /> Manage Documents
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Self-fill link (edit only, Leader only) */}
            {isEdit &&
              passengerToEdit?.formToken &&
              passengerToEdit?.role === "Leader" && (
                <div className="flex items-center justify-between border border-border bg-secondary/10 rounded-lg p-2.5 mt-auto">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                      Self-Fill Link
                    </span>
                    {passengerToEdit.formSubmittedAt && (
                      <span className="text-[9px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold whitespace-nowrap">
                        ✓ Submitted
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleCopyLink}
                      className="flex items-center gap-1 px-2.5 py-1 bg-white border border-border hover:bg-secondary text-foreground rounded text-[10px] font-bold transition-all shadow-sm"
                    >
                      {linkCopied ? <Check size={10} /> : <Copy size={10} />}
                      {linkCopied ? "Copied!" : "Copy Link"}
                    </button>
                    <button
                      type="button"
                      onClick={handleSendEmail}
                      disabled={isSendingEmail || !email.trim()}
                      className="flex items-center gap-1 px-2.5 py-1 bg-white border border-border hover:bg-secondary text-foreground rounded text-[10px] font-bold disabled:opacity-50 transition-all shadow-sm"
                    >
                      {isSendingEmail ? (
                        <Loader2 size={10} className="animate-spin" />
                      ) : (
                        <svg
                          width="10"
                          height="10"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path d="m22 2-7 20-4-9-9-4Z" />
                          <path d="M22 2 11 13" />
                        </svg>
                      )}
                      Email Link
                    </button>
                  </div>
                </div>
              )}
          </div>
        </div>

        {/* ── Actions ───────────────────────────────────────────────────── */}
        <div className="sticky -bottom-5 bg-card flex justify-end gap-2 py-3 px-5 border-t border-t-border/60 -mx-5 z-10">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 bg-secondary text-foreground font-bold rounded-lg text-[11px] hover:bg-secondary/80 border border-border"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="flex items-center gap-1.5 px-5 py-1.5 bg-primary text-primary-foreground font-bold rounded-lg text-[11px] hover:bg-primary/95 disabled:opacity-50 shadow-md"
          >
            {isSubmitting && <Loader2 size={11} className="animate-spin" />}
            {isEdit
              ? "Save Changes"
              : addMode === "link"
                ? "Add & Send Link"
                : "Add Passenger"}
          </button>
        </div>
      </form>

      {/* Passport OCR Sub-Modal */}
      <Modal
        isOpen={isPassportScanModalOpen}
        onClose={() => setIsPassportScanModalOpen(false)}
        title="Passport OCR Scanner"
        maxWidth="lg"
      >
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Upload a high-quality scan or photo of the passport details page.
            The scanner will automatically extract personal information and fill
            out the fields.
          </p>

          {isEdit ? (
            passportScanKey ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between border border-emerald-200 bg-emerald-50 rounded-lg p-4">
                  <div className="flex items-center gap-2.5 text-emerald-700 text-sm font-semibold">
                    <Check size={16} strokeWidth={3} className="shrink-0" />
                    <div>
                      <p className="text-xs font-bold">Passport Scan Active</p>
                      <p className="text-[10px] text-emerald-600 font-normal">
                        Successfully uploaded to secure storage
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleViewPassportScan}
                      className="flex items-center gap-1 text-[11px] bg-white border border-emerald-200 hover:bg-emerald-100 text-emerald-700 font-bold px-2.5 py-1.5 rounded-lg shadow-sm transition-all"
                    >
                      <Eye size={12} /> View Scan
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPassportScanKey(null);
                        // Briefly defer triggering click so the input elements mount and register
                        setTimeout(() => {
                          if (passportFileRef.current)
                            passportFileRef.current.click();
                        }, 50);
                      }}
                      className="text-[11px] bg-white border border-border hover:bg-secondary text-foreground font-bold px-2.5 py-1.5 rounded-lg shadow-sm transition-all"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={handleDeletePassportScan}
                      disabled={isDeletingPassport}
                      className="text-[11px] bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-600 font-bold px-2.5 py-1.5 rounded-lg shadow-sm transition-all flex items-center gap-1"
                    >
                      {isDeletingPassport ? (
                        <Loader2 size={11} className="animate-spin" />
                      ) : (
                        <Trash2 size={12} />
                      )}
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <input
                  ref={passportFileRef}
                  type="file"
                  accept="image/jpeg,image/png,application/pdf"
                  onChange={handlePassportFileChange}
                  className="hidden"
                  id="modal-passport-upload"
                />
                <label
                  htmlFor="modal-passport-upload"
                  className={`flex flex-col items-center justify-center border-2 border-dashed rounded-xl p-8 cursor-pointer transition-all text-center ${
                    isUploadingPassport || isOcrRunning
                      ? "border-orange-400 bg-orange-50/30 pointer-events-none"
                      : "border-border hover:border-primary hover:bg-primary/5"
                  }`}
                >
                  {isUploadingPassport ? (
                    <>
                      <Loader2
                        size={24}
                        className="animate-spin text-orange-500 mb-2"
                      />
                      <span className="text-xs font-bold text-orange-600">
                        Uploading to server...
                      </span>
                    </>
                  ) : isOcrRunning ? (
                    <>
                      <ScanLine
                        size={24}
                        className="text-orange-500 mb-2 animate-pulse"
                      />
                      <span className="text-xs font-bold text-orange-600">
                        Running Tesseract OCR scan…
                      </span>
                    </>
                  ) : (
                    <>
                      <Upload
                        size={24}
                        className="text-muted-foreground mb-2"
                      />
                      <span className="text-xs font-bold text-foreground">
                        Click to Upload Passport Scan
                      </span>
                      <span className="text-[10px] text-muted-foreground mt-1">
                        JPEG, PNG, or PDF · Max 5MB
                      </span>
                      <span className="text-[10px] text-primary/80 font-semibold mt-2 bg-primary/5 border border-primary/10 px-2 py-0.5 rounded-full">
                        Automatic OCR Autofill
                      </span>
                    </>
                  )}
                </label>
              </div>
            )
          ) : // Add Mode (New Passenger)
          localPassportFile ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between border border-blue-200 bg-blue-50 rounded-lg p-4">
                <div className="flex items-center gap-2.5 text-blue-700 text-sm font-semibold">
                  <Check size={16} strokeWidth={3} className="shrink-0" />
                  <div>
                    <p className="text-xs font-bold">Passport Scan Selected</p>
                    <p className="text-[10px] text-blue-600 font-mono truncate max-w-[200px]">
                      {localPassportFile.name}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5">
                  {localPassportFile.type.startsWith("image/") && (
                    <button
                      type="button"
                      onClick={() => runOcr(localPassportFile)}
                      disabled={isOcrRunning}
                      className="flex items-center gap-1 text-[11px] bg-white border border-orange-200 hover:bg-orange-50 text-orange-600 font-bold px-2.5 py-1.5 rounded-lg shadow-sm transition-all"
                    >
                      <ScanLine size={12} />{" "}
                      {isOcrRunning ? "Scanning..." : "Scan OCR"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setLocalPassportFile(null);
                      if (passportFileRef.current)
                        passportFileRef.current.value = "";
                    }}
                    className="text-[11px] bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-600 font-bold px-2.5 py-1.5 rounded-lg shadow-sm transition-all flex items-center gap-1"
                  >
                    <Trash2 size={12} /> Remove
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div>
              <input
                ref={passportFileRef}
                type="file"
                accept="image/jpeg,image/png,application/pdf"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    setLocalPassportFile(file);
                    if (file.type.startsWith("image/")) {
                      await runOcr(file);
                    } else {
                      toast.info(
                        "OCR autofill works with image files (JPEG/PNG). PDF selected successfully but fields won't be auto-filled.",
                      );
                    }
                  }
                }}
                className="hidden"
                id="modal-passport-local-upload"
              />
              <label
                htmlFor="modal-passport-local-upload"
                className={`flex flex-col items-center justify-center border-2 border-dashed rounded-xl p-8 cursor-pointer transition-all text-center ${
                  isOcrRunning
                    ? "border-orange-400 bg-orange-50/30 pointer-events-none"
                    : "border-border hover:border-primary hover:bg-primary/5"
                }`}
              >
                {isOcrRunning ? (
                  <>
                    <ScanLine
                      size={24}
                      className="text-orange-500 mb-2 animate-pulse"
                    />
                    <span className="text-xs font-bold text-orange-600">
                      Running Tesseract OCR scan…
                    </span>
                  </>
                ) : (
                  <>
                    <Upload size={24} className="text-muted-foreground mb-2" />
                    <span className="text-xs font-bold text-foreground">
                      Click to Upload Passport Scan
                    </span>
                    <span className="text-[10px] text-muted-foreground mt-1">
                      JPEG, PNG, or PDF · Max 5MB
                    </span>
                    <span className="text-[10px] text-primary/80 font-semibold mt-2 bg-primary/5 border border-primary/10 px-2 py-0.5 rounded-full">
                      Automatic OCR Autofill
                    </span>
                  </>
                )}
              </label>
            </div>
          )}

          <div className="flex justify-end pt-3 border-t border-border">
            <button
              type="button"
              onClick={() => setIsPassportScanModalOpen(false)}
              className="px-5 py-1.5 bg-primary text-primary-foreground font-bold rounded-lg text-xs hover:bg-primary/95 transition-all shadow-md"
            >
              Done
            </button>
          </div>
        </div>
      </Modal>

      {/* Additional Documents Sub-Modal */}
      <Modal
        isOpen={isDocsModalOpen}
        onClose={() => setIsDocsModalOpen(false)}
        title="Manage Additional Documents"
        maxWidth="2xl"
      >
        <div className="space-y-4">
          <p className="text-xs text-muted-foreground">
            Upload and organize visa letters, hotel vouchers, insurance policy
            documents, vaccination records, etc., for this passenger.
          </p>

          {/* List of documents */}
          {(isEdit && documents.length > 0) ||
          (!isEdit && localDocuments.length > 0) ? (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {isEdit
                ? documents.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex items-center justify-between p-3 rounded-lg border border-border/55 bg-secondary/10"
                    >
                      <div className="flex-1 min-w-0 pr-3">
                        <p className="text-xs font-bold text-foreground truncate">
                          {doc.title}
                        </p>
                        {doc.description && (
                          <p className="text-[10px] text-muted-foreground line-clamp-1 mt-0.5">
                            {doc.description}
                          </p>
                        )}
                        {doc.fileName && (
                          <p className="text-[9px] text-primary/80 font-mono mt-0.5">
                            📎 {doc.fileName}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {doc.fileKey && (
                          <button
                            type="button"
                            onClick={() => handleViewDocument(doc.id)}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-white border border-primary/25 text-primary hover:bg-primary/5 rounded-lg text-[10px] font-bold shadow-sm"
                          >
                            <Eye size={12} /> View
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteDocument(doc.id)}
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 rounded-lg text-[10px] font-bold shadow-sm"
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      </div>
                    </div>
                  ))
                : localDocuments.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex items-center justify-between p-3 rounded-lg border border-border/55 bg-secondary/10"
                    >
                      <div className="flex-1 min-w-0 pr-3">
                        <p className="text-xs font-bold text-foreground truncate">
                          {doc.title}
                        </p>
                        {doc.description && (
                          <p className="text-[10px] text-muted-foreground line-clamp-1 mt-0.5">
                            {doc.description}
                          </p>
                        )}
                        {doc.file && (
                          <p className="text-[9px] text-primary/80 font-mono mt-0.5">
                            📎 {doc.file.name}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {doc.file && (
                          <button
                            type="button"
                            onClick={() => {
                              const url = URL.createObjectURL(doc.file!);
                              window.open(url, "_blank");
                            }}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-white border border-primary/25 text-primary hover:bg-primary/5 rounded-lg text-[10px] font-bold shadow-sm"
                          >
                            <Eye size={12} /> View
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setLocalDocuments((prev) =>
                              prev.filter((d) => d.id !== doc.id),
                            );
                          }}
                          className="flex items-center gap-1 px-2.5 py-1.5 bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 rounded-lg text-[10px] font-bold shadow-sm"
                        >
                          <Trash2 size={12} /> Delete
                        </button>
                      </div>
                    </div>
                  ))}
            </div>
          ) : (
            <div className="text-center py-6 border border-dashed border-border rounded-xl bg-secondary/5">
              <FileText
                className="mx-auto text-muted-foreground mb-1.5 opacity-60"
                size={24}
              />
              <p className="text-xs font-semibold text-muted-foreground">
                No documents uploaded yet.
              </p>
            </div>
          )}

          {/* Add New Additional Document */}
          <div className="border-t border-border/60 pt-4">
            <p className={sectionHeader}>
              <Plus size={11} /> Add New Document
            </p>
            <div className="space-y-3 bg-secondary/15 rounded-xl border border-border/40 p-4">
              <div>
                <label className={lbl}>Document Title *</label>
                <input
                  type="text"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  className={inp}
                  placeholder="e.g. E-visa, Hotel Voucher, Travel Insurance"
                />
                {/* Quick suggestions */}
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {[
                    "E-visa",
                    "Share Code",
                    "Travel Insurance",
                    "Hotel Voucher",
                    "Vaccination Record",
                  ].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setDocTitle(s)}
                      className="px-2.5 py-1 border border-primary/20 bg-primary/5 hover:bg-primary/10 text-primary text-[10px] font-bold rounded-lg transition-all"
                    >
                      + {s}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className={lbl}>Description / Details (Optional)</label>
                <textarea
                  value={docDesc}
                  onChange={(e) => setDocDesc(e.target.value)}
                  className={`${inp} min-h-[60px] resize-y`}
                  placeholder="e.g. Share code: S1234567G, policy number, notes…"
                />
              </div>
              <div>
                <label className={lbl}>File Attachment (Optional)</label>
                <input
                  ref={docFileRef}
                  type="file"
                  accept="image/jpeg,image/png,application/pdf"
                  onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                  className="hidden"
                  id="modal-doc-file"
                />
                {docFile ? (
                  <div className="flex items-center justify-between border border-border rounded-lg p-2.5 bg-background shadow-sm">
                    <span className="text-xs text-foreground font-semibold truncate flex-1 mr-2">
                      📎 {docFile.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setDocFile(null);
                        if (docFileRef.current) docFileRef.current.value = "";
                      }}
                      className="text-rose-500 hover:text-rose-700 p-1"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <label
                    htmlFor="modal-doc-file"
                    className="flex items-center justify-center gap-2 border border-dashed border-border rounded-lg p-3 cursor-pointer hover:border-primary hover:bg-primary/5 transition-all text-xs text-muted-foreground font-semibold"
                  >
                    <Upload size={14} /> Attach a file (JPEG, PNG, PDF · Max
                    5MB)
                  </label>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  if (isEdit) {
                    handleAddDocument();
                  } else {
                    if (!docTitle.trim()) {
                      toast.error("Document title is required");
                      return;
                    }
                    const newDoc = {
                      id: "temp-" + Date.now(),
                      title: docTitle.trim(),
                      description: docDesc.trim(),
                      file: docFile,
                    };
                    setLocalDocuments((prev) => [...prev, newDoc]);
                    setDocTitle("");
                    setDocDesc("");
                    setDocFile(null);
                    if (docFileRef.current) docFileRef.current.value = "";
                    toast.success("Document added locally!");
                  }
                }}
                disabled={!docTitle.trim() || isAddingDoc}
                className="flex items-center justify-center gap-1.5 w-full py-2 bg-primary text-primary-foreground text-xs font-bold rounded-lg hover:bg-primary/90 disabled:opacity-50 transition-all shadow-sm"
              >
                {isAddingDoc ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Plus size={13} />
                )}
                Add Document
              </button>
            </div>
          </div>

          <div className="flex justify-end pt-3 border-t border-border">
            <button
              type="button"
              onClick={() => setIsDocsModalOpen(false)}
              className="px-5 py-1.5 bg-primary text-primary-foreground font-bold rounded-lg text-xs hover:bg-primary/95 transition-all shadow-md"
            >
              Done
            </button>
          </div>
        </div>
      </Modal>
    </Modal>
  );
}
