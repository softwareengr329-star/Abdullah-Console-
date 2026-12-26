import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Gamepad2,
  Globe,
  KeyRound,
  Loader2,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  createAtomicBooking,
  DEFAULT_CLOSE_HOUR,
  DEFAULT_OPEN_HOUR,
  estimateBookingPrice,
  fetchBookingById,
  formatLocalDateKeyFromDate,
  formatMinutesTo12h,
  formatReadableDate,
  formatSlotRange,
  getBookingDates,
  integrateBookingPortalWithKey,
  mergeBookedRanges,
  subscribeBookingSlotsForDate,
  subscribeClubLiveStatus,
  type BookingDuration,
  type BookingRecordDoc,
  type BookingSlotDoc,
  type ClubLiveStatusDoc,
} from '../services/bookings';
import type { PlayerType, StationId } from '../types';
import { formatCurrency } from '../utils/billing';
import { verifyOwnerKeyBundlePublicOnly } from '../utils/e2ee';
import {
  buildBookingConfirmationMessage,
  buildWhatsAppUrl,
  copyTextSafely,
} from '../utils/whatsapp';
import { downloadBookingCalendarIcs } from '../utils/notifications';

type Lang = 'roman' | 'en';

const COPY = {
  roman: {
    subtitle: 'PS5 Live Booking',
    liveNow: 'Live Status',
    available: 'Khali',
    running: 'Running',
    paused: 'Paused',
    maintenance: 'Maintenance',
    freeApprox: 'Free:',
    chooseDay: '1. Din',
    chooseStation: '2. Console',
    chooseDuration: '3. Time',
    choosePlayers: '4. Players',
    chooseTime: '5. Slot',
    bookedTimesLabel: 'Booked:',
    noBookedYet: 'Sab slots khali hain',
    slotBooked: 'Booked',
    slotPassed: 'Past',
    slotBusyNow: 'Busy',
    selectedRange: 'Selected:',
    yourDetails: '6. Details',
    nameLabel: 'Naam',
    namePlaceholder: 'Ali Raza',
    phoneLabel: 'WhatsApp Number',
    phonePlaceholder: '0300-1234567',
    notesLabel: 'Note',
    notesPlaceholder: 'Game / Note (optional)',
    estBill: 'Bill:',
    confirmBtn: 'Book Now',
    bookingBtnBusy: 'Booking...',
    confirmedTitle: 'Booking Confirmed!',
    confirmedDesc: 'Time se 5 min pehle aa jayein.',
    waBtn: 'Save on WhatsApp',
    copyBtn: 'Copy',
    copied: 'Copied',
    bookAnother: 'Book Another',
    errName: 'Naam likhein.',
    errPhone: 'Sahi WhatsApp number likhein.',
    errSlot: 'Pehle time slot select karein.',
    errTaken: 'Yeh slot book ho chuka hai. Doosra choose karein.',
    errGeneric: 'Booking nahi ho saki. Dobara try karein.',
    offlineWait: 'Loading...',
    oneP: '1 Player',
    twoP: '2 Players',
    myLastBooking: 'Pichli Booking',
    addCalendarBtn: 'Reminder (15m before)',
  },
  en: {
    subtitle: 'PS5 Live Booking',
    liveNow: 'Live Status',
    available: 'Available',
    running: 'Running',
    paused: 'Paused',
    maintenance: 'Maintenance',
    freeApprox: 'Free:',
    chooseDay: '1. Date',
    chooseStation: '2. Console',
    chooseDuration: '3. Duration',
    choosePlayers: '4. Players',
    chooseTime: '5. Start Time',
    bookedTimesLabel: 'Booked:',
    noBookedYet: 'All slots open',
    slotBooked: 'Booked',
    slotPassed: 'Past',
    slotBusyNow: 'Busy',
    selectedRange: 'Selected:',
    yourDetails: '6. Details',
    nameLabel: 'Name',
    namePlaceholder: 'Ali Raza',
    phoneLabel: 'WhatsApp Number',
    phonePlaceholder: '0300-1234567',
    notesLabel: 'Note',
    notesPlaceholder: 'Game / Note (optional)',
    estBill: 'Bill:',
    confirmBtn: 'Book Now',
    bookingBtnBusy: 'Booking...',
    confirmedTitle: 'Booking Confirmed!',
    confirmedDesc: 'Please arrive 5 mins early.',
    waBtn: 'Save on WhatsApp',
    copyBtn: 'Copy',
    copied: 'Copied',
    bookAnother: 'Book Another',
    errName: 'Enter your name.',
    errPhone: 'Enter a valid WhatsApp number.',
    errSlot: 'Select a time slot first.',
    errTaken: 'Slot already taken. Pick another.',
    errGeneric: 'Booking failed. Try again.',
    offlineWait: 'Loading...',
    oneP: '1 Player',
    twoP: '2 Players',
    myLastBooking: 'Last Booking',
    addCalendarBtn: 'Reminder (15m before)',
  },
};

const DEFAULT_META: Omit<ClubLiveStatusDoc, 'updatedAt'> = {
  clubName: 'Abdullah Console',
  currencyPrefix: 'Rs.',
  station1Name: 'PS5 01',
  station2Name: 'PS5 02',
  station1Status: 'available',
  station2Status: 'available',
  station1ExpectedEndMillis: 0,
  station2ExpectedEndMillis: 0,
  single30: 100,
  single60: 200,
  double30: 250,
  double60: 400,
  openHour: DEFAULT_OPEN_HOUR,
  closeHour: DEFAULT_CLOSE_HOUR,
};

const LAST_BOOKING_STORAGE_KEY = 'ac_last_booking_id';

export const CustomerBookingPage: React.FC = () => {
  const [lang, setLang] = useState<Lang>(() => {
    try {
      const saved = localStorage.getItem('ac_booking_lang');
      return saved === 'en' ? 'en' : 'roman';
    } catch {
      return 'roman';
    }
  });
  const t = COPY[lang];

  const toggleLang = (next: Lang) => {
    setLang(next);
    try {
      localStorage.setItem('ac_booking_lang', next);
    } catch {
      // Ignore storage errors
    }
  };

  const dates = useMemo(() => getBookingDates(7), []);
  const todayKey = formatLocalDateKeyFromDate(new Date());

  const [clubMeta, setClubMeta] = useState<ClubLiveStatusDoc | null>(null);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [metaError, setMetaError] = useState(false);

  // Owner Key integration & account switch state
  const [setupKeyText, setSetupKeyText] = useState('');
  const [setupPasscode, setSetupPasscode] = useState('');
  const [setupFileName, setSetupFileName] = useState('');
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupError, setSetupError] = useState('');
  const [switchModalOpen, setSwitchModalOpen] = useState(false);
  const [integratedKeyIdBanner, setIntegratedKeyIdBanner] = useState<string | null>(null);
  const setupFileRef = useRef<HTMLInputElement | null>(null);

  const [selectedDate, setSelectedDate] = useState(dates[0].dateKey);
  const [slots, setSlots] = useState<BookingSlotDoc[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(true);

  const [stationId, setStationId] = useState<StationId>('station-1');
  const [durationMinutes, setDurationMinutes] = useState<BookingDuration>(60);
  const [playerType, setPlayerType] = useState<PlayerType>('1P');
  const [startMinutes, setStartMinutes] = useState<number | null>(null);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [confirmed, setConfirmed] = useState<BookingRecordDoc | null>(null);
  const [copied, setCopied] = useState(false);
  const [savedLastId, setSavedLastId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LAST_BOOKING_STORAGE_KEY);
    } catch {
      return null;
    }
  });

  // Subscribe live station status
  useEffect(() => {
    const unsub = subscribeClubLiveStatus(
      (data) => {
        setClubMeta(data);
        setMetaError(false);
        setLoadingMeta(false);
      },
      () => {
        setMetaError(true);
        setLoadingMeta(false);
      }
    );
    return () => unsub();
  }, []);

  // Load ?bid= if opened directly from confirmation link
  useEffect(() => {
    const bid = new URLSearchParams(window.location.search).get('bid');
    if (!bid) return;
    fetchBookingById(bid)
      .then((rec) => {
        if (rec) setConfirmed(rec);
      })
      .catch(() => {});
  }, []);

  // Subscribe live booked slots for selected date
  useEffect(() => {
    setLoadingSlots(true);
    setStartMinutes(null);
    const unsub = subscribeBookingSlotsForDate(
      selectedDate,
      (list) => {
        setSlots(list);
        setLoadingSlots(false);
      },
      () => {
        setLoadingSlots(false);
      }
    );
    return () => unsub();
  }, [selectedDate]);

  const meta = clubMeta ?? DEFAULT_META;
  const stationName = stationId === 'station-1' ? meta.station1Name : meta.station2Name;
  const openHour = meta.openHour ?? DEFAULT_OPEN_HOUR;
  const closeHour = meta.closeHour ?? DEFAULT_CLOSE_HOUR;

  // All 30-min start slots in operating window
  const allStartSlots = useMemo(() => {
    const list: number[] = [];
    for (let m = openHour * 60; m < closeHour * 60; m += 30) {
      list.push(m);
    }
    return list;
  }, [openHour, closeHour]);

  const nowDate = new Date();
  const nowMinutesOfDay = nowDate.getHours() * 60 + nowDate.getMinutes();

  const bookedSetByStation = useMemo(() => {
    const map: Record<StationId, Set<number>> = {
      'station-1': new Set<number>(),
      'station-2': new Set<number>(),
    };
    for (const s of slots) {
      if (s.status === 'booked') {
        map[s.stationId]?.add(s.startMinutes);
      }
    }
    return map;
  }, [slots]);

  const currentBookedSet = bookedSetByStation[stationId];
  const mergedBookedRanges = useMemo(
    () => mergeBookedRanges(Array.from(currentBookedSet)),
    [currentBookedSet]
  );

  // Check if a slot range starting at `m` with `durationMinutes` is bookable
  const getSlotState = (stId: StationId, m: number): 'free' | 'booked' | 'past' | 'busy' => {
    if (bookedSetByStation[stId].has(m)) return 'booked';
    if (selectedDate === todayKey) {
      // Allow starting within the current 30-min window only if station is free
      if (m + 30 <= nowMinutesOfDay) return 'past';
      const stStatus = stId === 'station-1' ? meta.station1Status : meta.station2Status;
      if ((stStatus === 'running' || stStatus === 'paused' || stStatus === 'maintenance') && m <= nowMinutesOfDay + 15) {
        return 'busy';
      }
    }
    return 'free';
  };

  const canBookFrom = (m: number): boolean => {
    const blocks = durationMinutes / 30;
    if (m + durationMinutes > closeHour * 60) return false;
    for (let i = 0; i < blocks; i++) {
      if (getSlotState(stationId, m + i * 30) !== 'free') return false;
    }
    return true;
  };

  // Clear invalid selected slot if duration/station changes
  useEffect(() => {
    if (startMinutes !== null && !canBookFrom(startMinutes)) {
      setStartMinutes(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [durationMinutes, stationId, slots, selectedDate]);

  const estimatedPrice = estimateBookingPrice(
    {
      single30: meta.single30,
      single60: meta.single60,
      double30: meta.double30,
      double60: meta.double60,
    },
    playerType,
    durationMinutes
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorText('');

    if (startMinutes === null || !canBookFrom(startMinutes)) {
      setErrorText(t.errSlot);
      return;
    }
    if (!customerName.trim()) {
      setErrorText(t.errName);
      return;
    }
    if (customerPhone.replace(/\D/g, '').length < 7) {
      setErrorText(t.errPhone);
      return;
    }

    setSubmitting(true);
    try {
      const created = await createAtomicBooking({
        stationId,
        stationName,
        clubName: meta.clubName,
        currencyPrefix: meta.currencyPrefix,
        dateKey: selectedDate,
        startMinutes,
        durationMinutes,
        playerType,
        estimatedPrice,
        customerName,
        customerPhone,
        notes,
        e2eeKeyId: meta.e2eeKeyId,
        e2eePublicJwk: meta.e2eePublicJwk,
      });
      setConfirmed(created);
      setSavedLastId(created.id);
      try {
        localStorage.setItem(LAST_BOOKING_STORAGE_KEY, created.id);
      } catch {
        // Ignore
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'SLOT_TAKEN') {
        setErrorText(t.errTaken);
        setStartMinutes(null);
      } else if (err instanceof Error && err.message === 'E2EE_REQUIRED') {
        setErrorText(
          lang === 'roman'
            ? 'Booking portal abhi owner key se integrate nahi hua. Pehle setup mukammal karein.'
            : 'Booking portal is not yet connected to the owner encryption key.'
        );
      } else {
        setErrorText(t.errGeneric);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetupFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSetupError('');
    try {
      const content = await file.text();
      setSetupKeyText(content.trim());
      setSetupFileName(file.name);
    } catch {
      setSetupError(
        lang === 'roman' ? 'Key file read nahi ho saki.' : 'Could not read the selected key file.'
      );
    } finally {
      if (setupFileRef.current) setupFileRef.current.value = '';
    }
  };

  const handleIntegrateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSetupError('');
    if (!setupKeyText.trim()) {
      setSetupError(
        lang === 'roman'
          ? 'Pehle Encrypted Key file (.json) select karein ya paste karein.'
          : 'Please upload or paste the Encrypted Key file first.'
      );
      return;
    }
    if (!setupPasscode) {
      setSetupError(
        lang === 'roman' ? 'Apna Secret Passcode likhein.' : 'Please enter your Secret Passcode.'
      );
      return;
    }

    setSetupBusy(true);
    try {
      // Strictly verifies private key ownership in memory and extracts ONLY the public key
      const verified = await verifyOwnerKeyBundlePublicOnly(setupKeyText, setupPasscode);
      await integrateBookingPortalWithKey(verified.publicJwk, verified.keyId);
      setIntegratedKeyIdBanner(verified.keyId);
      setSwitchModalOpen(false);
      setSetupKeyText('');
      setSetupPasscode('');
      setSetupFileName('');
      setClubMeta((prev) => ({
        ...(prev ?? DEFAULT_META),
        e2eeKeyId: verified.keyId,
        e2eePublicJwk: verified.publicJwk,
        e2eeIntegrated: true,
      }));
    } catch (err) {
      if (err instanceof Error && err.message.includes('Firestore')) {
        setSetupError(
          lang === 'roman'
            ? 'Internet ya server error — dubara try karein.'
            : 'Connection error. Please try again.'
        );
      } else {
        setSetupError(
          lang === 'roman'
            ? 'Key ya Secret Passcode ghalat hai — dobara check karein.'
            : 'Invalid key file or passcode.'
        );
      }
    } finally {
      setSetupBusy(false);
    }
  };

  const renderLiveStatusCard = (stId: StationId) => {
    const name = stId === 'station-1' ? meta.station1Name : meta.station2Name;
    const status = stId === 'station-1' ? meta.station1Status : meta.station2Status;
    const expEnd = stId === 'station-1' ? meta.station1ExpectedEndMillis : meta.station2ExpectedEndMillis;
    const todayBookedCount = bookedSetByStation[stId].size;

    const statusInfo =
      status === 'running'
        ? { label: t.running, dot: 'bg-blue-500', text: 'text-blue-400', border: 'border-blue-500/35' }
        : status === 'paused'
          ? { label: t.paused, dot: 'bg-amber-500', text: 'text-amber-400', border: 'border-amber-500/35' }
          : status === 'maintenance'
            ? { label: t.maintenance, dot: 'bg-red-500', text: 'text-red-400', border: 'border-red-500/35' }
            : { label: t.available, dot: 'bg-emerald-500', text: 'text-emerald-400', border: 'border-emerald-500/35' };

    const freeTimeText =
      status === 'running' && expEnd > Date.now()
        ? new Date(expEnd).toLocaleTimeString('en-PK', { hour: 'numeric', minute: '2-digit' })
        : '';

    return (
      <div
        key={stId}
        className={`rounded-2xl bg-[#0D111C] border ${statusInfo.border} p-3.5 text-left`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-display font-bold text-sm text-white truncate">{name}</span>
          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${statusInfo.dot}`} />
        </div>
        <p className={`text-xs font-semibold mt-1 ${statusInfo.text}`}>{statusInfo.label}</p>
        {freeTimeText ? (
          <p className="text-[11px] text-slate-400 mt-0.5 font-mono">
            {t.freeApprox} {freeTimeText}
          </p>
        ) : (
          <p className="text-[11px] text-slate-400 mt-0.5">
            {todayBookedCount > 0
              ? `${Math.round(todayBookedCount * 0.5 * 10) / 10}h ${t.slotBooked.toLowerCase()}`
              : t.available}
          </p>
        )}
      </div>
    );
  };

  if (confirmed) {
    const dateLabel = formatReadableDate(confirmed.dateKey, lang);
    const timeRange = formatSlotRange(confirmed.startMinutes, confirmed.endMinutes);
    const priceText = formatCurrency(confirmed.estimatedPrice, confirmed.currencyPrefix);
    const waText = buildBookingConfirmationMessage({
      clubName: confirmed.clubName,
      bookingId: confirmed.id,
      stationName: confirmed.stationName,
      customerName: confirmed.customerName,
      dateLabel,
      timeRange,
      playerType: confirmed.playerType,
      durationMinutes: confirmed.durationMinutes,
      estimatedPrice: priceText,
      lang,
    });
    const waUrl = buildWhatsAppUrl(confirmed.customerPhone, waText);

    return (
      <div className="min-h-screen bg-[#07090F] text-slate-100 px-4 py-6 pt-safe pb-safe flex flex-col items-center">
        <div className="w-full max-w-md space-y-4">
          <div className="flex justify-end">
            <div className="inline-flex rounded-xl bg-[#0D111C] border border-white/10 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => toggleLang('roman')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  lang === 'roman' ? 'bg-blue-600 text-white' : 'text-slate-400'
                }`}
              >
                Roman Urdu
              </button>
              <button
                type="button"
                onClick={() => toggleLang('en')}
                className={`px-3 py-1.5 rounded-lg transition-colors ${
                  lang === 'en' ? 'bg-blue-600 text-white' : 'text-slate-400'
                }`}
              >
                English
              </button>
            </div>
          </div>

          <div className="rounded-3xl bg-[#0D111C] border border-emerald-500/35 p-6 shadow-2xl text-center space-y-4">
            <CheckCircle2 className="w-16 h-16 text-emerald-500 mx-auto" />
            <div>
              <h1 className="text-2xl font-display font-bold text-white">{t.confirmedTitle}</h1>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">{t.confirmedDesc}</p>
            </div>

            <div className="rounded-2xl bg-[#07090F] border border-white/10 p-4 text-left space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Booking ID</span>
                <span className="font-mono font-bold text-blue-400">
                  {confirmed.id.slice(0, 10).toUpperCase()}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Console</span>
                <span className="font-semibold text-white">{confirmed.stationName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Date</span>
                <span className="font-semibold text-white">{dateLabel}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Time</span>
                <span className="font-mono font-bold text-emerald-400">{timeRange}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Mode</span>
                <span className="text-white">
                  {confirmed.playerType} · {confirmed.durationMinutes} min
                </span>
              </div>
              <div className="flex justify-between gap-2 pt-2 border-t border-white/10">
                <span className="text-slate-400">{t.estBill}</span>
                <span className="font-mono font-bold text-white">{priceText}</span>
              </div>
            </div>

            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold transition-colors"
              >
                <MessageCircle className="w-5 h-5" />
                {t.waBtn}
              </a>
            )}

            <button
              type="button"
              onClick={() =>
                downloadBookingCalendarIcs({
                  bookingId: confirmed.id,
                  clubName: confirmed.clubName,
                  stationName: confirmed.stationName,
                  customerName: confirmed.customerName,
                  dateKey: confirmed.dateKey,
                  startMinutes: confirmed.startMinutes,
                  endMinutes: confirmed.endMinutes,
                  estimatedPriceText: priceText,
                  playerType: confirmed.playerType,
                  reminderMinutesBefore: 15,
                })
              }
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/35 text-blue-200 text-xs font-semibold transition-colors"
            >
              <Bell className="w-4 h-4 shrink-0" />
              {t.addCalendarBtn}
            </button>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextSafely(waText);
                  if (ok) {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1800);
                  }
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-slate-100 text-xs font-semibold transition-colors"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                {copied ? t.copied : t.copyBtn}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmed(null);
                  setStartMinutes(null);
                  setNotes('');
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 text-xs font-semibold transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                {t.bookAnother}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isPortalIntegrated = Boolean(
    clubMeta?.e2eeIntegrated === true && clubMeta?.e2eeKeyId && clubMeta?.e2eePublicJwk
  );

  // Clean loading state so setup screen never flashes before live status responds
  if (loadingMeta && !confirmed) {
    return (
      <div className="min-h-screen bg-[#07090F] text-slate-100 px-4 py-10 pt-safe pb-safe flex items-center justify-center">
        <div className="w-full max-w-sm rounded-3xl bg-[#0D111C] border border-white/10 p-8 text-center space-y-3 shadow-2xl">
          <Loader2 className="w-8 h-8 animate-spin text-blue-400 mx-auto" />
          <p className="text-sm font-semibold text-white">{meta.clubName}</p>
          <p className="text-xs text-slate-400">{t.offlineWait}</p>
        </div>
      </div>
    );
  }

  // Offline/connection error state (do not falsely show setup screen when unreachable)
  if (metaError && !clubMeta && !confirmed) {
    return (
      <div className="min-h-screen bg-[#07090F] text-slate-100 px-4 py-10 pt-safe pb-safe flex items-center justify-center">
        <div className="w-full max-w-sm rounded-3xl bg-[#0D111C] border border-amber-500/30 p-7 text-center space-y-4 shadow-2xl">
          <AlertCircle className="w-10 h-10 text-amber-400 mx-auto" />
          <div>
            <h1 className="text-lg font-display font-bold text-white">{meta.clubName}</h1>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              {lang === 'roman'
                ? 'Internet connection check kar ke page refresh karein.'
                : 'Could not reach live booking service. Please check your internet and reload.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold"
          >
            <RefreshCw className="w-4 h-4" />
            {lang === 'roman' ? 'Dobara Try Karein' : 'Retry'}
          </button>
        </div>
      </div>
    );
  }

  // One-Time Booking Portal Integration Screen — permanently disappears forever once completed
  if (!isPortalIntegrated && !confirmed) {
    return (
      <div className="min-h-screen bg-[#07090F] text-slate-100 px-4 py-6 pt-safe pb-10 flex flex-col items-center justify-center">
        <div className="w-full max-w-md space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-violet-600 flex items-center justify-center shrink-0">
                <Gamepad2 className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <h1 className="text-base font-display font-bold text-white truncate">{meta.clubName}</h1>
                <p className="text-[11px] text-slate-400 truncate">
                  {lang === 'roman' ? 'One-Time Setup' : 'One-Time Setup'}
                </p>
              </div>
            </div>
            <div className="inline-flex items-center rounded-xl bg-[#0D111C] border border-white/10 p-0.5 text-[11px] font-semibold shrink-0">
              <button
                type="button"
                onClick={() => toggleLang('roman')}
                className={`px-2.5 py-1.5 rounded-lg transition-colors ${
                  lang === 'roman' ? 'bg-blue-600 text-white' : 'text-slate-400'
                }`}
              >
                Roman
              </button>
              <button
                type="button"
                onClick={() => toggleLang('en')}
                className={`px-2.5 py-1.5 rounded-lg transition-colors ${
                  lang === 'en' ? 'bg-blue-600 text-white' : 'text-slate-400'
                }`}
              >
                ENG
              </button>
            </div>
          </div>

          <form
            onSubmit={handleIntegrateSubmit}
            className="rounded-3xl bg-[#0D111C] border border-emerald-500/35 p-5 sm:p-6 shadow-2xl space-y-4"
          >
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto">
                <ShieldCheck className="w-7 h-7 text-emerald-400" />
              </div>
              <h2 className="text-xl font-display font-bold text-white">
                {lang === 'roman' ? 'Connect Owner Key' : 'Connect Owner Key'}
              </h2>
              <p className="text-xs text-slate-400">
                {lang === 'roman'
                  ? 'One-time setup — key file aur passcode lagayein.'
                  : 'One-time setup — upload key file & passcode.'}
              </p>
            </div>

            <div className="space-y-2.5">
              <input
                ref={setupFileRef}
                type="file"
                accept="application/json,.json,text/plain,.txt"
                onChange={handleSetupFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => setupFileRef.current?.click()}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-slate-100 text-xs font-semibold transition-colors"
              >
                <Upload className="w-4 h-4 text-emerald-400" />
                {setupFileName
                  ? `${setupFileName} ✓`
                  : lang === 'roman'
                    ? 'Key File Upload Karein (.json)'
                    : 'Load Key File (.json)'}
              </button>

              <textarea
                rows={3}
                value={setupKeyText}
                onChange={(e) => {
                  setSetupKeyText(e.target.value);
                  setSetupFileName('');
                  setSetupError('');
                }}
                placeholder={
                  lang === 'roman'
                    ? 'Ya Encrypted Key yahan paste karein...'
                    : 'Or paste Encrypted Key JSON here...'
                }
                className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3 py-2.5 text-xs font-mono text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
              />

              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="password"
                  autoComplete="off"
                  value={setupPasscode}
                  onChange={(e) => {
                    setSetupPasscode(e.target.value);
                    setSetupError('');
                  }}
                  placeholder={lang === 'roman' ? 'Secret Passcode *' : 'Secret Passcode *'}
                  className="w-full min-h-[46px] rounded-xl bg-[#07090F] border border-white/10 pl-10 pr-3.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
                />
              </div>
            </div>

            {setupError && (
              <div className="rounded-xl bg-red-500/12 border border-red-500/35 px-3 py-2.5 flex items-start gap-2 text-xs text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{setupError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={setupBusy}
              className="w-full min-h-[50px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-bold transition-colors shadow-lg shadow-emerald-950/40"
            >
              {setupBusy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {lang === 'roman' ? 'Integrate ho raha hai...' : 'Integrating...'}
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  {lang === 'roman' ? 'Integrate Now' : 'Integrate Now'}
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#07090F] text-slate-100 px-3 sm:px-4 py-5 pt-safe pb-12">
      <div className="w-full max-w-lg mx-auto space-y-5">
        {integratedKeyIdBanner && (
          <div className="rounded-2xl bg-emerald-500/15 border border-emerald-500/35 px-4 py-3 flex items-center justify-between gap-2 text-xs text-emerald-200">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="truncate">
                {lang === 'roman'
                  ? `Account integrated (${integratedKeyIdBanner}) — auto synced!`
                  : `Account integrated (${integratedKeyIdBanner}) — synced!`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIntegratedKeyIdBanner(null)}
              aria-label="Dismiss"
              className="text-emerald-300/80 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Top bar: New Account action + Language toggle */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-violet-600 flex items-center justify-center shrink-0">
              <Gamepad2 className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-display font-bold text-white truncate">{meta.clubName}</h1>
              <p className="text-[11px] text-slate-400 truncate">{t.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSetupError('');
                setSetupKeyText('');
                setSetupPasscode('');
                setSetupFileName('');
                setSwitchModalOpen(true);
              }}
              className="min-h-[32px] inline-flex items-center gap-1 rounded-xl bg-[#0D111C] hover:bg-white/[0.08] border border-white/10 px-2.5 text-[11px] font-semibold text-slate-300 transition-colors whitespace-nowrap"
              title={lang === 'roman' ? 'New Account Integrate Karein' : 'Integrate New Account'}
            >
              <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
              <span>{lang === 'roman' ? 'New Key' : 'New Key'}</span>
            </button>

            <div className="inline-flex items-center rounded-xl bg-[#0D111C] border border-white/10 p-0.5 text-[11px] font-semibold shrink-0">
              <Globe className="w-3.5 h-3.5 text-slate-400 ml-2 mr-1 hidden sm:block" />
              <button
                type="button"
                onClick={() => toggleLang('roman')}
                className={`px-2.5 py-1.5 rounded-lg transition-colors whitespace-nowrap ${
                  lang === 'roman' ? 'bg-blue-600 text-white' : 'text-slate-400'
                }`}
              >
                Roman
              </button>
              <button
                type="button"
                onClick={() => toggleLang('en')}
                className={`px-2.5 py-1.5 rounded-lg transition-colors whitespace-nowrap ${
                  lang === 'en' ? 'bg-blue-600 text-white' : 'text-slate-400'
                }`}
              >
                ENG
              </button>
            </div>
          </div>
        </div>

        {/* Last Booking shortcut */}
        {savedLastId && (
          <button
            type="button"
            onClick={() => {
              fetchBookingById(savedLastId)
                .then((rec) => {
                  if (rec) setConfirmed(rec);
                })
                .catch(() => {});
            }}
            className="w-full min-h-[42px] rounded-xl bg-blue-600/12 border border-blue-500/30 text-blue-300 text-xs font-semibold flex items-center justify-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4" />
            {t.myLastBooking}
          </button>
        )}

        {/* Live Status Right Now */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              {t.liveNow}
            </h2>
            {loadingMeta && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />}
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {renderLiveStatusCard('station-1')}
            {renderLiveStatusCard('station-2')}
          </div>
        </section>

        <form onSubmit={handleSubmit} className="rounded-3xl bg-[#0D111C] border border-white/10 p-4 sm:p-5 space-y-5 shadow-2xl">
          {/* 1. Date selector (Today + Pre-Book 6 more days) */}
          <div>
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-300 mb-2">
              <Calendar className="w-3.5 h-3.5 text-blue-400" />
              {t.chooseDay}
            </label>
            <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
              {dates.map((d) => {
                const active = selectedDate === d.dateKey;
                return (
                  <button
                    key={d.dateKey}
                    type="button"
                    onClick={() => setSelectedDate(d.dateKey)}
                    className={`min-w-[74px] min-h-[56px] px-2.5 py-2 rounded-xl border text-center shrink-0 transition-colors ${
                      active
                        ? 'bg-blue-600 border-blue-500 text-white'
                        : 'bg-[#07090F] border-white/10 text-slate-300'
                    }`}
                  >
                    <div className="text-xs font-bold">
                      {lang === 'roman' ? d.labelRoman : d.labelEn}
                    </div>
                    <div className="text-[10px] opacity-85 mt-0.5">{d.shortSub}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Console selector */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-2">
              {t.chooseStation}
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              {(['station-1', 'station-2'] as StationId[]).map((id) => {
                const stName = id === 'station-1' ? meta.station1Name : meta.station2Name;
                const active = stationId === id;
                const count = bookedSetByStation[id].size;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setStationId(id)}
                    className={`min-h-[54px] rounded-xl border px-3 py-2 text-center transition-colors ${
                      active
                        ? 'bg-violet-600 border-violet-500 text-white'
                        : 'bg-[#07090F] border-white/10 text-slate-300'
                    }`}
                  >
                    <div className="text-sm font-bold">{stName}</div>
                    <div className="text-[10px] opacity-80">
                      {count > 0 ? `${count} slots booked` : t.available}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Duration */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-2">
              {t.chooseDuration}
            </label>
            <div className="grid grid-cols-4 gap-2">
              {([30, 60, 90, 120] as BookingDuration[]).map((dur) => (
                <button
                  key={dur}
                  type="button"
                  onClick={() => setDurationMinutes(dur)}
                  className={`min-h-[44px] rounded-xl border text-xs font-bold transition-colors ${
                    durationMinutes === dur
                      ? 'bg-blue-600 border-blue-500 text-white'
                      : 'bg-[#07090F] border-white/10 text-slate-300'
                  }`}
                >
                  {dur === 60 ? '1h' : dur === 120 ? '2h' : `${dur}m`}
                </button>
              ))}
            </div>
          </div>

          {/* 4. Player count + Live rate */}
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-2">
              {t.choosePlayers}
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              {(['1P', '2P'] as PlayerType[]).map((pt) => {
                const active = playerType === pt;
                const price = estimateBookingPrice(
                  {
                    single30: meta.single30,
                    single60: meta.single60,
                    double30: meta.double30,
                    double60: meta.double60,
                  },
                  pt,
                  durationMinutes
                );
                return (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => setPlayerType(pt)}
                    className={`min-h-[56px] rounded-xl border px-3 py-2 text-center transition-colors ${
                      active
                        ? 'bg-emerald-600 border-emerald-500 text-white'
                        : 'bg-[#07090F] border-white/10 text-slate-300'
                    }`}
                  >
                    <div className="text-xs font-bold">{pt === '1P' ? t.oneP : t.twoP}</div>
                    <div className="text-xs font-mono tabular-nums opacity-95 mt-0.5">
                      {formatCurrency(price, meta.currencyPrefix)}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 5. Visual Time Slot Grid */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                <Clock className="w-3.5 h-3.5 text-violet-400" />
                {t.chooseTime}
              </label>
              {loadingSlots && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />}
            </div>

            {/* Booked Times Privacy Summary */}
            <div className="mb-3 rounded-xl bg-[#07090F] border border-white/[0.08] p-3 text-xs">
              {mergedBookedRanges.length === 0 ? (
                <p className="text-emerald-400 font-medium">{t.noBookedYet}</p>
              ) : (
                <div className="space-y-1">
                  <p className="text-amber-300 font-semibold">{t.bookedTimesLabel}</p>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {mergedBookedRanges.map((r) => (
                      <span
                        key={`${r.start}-${r.end}`}
                        className="px-2 py-1 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 font-mono text-[11px]"
                      >
                        {formatSlotRange(r.start, r.end)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {allStartSlots.map((m) => {
                const state = getSlotState(stationId, m);
                const bookable = canBookFrom(m);
                const isSelectedStart = startMinutes === m;
                const isInSelectedRange =
                  startMinutes !== null && m >= startMinutes && m < startMinutes + durationMinutes;

                let cls = 'bg-[#07090F] border-white/10 text-slate-200 hover:border-blue-500/50';
                let sub = '';

                if (state === 'booked') {
                  cls = 'bg-red-500/12 border-red-500/30 text-red-300/80 opacity-80 cursor-not-allowed';
                  sub = t.slotBooked;
                } else if (state === 'past') {
                  cls = 'bg-white/[0.03] border-white/[0.05] text-slate-600 cursor-not-allowed';
                  sub = t.slotPassed;
                } else if (state === 'busy') {
                  cls = 'bg-amber-500/12 border-amber-500/25 text-amber-300/80 cursor-not-allowed';
                  sub = t.slotBusyNow;
                } else if (isSelectedStart || isInSelectedRange) {
                  cls = 'bg-blue-600 border-blue-400 text-white font-bold shadow-md shadow-blue-900/40';
                } else if (!bookable) {
                  cls = 'bg-white/[0.03] border-white/[0.06] text-slate-500 cursor-not-allowed';
                }

                return (
                  <button
                    key={m}
                    type="button"
                    disabled={!bookable}
                    onClick={() => {
                      setStartMinutes(m);
                      setErrorText('');
                    }}
                    className={`min-h-[46px] rounded-xl border px-1.5 py-1.5 text-center transition-all ${cls}`}
                  >
                    <div className="text-[11px] font-mono tabular-nums font-semibold leading-tight">
                      {formatMinutesTo12h(m)}
                    </div>
                    {sub && <div className="text-[9px] mt-0.5 leading-none">{sub}</div>}
                  </button>
                );
              })}
            </div>

            {startMinutes !== null && (
              <div className="mt-3 rounded-xl bg-blue-600/15 border border-blue-500/35 px-3 py-2 text-xs text-blue-200 flex items-center justify-between gap-2">
                <span>{t.selectedRange}</span>
                <span className="font-mono font-bold">
                  {formatSlotRange(startMinutes, startMinutes + durationMinutes)}
                </span>
              </div>
            )}
          </div>

          {/* 6. Customer Details */}
          <div className="space-y-3 pt-2 border-t border-white/[0.08]">
            <label className="block text-xs font-semibold text-slate-300">{t.yourDetails}</label>
            <input
              type="text"
              required
              value={customerName}
              onChange={(e) => {
                setCustomerName(e.target.value);
                setErrorText('');
              }}
              placeholder={`${t.nameLabel} *`}
              className="w-full min-h-[46px] rounded-xl bg-[#07090F] border border-white/10 px-3.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/60"
            />
            <input
              type="tel"
              required
              value={customerPhone}
              onChange={(e) => {
                setCustomerPhone(e.target.value);
                setErrorText('');
              }}
              placeholder={`${t.phoneLabel} *`}
              className="w-full min-h-[46px] rounded-xl bg-[#07090F] border border-white/10 px-3.5 text-sm font-mono text-white focus:outline-none focus:ring-2 focus:ring-blue-500/60"
            />
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t.notesPlaceholder}
              className="w-full min-h-[42px] rounded-xl bg-[#07090F] border border-white/10 px-3.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/60"
            />
          </div>

          {errorText && (
            <div className="rounded-xl bg-red-500/12 border border-red-500/35 px-3 py-2.5 flex items-start gap-2 text-xs text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorText}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[52px] rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-50 text-white text-sm font-bold transition-all shadow-lg shadow-blue-950/50"
          >
            {submitting
              ? t.bookingBtnBusy
              : `${t.confirmBtn} — ${formatCurrency(estimatedPrice, meta.currencyPrefix)}`}
          </button>
        </form>
      </div>

      {/* Modal: Switch / Integrate New Account Key */}
      {switchModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => !setupBusy && setSwitchModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-[#0D111C] border border-emerald-500/35 p-5 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                <div>
                  <h3 className="text-base font-display font-bold text-white">
                    {lang === 'roman' ? 'New Account Integrate Karein' : 'Integrate New Account'}
                  </h3>
                  {clubMeta?.e2eeKeyId && (
                    <p className="text-[11px] font-mono text-slate-400">
                      Active: {clubMeta.e2eeKeyId}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                disabled={setupBusy}
                onClick={() => setSwitchModalOpen(false)}
                aria-label="Close"
                className="min-h-[36px] min-w-[36px] -mt-1 -mr-1 flex items-center justify-center text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleIntegrateSubmit} className="space-y-3">
              <input
                ref={setupFileRef}
                type="file"
                accept="application/json,.json,text/plain,.txt"
                onChange={handleSetupFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => setupFileRef.current?.click()}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/15 text-slate-100 text-xs font-semibold transition-colors"
              >
                <Upload className="w-4 h-4 text-emerald-400" />
                {setupFileName
                  ? `${setupFileName} ✓`
                  : lang === 'roman'
                    ? 'Key File Upload Karein (.json)'
                    : 'Load Key File (.json)'}
              </button>

              <textarea
                rows={3}
                value={setupKeyText}
                onChange={(e) => {
                  setSetupKeyText(e.target.value);
                  setSetupFileName('');
                  setSetupError('');
                }}
                placeholder={
                  lang === 'roman'
                    ? 'Ya Encrypted Key paste karein...'
                    : 'Or paste Encrypted Key JSON...'
                }
                className="w-full rounded-xl bg-[#07090F] border border-white/10 px-3 py-2.5 text-xs font-mono text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
              />

              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="password"
                  autoComplete="off"
                  value={setupPasscode}
                  onChange={(e) => {
                    setSetupPasscode(e.target.value);
                    setSetupError('');
                  }}
                  placeholder={lang === 'roman' ? 'Secret Passcode *' : 'Secret Passcode *'}
                  className="w-full min-h-[46px] rounded-xl bg-[#07090F] border border-white/10 pl-10 pr-3.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/60"
                />
              </div>

              {setupError && (
                <div className="rounded-xl bg-red-500/12 border border-red-500/35 px-3 py-2 flex items-start gap-2 text-xs text-red-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{setupError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={setupBusy}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-bold transition-colors"
              >
                {setupBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {lang === 'roman' ? 'Integrating...' : 'Integrating...'}
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    {lang === 'roman' ? 'Integrate Account' : 'Integrate Account'}
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
