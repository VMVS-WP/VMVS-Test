import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Calendar,
  Check,
  Copy,
  CreditCard,
  Database,
  DollarSign,
  Download,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sliders,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AdminChecklistItem,
  AssociateApplication,
  BookingPoliciesConfig,
  BookingRecord,
  PaymentScheduleRecord,
  PaymentTransactionRecord,
  PromoCodeRecord,
  ServiceItem,
  StudioIntegrationConfig,
  StudioNotification,
  TeacherProfile,
} from '../types.ts';
import { ApiUnavailableError, resolveApiUrl, safeFetchJson } from '../utils/apiClient.ts';
import { isFirebaseSessionToken } from '../utils/firebaseAuthService.ts';

interface AdminBackupStatus {
  status: 'ok' | 'pending' | 'not_configured' | 'error';
  r2Configured: boolean;
  encryptionConfigured: boolean;
  retentionDays: number;
  lastAttemptAt?: string;
  lastSuccessfulBackupAt?: string;
  lastLocalBackupAt?: string;
  lastBackupSizeBytes?: number;
  lastBackupFilename?: string;
  lastError?: string;
  prunedCountLastRun?: number;
}

interface AdminOverviewClient {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string;
  phone?: string;
  address?: {
    street: string;
    unit?: string;
    city: string;
    state: string;
    postalCode: string;
    country?: string;
  } | null;
  savedPaymentMethod?: {
    brand: string;
    last4: string;
    expMonth: string;
    expYear: string;
  } | null;
  createdAt?: string;
}

interface AdminIntegrationStatus extends StudioIntegrationConfig {
  helcimApiTokenPresent?: boolean;
  helcimIsLiveCharge?: boolean;
  helcimEnvironmentLabel?: string;
  helcimWebhookVerifierPresent?: boolean;
  googleOAuthConfigured?: boolean;
  smtpConfigured?: boolean;
  twilioConfigured?: boolean;
}

interface AdminConsoleProps {
  token: string;
  onSelectTeacherCalendar: (teacherId: string) => void;
}

export function AdminConsole({ token, onSelectTeacherCalendar }: AdminConsoleProps) {
  const [subTab, setSubTab] = useState<'overview' | 'helcim' | 'staff' | 'ledger'>('overview');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [teachers, setTeachers] = useState<TeacherProfile[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [clients, setClients] = useState<AdminOverviewClient[]>([]);
  const [paymentSchedules, setPaymentSchedules] = useState<PaymentScheduleRecord[]>([]);
  const [paymentTransactions, setPaymentTransactions] = useState<PaymentTransactionRecord[]>([]);
  const [promoCodes, setPromoCodes] = useState<PromoCodeRecord[]>([]);
  const [notifications, setNotifications] = useState<StudioNotification[]>([]);
  const [applications, setApplications] = useState<AssociateApplication[]>([]);
  const [integrationConfig, setIntegrationConfig] = useState<AdminIntegrationStatus | null>(null);
  const [checklist, setChecklist] = useState<AdminChecklistItem[]>([]);
  const [backupStatus, setBackupStatus] = useState<AdminBackupStatus | null>(null);
  const [dbHealthStatus, setDbHealthStatus] = useState<{ status: string; lastSavedAt?: string; lastError?: string } | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const [newPromo, setNewPromo] = useState({
    code: '',
    description: '',
    fixedFinalPriceUsd: '1.00',
    expiresAt: '2027-12-31',
    maxRedemptions: '10',
    allowedEmails: '',
    requireAuthorizedAccount: true,
    singleUsePerCustomer: false,
  });

  const [helcimTestResult, setHelcimTestResult] = useState<{
    ok: boolean;
    message?: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [bookingFilter, setBookingFilter] = useState<'all' | 'confirmed' | 'cancelled'>('all');

  // Add New Teacher form
  const [newTeacher, setNewTeacher] = useState({
    name: '',
    email: '',
    phone: '',
    teachesInPerson: true,
    credentials: '',
    bio: '',
    timeZone: 'America/New_York',
  });

  // Edit Service state
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [serviceDraft, setServiceDraft] = useState<Partial<ServiceItem>>({});
  const [newServiceOpen, setNewServiceOpen] = useState(false);
  const [newService, setNewService] = useState({
    name: '',
    durationMinutes: 45,
    priceUsd: 65,
    inPersonPriceUsd: 75,
    recurringPriceUsd: 60,
    inPersonRecurringPriceUsd: 70,
    format: 'both' as 'online' | 'in-person' | 'both',
    description: '',
  });

  // Policy edits (aligned with BookingPoliciesConfig)
  const [policyDraft, setPolicyDraft] = useState<BookingPoliciesConfig>({
    minAdvanceNoticeHours: 2,
    maxAdvanceBookingDays: 60,
    bufferMinutesBetweenLessons: 10,
    slotIntervalMinutes: 30,
    cancellationCutoffHours: 24,
    rescheduleCutoffHours: 24,
    recurringWeeksPerSeries: 4,
    consultNoShowFeeUsd: 0,
    reminderTimings: {
      studentEmailHours: 48,
      teacherReportHours: 12,
      studentSmsHours: 1,
      teacherAlertHours: 24,
    },
  });

  const [adminRescheduleId, setAdminRescheduleId] = useState<string | null>(null);
  const [adminNewDate, setAdminNewDate] = useState('');
  const [adminNewTime, setAdminNewTime] = useState('14:00');
  const [helcimEnvDraft, setHelcimEnvDraft] = useState<'sandbox' | 'production'>('sandbox');

  const loadOverview = useCallback(async () => {
    if (isFirebaseSessionToken(token)) {
      setError(
        'Master Admin Helcim billing & studio SMS operations require the Node.js studio backend (set VITE_API_BASE_URL or sign into the Express backend). Faculty schedules and profiles continue syncing via Firebase.'
      );
      setLoading(false);
      return;
    }
    try {
      const data = await safeFetchJson<{
        teachers?: TeacherProfile[];
        services?: ServiceItem[];
        bookings?: BookingRecord[];
        clients?: AdminOverviewClient[];
        paymentSchedules?: PaymentScheduleRecord[];
        paymentTransactions?: PaymentTransactionRecord[];
        promoCodes?: PromoCodeRecord[];
        notifications?: StudioNotification[];
        applications?: AssociateApplication[];
        bookingPolicies?: BookingPoliciesConfig;
        integrationConfig?: AdminIntegrationStatus;
        checklist?: AdminChecklistItem[];
      }>('/api/admin/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      setTeachers(data.teachers || []);
      setServices(data.services || []);
      setBookings(data.bookings || []);
      setClients(data.clients || []);
      setPaymentSchedules(data.paymentSchedules || []);
      setPaymentTransactions(data.paymentTransactions || []);
      setPromoCodes(data.promoCodes || []);
      setNotifications(data.notifications || []);
      setApplications(data.applications || []);
      if (data.bookingPolicies) {
        setPolicyDraft(data.bookingPolicies);
      }
      if (data.integrationConfig) {
        setIntegrationConfig(data.integrationConfig);
        setHelcimEnvDraft(data.integrationConfig.helcimEnvironment || 'sandbox');
      }
      setChecklist(data.checklist || []);
      try {
        const bStatus = await safeFetchJson<{
          dbHealth?: { status: string; lastSavedAt?: string; lastError?: string };
          backup?: AdminBackupStatus;
        }>('/api/admin/backup/status', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (bStatus.dbHealth) setDbHealthStatus(bStatus.dbHealth);
        if (bStatus.backup) setBackupStatus(bStatus.backup);
      } catch {
        // non-blocking backup status fetch
      }
    } catch (err) {
      if (err instanceof ApiUnavailableError) {
        setError(
          'Master Admin billing & ledger endpoints require the Node.js backend API (configure VITE_API_BASE_URL on static hosts).'
        );
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load admin console.');
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const showSuccess = (msg: string) => {
    setError('');
    setNotice(msg);
    setTimeout(() => setNotice(''), 5000);
  };

  const handleMarkNotificationsRead = async () => {
    try {
      await safeFetchJson('/api/admin/notifications/read', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch {
      // ignore
    }
  };

  const handleSaveHelcimConfig = async () => {
    setBusy(true);
    setError('');
    try {
      const data = await safeFetchJson<{ integrationConfig?: AdminIntegrationStatus }>(
        '/api/admin/helcim/config',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ helcimEnvironment: helcimEnvDraft }),
        }
      );
      setIntegrationConfig((prev) => ({ ...(prev || {}), ...(data.integrationConfig || {}) } as AdminIntegrationStatus));
      showSuccess(`Helcim environment updated to ${helcimEnvDraft}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update Helcim config.');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePromo = async (promo: PromoCodeRecord) => {
    setBusy(true);
    setError('');
    try {
      const data = await safeFetchJson<{ promoCodes?: PromoCodeRecord[] }>(
        `/api/admin/promo-codes/${encodeURIComponent(promo.code)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ enabled: !promo.enabled }),
        }
      );
      if (data.promoCodes) setPromoCodes(data.promoCodes);
      showSuccess(`Promo code ${promo.code} ${!promo.enabled ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update promo code.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await safeFetchJson<{ promoCodes?: PromoCodeRecord[] }>('/api/admin/promo-codes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          code: newPromo.code.trim().toUpperCase(),
          description: newPromo.description.trim() || 'Promotional testing/discount code',
          fixedFinalPriceUsd: newPromo.fixedFinalPriceUsd !== '' ? Number(newPromo.fixedFinalPriceUsd) : undefined,
          expiresAt: newPromo.expiresAt ? `${newPromo.expiresAt}T23:59:59.000Z` : undefined,
          maxRedemptions: newPromo.maxRedemptions !== '' ? Number(newPromo.maxRedemptions) : undefined,
          allowedEmails: newPromo.allowedEmails,
          requireAuthorizedAccount: newPromo.requireAuthorizedAccount,
          singleUsePerCustomer: newPromo.singleUsePerCustomer,
          enabled: true,
        }),
      });
      if (data.promoCodes) setPromoCodes(data.promoCodes);
      setNewPromo({
        code: '',
        description: '',
        fixedFinalPriceUsd: '1.00',
        expiresAt: '2027-12-31',
        maxRedemptions: '10',
        allowedEmails: '',
        requireAuthorizedAccount: true,
        singleUsePerCustomer: false,
      });
      showSuccess('Promo code created.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create promo code.');
    } finally {
      setBusy(false);
    }
  };

  const handleTestHelcim = async () => {
    setBusy(true);
    setError('');
    setHelcimTestResult(null);
    try {
      const data = await safeFetchJson<{
        ok?: boolean;
        error?: string;
        integrationConfig?: AdminIntegrationStatus;
      }>('/api/admin/helcim/test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      setHelcimTestResult({
        ok: Boolean(data.ok),
        message:
          data.error ||
          data.integrationConfig?.helcimLastTestMessage ||
          (data.ok ? 'Helcim API v2 live connection succeeded.' : 'Connection test failed.'),
      });
      await loadOverview();
    } catch (err) {
      setHelcimTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Network error running Helcim connection test.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRunBillingSweep = async () => {
    setBusy(true);
    setError('');
    try {
      const data = await safeFetchJson<{ chargedCount?: number }>('/api/teacher/run-billing-cycle', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      showSuccess(`24-hour Helcim sweep complete: ${data.chargedCount || 0} lesson(s) billed.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sweep failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTeacherActive = async (t: TeacherProfile) => {
    setBusy(true);
    try {
      const data = await safeFetchJson<{ teacher: TeacherProfile }>(
        `/api/admin/teachers/${encodeURIComponent(t.id)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ isActive: t.isActive === false }),
        }
      );
      showSuccess(`${t.name} is now ${data.teacher.isActive === false ? 'inactive' : 'active'}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await safeFetchJson<{ teacher: TeacherProfile }>('/api/teacher/add-associate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(newTeacher),
      });
      showSuccess(`Added teacher profile for ${data.teacher.name}.`);
      setNewTeacher({
        name: '',
        email: '',
        phone: '',
        teachesInPerson: true,
        credentials: '',
        bio: '',
        timeZone: 'America/New_York',
      });
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create teacher.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveService = async (serviceId: string) => {
    setBusy(true);
    try {
      const data = await safeFetchJson<{ service: ServiceItem }>(
        `/api/admin/services/${encodeURIComponent(serviceId)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(serviceDraft),
        }
      );
      setEditingServiceId(null);
      showSuccess(`Updated pricing/rules for ${data.service.name}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateService = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const data = await safeFetchJson<{ service: ServiceItem }>('/api/admin/services', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...newService,
          teacherIds: teachers.filter((t) => t.isActive !== false).map((t) => t.id),
        }),
      });
      setNewServiceOpen(false);
      showSuccess(`Created service "${data.service.name}".`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Creation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePolicies = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const data = await safeFetchJson<{ bookingPolicies?: BookingPoliciesConfig }>(
        '/api/admin/policies',
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(policyDraft),
        }
      );
      if (data.bookingPolicies) setPolicyDraft(data.bookingPolicies);
      showSuccess('Booking cutoff, buffer, notice, and interval rules saved.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save policies.');
    } finally {
      setBusy(false);
    }
  };

  const handleManageBooking = async (
    bookingId: string,
    action: 'cancel' | 'charge_now' | 'reschedule',
    extra?: { newDate?: string; newStartTime?: string }
  ) => {
    setBusy(true);
    setError('');
    try {
      await safeFetchJson(`/api/admin/bookings/${encodeURIComponent(bookingId)}/manage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action, ...extra }),
      });
      setAdminRescheduleId(null);
      showSuccess('Booking updated.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleChargeConsultNoShow = async (bookingId: string) => {
    setBusy(true);
    setError('');
    try {
      await safeFetchJson(
        `/api/teacher/bookings/${encodeURIComponent(bookingId)}/charge-consult-noshow`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      showSuccess('$5.00 consultation no-show fee charged.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Charge failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefundTransaction = async (tx: PaymentTransactionRecord) => {
    setBusy(true);
    setError('');
    try {
      await safeFetchJson(`/api/admin/payments/${encodeURIComponent(tx.id)}/refund`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ reason: 'Master Admin refund issued via Studio Console' }),
      });
      showSuccess(`Refunded $${tx.amountUsd.toFixed(2)} for ${tx.studentEmail}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Refund error.');
    } finally {
      setBusy(false);
    }
  };

  const webhookEndpointUrl = `${window.location.origin}/api/payments/helcim/webhook`;

  if (loading) {
    return (
      <div className="bg-[#0E121A] border border-white/15 p-8 text-sm text-[#B3A996]">
        Loading Master Studio Admin Console...
      </div>
    );
  }

  const pendingSchedules = paymentSchedules.filter((s) => s.status === 'scheduled').length;
  const failedSchedules = paymentSchedules.filter((s) => s.status === 'failed').length;
  const unreadNotifs = notifications.filter((n) => !n.read).length;

  const filteredBookings = bookings.filter((b) => {
    if (bookingFilter === 'confirmed') return b.status === 'confirmed';
    if (bookingFilter === 'cancelled') return b.status === 'cancelled' || b.status === 'no_show';
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="bg-[#0E121A] border border-[#F5E7C8]/35 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
            Master Studio Owner &amp; Administrator Console
          </p>
          <h2 className="font-display text-2xl font-extrabold text-white">
            Full Studio Operations, Helcim Billing &amp; Launch Readiness
          </h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'overview', label: 'Readiness Checklist & Alerts' },
            { id: 'helcim', label: 'Helcim Merchant Setup' },
            { id: 'staff', label: 'Teachers, Services & Policies' },
            { id: 'ledger', label: `Appointments & Payments (${bookings.length})` },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id as typeof subTab)}
              className={`px-3.5 py-2 text-xs font-bold cursor-pointer ${
                subTab === item.id
                  ? 'bg-[#E8B954] text-[#06080D]'
                  : 'border border-white/20 bg-[#06080D] text-[#DCD3C2] hover:border-white/40'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div className="border border-[#4ADE80]/40 bg-[#166534]/25 p-3.5 text-xs text-[#86EFAC] flex items-center gap-2">
          <Check className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="border border-[#FCA5A5]/50 bg-[#7F1D1D]/30 p-3.5 text-xs text-[#FCA5A5] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {subTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            {[
              { label: 'Active Faculty', value: teachers.filter((t) => t.isActive !== false).length },
              { label: 'Client Accounts', value: clients.length },
              { label: 'Confirmed Lessons', value: bookings.filter((b) => b.status === 'confirmed').length },
              { label: '24h Scheduled Bills', value: pendingSchedules },
              { label: 'Failed Charges', value: failedSchedules, warn: failedSchedules > 0 },
              { label: 'Unread Alerts', value: unreadNotifs },
            ].map((stat) => (
              <div key={stat.label} className="bg-[#0E121A] border border-white/15 p-4">
                <p className="text-[11px] uppercase tracking-wider text-[#B3A996]">{stat.label}</p>
                <p
                  className={`font-mono text-2xl font-extrabold mt-1 tabular-nums ${
                    stat.warn ? 'text-[#FCA5A5]' : 'text-white'
                  }`}
                >
                  {stat.value}
                </p>
              </div>
            ))}
          </div>

          <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-xl font-extrabold text-white flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-[#E8B954]" />
                  Live Production Readiness Audit ({checklist.filter((c) => c.status === 'successfully_configured').length}/{checklist.length} Ready)
                </h3>
                <p className="text-xs text-[#B3A996]">
                  Truthful status verified from server environment, database records, and Google/Helcim keys.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadOverview()}
                className="border border-white/20 px-3 py-1.5 text-xs font-bold text-[#F5E7C8] hover:border-[#E8B954] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Re-Verify
              </button>
            </div>

            <div className="divide-y divide-white/12 border-y border-white/12">
              {checklist.map((item) => {
                const badgeClass =
                  item.status === 'successfully_configured'
                    ? 'border-[#4ADE80]/50 text-[#4ADE80]'
                    : item.status === 'needs_attention'
                    ? 'border-[#FBBF24]/50 text-[#FBBF24]'
                    : 'border-[#FCA5A5]/50 text-[#FCA5A5]';
                const badgeLabel =
                  item.status === 'successfully_configured'
                    ? 'Configured'
                    : item.status === 'needs_attention'
                    ? 'Needs Attention'
                    : 'Not Configured';

                return (
                  <div key={item.key} className="py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <p className="font-bold text-sm text-white">{item.title}</p>
                      <p className="text-[#DCD3C2]">{item.summary}</p>
                      {item.manualStep && (
                        <p className="text-[#E8B954] font-mono text-[11px]">
                          Action Required: {item.manualStep}
                        </p>
                      )}
                    </div>
                    <span className={`border px-2.5 py-1 font-mono font-bold shrink-0 ${badgeClass}`}>
                      {badgeLabel}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-xl font-extrabold text-white flex items-center gap-2">
                  <Database className="w-5 h-5 text-[#E8B954]" />
                  Database Backups &amp; Recovery
                </h3>
                <p className="text-xs text-[#B3A996]">
                  Verified local rolling backup + daily encrypted Cloudflare R2 offsite backups ({backupStatus?.retentionDays || 30}-day retention). Direct video uploads are disabled.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={async () => {
                    setError('');
                    setNotice('');
                    setBackupBusy(true);
                    try {
                      const resp = await fetch(resolveApiUrl('/api/admin/backup/download'), {
                        headers: { Authorization: `Bearer ${token}` },
                      });
                      if (!resp.ok) {
                        const errData = (await resp.json().catch(() => null)) as { error?: string } | null;
                        throw new Error(errData?.error || 'Unable to download database backup.');
                      }
                      const blob = await resp.blob();
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `vmvs-studio-db-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
                      document.body.appendChild(a);
                      a.click();
                      document.body.removeChild(a);
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
                      setNotice('Verified database backup (JSON) downloaded to your computer.');
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Unable to download backup.');
                    } finally {
                      setBackupBusy(false);
                    }
                  }}
                  className="bg-[#E8B954] hover:bg-[#F7D986] px-3.5 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Backup (JSON)
                </button>
                {backupStatus?.encryptionConfigured && (
                  <button
                    type="button"
                    disabled={backupBusy}
                    onClick={async () => {
                      setError('');
                      setNotice('');
                      setBackupBusy(true);
                      try {
                        const resp = await fetch(resolveApiUrl('/api/admin/backup/download?format=encrypted'), {
                          headers: { Authorization: `Bearer ${token}` },
                        });
                        if (!resp.ok) {
                          const errData = (await resp.json().catch(() => null)) as { error?: string } | null;
                          throw new Error(errData?.error || 'Unable to download encrypted backup.');
                        }
                        const blob = await resp.blob();
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `vmvs-studio-db-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.vmvsbak`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                        setNotice('Encrypted database backup (.vmvsbak) downloaded.');
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Unable to download encrypted backup.');
                      } finally {
                        setBackupBusy(false);
                      }
                    }}
                    className="border border-[#E8B954]/60 px-3.5 py-2 text-xs font-bold text-[#F5E7C8] hover:border-[#E8B954] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Encrypted
                  </button>
                )}
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={async () => {
                    setError('');
                    setNotice('');
                    setBackupBusy(true);
                    try {
                      const res = await safeFetchJson<{ ok: boolean; message: string; backup?: AdminBackupStatus }>(
                        '/api/admin/backup/run',
                        {
                          method: 'POST',
                          headers: { Authorization: `Bearer ${token}` },
                        }
                      );
                      if (res.backup) setBackupStatus(res.backup);
                      setNotice(res.message);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Backup run failed.');
                    } finally {
                      setBackupBusy(false);
                    }
                  }}
                  className="border border-white/25 px-3.5 py-2 text-xs font-bold text-white hover:border-[#E8B954] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Run Backup Now
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="border border-white/12 bg-[#06080D] p-3">
                <p className="text-[10px] uppercase tracking-wider text-[#B3A996]">Database Health</p>
                <p className={`font-bold mt-1 ${dbHealthStatus?.status === 'ok' ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}`}>
                  {dbHealthStatus?.status === 'ok'
                    ? 'Healthy'
                    : dbHealthStatus?.status === 'recovered_from_local_backup'
                    ? 'Recovered from Local Backup'
                    : dbHealthStatus?.status || 'Checking...'}
                </p>
              </div>
              <div className="border border-white/12 bg-[#06080D] p-3">
                <p className="text-[10px] uppercase tracking-wider text-[#B3A996]">Offsite Backup (R2)</p>
                <p
                  className={`font-bold mt-1 ${
                    backupStatus?.status === 'ok'
                      ? 'text-[#4ADE80]'
                      : backupStatus?.status === 'error'
                      ? 'text-[#FCA5A5]'
                      : 'text-[#FBBF24]'
                  }`}
                >
                  {backupStatus?.r2Configured && backupStatus?.encryptionConfigured
                    ? backupStatus.status === 'ok'
                      ? 'Active & Encrypted'
                      : backupStatus.status === 'error'
                      ? 'Error (see below)'
                      : 'Pending First Upload'
                    : 'Not Configured Yet'}
                </p>
              </div>
              <div className="border border-white/12 bg-[#06080D] p-3">
                <p className="text-[10px] uppercase tracking-wider text-[#B3A996]">Last Offsite Backup</p>
                <p className="font-mono text-white mt-1">
                  {backupStatus?.lastSuccessfulBackupAt
                    ? new Date(backupStatus.lastSuccessfulBackupAt).toLocaleString()
                    : 'None yet'}
                </p>
              </div>
              <div className="border border-white/12 bg-[#06080D] p-3">
                <p className="text-[10px] uppercase tracking-wider text-[#B3A996]">Last Local Verified Copy</p>
                <p className="font-mono text-white mt-1">
                  {backupStatus?.lastLocalBackupAt
                    ? new Date(backupStatus.lastLocalBackupAt).toLocaleString()
                    : 'Updated on boot'}
                </p>
              </div>
            </div>
            {backupStatus?.lastError && (
              <p className="text-xs text-[#FCA5A5] border border-[#FCA5A5]/40 bg-[#7F1D1D]/25 p-3">
                Last backup notice: {backupStatus.lastError}
              </p>
            )}
            <p className="text-[11px] text-[#B3A996]">
              Store a private copy of <strong className="text-[#F5E7C8]">BACKUP_ENCRYPTION_KEY</strong> and{' '}
              <strong className="text-[#F5E7C8]">GOOGLE_TOKEN_ENCRYPTION_KEY</strong> in your password manager. See{' '}
              <code className="text-[#F5E7C8]">BACKUP_RESTORE.md</code> for step-by-step recovery instructions.
            </p>
          </div>

          <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-extrabold text-white flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#E8B954]" />
                Studio Notifications &amp; Payment Alerts
              </h3>
              {unreadNotifs > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkNotificationsRead()}
                  className="border border-white/25 px-3 py-1.5 text-xs font-bold text-[#E8B954] cursor-pointer"
                >
                  Mark All Read
                </button>
              )}
            </div>
            {notifications.length === 0 ? (
              <p className="text-xs text-[#B3A996]">No studio alerts logged yet.</p>
            ) : (
              <div className="divide-y divide-white/10 border-y border-white/10 max-h-72 overflow-y-auto">
                {notifications.slice(0, 30).map((n) => (
                  <div key={n.id} className="py-2.5 flex items-start justify-between gap-4 text-xs">
                    <div>
                      <p className={`font-bold ${n.read ? 'text-[#DCD3C2]' : 'text-[#E8B954]'}`}>
                        {n.title}
                      </p>
                      <p className="text-[#B3A996]">{n.message}</p>
                    </div>
                    <span className="font-mono text-[#8B806C] shrink-0">
                      {new Date(n.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'helcim' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-[#0E121A] border border-white/15 p-6 space-y-5">
            <div>
              <h3 className="font-display text-2xl font-extrabold text-white flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-[#E8B954]" />
                Helcim Direct Merchant Integration
              </h3>
              <p className="text-xs text-[#B3A996] mt-1">
                API tokens stay strictly in server-side environment secrets and are never sent to the browser.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="border border-white/15 bg-[#06080D] p-4">
                <p className="text-[#B3A996]">Server HELCIM_API_TOKEN</p>
                <p className={`font-mono font-bold mt-1 ${integrationConfig?.helcimApiTokenPresent ? 'text-[#4ADE80]' : 'text-[#FCA5A5]'}`}>
                  {integrationConfig?.helcimApiTokenPresent ? 'Detected in Server Env ✓' : 'Missing — Set in AI Studio Secrets'}
                </p>
              </div>
              <div className="border border-white/15 bg-[#06080D] p-4">
                <p className="text-[#B3A996]">HELCIM_WEBHOOK_VERIFIER_TOKEN</p>
                <p className={`font-mono font-bold mt-1 ${integrationConfig?.helcimWebhookVerifierPresent ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}`}>
                  {integrationConfig?.helcimWebhookVerifierPresent ? 'HMAC-SHA256 Enforced ✓' : 'Not Set — Add in Secrets for Live Webhooks'}
                </p>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-[#DCD3C2] mb-1">Active Helcim Mode</label>
                <div className="flex items-center gap-3">
                  <select
                    value={helcimEnvDraft}
                    onChange={(e) => setHelcimEnvDraft(e.target.value as 'sandbox' | 'production')}
                    className="border border-white/20 bg-[#06080D] px-3 py-2 text-white font-mono"
                  >
                    <option value="sandbox">sandbox (Testing)</option>
                    <option value="production">production (Live Cards)</option>
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveHelcimConfig()}
                    className="bg-[#E8B954] px-4 py-2 font-extrabold text-[#06080D] cursor-pointer"
                  >
                    Save Mode
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-bold text-[#DCD3C2] mb-1">
                  Helcim Webhook Endpoint URL
                </label>
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={webhookEndpointUrl}
                    className="flex-1 border border-white/15 bg-[#06080D] px-3 py-2 font-mono text-[#E8B954]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(webhookEndpointUrl);
                      showSuccess('Webhook URL copied.');
                    }}
                    className="border border-white/25 px-3 py-2 font-bold text-white inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTestHelcim()}
                className="bg-white hover:bg-[#F5E7C8] px-4 py-2 text-xs font-extrabold text-[#06080D] cursor-pointer"
              >
                Test Helcim Connection Live
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunBillingSweep()}
                className="border border-[#E8B954] bg-[#E8B954]/15 px-4 py-2 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/25 cursor-pointer"
              >
                Run Exact 24h Billing Sweep Now
              </button>
            </div>

            {helcimTestResult && (
              <div
                className={`border p-4 text-xs space-y-1 ${
                  helcimTestResult.ok
                    ? 'border-[#4ADE80]/40 bg-[#166534]/25 text-[#86EFAC]'
                    : 'border-[#FCA5A5]/40 bg-[#7F1D1D]/30 text-[#FCA5A5]'
                }`}
              >
                <p className="font-bold">
                  {helcimTestResult.ok ? 'Helcim API v2 Verified ✓' : 'Helcim Verification Did Not Pass'}
                </p>
                <p>{helcimTestResult.message}</p>
              </div>
            )}
          </div>

          <div className="lg:col-span-5 bg-[#0E121A] border border-white/15 p-6 space-y-3 text-xs text-[#DCD3C2]">
            <h3 className="font-display text-xl font-extrabold text-white">Exact 24-Hour Per-Appointment Billing Logic</h3>
            <p className="leading-relaxed">
              Every confirmed recurring weekly appointment creates its own dedicated{' '}
              <span className="font-mono text-[#E8B954]">PaymentScheduleRecord</span> scheduled at{' '}
              <span className="font-mono text-white">startTime - 24h00m00s</span> in the teacher&rsquo;s DST-aware IANA
              timezone.
            </p>
            <p className="leading-relaxed">
              Rescheduling &gt;24h shifts that lesson&rsquo;s scheduled charge time automatically; cancelling &gt;24h
              cancels the pending schedule with $0 billed. Duplicate charges are blocked by deterministic
              idempotency keys and an atomic <span className="font-mono">processing</span> claim lock.
            </p>
            <div className="pt-3 border-t border-white/12">
              <p className="font-bold text-white mb-1">Current Payment Mode</p>
              <p
                className={`font-mono font-bold ${
                  integrationConfig?.helcimIsLiveCharge ? 'text-[#4ADE80]' : 'text-[#F5E7C8]'
                }`}
              >
                {integrationConfig?.helcimEnvironmentLabel || 'Preview Sandbox (No Real Charge)'}
              </p>
              {!integrationConfig?.helcimIsLiveCharge && (
                <p className="text-[#B3A996] mt-1">
                  To process live $1.00 real-card charges with <span className="font-mono text-white">HELCIMTEST</span>,
                  set <span className="font-mono text-white">HELCIM_API_TOKEN</span> (live token) and{' '}
                  <span className="font-mono text-white">HELCIM_ENVIRONMENT=production</span> in Secrets.
                </p>
              )}
            </div>
          </div>

          {/* Promo Codes Manager */}
          <div className="lg:col-span-12 bg-[#0E121A] border border-white/15 p-6 space-y-5">
            <div>
              <h3 className="font-display text-xl font-extrabold text-white">
                Promotional Codes &amp; Live Helcim Testing ({promoCodes.length})
              </h3>
              <p className="text-xs text-[#B3A996] mt-0.5">
                Enable, disable, restrict to authorized testing emails, set expiration dates and redemption limits.
                All promo math is strictly verified on the server before calling Helcim.
              </p>
            </div>

            <div className="divide-y divide-white/12 border-y border-white/12">
              {promoCodes.map((p) => (
                <div key={p.code} className="py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-extrabold text-[#E8B954]">{p.code}</span>
                      <span
                        className={`font-mono px-2 py-0.5 text-[10px] font-bold border ${
                          p.enabled
                            ? 'border-[#4ADE80]/50 text-[#4ADE80]'
                            : 'border-[#FCA5A5]/50 text-[#FCA5A5]'
                        }`}
                      >
                        {p.enabled ? 'ENABLED' : 'DISABLED'}
                      </span>
                      {typeof p.fixedFinalPriceUsd === 'number' && (
                        <span className="font-mono text-[#F5E7C8]">
                          Forces final price: ${p.fixedFinalPriceUsd.toFixed(2)} USD
                        </span>
                      )}
                    </div>
                    <p className="text-[#DCD3C2]">{p.description}</p>
                    <p className="font-mono text-[11px] text-[#B3A996]">
                      Used: {p.redemptionCount} / {p.maxRedemptions ?? '∞'} · Expires:{' '}
                      {p.expiresAt ? new Date(p.expiresAt).toLocaleDateString() : 'Never'}
                      {p.requireAuthorizedAccount && p.allowedEmails?.length
                        ? ` · Authorized only: ${p.allowedEmails.join(', ')}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTogglePromo(p)}
                      className="border border-white/25 px-3 py-1.5 font-bold text-white hover:border-[#E8B954] cursor-pointer"
                    >
                      {p.enabled ? 'Disable' : 'Enable'}
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleCreatePromo} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs pt-2">
              <input
                required
                value={newPromo.code}
                onChange={(e) => setNewPromo((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                placeholder="CODE (e.g. SPRING27)"
                className="border border-white/20 bg-[#06080D] px-3 py-2 font-mono uppercase text-white"
              />
              <input
                value={newPromo.description}
                onChange={(e) => setNewPromo((p) => ({ ...p, description: e.target.value }))}
                placeholder="Description"
                className="border border-white/20 bg-[#06080D] px-3 py-2 text-white"
              />
              <input
                type="number"
                step="0.01"
                min="0"
                value={newPromo.fixedFinalPriceUsd}
                onChange={(e) => setNewPromo((p) => ({ ...p, fixedFinalPriceUsd: e.target.value }))}
                placeholder="Final Price ($)"
                className="border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
              />
              <input
                type="date"
                value={newPromo.expiresAt}
                onChange={(e) => setNewPromo((p) => ({ ...p, expiresAt: e.target.value }))}
                className="border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
              />
              <input
                type="number"
                min="1"
                value={newPromo.maxRedemptions}
                onChange={(e) => setNewPromo((p) => ({ ...p, maxRedemptions: e.target.value }))}
                placeholder="Max Uses"
                className="border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
              />
              <button
                type="submit"
                disabled={busy}
                className="bg-[#E8B954] px-4 py-2 font-extrabold text-[#06080D] cursor-pointer"
              >
                + Add Promo Code
              </button>
              <input
                value={newPromo.allowedEmails}
                onChange={(e) => setNewPromo((p) => ({ ...p, allowedEmails: e.target.value }))}
                placeholder="Authorized emails (comma-separated, optional)"
                className="sm:col-span-2 lg:col-span-4 border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
              />
              <label className="flex items-center gap-2 text-[#DCD3C2] cursor-pointer lg:col-span-2">
                <input
                  type="checkbox"
                  checked={newPromo.requireAuthorizedAccount}
                  onChange={(e) => setNewPromo((p) => ({ ...p, requireAuthorizedAccount: e.target.checked }))}
                />
                <span>Restrict to authorized emails</span>
              </label>
            </form>
          </div>
        </div>
      )}

      {subTab === 'staff' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-[#0E121A] border border-white/15 p-6 space-y-4">
              <h3 className="font-display text-xl font-extrabold text-white flex items-center gap-2">
                <Users className="w-5 h-5 text-[#E8B954]" />
                Faculty &amp; Calendars ({teachers.length})
              </h3>
              <div className="divide-y divide-white/12 border-y border-white/12">
                {teachers.map((t) => (
                  <div key={t.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div>
                      <p className="font-bold text-sm text-white">
                        {t.name}{' '}
                        {t.isActive === false && <span className="text-[#FCA5A5] font-mono">(Inactive)</span>}
                      </p>
                      <p className="text-[#F5E7C8]">
                        {t.title} · {t.timeZone || 'America/New_York'} ·{' '}
                        {t.teachesInPerson !== false ? 'In-Person & Online' : 'Online Only'}
                      </p>
                      <p className="font-mono text-[#B3A996]">
                        Email: {t.calendarEmail} · Google Sync: {t.googleCalendar?.syncStatus || 'not_connected'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onSelectTeacherCalendar(t.id)}
                        className="border border-[#E8B954] px-3 py-1.5 font-bold text-[#E8B954] hover:bg-[#E8B954]/15 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        Open Calendar
                      </button>
                      <button
                        type="button"
                        disabled={busy || t.id === 'alize'}
                        onClick={() => void handleToggleTeacherActive(t)}
                        className="border border-white/25 px-3 py-1.5 font-bold text-[#DCD3C2] hover:border-white disabled:opacity-40 cursor-pointer"
                      >
                        {t.isActive === false ? 'Reactivate' : 'Deactivate'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <form onSubmit={handleAddTeacher} className="lg:col-span-5 bg-[#0E121A] border border-white/15 p-6 space-y-3 text-xs">
              <h3 className="font-display text-xl font-extrabold text-white flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#E8B954]" />
                Add Teacher Account
              </h3>
              <input
                required
                value={newTeacher.name}
                onChange={(e) => setNewTeacher((p) => ({ ...p, name: e.target.value }))}
                placeholder="Teacher Full Name"
                className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
              />
              <input
                required
                type="email"
                value={newTeacher.email}
                onChange={(e) => setNewTeacher((p) => ({ ...p, email: e.target.value }))}
                placeholder="Calendar & Login Email"
                className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
              />
              <input
                value={newTeacher.phone}
                onChange={(e) => setNewTeacher((p) => ({ ...p, phone: e.target.value }))}
                placeholder="Cell Phone (In-person address texts)"
                className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
              />
              <input
                value={newTeacher.credentials}
                onChange={(e) => setNewTeacher((p) => ({ ...p, credentials: e.target.value }))}
                placeholder="Degrees / Credentials"
                className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
              />
              <textarea
                rows={2}
                value={newTeacher.bio}
                onChange={(e) => setNewTeacher((p) => ({ ...p, bio: e.target.value }))}
                placeholder="Teacher bio"
                className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
              />
              <label className="flex items-center gap-2 text-[#DCD3C2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newTeacher.teachesInPerson}
                  onChange={(e) => setNewTeacher((p) => ({ ...p, teachesInPerson: e.target.checked }))}
                />
                <span>Offers In-Person Lessons</span>
              </label>
              <button
                type="submit"
                disabled={busy}
                className="w-full bg-[#E8B954] py-2 font-extrabold text-[#06080D] cursor-pointer"
              >
                Create Teacher Profile
              </button>
            </form>
          </div>

          <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-xl font-extrabold text-white flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-[#E8B954]" />
                Lesson Types &amp; Pricing Rules
              </h3>
              <button
                type="button"
                onClick={() => setNewServiceOpen((v) => !v)}
                className="border border-[#E8B954] px-3 py-1.5 text-xs font-bold text-[#E8B954] inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Service
              </button>
            </div>

            {newServiceOpen && (
              <form onSubmit={handleCreateService} className="border border-[#E8B954]/40 bg-[#06080D] p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <input
                  required
                  value={newService.name}
                  onChange={(e) => setNewService((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Service Title"
                  className="sm:col-span-2 border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
                />
                <input
                  type="number"
                  value={newService.durationMinutes}
                  onChange={(e) => setNewService((p) => ({ ...p, durationMinutes: Number(e.target.value) }))}
                  placeholder="Minutes"
                  className="border border-white/20 bg-[#0E121A] px-2.5 py-1.5 font-mono text-white"
                />
                <input
                  type="number"
                  value={newService.priceUsd}
                  onChange={(e) => setNewService((p) => ({ ...p, priceUsd: Number(e.target.value) }))}
                  placeholder="Online Single $"
                  className="border border-white/20 bg-[#0E121A] px-2.5 py-1.5 font-mono text-white"
                />
                <button type="submit" className="bg-[#E8B954] text-[#06080D] py-1.5 font-bold cursor-pointer">
                  Save New Service
                </button>
              </form>
            )}

            <div className="divide-y divide-white/12 border-y border-white/12">
              {services.map((srv) => {
                const isEditing = editingServiceId === srv.id;
                return (
                  <div key={srv.id} className="py-3.5 text-xs space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-sm text-white">
                          {srv.name} ({srv.durationMinutes} min · {srv.format})
                          {srv.isActive === false && <span className="text-[#FCA5A5] ml-2">(Hidden)</span>}
                        </p>
                        <p className="font-mono text-[#F5E7C8]">
                          Online: ${srv.priceUsd} single / ${srv.recurringPriceUsd ?? srv.priceUsd} recurring · In-Person: $
                          {srv.inPersonPriceUsd ?? srv.priceUsd} / ${srv.inPersonRecurringPriceUsd ?? srv.priceUsd}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditing) {
                            setEditingServiceId(null);
                          } else {
                            setEditingServiceId(srv.id);
                            setServiceDraft(srv);
                          }
                        }}
                        className="border border-white/25 px-3 py-1 font-bold text-[#E8B954] cursor-pointer shrink-0"
                      >
                        {isEditing ? 'Cancel' : 'Edit Price & Duration'}
                      </button>
                    </div>

                    {isEditing && (
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 bg-[#06080D] border border-white/15 p-3">
                        <div>
                          <label className="block text-[11px] text-[#B3A996]">Online $</label>
                          <input
                            type="number"
                            value={serviceDraft.priceUsd ?? srv.priceUsd}
                            onChange={(e) => setServiceDraft((d) => ({ ...d, priceUsd: Number(e.target.value) }))}
                            className="w-full border border-white/20 bg-[#0E121A] px-2 py-1 font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#B3A996]">In-Person $</label>
                          <input
                            type="number"
                            value={serviceDraft.inPersonPriceUsd ?? srv.inPersonPriceUsd ?? 0}
                            onChange={(e) => setServiceDraft((d) => ({ ...d, inPersonPriceUsd: Number(e.target.value) }))}
                            className="w-full border border-white/20 bg-[#0E121A] px-2 py-1 font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#B3A996]">Weekly Online $</label>
                          <input
                            type="number"
                            value={serviceDraft.recurringPriceUsd ?? srv.recurringPriceUsd ?? 0}
                            onChange={(e) => setServiceDraft((d) => ({ ...d, recurringPriceUsd: Number(e.target.value) }))}
                            className="w-full border border-white/20 bg-[#0E121A] px-2 py-1 font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#B3A996]">Weekly In-Pers $</label>
                          <input
                            type="number"
                            value={serviceDraft.inPersonRecurringPriceUsd ?? srv.inPersonRecurringPriceUsd ?? 0}
                            onChange={(e) =>
                              setServiceDraft((d) => ({ ...d, inPersonRecurringPriceUsd: Number(e.target.value) }))
                            }
                            className="w-full border border-white/20 bg-[#0E121A] px-2 py-1 font-mono text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#B3A996]">Duration (m)</label>
                          <input
                            type="number"
                            value={serviceDraft.durationMinutes ?? srv.durationMinutes}
                            onChange={(e) => setServiceDraft((d) => ({ ...d, durationMinutes: Number(e.target.value) }))}
                            className="w-full border border-white/20 bg-[#0E121A] px-2 py-1 font-mono text-white"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleSaveService(srv.id)}
                          className="bg-[#E8B954] text-[#06080D] font-extrabold cursor-pointer mt-4"
                        >
                          Save
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleSavePolicies} className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
            <h3 className="font-display text-xl font-extrabold text-white flex items-center gap-2">
              <Sliders className="w-5 h-5 text-[#E8B954]" />
              Global Booking, Buffer &amp; 24-Hour Policy Rules
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
              <div>
                <label className="block text-[#B3A996] mb-1">Reschedule Cutoff (h)</label>
                <input
                  type="number"
                  value={policyDraft.rescheduleCutoffHours}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, rescheduleCutoffHours: Number(e.target.value) }))}
                  className="w-full border border-white/20 bg-[#06080D] px-2.5 py-1.5 font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[#B3A996] mb-1">Cancel Cutoff (h)</label>
                <input
                  type="number"
                  value={policyDraft.cancellationCutoffHours}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, cancellationCutoffHours: Number(e.target.value) }))}
                  className="w-full border border-white/20 bg-[#06080D] px-2.5 py-1.5 font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[#B3A996] mb-1">Consult Fee ($)</label>
                <input
                  type="number"
                  value={policyDraft.consultNoShowFeeUsd}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, consultNoShowFeeUsd: Number(e.target.value) }))}
                  className="w-full border border-white/20 bg-[#06080D] px-2.5 py-1.5 font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[#B3A996] mb-1">Lesson Buffer (m)</label>
                <input
                  type="number"
                  value={policyDraft.bufferMinutesBetweenLessons}
                  onChange={(e) =>
                    setPolicyDraft((p) => ({ ...p, bufferMinutesBetweenLessons: Number(e.target.value) }))
                  }
                  className="w-full border border-white/20 bg-[#06080D] px-2.5 py-1.5 font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[#B3A996] mb-1">Min Notice (h)</label>
                <input
                  type="number"
                  value={policyDraft.minAdvanceNoticeHours}
                  onChange={(e) =>
                    setPolicyDraft((p) => ({ ...p, minAdvanceNoticeHours: Number(e.target.value) }))
                  }
                  className="w-full border border-white/20 bg-[#06080D] px-2.5 py-1.5 font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[#B3A996] mb-1">Advance Window (d)</label>
                <input
                  type="number"
                  value={policyDraft.maxAdvanceBookingDays}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, maxAdvanceBookingDays: Number(e.target.value) }))}
                  className="w-full border border-white/20 bg-[#06080D] px-2.5 py-1.5 font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-[#B3A996] mb-1">Series Length (wks)</label>
                <input
                  type="number"
                  value={policyDraft.recurringWeeksPerSeries}
                  onChange={(e) => setPolicyDraft((p) => ({ ...p, recurringWeeksPerSeries: Number(e.target.value) }))}
                  className="w-full border border-white/20 bg-[#06080D] px-2.5 py-1.5 font-mono text-white"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="bg-[#E8B954] px-5 py-2 text-xs font-extrabold text-[#06080D] cursor-pointer"
            >
              Save Studio Booking Policies
            </button>
          </form>

          {applications.length > 0 && (
            <div className="bg-[#0E121A] border border-white/15 p-6 space-y-3">
              <h3 className="font-display text-xl font-extrabold text-white">
                Philadelphia Faculty Applications ({applications.length})
              </h3>
              <div className="divide-y divide-white/12 text-xs">
                {applications.map((a) => (
                  <div key={a.id} className="py-3">
                    <p className="font-bold text-white">
                      {a.fullName} ({a.email} · {a.phone})
                    </p>
                    <p className="text-[#E8B954]">Genres: {a.genres}</p>
                    <p className="text-[#DCD3C2] mt-1">{a.background}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'ledger' && (
        <div className="space-y-8">
          <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-display text-xl font-extrabold text-white">
                All Studio Appointments ({filteredBookings.length})
              </h3>
              <div className="flex gap-2 text-xs">
                {(['all', 'confirmed', 'cancelled'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setBookingFilter(f)}
                    className={`px-3 py-1 font-bold border cursor-pointer ${
                      bookingFilter === f
                        ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                        : 'border-white/20 text-[#DCD3C2]'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-white/12 border-y border-white/12 max-h-96 overflow-y-auto">
              {filteredBookings.map((bk) => {
                const sched = paymentSchedules.find((s) => s.bookingId === bk.id);
                return (
                  <div key={bk.id} className="py-3.5 space-y-2 text-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="font-mono text-[#F5E7C8]">
                          {bk.confirmationNumber || bk.id} · {bk.date} {bk.startTime}–{bk.endTime} · {bk.teacherName}
                        </p>
                        <p className="font-bold text-sm text-white">
                          {bk.serviceName} — {bk.studentName} ({bk.studentEmail})
                        </p>
                        <p className="text-[#B3A996]">
                          Status: {bk.status} · Payment: {bk.paymentStatus} (${bk.amountUsd})
                          {sched
                            ? ` · Exact 24h Bill: ${new Date(sched.scheduledChargeAt).toLocaleString()} (${sched.status})`
                            : ''}
                        </p>
                      </div>
                      {bk.status === 'confirmed' && (
                        <div className="flex flex-wrap gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setAdminRescheduleId(bk.id);
                              setAdminNewDate(bk.date);
                              setAdminNewTime(bk.startTime);
                            }}
                            className="border border-white/25 px-2.5 py-1 font-bold text-[#E8B954] cursor-pointer"
                          >
                            Reschedule
                          </button>
                          {bk.paymentStatus === 'card_on_file_scheduled' && bk.amountUsd > 0 && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleManageBooking(bk.id, 'charge_now')}
                              className="border border-[#4ADE80]/50 px-2.5 py-1 font-bold text-[#86EFAC] cursor-pointer"
                            >
                              Charge Now
                            </button>
                          )}
                          {bk.serviceId === 'consult-15' && bk.paymentStatus === 'card_on_file_scheduled' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleChargeConsultNoShow(bk.id)}
                              className="border border-[#FBBF24]/50 px-2.5 py-1 font-bold text-[#FBBF24] cursor-pointer"
                            >
                              Charge $5 No-Show
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleManageBooking(bk.id, 'cancel')}
                            className="border border-[#FCA5A5]/50 px-2.5 py-1 font-bold text-[#FCA5A5] cursor-pointer inline-flex items-center gap-1"
                          >
                            <XCircle className="w-3 h-3" />
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>

                    {adminRescheduleId === bk.id && (
                      <div className="flex flex-wrap items-center gap-2 bg-[#06080D] border border-[#E8B954]/40 p-2.5">
                        <input
                          type="date"
                          value={adminNewDate}
                          onChange={(e) => setAdminNewDate(e.target.value)}
                          className="border border-white/20 bg-[#0E121A] px-2 py-1 font-mono text-white"
                        />
                        <input
                          type="time"
                          value={adminNewTime}
                          onChange={(e) => setAdminNewTime(e.target.value)}
                          className="border border-white/20 bg-[#0E121A] px-2 py-1 font-mono text-white"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            void handleManageBooking(bk.id, 'reschedule', {
                              newDate: adminNewDate,
                              newStartTime: adminNewTime,
                            })
                          }
                          className="bg-[#E8B954] text-[#06080D] px-3 py-1 font-bold cursor-pointer"
                        >
                          Save New Time
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-[#0E121A] border border-white/15 p-6 space-y-3">
              <h3 className="font-display text-xl font-extrabold text-white">
                24-Hour Auto-Billing Schedules ({paymentSchedules.length})
              </h3>
              <div className="divide-y divide-white/10 max-h-80 overflow-y-auto text-xs">
                {paymentSchedules.length === 0 ? (
                  <p className="text-[#B3A996] py-3">No scheduled recurring charges yet.</p>
                ) : (
                  paymentSchedules.map((ps) => (
                    <div key={ps.id} className="py-2.5 space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-white">{ps.studentEmail}</span>
                        <span
                          className={`font-mono font-bold ${
                            ps.status === 'paid'
                              ? 'text-[#4ADE80]'
                              : ps.status === 'failed'
                              ? 'text-[#FCA5A5]'
                              : 'text-[#E8B954]'
                          }`}
                        >
                          ${ps.amountUsd} · {ps.status}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-[#F5E7C8]">
                        Bill at: {new Date(ps.scheduledChargeAt).toLocaleString()} ({ps.timeZone})
                      </p>
                      {ps.lastError && <p className="text-[#FCA5A5] text-[11px]">Error: {ps.lastError}</p>}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="bg-[#0E121A] border border-white/15 p-6 space-y-3">
              <h3 className="font-display text-xl font-extrabold text-white">
                Helcim Payment Transactions &amp; Promo Reporting ({paymentTransactions.length})
              </h3>
              <div className="divide-y divide-white/10 max-h-96 overflow-y-auto text-xs">
                {paymentTransactions.length === 0 ? (
                  <p className="text-[#B3A996] py-3">No Helcim transactions recorded yet.</p>
                ) : (
                  paymentTransactions.map((tx) => (
                    <div key={tx.id} className="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-white">
                            {tx.studentName} ({tx.studentEmail}
                            {tx.studentPhone ? ` · ${tx.studentPhone}` : ''})
                          </span>
                          <span
                            className={`font-mono text-[10px] font-bold px-1.5 py-0.5 border ${
                              tx.isLiveCharge || tx.paymentEnvironment === 'production'
                                ? 'border-[#4ADE80]/60 text-[#4ADE80]'
                                : 'border-[#F5E7C8]/50 text-[#F5E7C8]'
                            }`}
                          >
                            {tx.isLiveCharge || tx.paymentEnvironment === 'production'
                              ? 'LIVE CHARGE'
                              : 'SANDBOX / PREVIEW'}
                          </span>
                        </div>
                        <p className="text-[#DCD3C2]">
                          {tx.serviceName} ({tx.type})
                          {tx.appointmentDate ? ` · ${tx.appointmentDate}` : ''}
                          {tx.appointmentTime ? ` ${tx.appointmentTime}` : ''}
                        </p>
                        <p className="font-mono text-[11px] text-[#E8B954]">
                          Original: ${(tx.originalAmountUsd ?? tx.amountUsd).toFixed(2)}
                          {tx.promoCode
                            ? ` · Promo: ${tx.promoCode} (−$${(tx.discountAmountUsd ?? 0).toFixed(2)})`
                            : ''}
                          {' '}· Final Charged: ${tx.amountUsd.toFixed(2)} USD
                        </p>
                        <p className="font-mono text-[11px] text-[#B3A996]">
                          TX: {tx.helcimTransactionId} · Booking: {tx.bookingId || '—'} · Status: {tx.status} ·{' '}
                          {new Date(tx.createdAt).toLocaleString()}
                        </p>
                      </div>
                      {tx.status === 'succeeded' && tx.amountUsd > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRefundTransaction(tx)}
                          className="border border-[#FCA5A5]/50 px-2.5 py-1 font-bold text-[#FCA5A5] hover:bg-[#7F1D1D]/30 cursor-pointer shrink-0"
                        >
                          Refund
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="bg-[#0E121A] border border-white/15 p-6 space-y-3">
            <h3 className="font-display text-xl font-extrabold text-white">
              Registered Client Accounts &amp; Saved Helcim Cards ({clients.length})
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/15 text-[#B3A996]">
                    <th className="py-2 pr-4">Client</th>
                    <th className="py-2 pr-4">Email &amp; Phone</th>
                    <th className="py-2 pr-4">Billing Address</th>
                    <th className="py-2">Saved Helcim Card</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {clients.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2.5 pr-4 font-bold text-white">{c.firstName} {c.lastName}</td>
                      <td className="py-2.5 pr-4 font-mono text-[#DCD3C2]">
                        {c.email}
                        {c.phone ? ` · ${c.phone}` : ''}
                      </td>
                      <td className="py-2.5 pr-4 text-[#B3A996]">
                        {c.address
                          ? `${c.address.street}${c.address.unit ? ` ${c.address.unit}` : ''}, ${c.address.city}, ${c.address.state} ${c.address.postalCode} ${c.address.country || ''}`
                          : 'No address on file'}
                      </td>
                      <td className="py-2.5 font-mono text-[#E8B954]">
                        {c.savedPaymentMethod
                          ? `${c.savedPaymentMethod.brand} •••• ${c.savedPaymentMethod.last4} (${c.savedPaymentMethod.expMonth}/${c.savedPaymentMethod.expYear})`
                          : 'None'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
