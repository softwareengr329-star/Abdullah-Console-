import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Gamepad2, Loader2 } from 'lucide-react';
import {
  fetchQrCheckin,
  submitCustomerCheckin,
  type QrCheckinDoc,
} from '../services/qrCheckin';
import type { PackageMinutes, PlayerType } from '../types';
import { formatCurrency } from '../utils/billing';

interface CustomerCheckinPageProps {
  token: string;
}

export const CustomerCheckinPage: React.FC<CustomerCheckinPageProps> = ({ token }) => {
  const [lang, setLang] = useState<'roman' | 'en'>('roman');
  const [loading, setLoading] = useState(true);
  const [ticket, setTicket] = useState<QrCheckinDoc | null>(null);
  const [errorText, setErrorText] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [playerType, setPlayerType] = useState<PlayerType>('1P');
  const [packageMinutes, setPackageMinutes] = useState<PackageMinutes>(30);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const isRoman = lang === 'roman';

  useEffect(() => {
    let active = true;
    fetchQrCheckin(token)
      .then((docData) => {
        if (!active) return;
        if (!docData) {
          setErrorText('Yeh QR code valid nahi hai ya expire ho chuka hai.');
        } else if (docData.status === 'cancelled') {
          setErrorText('Yeh QR code cancel ho chuka hai. Counter se naya QR scan karein.');
        } else if (docData.status === 'submitted' || docData.status === 'started') {
          setCustomerName(docData.customerName);
          setPlayerType(docData.playerType);
          setPackageMinutes(docData.packageMinutes);
          setSubmitted(true);
          setTicket(docData);
        } else if (Date.now() > docData.expiresAtMillis) {
          setErrorText('Yeh QR code expire ho chuka hai. Counter se naya QR scan karein.');
        } else {
          setTicket(docData);
        }
      })
      .catch(() => {
        if (!active) return;
        setErrorText('Connection masla — dubara koshish karein.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const getPrice = (pt: PlayerType, pm: PackageMinutes, t: QrCheckinDoc) => {
    if (pt === '1P') return pm === 30 ? t.single30 : t.single60;
    return pm === 30 ? t.double30 : t.double60;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket) return;
    if (!customerName.trim()) {
      setErrorText(isRoman ? 'Apna naam zaroor likhein.' : 'Please enter your name.');
      return;
    }
    setSubmitting(true);
    setErrorText('');
    try {
      await submitCustomerCheckin(token, {
        customerName,
        customerPhone,
        playerType,
        packageMinutes,
        notes,
        e2eeKeyId: ticket.e2eeKeyId,
        e2eePublicJwk: ticket.e2eePublicJwk,
      });
      setSubmitted(true);
    } catch {
      setErrorText(
        isRoman
          ? 'Submit nahi ho saka. Shayad yeh QR pehle hi use ho chuka hai.'
          : 'Could not submit. This QR may already be used.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#07090F] text-slate-100 flex flex-col items-center justify-center px-4 py-8 pt-safe pb-safe">
      <div className="w-full max-w-md">
        <div className="flex justify-end mb-3">
          <div className="inline-flex rounded-xl bg-[#0D111C] border border-white/10 p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setLang('roman')}
              className={`px-2.5 py-1.5 rounded-lg transition-colors ${
                isRoman ? 'bg-blue-600 text-white' : 'text-slate-400'
              }`}
            >
              Roman
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`px-2.5 py-1.5 rounded-lg transition-colors ${
                !isRoman ? 'bg-blue-600 text-white' : 'text-slate-400'
              }`}
            >
              ENG
            </button>
          </div>
        </div>

        <div className="flex flex-col items-center text-center mb-6">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600 to-violet-600 flex items-center justify-center shadow-lg shadow-blue-950/50 mb-3">
            <Gamepad2 className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-2xl font-display font-bold text-white">
            {ticket?.clubName ?? 'Abdullah Console'}
          </h1>
          {ticket && (
            <p className="text-sm text-blue-400 font-semibold mt-1">
              {ticket.stationName}
            </p>
          )}
        </div>

        <div className="rounded-3xl bg-[#0D111C] border border-white/10 p-6 shadow-2xl">
          {loading ? (
            <div className="py-10 flex flex-col items-center gap-3 text-slate-400">
              <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
              <p className="text-sm">{isRoman ? 'Options load ho rahe hain...' : 'Loading session options...'}</p>
            </div>
          ) : submitted ? (
            <div className="py-8 text-center space-y-3">
              <CheckCircle2 className="w-14 h-14 text-emerald-500 mx-auto" />
              <h2 className="text-xl font-display font-bold text-white">Done!</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                {isRoman ? (
                  <>
                    Shukriya <strong>{customerName || ticket?.customerName}</strong>! Counter screen par aap ka{' '}
                    <strong>{ticket?.stationName}</strong> timer start ho raha hai.
                  </>
                ) : (
                  <>
                    Thank you <strong>{customerName || ticket?.customerName}</strong>! Your{' '}
                    <strong>{ticket?.stationName}</strong> timer is starting on the counter screen.
                  </>
                )}
              </p>
              {ticket && (
                <p className="text-xs font-mono text-blue-300 pt-2">
                  {playerType} · {packageMinutes}m ·{' '}
                  {formatCurrency(getPrice(playerType, packageMinutes, ticket), ticket.currencyPrefix)}
                </p>
              )}
            </div>
          ) : !ticket ? (
            <div className="py-8 text-center space-y-3">
              <AlertCircle className="w-12 h-12 text-amber-500 mx-auto" />
              <p className="text-sm text-slate-300">{errorText || (isRoman ? 'Ghalat QR code.' : 'Invalid QR code.')}</p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  {isRoman ? 'Aap ka Naam' : 'Your Name'} <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => {
                    setCustomerName(e.target.value);
                    setErrorText('');
                  }}
                  placeholder={isRoman ? 'Maslan: Ali Raza' : 'e.g. Ali Raza'}
                  className="w-full min-h-[48px] rounded-xl bg-[#07090F] border border-white/10 px-4 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/60"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  {isRoman ? 'Phone Number (WhatsApp)' : 'Phone Number (WhatsApp)'}
                </label>
                <input
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="0300-1234567"
                  className="w-full min-h-[48px] rounded-xl bg-[#07090F] border border-white/10 px-4 text-sm font-mono text-white focus:outline-none focus:ring-2 focus:ring-blue-500/60"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  {isRoman ? 'Players Select Karein' : 'Select Players'}
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {(['1P', '2P'] as PlayerType[]).map((pt) => (
                    <button
                      key={pt}
                      type="button"
                      onClick={() => setPlayerType(pt)}
                      className={`min-h-[48px] rounded-xl text-sm font-semibold transition-colors border ${
                        playerType === pt
                          ? 'bg-blue-600 text-white border-blue-500'
                          : 'bg-[#07090F] text-slate-300 border-white/10'
                      }`}
                    >
                      {pt === '1P' ? '1 Player (1P)' : '2 Players (2P)'}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  {isRoman ? 'Timing aur Price' : 'Timing & Price'}
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {([30, 60] as PackageMinutes[]).map((pm) => {
                    const price = getPrice(playerType, pm, ticket);
                    const active = packageMinutes === pm;
                    return (
                      <button
                        key={pm}
                        type="button"
                        onClick={() => setPackageMinutes(pm)}
                        className={`min-h-[64px] rounded-xl px-3 py-2 text-center transition-colors border ${
                          active
                            ? 'bg-violet-600 text-white border-violet-500'
                            : 'bg-[#07090F] text-slate-300 border-white/10'
                        }`}
                      >
                        <div className="text-sm font-semibold">{pm} Minutes</div>
                        <div className="text-xs font-mono tabular-nums mt-0.5 opacity-90">
                          {formatCurrency(price, ticket.currencyPrefix)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">
                  {isRoman ? 'Notes (Optional)' : 'Notes (Optional)'}
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={isRoman ? 'Game ka naam (Maslan: FC 25)' : 'Game name (e.g. FC 25)'}
                  className="w-full min-h-[44px] rounded-xl bg-[#07090F] border border-white/10 px-4 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500/60"
                />
              </div>

              {errorText && (
                <p className="text-xs font-medium text-red-400">{errorText}</p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[52px] rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-50 text-white text-sm font-bold transition-all mt-2"
              >
                {submitting
                  ? isRoman ? 'Start ho raha hai...' : 'Starting...'
                  : `${isRoman ? 'Done — Start Karein' : 'Done — Start'} (${formatCurrency(getPrice(playerType, packageMinutes, ticket), ticket.currencyPrefix)})`}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
