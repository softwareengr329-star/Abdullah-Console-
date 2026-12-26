import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Clock3,
  MessageCircle,
  Plus,
  RotateCcw,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { ConfirmDialog } from './ConfirmDialog';
import { useApp } from '../hooks/useAppState';
import type {
  GameSession,
  PackageMinutes,
  PaymentEntry,
  PaymentMethod,
  PlayerType,
  QueueItem,
  StationId,
} from '../types';
import {
  deriveSessionMetrics,
  formatCurrency,
  formatDateTime,
  formatDurationClock,
  formatDurationShort,
  formatExactFromPaisa,
  getPackagePrice,
  getSessionPayable,
  getSessionRemaining,
} from '../utils/billing';
import { generateId } from '../utils/id';

const PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'Easypaisa', 'JazzCash', 'Other'];

/* -------------------- START SESSION DIALOG -------------------- */
interface StartSessionDialogProps {
  open: boolean;
  defaultStationId?: StationId | null;
  queuePrefill?: QueueItem | null;
  onClose: () => void;
}

export const StartSessionDialog: React.FC<StartSessionDialogProps> = ({
  open,
  defaultStationId,
  queuePrefill,
  onClose,
}) => {
  const { data, startSession } = useApp();
  const [stationId, setStationId] = useState<StationId>('station-1');
  const [playerType, setPlayerType] = useState<PlayerType>('1P');
  const [packageMinutes, setPackageMinutes] = useState<PackageMinutes>(30);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setSubmitting(false);

    if (queuePrefill) {
      setCustomerName(queuePrefill.customerName);
      setCustomerPhone(queuePrefill.phone);
      setPlayerType(queuePrefill.playerType);
      setPackageMinutes(queuePrefill.packageMinutes);
      setNotes(queuePrefill.notes);
      const preferred =
        queuePrefill.preferredStation !== 'any'
          ? data.stations.find((s) => s.id === queuePrefill.preferredStation && !s.activeSessionId && !s.maintenance)
          : null;
      const firstFree = data.stations.find((s) => !s.activeSessionId && !s.maintenance);
      setStationId(preferred?.id ?? firstFree?.id ?? defaultStationId ?? 'station-1');
    } else {
      setCustomerName('');
      setCustomerPhone('');
      setNotes('');
      setPlayerType('1P');
      setPackageMinutes(30);
      const target = defaultStationId
        ? data.stations.find((s) => s.id === defaultStationId)
        : data.stations.find((s) => !s.activeSessionId && !s.maintenance);
      setStationId(target?.id ?? 'station-1');
    }
  }, [open, defaultStationId, queuePrefill, data.stations]);

  if (!open) return null;

  const pkgPrice = getPackagePrice(data.settings.pricing, playerType, packageMinutes);
  const ratePerMin = (pkgPrice / packageMinutes).toFixed(2);
  const matchedCustomer = customerName.trim()
    ? data.customers.find((c) => c.normalizedName === customerName.trim().toLowerCase().replace(/\s+/g, ' '))
    : null;

  const quickPickCustomers = data.customers.slice(0, 6);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim()) {
      setError('Customer name is required.');
      return;
    }
    const station = data.stations.find((s) => s.id === stationId);
    if (!station || station.activeSessionId || station.maintenance) {
      setError('Selected console is not available.');
      return;
    }
    setSubmitting(true);
    setError('');
    const result = await startSession({
      stationId,
      customerName,
      customerPhone,
      playerType,
      packageMinutes,
      notes,
      fromQueueId: queuePrefill?.id,
    });
    setSubmitting(false);
    if (result) onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-display font-semibold text-slate-900 dark:text-white">
              Start Session
            </h2>
            {queuePrefill && (
              <p className="text-xs text-blue-600 dark:text-blue-400 mt-0.5">
                Pre-filled from Waiting List
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {/* Console Selector */}
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Console
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              {data.stations.map((st) => {
                const disabled = Boolean(st.activeSessionId) || st.maintenance;
                const active = stationId === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => setStationId(st.id)}
                    className={`min-h-[48px] rounded-xl px-4 text-sm font-semibold transition-colors border ${
                      active
                        ? 'bg-blue-600 text-white border-blue-500'
                        : disabled
                          ? 'bg-slate-100 dark:bg-white/[0.03] text-slate-400 dark:text-slate-600 border-transparent cursor-not-allowed'
                          : 'bg-slate-50 dark:bg-[#07090F] text-slate-800 dark:text-slate-200 border-slate-200 dark:border-white/10 hover:border-blue-500/40'
                    }`}
                  >
                    {st.name}
                    {st.activeSessionId ? ' (Busy)' : st.maintenance ? ' (Maint.)' : ''}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Player Type & Package */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Players
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#07090F]">
                {(['1P', '2P'] as PlayerType[]).map((pt) => (
                  <button
                    key={pt}
                    type="button"
                    onClick={() => setPlayerType(pt)}
                    className={`min-h-[40px] rounded-lg text-sm font-semibold transition-colors ${
                      playerType === pt
                        ? 'bg-white dark:bg-[#192236] text-blue-600 dark:text-blue-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {pt}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Package
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#07090F]">
                {([30, 60] as PackageMinutes[]).map((pm) => (
                  <button
                    key={pm}
                    type="button"
                    onClick={() => setPackageMinutes(pm)}
                    className={`min-h-[40px] rounded-lg text-sm font-semibold transition-colors ${
                      packageMinutes === pm
                        ? 'bg-white dark:bg-[#192236] text-violet-600 dark:text-violet-400 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {pm}m
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Locked Rate Display */}
          <div className="flex items-center justify-between rounded-xl bg-blue-500/8 dark:bg-blue-500/10 border border-blue-500/20 px-4 py-3 text-sm">
            <span className="text-slate-600 dark:text-slate-300">Locked rate snapshot</span>
            <span className="font-mono tabular-nums font-semibold text-blue-700 dark:text-blue-300">
              {formatCurrency(pkgPrice, data.settings.currencyPrefix)} / {packageMinutes}m ({data.settings.currencyPrefix} {ratePerMin}/min)
            </span>
          </div>

          {/* Quick-pick existing customers */}
          {quickPickCustomers.length > 0 && (
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Quick-pick recent customer
              </p>
              <div className="flex flex-wrap gap-1.5">
                {quickPickCustomers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setCustomerName(c.name);
                      setCustomerPhone(c.phone || customerPhone);
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-slate-100 dark:bg-white/[0.06] hover:bg-blue-500/15 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                  >
                    {c.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Customer Name */}
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Customer Name <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              value={customerName}
              onChange={(e) => {
                setCustomerName(e.target.value);
                setError('');
              }}
              placeholder="e.g. Ali Raza"
              className="w-full min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/60"
            />
            {matchedCustomer && (
              <p className="mt-1 flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                <UserCheck className="w-3.5 h-3.5" />
                Linking to existing profile ({matchedCustomer.name})
              </p>
            )}
          </div>

          {/* Phone & Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Phone (Optional)
              </label>
              <input
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="0300-1234567"
                className="w-full min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3.5 text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/60"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Notes (Optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Game / controller note"
                className="w-full min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/60"
              />
            </div>
          </div>

          {error && <p className="text-xs font-medium text-red-500 dark:text-red-400">{error}</p>}
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] px-4 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-white/[0.06] hover:bg-slate-200 dark:hover:bg-white/[0.1]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[46px] px-6 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500 disabled:opacity-50 transition-all"
          >
            {submitting ? 'Starting...' : 'Start Timer'}
          </button>
        </div>
      </form>
    </div>
  );
};

/* -------------------- ADD EXTRA TIME DIALOG -------------------- */
interface AddTimeDialogProps {
  session: GameSession | null;
  onClose: () => void;
}

export const AddTimeDialog: React.FC<AddTimeDialogProps> = ({ session, onClose }) => {
  const { addExtraTime } = useApp();
  const [customMin, setCustomMin] = useState('15');

  if (!session) return null;

  const ratePerMin = session.packagePriceSnapshot / session.packageMinutes;

  const handleAdd = async (mins: number) => {
    if (mins <= 0) return;
    await addExtraTime(session.id, mins);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-sm rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-display font-semibold text-slate-900 dark:text-white">
              Add Extra Time
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {session.stationNameSnapshot} · {session.customerNameSnapshot}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
          Continues at the same locked rate:{' '}
          <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
            {session.currencySnapshot} {ratePerMin.toFixed(2)}/min
          </span>{' '}
          ({session.playerType} · {session.packageMinutes}m package)
        </p>

        <div className="mt-4 grid grid-cols-3 gap-2.5">
          {[10, 20, 30].map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => handleAdd(m)}
              className="min-h-[52px] rounded-xl bg-blue-600/10 hover:bg-blue-600 hover:text-white border border-blue-500/25 text-blue-700 dark:text-blue-300 text-sm font-mono font-semibold transition-colors"
            >
              +{m}m
            </button>
          ))}
        </div>

        <div className="mt-4 flex items-end gap-2">
          <div className="flex-1">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Custom minutes
            </label>
            <input
              type="number"
              min={1}
              max={600}
              value={customMin}
              onChange={(e) => setCustomMin(e.target.value)}
              className="w-full min-h-[46px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3.5 text-sm font-mono text-slate-900 dark:text-white"
            />
          </div>
          <button
            type="button"
            onClick={() => handleAdd(Number(customMin))}
            className="min-h-[46px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add
          </button>
        </div>
      </div>
    </div>
  );
};

/* -------------------- END SESSION CONFIRM DIALOG -------------------- */
interface EndSessionDialogProps {
  session: GameSession | null;
  onClose: () => void;
  onEnded: (endedSession: GameSession) => void;
}

export const EndSessionDialog: React.FC<EndSessionDialogProps> = ({ session, onClose, onEnded }) => {
  const { nowMillis, endSession } = useApp();
  const [discount, setDiscount] = useState('0');
  const [extraCharge, setExtraCharge] = useState('0');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setDiscount('0');
    setExtraCharge('0');
    setReason('');
    setError('');
    setSubmitting(false);
  }, [session?.id]);

  if (!session) return null;

  const metrics = deriveSessionMetrics(session, nowMillis);
  const discNum = Math.max(0, Math.round(Number(discount) || 0));
  const extraNum = Math.max(0, Math.round(Number(extraCharge) || 0));
  const finalPayable = Math.max(0, metrics.roundedPkr - discNum + extraNum);
  const reasonNeeded = discNum > 0 || extraNum > 0;
  const p = session.currencySnapshot;

  const handleConfirm = async () => {
    if (reasonNeeded && !reason.trim()) {
      setError('Please enter a reason for the discount or extra charge.');
      return;
    }
    setSubmitting(true);
    const ended = await endSession({
      sessionId: session.id,
      discount: discNum,
      extraCharge: extraNum,
      adjustmentReason: reason,
    });
    setSubmitting(false);
    if (ended) {
      onClose();
      onEnded(ended);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-display font-semibold text-slate-900 dark:text-white">
              End Session Summary
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {session.stationNameSnapshot} · {session.customerNameSnapshot} · {session.playerType} ({session.packageMinutes}m rate)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 divide-y divide-slate-200 dark:divide-white/[0.07] text-sm">
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Wall Time</span>
            <span className="font-mono tabular-nums">{formatDurationClock(metrics.wallSeconds)}</span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Paused Time (Excluded)</span>
            <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {formatDurationClock(metrics.pausedSeconds)}
            </span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Billable Time</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
              {formatDurationClock(metrics.billableSeconds)}
            </span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Exact Proportional Bill</span>
            <span className="font-mono tabular-nums">{formatExactFromPaisa(metrics.exactPaisa, p)}</span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Rounded Bill</span>
            <span className="font-mono tabular-nums font-semibold">{formatCurrency(metrics.roundedPkr, p)}</span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Discount ({p})
            </label>
            <input
              type="number"
              min={0}
              value={discount}
              onChange={(e) => {
                setDiscount(e.target.value);
                setError('');
              }}
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Extra Charge ({p})
            </label>
            <input
              type="number"
              min={0}
              value={extraCharge}
              onChange={(e) => {
                setExtraCharge(e.target.value);
                setError('');
              }}
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tabular-nums"
            />
          </div>
        </div>

        {reasonNeeded && (
          <div className="mt-3">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Adjustment Reason <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setError('');
              }}
              placeholder="Explain discount or extra charge"
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
            />
          </div>
        )}

        <div className="mt-4 rounded-xl bg-blue-600/10 border border-blue-500/25 px-4 py-3.5 flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-900 dark:text-white">Final Payable</span>
          <span className="text-2xl font-mono tabular-nums font-bold text-blue-700 dark:text-blue-400">
            {formatCurrency(finalPayable, p)}
          </span>
        </div>

        {error && <p className="mt-2 text-xs text-red-500 font-medium">{error}</p>}

        <div className="mt-5 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] px-4 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleConfirm}
            className="min-h-[46px] px-5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-semibold transition-colors disabled:opacity-50"
          >
            {submitting ? 'Ending...' : 'Confirm & End'}
          </button>
        </div>
      </div>
    </div>
  );
};

/* -------------------- POST-END DECISION DIALOG -------------------- */
interface PostEndDecisionProps {
  session: GameSession | null;
  onPaidClick: (session: GameSession) => void;
  onSendPending: () => void;
}

export const PostEndDecisionDialog: React.FC<PostEndDecisionProps> = ({
  session,
  onPaidClick,
  onSendPending,
}) => {
  if (!session) return null;
  const payable = getSessionPayable(session);
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl">
        <h3 className="text-lg font-display font-semibold text-slate-900 dark:text-white">
          Is the bill paid?
        </h3>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
          {session.customerNameSnapshot} · {session.stationNameSnapshot}
        </p>
        <div className="mt-4 rounded-xl bg-slate-100 dark:bg-[#07090F] px-4 py-3 flex items-center justify-between">
          <span className="text-sm text-slate-600 dark:text-slate-400">Final Payable</span>
          <span className="text-2xl font-mono tabular-nums font-bold text-slate-900 dark:text-white">
            {formatCurrency(payable, session.currencySnapshot)}
          </span>
        </div>
        <div className="mt-5 grid grid-cols-1 gap-3">
          <button
            type="button"
            onClick={() => onPaidClick(session)}
            className="min-h-[52px] w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors"
          >
            <CheckCircle2 className="w-5 h-5" />
            Yes, Bill Paid
          </button>
          <button
            type="button"
            onClick={onSendPending}
            className="min-h-[52px] w-full flex items-center justify-center gap-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-sm font-semibold transition-colors"
          >
            <Clock3 className="w-5 h-5" />
            Not Paid — Send to Pending
          </button>
        </div>
      </div>
    </div>
  );
};

/* -------------------- RECORD PAYMENT MODAL -------------------- */
interface RecordPaymentModalProps {
  session: GameSession | null;
  onClose: () => void;
  onPaidComplete?: (updatedSession: GameSession) => void;
}

export const RecordPaymentModal: React.FC<RecordPaymentModalProps> = ({
  session,
  onClose,
  onPaidComplete,
}) => {
  const { recordPayment } = useApp();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<PaymentMethod>('Cash');
  const [note, setNote] = useState('');
  const [idemKey, setIdemKey] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!session) return;
    setAmount(String(getSessionRemaining(session)));
    setMethod('Cash');
    setNote('');
    setIdemKey(generateId('idem'));
    setSubmitting(false);
  }, [session?.id]);

  if (!session) return null;

  const remaining = getSessionRemaining(session);
  const p = session.currencySnapshot;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const numericAmount = Math.round(Number(amount) || 0);
    setSubmitting(true);
    const updated = await recordPayment({
      sessionId: session.id,
      amount: numericAmount,
      method,
      note,
      idempotencyKey: idemKey,
    });
    setSubmitting(false);
    if (updated) {
      onClose();
      if (updated.paymentStatus === 'paid') {
        onPaidComplete?.(updated);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-display font-semibold text-slate-900 dark:text-white">
              Record Payment
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {session.customerNameSnapshot} · Remaining {formatCurrency(remaining, p)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Amount ({p})
              </label>
              <button
                type="button"
                onClick={() => setAmount(String(remaining))}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                Full ({formatCurrency(remaining, p)})
              </button>
            </div>
            <input
              type="number"
              required
              min={1}
              max={remaining}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full min-h-[48px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-4 text-lg font-mono tabular-nums font-bold text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Payment Method
            </label>
            <div className="grid grid-cols-2 gap-2">
              {PAYMENT_METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`min-h-[46px] rounded-xl text-sm font-semibold transition-colors border ${
                    method === m
                      ? 'bg-emerald-600 text-white border-emerald-500'
                      : 'bg-slate-50 dark:bg-[#07090F] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/10 hover:border-emerald-500/40'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Note (Optional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Reference ID or note"
              className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3.5 text-sm"
            />
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] px-4 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-sm font-medium"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="min-h-[46px] px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50"
          >
            <Banknote className="w-4 h-4" />
            {submitting ? 'Saving...' : 'Confirm Payment'}
          </button>
        </div>
      </form>
    </div>
  );
};

/* -------------------- SESSION DETAIL DIALOG -------------------- */
interface SessionDetailDialogProps {
  sessionId: string | null;
  onClose: () => void;
  onReceivePayment: (session: GameSession) => void;
  onShareWhatsApp: (session: GameSession) => void;
}

export const SessionDetailDialog: React.FC<SessionDetailDialogProps> = ({
  sessionId,
  onClose,
  onReceivePayment,
  onShareWhatsApp,
}) => {
  const { data, currentUser, correctPayment, deletePayment, nowMillis } = useApp();
  const [correctingPayment, setCorrectingPayment] = useState<PaymentEntry | null>(null);
  const [deletingPayment, setDeletingPayment] = useState<PaymentEntry | null>(null);
  const [newAmount, setNewAmount] = useState('');
  const [newMethod, setNewMethod] = useState<PaymentMethod>('Cash');
  const [reason, setReason] = useState('');

  const session = useMemo(
    () => (sessionId ? data.sessions.find((s) => s.id === sessionId) ?? null : null),
    [data.sessions, sessionId]
  );

  const sessionPayments = useMemo(
    () =>
      session
        ? data.payments
            .filter((p) => p.sessionId === session.id)
            .sort((a, b) => b.createdAtMillis - a.createdAtMillis)
        : [],
    [data.payments, session]
  );

  if (!session) return null;

  const isOwner = currentUser?.role === 'owner';
  const live = deriveSessionMetrics(session, nowMillis);
  const p = session.currencySnapshot;
  const payable = getSessionPayable(session);
  const remaining = session.status === 'ended' ? getSessionRemaining(session) : 0;

  const handleCorrectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!correctingPayment) return;
    const ok = await correctPayment({
      paymentId: correctingPayment.id,
      newAmount: Math.round(Number(newAmount) || 0),
      newMethod,
      reason,
    });
    if (ok) {
      setCorrectingPayment(null);
      setReason('');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-xl font-display font-bold text-slate-900 dark:text-white">
              {session.customerNameSnapshot}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {session.stationNameSnapshot} · {session.playerType} · {session.packageMinutes}m rate ({formatCurrency(session.packagePriceSnapshot, p)})
              {session.customerPhoneSnapshot ? ` · ${session.customerPhoneSnapshot}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] -mt-1 -mr-2 flex items-center justify-center text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 divide-y divide-slate-200 dark:divide-white/[0.07] text-sm">
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">In Time</span>
            <span className="font-mono tabular-nums">{formatDateTime(session.startTimeMillis)}</span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Out Time</span>
            <span className="font-mono tabular-nums">
              {session.endTimeMillis ? formatDateTime(session.endTimeMillis) : 'Active'}
            </span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Billable Time</span>
            <span className="font-mono tabular-nums font-medium">
              {formatDurationShort(session.billableSecondsFinal ?? live.billableSeconds)}
            </span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Paused Time (Excluded)</span>
            <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {formatDurationShort(session.pausedSecondsFinal ?? live.pausedSeconds)}
            </span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Exact Bill</span>
            <span className="font-mono tabular-nums">
              {formatExactFromPaisa(session.exactBillPaisaFinal ?? live.exactPaisa, p)}
            </span>
          </div>
          {session.discount > 0 && (
            <div className="py-2 flex justify-between text-emerald-600 dark:text-emerald-400">
              <span>Discount ({session.adjustmentReason || 'Applied'})</span>
              <span className="font-mono tabular-nums">-{formatCurrency(session.discount, p)}</span>
            </div>
          )}
          {session.extraCharge > 0 && (
            <div className="py-2 flex justify-between text-amber-600 dark:text-amber-400">
              <span>Extra Charge ({session.adjustmentReason || 'Applied'})</span>
              <span className="font-mono tabular-nums">+{formatCurrency(session.extraCharge, p)}</span>
            </div>
          )}
          <div className="py-2.5 flex justify-between font-semibold">
            <span>Final Payable</span>
            <span className="font-mono tabular-nums text-base text-blue-600 dark:text-blue-400">
              {formatCurrency(payable, p)}
            </span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-slate-500 dark:text-slate-400">Total Paid</span>
            <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-medium">
              {formatCurrency(session.paidAmount, p)}
            </span>
          </div>
          {remaining > 0 && (
            <div className="py-2 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Remaining Balance</span>
              <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400 font-semibold">
                {formatCurrency(remaining, p)}
              </span>
            </div>
          )}
          {session.paidAtMillis && (
            <div className="py-2 flex justify-between">
              <span className="text-slate-500 dark:text-slate-400">Paid At</span>
              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatDateTime(session.paidAtMillis)}
                {session.lastPaymentMethod ? ` · ${session.lastPaymentMethod}` : ''}
              </span>
            </div>
          )}
          {session.notes && (
            <div className="py-2">
              <span className="text-slate-500 dark:text-slate-400 block text-xs">Notes</span>
              <p className="text-slate-800 dark:text-slate-200 mt-0.5">{session.notes}</p>
            </div>
          )}
        </div>

        {/* Actions */}
        {session.status === 'ended' && (
          <div className="mt-5 flex flex-wrap gap-2.5">
            {remaining > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onReceivePayment(session);
                }}
                className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold px-4"
              >
                <Banknote className="w-4 h-4" />
                Receive {formatCurrency(remaining, p)}
              </button>
            )}
            <button
              type="button"
              onClick={() => onShareWhatsApp(session)}
              className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold px-4"
            >
              <MessageCircle className="w-4 h-4" />
              {remaining > 0 ? 'Send Reminder' : 'Share Receipt'}
            </button>
          </div>
        )}

        {/* Payment History */}
        <div className="mt-6">
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white mb-2">
            Payment History
          </h4>
          {sessionPayments.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">No payments recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
              {sessionPayments.map((pay) => {
                const isReversed = sessionPayments.some((r) => r.reversesPaymentId === pay.id);
                return (
                  <div key={pay.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 dark:text-slate-200">
                        {pay.type === 'reversal'
                          ? 'Reversal'
                          : pay.type === 'replacement'
                            ? 'Corrected Payment'
                            : 'Payment'}{' '}
                        · {pay.method}
                        {isReversed && (
                          <span className="ml-1.5 text-amber-600 dark:text-amber-400">(Reversed)</span>
                        )}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                        {formatDateTime(pay.createdAtMillis)} · {pay.recordedByUserName}
                        {pay.note ? ` · ${pay.note}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`font-mono tabular-nums font-semibold ${
                          pay.amount < 0
                            ? 'text-red-500'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {formatCurrency(pay.amount, p)}
                      </span>
                      {isOwner && pay.type !== 'reversal' && !isReversed && (
                        <button
                          type="button"
                          onClick={() => {
                            setCorrectingPayment(pay);
                            setNewAmount(String(pay.amount));
                            setNewMethod(pay.method);
                            setReason('');
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 inline-flex items-center gap-1 font-medium"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Correct
                        </button>
                      )}
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => setDeletingPayment(pay)}
                          aria-label="Delete payment"
                          className="min-h-[34px] min-w-[34px] rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 inline-flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Owner-only Payment Correction form */}
        {correctingPayment && (
          <form
            onSubmit={handleCorrectSubmit}
            className="mt-4 pt-4 border-t border-amber-500/30 space-y-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-4 h-4" />
              Payment Correction (creates reversal + replacement; preserves history)
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="number"
                min={0}
                required
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                placeholder="Corrected amount"
                className="min-h-[42px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm font-mono tabular-nums"
              />
              <select
                value={newMethod}
                onChange={(e) => setNewMethod(e.target.value as PaymentMethod)}
                className="min-h-[42px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Correction reason (required)"
              className="w-full min-h-[42px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCorrectingPayment(null)}
                className="min-h-[40px] px-3 rounded-xl text-xs bg-slate-100 dark:bg-white/[0.06]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white"
              >
                Save Correction
              </button>
            </div>
          </form>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deletingPayment)}
        title="Delete Payment Entry"
        description={`Delete ${deletingPayment ? formatCurrency(deletingPayment.amount, p) : ''} (${deletingPayment?.method ?? ''})? The bill balance and daily totals will update automatically.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deletingPayment) void deletePayment(deletingPayment.id);
          setDeletingPayment(null);
        }}
        onCancel={() => setDeletingPayment(null)}
      />
    </div>
  );
};
