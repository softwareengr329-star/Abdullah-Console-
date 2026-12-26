import React, { useState } from 'react';
import { CheckCircle2, Info, X, AlertCircle } from 'lucide-react';
import { Layout } from './components/Layout';
import { LockScreen } from './components/LockScreen';
import {
  AddTimeDialog,
  EndSessionDialog,
  PostEndDecisionDialog,
  RecordPaymentModal,
  SessionDetailDialog,
  StartSessionDialog,
} from './components/SessionDialogs';
import { ShareSheet } from './components/ShareSheet';
import { AppProvider, useApp } from './hooks/useAppState';
import { AuditLogPage } from './pages/AuditLogPage';
import { DailyClosing } from './pages/DailyClosing';
import { Dashboard } from './pages/Dashboard';
import { RecordsPage } from './pages/RecordsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SessionsPage } from './pages/SessionsPage';
import { UserGuide } from './pages/UserGuide';
import { CustomerCheckinPage } from './components/CustomerCheckinPage';
import { CustomerBookingPage } from './components/CustomerBookingPage';
import { QrCheckinModal } from './components/QrCheckinModal';
import { BookingsPage } from './pages/BookingsPage';
import type { GameSession, QueueItem, Station, StationId } from './types';
import type { ExportResult } from './utils/exports';
import { formatCurrency, getSessionRemaining } from './utils/billing';
import { formatReadableDate, formatSlotRange } from './services/bookings';
import {
  buildBookingConfirmationMessage,
  buildNextCustomerReminderMessage,
  buildPaidReceiptMessage,
  buildPendingReminderMessage,
  buildTenMinEndingMessage,
} from './utils/whatsapp';

const ToastStack: React.FC = () => {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;
  return (
    <div className="fixed top-4 right-4 z-[60] flex flex-col gap-2 max-w-[90vw] sm:max-w-sm pointer-events-none">
      {toasts.map((t) => {
        const Icon =
          t.tone === 'success' ? CheckCircle2 : t.tone === 'error' ? AlertCircle : Info;
        const colorCls =
          t.tone === 'success'
            ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-100'
            : t.tone === 'error'
              ? 'bg-red-950/95 border-red-500/40 text-red-100'
              : 'bg-[#0E131F]/95 border-blue-500/35 text-slate-100';
        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-xl backdrop-blur-md ${colorCls}`}
          >
            <Icon className="w-4 h-4 shrink-0" />
            <span className="flex-1 leading-snug">{t.text}</span>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss"
              className="opacity-70 hover:opacity-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

const MainShell: React.FC = () => {
  const { ready, isLocked, activePage, setActivePage, data, showToast } = useApp();

  const [startModal, setStartModal] = useState<{
    open: boolean;
    stationId?: StationId;
    queueItem?: QueueItem;
  }>({ open: false });

  const [addTimeSession, setAddTimeSession] = useState<GameSession | null>(null);
  const [endSessionTarget, setEndSessionTarget] = useState<GameSession | null>(null);
  const [postEndSession, setPostEndSession] = useState<GameSession | null>(null);
  const [paymentSession, setPaymentSession] = useState<GameSession | null>(null);
  const [detailSessionId, setDetailSessionId] = useState<string | null>(null);
  const [qrStation, setQrStation] = useState<Station | null>(null);

  const [shareModal, setShareModal] = useState<{
    open: boolean;
    title: string;
    text: string;
    phone?: string;
    exportResult?: ExportResult | null;
  }>({ open: false, title: '', text: '' });

  if (!ready) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#07090F] text-slate-300 text-sm">
        Loading Abdullah Console...
      </div>
    );
  }

  if (isLocked) {
    return (
      <>
        <LockScreen />
        <ToastStack />
      </>
    );
  }

  const openWhatsAppForSession = (session: GameSession) => {
    const remaining = getSessionRemaining(session);
    const isPending = remaining > 0;
    const text = isPending
      ? buildPendingReminderMessage(session, data.settings)
      : buildPaidReceiptMessage(session, data.settings);
    setShareModal({
      open: true,
      title: isPending ? 'WhatsApp Payment Reminder' : 'WhatsApp Receipt',
      text,
      phone: session.customerPhoneSnapshot,
      exportResult: null,
    });
  };

  const renderPage = () => {
    switch (activePage) {
      case 'dashboard':
        return (
          <Dashboard
            onOpenStart={(stationId, queueItem) =>
              setStartModal({ open: true, stationId, queueItem })
            }
            onOpenQr={(station) => setQrStation(station)}
            onOpenAddTime={(s) => setAddTimeSession(s)}
            onOpenEnd={(s) => setEndSessionTarget(s)}
            onOpenSessionDetail={(id) => setDetailSessionId(id)}
            onOpenTenMinReminder={({ session, minutesLeft, nextCustomer }) => {
              if (nextCustomer) {
                setShareModal({
                  open: true,
                  title: `Remind Next Customer (${nextCustomer.customerName})`,
                  text: buildNextCustomerReminderMessage({
                    clubName: data.settings.clubName,
                    stationName: session.stationNameSnapshot,
                    nextCustomerName: nextCustomer.customerName,
                    minutesLeft,
                  }),
                  phone: nextCustomer.phone,
                  exportResult: null,
                });
              } else {
                setShareModal({
                  open: true,
                  title: `10-Min Reminder (${session.customerNameSnapshot})`,
                  text: buildTenMinEndingMessage({
                    clubName: data.settings.clubName,
                    stationName: session.stationNameSnapshot,
                    customerName: session.customerNameSnapshot,
                    minutesLeft,
                  }),
                  phone: session.customerPhoneSnapshot,
                  exportResult: null,
                });
              }
            }}
            onShareBookingWhatsApp={(b) => {
              const msg = buildBookingConfirmationMessage({
                clubName: b.clubName,
                bookingId: b.id,
                stationName: b.stationName,
                customerName: b.customerName,
                dateLabel: formatReadableDate(b.dateKey, 'roman'),
                timeRange: formatSlotRange(b.startMinutes, b.endMinutes),
                playerType: b.playerType,
                durationMinutes: b.durationMinutes,
                estimatedPrice: formatCurrency(b.estimatedPrice, b.currencyPrefix),
                lang: 'roman',
              });
              setShareModal({
                open: true,
                title: `WhatsApp Confirmation (${b.customerName})`,
                text: msg,
                phone: b.customerPhone,
                exportResult: null,
              });
            }}
          />
        );
      case 'bookings':
        return (
          <BookingsPage
            onShareText={(title, text, phone) =>
              setShareModal({ open: true, title, text, phone: phone ?? '', exportResult: null })
            }
          />
        );
      case 'pending':
        return (
          <SessionsPage
            initialTab="pending"
            onReceivePayment={(s) => setPaymentSession(s)}
            onShareWhatsApp={openWhatsAppForSession}
            onOpenDetail={(id) => setDetailSessionId(id)}
          />
        );
      case 'paid':
        return (
          <SessionsPage
            initialTab="paid"
            onReceivePayment={(s) => setPaymentSession(s)}
            onShareWhatsApp={openWhatsAppForSession}
            onOpenDetail={(id) => setDetailSessionId(id)}
          />
        );
      case 'sessions':
        return (
          <SessionsPage
            initialTab="all"
            onReceivePayment={(s) => setPaymentSession(s)}
            onShareWhatsApp={openWhatsAppForSession}
            onOpenDetail={(id) => setDetailSessionId(id)}
          />
        );
      case 'galla':
        return (
          <DailyClosing
            onShareText={(title, text) =>
              setShareModal({ open: true, title, text, phone: '', exportResult: null })
            }
          />
        );
      case 'visit-log':
        return (
          <RecordsPage
            initialTab="visit-log"
            onOpenSessionDetail={(id) => setDetailSessionId(id)}
          />
        );
      case 'customers':
        return (
          <RecordsPage
            initialTab="customers"
            onOpenSessionDetail={(id) => setDetailSessionId(id)}
          />
        );
      case 'expenses':
        return (
          <RecordsPage
            initialTab="expenses"
            onOpenSessionDetail={(id) => setDetailSessionId(id)}
          />
        );
      case 'reports':
        return (
          <ReportsPage
            onExportComplete={(exportResult) =>
              setShareModal({
                open: true,
                title: 'Share Exported Report',
                text: exportResult.summaryText,
                phone: '',
                exportResult,
              })
            }
          />
        );
      case 'guide':
        return <UserGuide />;
      case 'audit':
        return <AuditLogPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return null;
    }
  };

  return (
    <>
      <Layout>{renderPage()}</Layout>

      <StartSessionDialog
        open={startModal.open}
        defaultStationId={startModal.stationId}
        queuePrefill={startModal.queueItem}
        onClose={() => setStartModal({ open: false })}
      />

      <AddTimeDialog
        session={addTimeSession}
        onClose={() => setAddTimeSession(null)}
      />

      <EndSessionDialog
        session={endSessionTarget}
        onClose={() => setEndSessionTarget(null)}
        onEnded={(ended) => {
          if (getSessionRemaining(ended) === 0) {
            showToast('Session ended with zero balance.', 'success');
          } else {
            setPostEndSession(ended);
          }
        }}
      />

      <PostEndDecisionDialog
        session={postEndSession}
        onPaidClick={(ended) => {
          setPostEndSession(null);
          setPaymentSession(ended);
        }}
        onSendPending={() => {
          const name = postEndSession?.customerNameSnapshot ?? 'Customer';
          setPostEndSession(null);
          showToast(`Saved under ${name} in Pending Payments.`, 'info');
          setActivePage('pending');
        }}
      />

      <RecordPaymentModal
        session={paymentSession}
        onClose={() => setPaymentSession(null)}
        onPaidComplete={(paidSession) => {
          openWhatsAppForSession(paidSession);
        }}
      />

      <SessionDetailDialog
        sessionId={detailSessionId}
        onClose={() => setDetailSessionId(null)}
        onReceivePayment={(s) => setPaymentSession(s)}
        onShareWhatsApp={openWhatsAppForSession}
      />

      <QrCheckinModal
        station={qrStation}
        onClose={() => setQrStation(null)}
      />

      <ShareSheet
        open={shareModal.open}
        title={shareModal.title}
        text={shareModal.text}
        phone={shareModal.phone}
        exportResult={shareModal.exportResult}
        onClose={() => setShareModal((prev) => ({ ...prev, open: false }))}
        onCopied={(msg) => showToast(msg, 'success')}
      />

      <ToastStack />
    </>
  );
};

export default function App() {
  const params =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const checkinToken = params?.get('checkin');
  const isBookingMode = params?.get('book') === '1' || params?.get('book') === 'true' || Boolean(params?.get('bid'));

  if (checkinToken) {
    return <CustomerCheckinPage token={checkinToken} />;
  }

  if (isBookingMode) {
    return <CustomerBookingPage />;
  }

  return (
    <AppProvider>
      <MainShell />
    </AppProvider>
  );
}
