import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { AppSettings, ExpenseEntry, GameSession, PaymentEntry } from '../types';
import {
  formatCurrency,
  formatDateTime,
  formatDurationShort,
  formatHours,
  getSessionPayable,
  getSessionRemaining,
} from './billing';

export interface ExportResult {
  fileName: string;
  blob: Blob;
  mimeType: string;
  summaryText: string;
}

export interface ReportExportBundle {
  settings: AppSettings;
  periodLabel: string;
  totalBilled: number;
  totalReceived: number;
  totalOutstanding: number;
  totalExpenses: number;
  netProfit: number;
  totalGamingSeconds: number;
  sessions: GameSession[];
  payments: PaymentEntry[];
  expenses: ExpenseEntry[];
}

function csvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function safeSlug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'report';
}

function buildSummaryText(bundle: ReportExportBundle): string {
  const p = bundle.settings.currencyPrefix;
  return [
    `*${bundle.settings.clubName} — Report Summary*`,
    `Period: ${bundle.periodLabel}`,
    `Sessions: ${bundle.sessions.length}`,
    `Gaming Hours: ${formatHours(bundle.totalGamingSeconds)}`,
    `Total Billed: ${formatCurrency(bundle.totalBilled, p)}`,
    `Received: ${formatCurrency(bundle.totalReceived, p)}`,
    `Outstanding: ${formatCurrency(bundle.totalOutstanding, p)}`,
    `Expenses: ${formatCurrency(bundle.totalExpenses, p)}`,
    `Net Cash Profit: ${formatCurrency(bundle.netProfit, p)}`,
  ].join('\n');
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function exportReportPDF(bundle: ReportExportBundle): ExportResult {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const p = bundle.settings.currencyPrefix;

  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text(`${bundle.settings.clubName} — Business Report`, 40, 48);

  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(`Period: ${bundle.periodLabel}   |   Generated: ${formatDateTime(Date.now())}`, 40, 66);

  autoTable(doc, {
    startY: 86,
    head: [['Metric', 'Value']],
    body: [
      ['Completed Sessions', String(bundle.sessions.length)],
      ['Gaming Hours', formatHours(bundle.totalGamingSeconds)],
      ['Total Billed', formatCurrency(bundle.totalBilled, p)],
      ['Received', formatCurrency(bundle.totalReceived, p)],
      ['Outstanding (Pending)', formatCurrency(bundle.totalOutstanding, p)],
      ['Expenses', formatCurrency(bundle.totalExpenses, p)],
      ['Net Cash Profit', formatCurrency(bundle.netProfit, p)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255] },
    styles: { fontSize: 9.5, cellPadding: 6 },
    margin: { left: 40, right: 40 },
  });

  const afterSummaryY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 240;

  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('Sessions', 40, afterSummaryY + 26);

  autoTable(doc, {
    startY: afterSummaryY + 34,
    head: [['Date / In', 'Customer', 'Console', 'Mode', 'Billable', 'Payable', 'Paid', 'Status']],
    body: bundle.sessions.map((s) => [
      formatDateTime(s.startTimeMillis),
      s.customerNameSnapshot,
      s.stationNameSnapshot,
      `${s.playerType} · ${s.packageMinutes}m`,
      formatDurationShort(s.billableSecondsFinal ?? 0),
      formatCurrency(getSessionPayable(s), p),
      formatCurrency(s.paidAmount, p),
      s.paymentStatus.toUpperCase(),
    ]),
    theme: 'striped',
    headStyles: { fillColor: [59, 130, 246], textColor: [255, 255, 255] },
    styles: { fontSize: 8, cellPadding: 4.5 },
    margin: { left: 40, right: 40 },
  });

  if (bundle.expenses.length > 0) {
    const afterSessionsY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 380;
    const startExpY = afterSessionsY > 680 ? 48 : afterSessionsY + 28;
    if (afterSessionsY > 680) doc.addPage();
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('Expenses', 40, startExpY);
    autoTable(doc, {
      startY: startExpY + 8,
      head: [['Date', 'Category', 'Description', 'Method', 'Amount']],
      body: bundle.expenses.map((e) => [
        e.dateKey,
        e.category,
        e.description || '-',
        e.method,
        formatCurrency(e.amount, p),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [139, 92, 246], textColor: [255, 255, 255] },
      styles: { fontSize: 8, cellPadding: 4.5 },
      margin: { left: 40, right: 40 },
    });
  }

  const blob = doc.output('blob');
  const fileName = `abdullah-console-${safeSlug(bundle.periodLabel)}.pdf`;
  triggerBlobDownload(blob, fileName);
  return {
    fileName,
    blob,
    mimeType: 'application/pdf',
    summaryText: buildSummaryText(bundle),
  };
}

export function exportReportExcel(bundle: ReportExportBundle): ExportResult {
  const wb = XLSX.utils.book_new();
  const p = bundle.settings.currencyPrefix;

  const summaryRows = [
    { Metric: 'Club', Value: bundle.settings.clubName },
    { Metric: 'Period', Value: bundle.periodLabel },
    { Metric: 'Completed Sessions', Value: bundle.sessions.length },
    { Metric: 'Gaming Hours', Value: formatHours(bundle.totalGamingSeconds) },
    { Metric: `Total Billed (${p})`, Value: bundle.totalBilled },
    { Metric: `Received (${p})`, Value: bundle.totalReceived },
    { Metric: `Outstanding (${p})`, Value: bundle.totalOutstanding },
    { Metric: `Expenses (${p})`, Value: bundle.totalExpenses },
    { Metric: `Net Cash Profit (${p})`, Value: bundle.netProfit },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

  const sessionRows = bundle.sessions.map((s) => ({
    DateIn: formatDateTime(s.startTimeMillis),
    DateOut: s.endTimeMillis ? formatDateTime(s.endTimeMillis) : '',
    Customer: s.customerNameSnapshot,
    Phone: s.customerPhoneSnapshot,
    Console: s.stationNameSnapshot,
    Players: s.playerType,
    PackageMin: s.packageMinutes,
    PackageRate: s.packagePriceSnapshot,
    BillableTime: formatDurationShort(s.billableSecondsFinal ?? 0),
    PausedTime: formatDurationShort(s.pausedSecondsFinal ?? 0),
    Discount: s.discount,
    ExtraCharge: s.extraCharge,
    FinalPayable: getSessionPayable(s),
    PaidAmount: s.paidAmount,
    Remaining: getSessionRemaining(s),
    PaymentStatus: s.paymentStatus,
    Method: s.lastPaymentMethod ?? '',
    PaidAt: s.paidAtMillis ? formatDateTime(s.paidAtMillis) : '',
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sessionRows), 'Sessions');

  const expenseRows = bundle.expenses.map((e) => ({
    Date: e.dateKey,
    Category: e.category,
    Description: e.description,
    Method: e.method,
    Amount: e.amount,
    RecordedBy: e.recordedByUserName,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expenseRows), 'Expenses');

  const paymentRows = bundle.payments.map((pay) => ({
    Date: formatDateTime(pay.createdAtMillis),
    Customer: pay.customerNameSnapshot,
    Type: pay.type,
    Method: pay.method,
    Amount: pay.amount,
    Note: pay.note,
    RecordedBy: pay.recordedByUserName,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(paymentRows), 'Payments');

  const arrayBuffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const blob = new Blob([arrayBuffer], { type: mimeType });
  const fileName = `abdullah-console-${safeSlug(bundle.periodLabel)}.xlsx`;
  triggerBlobDownload(blob, fileName);
  return {
    fileName,
    blob,
    mimeType,
    summaryText: buildSummaryText(bundle),
  };
}

export function exportReportCSV(bundle: ReportExportBundle): ExportResult {
  const header = [
    'DateIn',
    'DateOut',
    'Customer',
    'Phone',
    'Console',
    'Players',
    'PackageMin',
    'PackageRate',
    'BillableSeconds',
    'PausedSeconds',
    'Discount',
    'ExtraCharge',
    'FinalPayable',
    'PaidAmount',
    'Remaining',
    'Status',
    'PaymentMethod',
    'PaidAt',
  ].join(',');

  const rows = bundle.sessions.map((s) =>
    [
      csvCell(formatDateTime(s.startTimeMillis)),
      csvCell(s.endTimeMillis ? formatDateTime(s.endTimeMillis) : ''),
      csvCell(s.customerNameSnapshot),
      csvCell(s.customerPhoneSnapshot),
      csvCell(s.stationNameSnapshot),
      csvCell(s.playerType),
      csvCell(s.packageMinutes),
      csvCell(s.packagePriceSnapshot),
      csvCell(s.billableSecondsFinal ?? 0),
      csvCell(s.pausedSecondsFinal ?? 0),
      csvCell(s.discount),
      csvCell(s.extraCharge),
      csvCell(getSessionPayable(s)),
      csvCell(s.paidAmount),
      csvCell(getSessionRemaining(s)),
      csvCell(s.paymentStatus),
      csvCell(s.lastPaymentMethod ?? ''),
      csvCell(s.paidAtMillis ? formatDateTime(s.paidAtMillis) : ''),
    ].join(',')
  );

  const csvContent = `\uFEFF${header}\n${rows.join('\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const fileName = `abdullah-console-${safeSlug(bundle.periodLabel)}.csv`;
  triggerBlobDownload(blob, fileName);
  return {
    fileName,
    blob,
    mimeType: 'text/csv',
    summaryText: buildSummaryText(bundle),
  };
}

export async function shareExportedFile(result: ExportResult): Promise<'shared' | 'unsupported'> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const file = new File([result.blob], result.fileName, { type: result.mimeType });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: result.fileName,
          text: result.summaryText,
          files: [file],
        });
        return 'shared';
      }
      await navigator.share({
        title: result.fileName,
        text: result.summaryText,
      });
      return 'shared';
    }
  } catch {
    return 'shared';
  }
  return 'unsupported';
}
