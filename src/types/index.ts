export type UserRole = 'owner' | 'staff';

export type StationId = 'station-1' | 'station-2';

export type StationStatus = 'available' | 'running' | 'paused' | 'maintenance';

export type PlayerType = '1P' | '2P';

export type PackageMinutes = 30 | 60;

export type SessionStatus = 'running' | 'paused' | 'ended';

export type PaymentStatus = 'unpaid' | 'partial' | 'paid';

export type PaymentMethod = 'Cash' | 'Easypaisa' | 'JazzCash' | 'Other';

export type AutoLockOption = 'off' | 'immediate' | '1m' | '2m' | '5m';

export type ThemeMode = 'dark' | 'light';

export type ExpenseCategory =
  | 'Electricity'
  | 'Internet'
  | 'Rent'
  | 'Console Repair'
  | 'Controller Repair'
  | 'Maintenance'
  | 'Accessories'
  | 'Other';

export type AppPage =
  | 'dashboard'
  | 'bookings'
  | 'pending'
  | 'paid'
  | 'sessions'
  | 'galla'
  | 'visit-log'
  | 'customers'
  | 'expenses'
  | 'reports'
  | 'guide'
  | 'audit'
  | 'settings';

export interface UserAccount {
  id: string;
  name: string;
  role: UserRole;
  pinSalt: string;
  pinHash: string;
  createdAtMillis: number;
}

export interface Station {
  id: StationId;
  name: string;
  maintenance: boolean;
  activeSessionId: string | null;
}

export interface PricingRates {
  single30: number;
  single60: number;
  double30: number;
  double60: number;
}

export interface AppSettings {
  id: 'app-settings';
  clubName: string;
  currencyPrefix: string;
  currencyCode: string;
  pricing: PricingRates;
  autoLock: AutoLockOption;
  theme: ThemeMode;
  lastBackupAtMillis: number | null;
  notificationsEnabled: boolean;
  updatedAtMillis: number;
}

export interface Customer {
  id: string;
  name: string;
  normalizedName: string;
  phone: string;
  notes: string;
  createdAtMillis: number;
  updatedAtMillis: number;
}

export interface GameSession {
  id: string;
  stationId: StationId;
  stationNameSnapshot: string;
  customerId: string;
  customerNameSnapshot: string;
  customerPhoneSnapshot: string;
  playerType: PlayerType;
  packageMinutes: PackageMinutes;
  packagePriceSnapshot: number;
  currencySnapshot: string;
  targetMinutes: number;
  extraMinutesAdded: number;
  status: SessionStatus;
  startTimeMillis: number;
  pausedAtMillis: number | null;
  totalPausedMillis: number;
  endTimeMillis: number | null;
  billableSecondsFinal: number | null;
  pausedSecondsFinal: number | null;
  wallSecondsFinal: number | null;
  exactBillPaisaFinal: number | null;
  roundedBillFinal: number | null;
  discount: number;
  extraCharge: number;
  adjustmentReason: string;
  finalPayable: number | null;
  paymentStatus: PaymentStatus;
  paidAmount: number;
  paidAtMillis: number | null;
  lastPaymentMethod: PaymentMethod | null;
  notes: string;
  createdByUserId: string;
  createdByUserName: string;
  notifiedTarget: boolean;
  notifiedTenMin?: boolean;
  updatedAtMillis: number;
}

export interface PaymentEntry {
  id: string;
  idempotencyKey: string;
  sessionId: string;
  customerId: string;
  customerNameSnapshot: string;
  amount: number; // Negative for reversal entries
  method: PaymentMethod;
  type: 'payment' | 'reversal' | 'replacement';
  reversesPaymentId?: string;
  note: string;
  createdAtMillis: number;
  recordedByUserId: string;
  recordedByUserName: string;
}

export interface QueueItem {
  id: string;
  customerName: string;
  phone: string;
  playerType: PlayerType;
  packageMinutes: PackageMinutes;
  preferredStation: StationId | 'any';
  notes: string;
  addedAtMillis: number;
}

export interface ExpenseEntry {
  id: string;
  dateKey: string; // YYYY-MM-DD local date
  category: ExpenseCategory;
  description: string;
  amount: number;
  method: PaymentMethod;
  createdAtMillis: number;
  recordedByUserId: string;
  recordedByUserName: string;
}

export interface DailyClosingRecord {
  dateKey: string; // YYYY-MM-DD
  actualCashCounted: number | null;
  notes: string;
  updatedAtMillis: number;
}

export interface AuditLogEntry {
  id: string;
  timestampMillis: number;
  userId: string;
  userName: string;
  userRole: UserRole;
  action: string;
  entityType: 'session' | 'payment' | 'customer' | 'expense' | 'queue' | 'settings' | 'security' | 'backup';
  entityId: string;
  details: string;
}

export interface BackupPayload {
  schemaVersion: number;
  app: string;
  exportedAtMillis: number;
  settings: AppSettings;
  stations: Station[];
  users: UserAccount[];
  customers: Customer[];
  sessions: GameSession[];
  payments: PaymentEntry[];
  queue: QueueItem[];
  expenses: ExpenseEntry[];
  dailyClosings: DailyClosingRecord[];
  auditLogs: AuditLogEntry[];
}

export interface LiveSessionMetrics {
  wallSeconds: number;
  pausedSeconds: number;
  billableSeconds: number;
  exactPaisa: number;
  roundedPkr: number;
  targetSeconds: number;
  progressPct: number;
  isOvertime: boolean;
  overtimeSeconds: number;
  remainingSeconds: number;
  ratePerMinutePaisa: number;
}
