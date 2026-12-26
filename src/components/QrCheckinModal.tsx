import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { CheckCircle2, Copy, Check, Loader2, RefreshCw, X } from 'lucide-react';
import { useApp } from '../hooks/useAppState';
import {
  createQrCheckinTicket,
  markQrCheckinStatus,
  subscribeQrCheckin,
  type QrCheckinDoc,
} from '../services/qrCheckin';
import type { Station } from '../types';
import { copyTextSafely } from '../utils/whatsapp';

interface QrCheckinModalProps {
  station: Station | null;
  onClose: () => void;
}

export const QrCheckinModal: React.FC<QrCheckinModalProps> = ({ station, onClose }) => {
  const { data, startSession, showToast } = useApp();
  const [ticket, setTicket] = useState<QrCheckinDoc | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [statusNote, setStatusNote] = useState<'waiting' | 'starting' | 'done'>('waiting');
  const [copied, setCopied] = useState(false);
  const [remainingSec, setRemainingSec] = useState(600);

  const startedTokenRef = useRef<string | null>(null);
  const ticketRef = useRef<QrCheckinDoc | null>(null);
  ticketRef.current = ticket;

  const generateNewTicket = async (targetStation: Station) => {
    setLoading(true);
    setErrorText('');
    setStatusNote('waiting');
    setQrDataUrl('');
    startedTokenRef.current = null;

    try {
      const prev = ticketRef.current;
      if (prev && (prev.status === 'open' || prev.status === 'submitted')) {
        markQrCheckinStatus(prev.token, 'cancelled').catch(() => {});
      }

      const created = await createQrCheckinTicket(targetStation, data.settings);
      const url = `${window.location.origin}/?checkin=${encodeURIComponent(created.token)}`;
      const imgUrl = await QRCode.toDataURL(url, {
        width: 320,
        margin: 2,
        color: {
          dark: '#07090F',
          light: '#FFFFFF',
        },
        errorCorrectionLevel: 'M',
      });
      setTicket(created);
      setQrDataUrl(imgUrl);
      setRemainingSec(Math.max(0, Math.floor((created.expiresAtMillis - Date.now()) / 1000)));
    } catch {
      setErrorText('Could not create QR check-in code. Check internet connection.');
    } finally {
      setLoading(false);
    }
  };

  // Generate fresh one-time ticket whenever modal opens for a station
  useEffect(() => {
    if (!station) {
      setTicket(null);
      setQrDataUrl('');
      setErrorText('');
      setStatusNote('waiting');
      return;
    }
    void generateNewTicket(station);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [station?.id]);

  // Countdown timer for QR expiration
  useEffect(() => {
    if (!ticket || statusNote === 'done') return;
    const id = window.setInterval(() => {
      const left = Math.max(0, Math.floor((ticket.expiresAtMillis - Date.now()) / 1000));
      setRemainingSec(left);
    }, 1000);
    return () => window.clearInterval(id);
  }, [ticket, statusNote]);

  // Real-time listener on the single check-in doc
  useEffect(() => {
    if (!ticket?.token || !station) return;
    const currentToken = ticket.token;

    const unsub = subscribeQrCheckin(
      currentToken,
      (latest) => {
        if (!latest) return;
        setTicket(latest);
        if (latest.status === 'submitted' && startedTokenRef.current !== currentToken) {
          startedTokenRef.current = currentToken;
          setStatusNote('starting');

          void (async () => {
            const createdSession = await startSession({
              stationId: latest.stationId,
              customerName: latest.customerName,
              customerPhone: latest.customerPhone,
              playerType: latest.playerType,
              packageMinutes: latest.packageMinutes,
              notes: latest.notes,
            });
            try {
              await markQrCheckinStatus(currentToken, createdSession ? 'started' : 'cancelled');
            } catch {
              // Non-fatal
            }
            if (createdSession) {
              setStatusNote('done');
              showToast(`QR check-in: ${latest.stationName} started for ${latest.customerName}!`, 'success');
              setTimeout(() => {
                onClose();
              }, 1100);
            } else {
              setErrorText('Could not start session — station may already be busy.');
              setStatusNote('waiting');
            }
          })();
        }
      },
      () => {
        setErrorText('Connection interrupted while waiting for scan.');
      }
    );

    return () => {
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket?.token]);

  const handleClose = () => {
    const cur = ticketRef.current;
    if (cur && cur.status === 'open' && startedTokenRef.current !== cur.token) {
      markQrCheckinStatus(cur.token, 'cancelled').catch(() => {});
    }
    onClose();
  };

  if (!station) return null;

  const checkinUrl = ticket
    ? `${window.location.origin}/?checkin=${encodeURIComponent(ticket.token)}`
    : '';
  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  const handleCopyUrl = async () => {
    if (!checkinUrl) return;
    const ok = await copyTextSafely(checkinUrl);
    if (ok) {
      setCopied(true);
      showToast('Check-in link copied.', 'success');
      setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-xs p-0 sm:p-4"
      onClick={handleClose}
    >
      <div
        className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 text-left">
          <div>
            <h3 className="text-lg font-display font-bold text-slate-900 dark:text-white">
              {station.name} — Customer QR
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Scan with phone camera to pick players & start timer
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] -mt-2 -mr-2 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-5 flex flex-col items-center justify-center min-h-[260px]">
          {loading ? (
            <div className="flex flex-col items-center gap-3 text-slate-500 dark:text-slate-400 py-10">
              <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
              <p className="text-sm">Generating one-time QR...</p>
            </div>
          ) : statusNote === 'done' ? (
            <div className="flex flex-col items-center gap-3 py-8">
              <CheckCircle2 className="w-14 h-14 text-emerald-500" />
              <p className="text-base font-display font-bold text-emerald-600 dark:text-emerald-400">
                Session Started!
              </p>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {ticket?.customerName} · {ticket?.playerType} · {ticket?.packageMinutes}m
              </p>
            </div>
          ) : statusNote === 'starting' ? (
            <div className="flex flex-col items-center gap-3 py-10">
              <Loader2 className="w-10 h-10 animate-spin text-emerald-500" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Starting timer for {ticket?.customerName}...
              </p>
            </div>
          ) : errorText ? (
            <div className="py-6 space-y-4">
              <p className="text-sm text-red-500 dark:text-red-400">{errorText}</p>
              <button
                type="button"
                onClick={() => generateNewTicket(station)}
                className="min-h-[44px] inline-flex items-center gap-2 px-4 rounded-xl bg-blue-600 text-white text-sm font-semibold"
              >
                <RefreshCw className="w-4 h-4" />
                Try Again
              </button>
            </div>
          ) : qrDataUrl ? (
            <>
              <div className="p-3 rounded-2xl bg-white shadow-lg border border-slate-200 inline-block">
                <img
                  src={qrDataUrl}
                  alt={`QR check-in code for ${station.name}`}
                  className="w-56 h-56 block rounded-lg"
                />
              </div>
              <p className="mt-4 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {remainingSec > 0
                  ? `Waiting for scan · Expires in ${mm}:${ss}`
                  : 'QR code expired — refresh to generate a new one'}
              </p>
              <div className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                1P: {data.settings.currencyPrefix} {data.settings.pricing.single30}/30m · {data.settings.currencyPrefix} {data.settings.pricing.single60}/60m
                <br />
                2P: {data.settings.currencyPrefix} {data.settings.pricing.double30}/30m · {data.settings.currencyPrefix} {data.settings.pricing.double60}/60m
              </div>
            </>
          ) : null}
        </div>

        {statusNote === 'waiting' && ticket && (
          <div className="mt-5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={handleCopyUrl}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-800 dark:text-slate-100 text-xs font-semibold transition-colors"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copied' : 'Copy Link'}
            </button>
            <button
              type="button"
              onClick={() => generateNewTicket(station)}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600/15 hover:bg-blue-600/25 text-blue-700 dark:text-blue-300 text-xs font-semibold transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              New QR
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
