import React, { useState } from 'react';
import { Check, Copy, MessageCircle, Share2, X } from 'lucide-react';
import { buildWhatsAppUrl, copyTextSafely, normalizePakistaniPhone, shareTextNative } from '../utils/whatsapp';
import { shareExportedFile, type ExportResult } from '../utils/exports';

interface ShareSheetProps {
  open: boolean;
  title: string;
  text: string;
  phone?: string;
  exportResult?: ExportResult | null;
  onClose: () => void;
  onCopied?: (msg: string) => void;
}

export const ShareSheet: React.FC<ShareSheetProps> = ({
  open,
  title,
  text,
  phone = '',
  exportResult = null,
  onClose,
  onCopied,
}) => {
  const [phoneInput, setPhoneInput] = useState(phone);
  const [copied, setCopied] = useState(false);

  React.useEffect(() => {
    setPhoneInput(phone);
    setCopied(false);
  }, [phone, open]);

  if (!open) return null;

  const waUrl = buildWhatsAppUrl(phoneInput, text);
  const normalizedPhone = normalizePakistaniPhone(phoneInput);

  const handleCopy = async () => {
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopied(true);
      onCopied?.('Message copied to clipboard.');
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleNativeShare = async () => {
    if (exportResult) {
      const res = await shareExportedFile(exportResult);
      if (res === 'unsupported') {
        await handleCopy();
      }
      return;
    }
    const res = await shareTextNative(title, text);
    if (res === 'unsupported') {
      await handleCopy();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#0E131F] border border-slate-200 dark:border-white/10 p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] sm:pb-6 shadow-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {exportResult && (
          <div className="mt-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
            Exported <span className="font-mono font-medium">{exportResult.fileName}</span>. Share it now or keep the downloaded copy.
          </div>
        )}

        <div className="mt-4">
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
            WhatsApp Number (Pakistan format supported)
          </label>
          <input
            type="tel"
            value={phoneInput}
            onChange={(e) => setPhoneInput(e.target.value)}
            placeholder="0300-1234567"
            className="w-full min-h-[44px] rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/10 px-3.5 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/60"
          />
          {phoneInput.trim() && (
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {normalizedPhone ? `WhatsApp ID: ${normalizedPhone}` : 'Enter a valid 10–11 digit mobile number.'}
            </p>
          )}
        </div>

        <pre className="mt-4 whitespace-pre-wrap break-words rounded-xl bg-slate-50 dark:bg-[#07090F] border border-slate-200 dark:border-white/[0.08] p-3.5 text-xs font-mono text-slate-700 dark:text-slate-300 max-h-48 overflow-y-auto leading-relaxed">
          {text}
        </pre>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {waUrl ? (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors whitespace-nowrap px-4"
            >
              <MessageCircle className="w-4 h-4" />
              WhatsApp
            </a>
          ) : (
            <button
              type="button"
              onClick={handleNativeShare}
              className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors whitespace-nowrap px-4"
            >
              <MessageCircle className="w-4 h-4" />
              Share Now
            </button>
          )}

          <button
            type="button"
            onClick={handleNativeShare}
            className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors whitespace-nowrap px-4"
          >
            <Share2 className="w-4 h-4" />
            {exportResult ? 'Share File' : 'Share'}
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.12] text-slate-900 dark:text-slate-100 text-sm font-medium transition-colors whitespace-nowrap px-4"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copied' : 'Copy Text'}
          </button>
        </div>
      </div>
    </div>
  );
};
