import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  CalendarCheck2,
  Check,
  Copy,
  Download,
  Globe,
  Loader2,
  Lock,
  MessageCircle,
  Play,
  QrCode,
  Share2,
  Trash2,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useApp } from '../hooks/useAppState';
import {
  formatLocalDateKeyFromDate,
  formatReadableDate,
  formatSlotRange,
  subscribeClubVaultStatus,
  subscribeUpcomingBookings,
  syncClubLiveStatus,
  updateBookingStatusAtomic,
  type BookingRecordDoc,
  type ClubVaultStatus,
} from '../services/bookings';
import type { PackageMinutes } from '../types';
import { formatCurrency } from '../utils/billing';
import {
  buildBookingConfirmationMessage,
  buildBookingGroupInviteMessage,
  copyTextSafely,
} from '../utils/whatsapp';

interface BookingsPageProps {
  onShareText: (title: string, text: string, phone?: string) => void;
  bookings?: BookingRecordDoc[];
}

export const BookingsPage: React.FC<BookingsPageProps> = ({ onShareText }) => {
  const { data, startSession, showToast, setActivePage } = useApp();
  const [lang, setLang] = useState<'roman' | 'en'>('roman');
  const [tab, setTab] = useState<'confirmed' | 'started' | 'cancelled'>('confirmed');
  const [bookings, setBookings] = useState<BookingRecordDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [vault, setVault] = useState<ClubVaultStatus>({
    loading: true,
    serverKeyId: null,
    localKeyId: null,
    authorized: false,
    integrated: false,
  });
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<BookingRecordDoc | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const bookingUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://abdullah-console.netlify.app/?book=1';
    return `${window.location.origin}/?book=1`;
  }, []);

  // Push fresh live station status when opening Bookings page
  useEffect(() => {
    void syncClubLiveStatus(data.settings, data.stations, data.sessions).catch(() => {});
  }, [data.settings, data.stations, data.sessions]);

  // Generate permanent Fixed QR code image
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(bookingUrl, {
      width: 512,
      margin: 2,
      color: { dark: '#07090F', light: '#FFFFFF' },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [bookingUrl]);

  // Watch pairing status so unauthorized devices never see private bookings
  useEffect(() => {
    const unsubVault = subscribeClubVaultStatus((status) => {
      setVault(status);
      if (!status.loading && !status.authorized) {
        setBookings([]);
        setLoading(false);
      }
    });
    return () => unsubVault();
  }, []);

  // Subscribe upcoming bookings from today onwards (only opens query when paired)
  useEffect(() => {
    const todayKey = formatLocalDateKeyFromDate(new Date());
    const unsub = subscribeUpcomingBookings(
      todayKey,
      (list) => {
        setBookings(list);
        setLoading(false);
      },
      () => {
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  const filtered = useMemo(
    () => bookings.filter((b) => b.status === tab),
    [bookings, tab]
  );

  const confirmedCount = useMemo(
    () => bookings.filter((b) => b.status === 'confirmed').length,
    [bookings]
  );

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = 'abdullah-console-booking-qr.png';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast(
      lang === 'roman'
        ? 'Fixed QR image download ho gaya — WhatsApp group mein bhej dein!'
        : 'Fixed QR image downloaded!',
      'success'
    );
  };

  const handleCopyLink = async () => {
    const ok = await copyTextSafely(bookingUrl);
    if (ok) {
      setCopied(true);
      showToast(lang === 'roman' ? 'Booking link copy ho gaya.' : 'Booking link copied.', 'success');
      setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleShareGroup = () => {
    const msg = buildBookingGroupInviteMessage({
      clubName: data.settings.clubName,
      bookingUrl,
    });
    onShareText(
      lang === 'roman' ? 'WhatsApp Group Mein Booking Link Bhejein' : 'Share Booking Link to Group',
      msg,
      ''
    );
  };

  const handleSendCustomerWa = (b: BookingRecordDoc) => {
    const dateLabel = formatReadableDate(b.dateKey, lang);
    const timeRange = formatSlotRange(b.startMinutes, b.endMinutes);
    const msg = buildBookingConfirmationMessage({
      clubName: b.clubName,
      bookingId: b.id,
      stationName: b.stationName,
      customerName: b.customerName,
      dateLabel,
      timeRange,
      playerType: b.playerType,
      durationMinutes: b.durationMinutes,
      estimatedPrice: formatCurrency(b.estimatedPrice, b.currencyPrefix),
      lang,
    });
    onShareText(`WhatsApp Confirmation (${b.customerName})`, msg, b.customerPhone);
  };

  const handleStartFromBooking = async (b: BookingRecordDoc) => {
    setBusyId(b.id);
    try {
      const pkg: PackageMinutes = b.durationMinutes === 30 ? 30 : 60;
      const created = await startSession({
        stationId: b.stationId,
        customerName: b.customerName,
        customerPhone: b.customerPhone,
        playerType: b.playerType,
        packageMinutes: pkg,
        notes: `${b.notes ? `${b.notes} · ` : ''}Booked ${formatSlotRange(b.startMinutes, b.endMinutes)}`,
      });
      if (!created) {
        return;
      }
      await updateBookingStatusAtomic(b, 'started');
      showToast(
        lang === 'roman'
          ? `${b.stationName} timer ${b.customerName} ke liye start ho gaya!`
          : `Started ${b.stationName} for ${b.customerName}!`,
        'success'
      );
      setActivePage('dashboard');
    } catch {
      showToast(
        lang === 'roman' ? 'Booking status update nahi ho saka.' : 'Could not update booking status.',
        'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setBusyId(cancelTarget.id);
    try {
      await updateBookingStatusAtomic(cancelTarget, 'cancelled');
      showToast(
        lang === 'roman'
          ? 'Booking cancel ho gayi — slot dobara sab ke liye khul gaya!'
          : 'Booking cancelled and slot released.',
        'success'
      );
    } catch {
      showToast(
        lang === 'roman' ? 'Cancel nahi ho saka. Internet check karein.' : 'Could not cancel booking.',
        'error'
      );
    } finally {
      setBusyId(null);
      setCancelTarget(null);
    }
  };

  const isRoman = lang === 'roman';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <CalendarCheck2 className="w-6 h-6 text-blue-500" />
            {isRoman ? 'Bookings & Pre-Bookings' : 'Bookings & Pre-Bookings'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            {isRoman
              ? 'Fixed QR WhatsApp group mein bhejein — jo pehle book kare usi ka slot lock hoga.'
              : 'Share the permanent QR in your WhatsApp group for first-come, first-served booking.'}
          </p>
        </div>

        <div className="inline-flex items-center rounded-xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/10 p-0.5 text-xs font-semibold">
          <Globe className="w-3.5 h-3.5 text-slate-400 ml-2 mr-1" />
          <button
            type="button"
            onClick={() => setLang('roman')}
            className={`px-3 py-1.5 rounded-lg transition-colors ${
              isRoman ? 'bg-blue-600 text-white' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Roman
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`px-3 py-1.5 rounded-lg transition-colors ${
              !isRoman ? 'bg-blue-600 text-white' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            English
          </button>
        </div>
      </div>

      {/* Fixed Booking QR Card */}
      <section className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-5 flex flex-col sm:flex-row items-center gap-5">
        <div className="p-3 rounded-2xl bg-white border border-slate-200 shadow-sm shrink-0">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="Fixed Booking QR Code"
              className="w-40 h-40 block rounded-lg"
            />
          ) : (
            <div className="w-40 h-40 flex items-center justify-center">
              <QrCode className="w-10 h-10 text-slate-400 animate-pulse" />
            </div>
          )}
        </div>

        <div className="flex-1 text-center sm:text-left space-y-3 min-w-0">
          <div>
            <h2 className="text-lg font-display font-bold text-slate-900 dark:text-white">
              {isRoman ? 'Fixed Booking QR (Hamesha Ek Hi Rahe Ga)' : 'Permanent Booking QR'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {isRoman
                ? 'Yeh QR kabhi expire ya change nahi hota. Download kar ke WhatsApp group mein bhej dein ya desk par print laga dein.'
                : 'This QR never expires. Download it for your WhatsApp group or display it at the counter.'}
            </p>
            <p className="text-xs font-mono text-blue-600 dark:text-blue-400 mt-1.5 break-all">
              {bookingUrl}
            </p>
          </div>

          <div className="flex flex-wrap justify-center sm:justify-start gap-2">
            <button
              type="button"
              onClick={handleShareGroup}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
            >
              <Share2 className="w-4 h-4" />
              {isRoman ? 'WhatsApp Group Share' : 'Share to Group'}
            </button>
            <button
              type="button"
              onClick={handleDownloadQr}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
            >
              <Download className="w-4 h-4" />
              {isRoman ? 'QR Image Download' : 'Download PNG'}
            </button>
            <button
              type="button"
              onClick={handleCopyLink}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 rounded-xl bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.14] text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
              {copied ? (isRoman ? 'Copy Ho Gaya' : 'Copied') : isRoman ? 'Link Copy' : 'Copy Link'}
            </button>
          </div>
        </div>
      </section>

      {/* Live Bookings List */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'confirmed', label: isRoman ? `Confirmed (${confirmedCount})` : `Confirmed (${confirmedCount})` },
              { id: 'started', label: isRoman ? 'Started' : 'Started' },
              { id: 'cancelled', label: isRoman ? 'Cancelled' : 'Cancelled' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold transition-colors border ${
                tab === item.id
                  ? 'bg-blue-600 text-white border-blue-500'
                  : 'bg-white dark:bg-[#0D111C] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/10'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {vault.loading || loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-slate-500 text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-blue-500" />
            <span>{isRoman ? 'Bookings load ho rahi hain...' : 'Loading bookings...'}</span>
          </div>
        ) : !vault.authorized ? (
          <div className="rounded-2xl bg-amber-500/[0.06] dark:bg-amber-950/20 border border-amber-500/30 py-10 px-5 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6 text-amber-600 dark:text-amber-400" />
            </div>
            <h3 className="text-base font-display font-bold text-slate-900 dark:text-white">
              {isRoman ? 'Private Bookings — Sirf Paired Owners Ke Liye' : 'Private Bookings Vault Locked'}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 max-w-md mx-auto leading-relaxed">
              {isRoman
                ? 'Customer bookings sirf Abdullah aur us ke bhai ke paired devices par show hoti hain. Agar yeh Owner ya Bhai ka phone hai to Settings mein Encryption Vault open kar ke Key pair/import karein.'
                : 'Bookings are strictly visible only on Abdullah and his brother’s paired devices. Open Settings to import or pair the Owner Encryption Key.'}
            </p>
            <button
              type="button"
              onClick={() => setActivePage('settings')}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition-colors"
            >
              <Lock className="w-4 h-4" />
              {isRoman ? 'Settings → Encryption Vault' : 'Open Encryption Vault'}
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] py-12 px-4 text-center text-sm text-slate-500 dark:text-slate-400">
            {isRoman
              ? 'Abhi is list mein koi booking nahi hai. Fixed QR group mein share karein!'
              : 'No bookings in this tab yet.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filtered.map((b) => {
              const dateLabel = formatReadableDate(b.dateKey, lang);
              const timeRange = formatSlotRange(b.startMinutes, b.endMinutes);
              const isBusy = busyId === b.id;

              return (
                <div
                  key={b.id}
                  className="rounded-2xl bg-white dark:bg-[#0D111C] border border-slate-200 dark:border-white/[0.08] p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-slate-900 dark:text-white truncate">
                          {b.customerName}
                        </h3>
                        <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {b.customerPhone}
                        </p>
                      </div>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-1 rounded-lg shrink-0 ${
                          b.status === 'confirmed'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : b.status === 'started'
                              ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                              : 'bg-red-500/15 text-red-600 dark:text-red-400'
                        }`}
                      >
                        {b.stationName}
                      </span>
                    </div>

                    <div className="rounded-xl bg-slate-50 dark:bg-[#07090F] px-3 py-2 text-xs space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">{isRoman ? 'Din' : 'Date'}</span>
                        <span className="font-semibold text-slate-900 dark:text-white">{dateLabel}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">{isRoman ? 'Time Slot' : 'Time Slot'}</span>
                        <span className="font-mono font-bold text-blue-600 dark:text-blue-400">
                          {timeRange}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">{isRoman ? 'Mode / Bill' : 'Mode / Est.'}</span>
                        <span className="font-mono text-slate-900 dark:text-white">
                          {b.playerType} · {b.durationMinutes}m · {formatCurrency(b.estimatedPrice, b.currencyPrefix)}
                        </span>
                      </div>
                    </div>

                    {b.notes && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Note: {b.notes}
                      </p>
                    )}
                  </div>

                  {b.status === 'confirmed' && (
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSendCustomerWa(b)}
                        className="min-h-[42px] inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600/15 hover:bg-emerald-600/25 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        WhatsApp
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleStartFromBooking(b)}
                        className="min-h-[42px] inline-flex items-center justify-center gap-1 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold transition-colors"
                      >
                        <Play className="w-3.5 h-3.5" />
                        {isRoman ? 'Start' : 'Start'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setCancelTarget(b)}
                        className="min-h-[42px] inline-flex items-center justify-center gap-1 rounded-xl bg-red-600/12 hover:bg-red-600/20 text-red-600 dark:text-red-400 text-[11px] font-semibold transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {isRoman ? 'Cancel' : 'Cancel'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title={isRoman ? 'Booking Cancel Karein?' : 'Cancel Booking?'}
        description={
          cancelTarget
            ? isRoman
              ? `${cancelTarget.customerName} (${cancelTarget.stationName}, ${formatSlotRange(cancelTarget.startMinutes, cancelTarget.endMinutes)}) ki booking cancel ho jaye gi aur yeh slot dobara sab ke liye free ho jaye ga.`
              : `Cancel ${cancelTarget.customerName}'s booking on ${cancelTarget.stationName} (${formatSlotRange(cancelTarget.startMinutes, cancelTarget.endMinutes)})? The slot will immediately reopen.`
            : ''
        }
        confirmLabel={isRoman ? 'Haan, Cancel Karein' : 'Cancel Booking'}
        destructive
        onCancel={() => setCancelTarget(null)}
        onConfirm={handleConfirmCancel}
      />
    </div>
  );
};
