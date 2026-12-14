import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Repeat,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Video,
} from 'lucide-react';
import { DEFAULT_PUBLIC_SERVICES, DEFAULT_PUBLIC_TEACHERS } from '../data/defaultStudioData.ts';
import type { AuthUser, BookingRecord, ServiceItem } from '../types.ts';
import type { PublicTeacher } from './PublicWebsite.tsx';
import { AlwaysAStudentModal } from './AlwaysAStudentModal.tsx';

declare global {
  interface Window {
    appendHelcimPayModal?: (checkoutToken: string) => void;
    removeHelcimPayModal?: () => void;
  }
}

interface BookingFlowProps {
  teachers: PublicTeacher[];
  services: ServiceItem[];
  helcimConfigured: boolean;
  initialServiceId?: string;
  initialTeacherId?: string;
  authToken?: string | null;
  user: AuthUser | null;
  onBackHome: () => void;
  onEnterStudioRoom: (roomId: string) => void;
  onAuthenticatedFromBooking?: (token: string, user: AuthUser) => void;
  onOpenStudentPortal?: () => void;
}

export function BookingFlow({
  teachers,
  services,
  helcimConfigured,
  initialServiceId,
  initialTeacherId,
  authToken,
  user,
  onBackHome,
  onEnterStudioRoom,
  onAuthenticatedFromBooking,
  onOpenStudentPortal,
}: BookingFlowProps) {
  const serviceList = services.length > 0 ? services : DEFAULT_PUBLIC_SERVICES;
  const teacherList = teachers.length > 0 ? teachers : DEFAULT_PUBLIC_TEACHERS;

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [serviceId, setServiceId] = useState(initialServiceId || serviceList[1]?.id || serviceList[0]?.id || 'voice-60');
  const [teacherId, setTeacherId] = useState(initialTeacherId || teacherList[0]?.id || 'alize');
  const [format, setFormat] = useState<'online' | 'in-person'>('online');
  const [bookingType, setBookingType] = useState<'a_la_carte' | 'pack_5' | 'recurring_weekly'>('a_la_carte');
  const [selectedCreditId, setSelectedCreditId] = useState<string>('');

  const upcomingDates = useMemo(() => {
    const list: { iso: string; label: string; weekday: string }[] = [];
    const base = new Date();
    for (let i = 0; i < 21; i++) {
      const d = new Date(base.getTime() + i * 24 * 60 * 60 * 1000);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      list.push({
        iso,
        label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        weekday: d.toLocaleDateString('en-US', { weekday: 'short' }),
      });
    }
    return list;
  }, []);

  const [selectedDate, setSelectedDate] = useState(upcomingDates[1]?.iso || upcomingDates[0]?.iso || '');
  const [slots, setSlots] = useState<string[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [selectedTime, setSelectedTime] = useState('');

  // Optional up to 4 additional flexible slots when purchasing a 5-lesson pack
  const [extraSlots, setExtraSlots] = useState<{ date: string; startTime: string }[]>([]);
  const [extraPickerDate, setExtraPickerDate] = useState(upcomingDates[3]?.iso || upcomingDates[1]?.iso || '');
  const [extraPickerSlots, setExtraPickerSlots] = useState<string[]>([]);
  const [extraPickerLoading, setExtraPickerLoading] = useState(false);

  const [studentName, setStudentName] = useState(user ? user.displayName : '');
  const [studentEmail, setStudentEmail] = useState(user?.email || '');
  const [studentPhone, setStudentPhone] = useState(user?.phone || '');
  const [accountPassword, setAccountPassword] = useState('');
  const [street, setStreet] = useState(user?.address?.street || '');
  const [unit, setUnit] = useState(user?.address?.unit || '');
  const [city, setCity] = useState(user?.address?.city || '');
  const [stateCode, setStateCode] = useState(user?.address?.state || '');
  const [postalCode, setPostalCode] = useState(user?.address?.postalCode || '');
  const [country, setCountry] = useState(user?.address?.country || 'United States');
  const [notes, setNotes] = useState('');
  const [recurringConsentAccepted, setRecurringConsentAccepted] = useState(false);

  // Inline Sign-In for existing clients without losing booking state
  const [showInlineLogin, setShowInlineLogin] = useState(false);
  const [inlineLoginEmail, setInlineLoginEmail] = useState('');
  const [inlineLoginPassword, setInlineLoginPassword] = useState('');
  const [inlineLoginBusy, setInlineLoginBusy] = useState(false);

  // Masked Helcim Preview Card Vault state (never transmits raw full PAN/CVV)
  const [cardBrand, setCardBrand] = useState<'Visa' | 'Mastercard' | 'Amex' | 'Discover'>('Visa');
  const [cardLast4, setCardLast4] = useState('4242');
  const [cardExpMonth, setCardExpMonth] = useState('09');
  const [cardExpYear, setCardExpYear] = useState('2029');
  const [cardholderName, setCardholderName] = useState('');

  const [checkoutState, setCheckoutState] = useState<{
    mode?: 'complimentary' | 'credit_redemption' | 'helcim_live' | 'helcim_preview';
    checkoutToken?: string;
    amountUsd?: number;
    unitRateUsd?: number;
    bookingType?: 'a_la_carte' | 'pack_5' | 'recurring_weekly';
    requiresCardOnFile?: boolean;
    noShowFeeUsd?: number;
  }>({});
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [confirmedBooking, setConfirmedBooking] = useState<BookingRecord | null>(null);
  const [confirmedList, setConfirmedList] = useState<BookingRecord[]>([]);
  const [confirmedCreditsGranted, setConfirmedCreditsGranted] = useState<number>(0);
  const [showAlwaysModal, setShowAlwaysModal] = useState(false);

  const selectedService = serviceList.find((s) => s.id === serviceId) || serviceList[0];
  const eligibleTeachers = teacherList.filter(
    (t) => !selectedService || selectedService.teacherIds.includes(t.id)
  );
  const selectedTeacher = teacherList.find((t) => t.id === teacherId) || eligibleTeachers[0] || teacherList[0];
  const isConsult = selectedService?.id === 'consult-15' || selectedService?.priceUsd === 0;
  const isConsultWithCard = Boolean(selectedService?.requiresCardOnFile) || isConsult;
  const canBeDiscounted = Boolean(selectedService?.recurringPriceUsd && selectedService.priceUsd > 0);
  const teacherAllowsInPerson = selectedTeacher?.teachesInPerson !== false;
  const effectiveFormat: 'online' | 'in-person' =
    selectedService?.format === 'online' || !teacherAllowsInPerson ? 'online' : format;

  const matchingCredit = user?.prepaidCredits?.find(
    (c) => c.remainingCount > 0 && c.serviceId === selectedService?.id && c.format === effectiveFormat
  );
  const isUsingCredit = Boolean(selectedCreditId && matchingCredit && selectedCreditId === matchingCredit.id);

  const effectiveBookingType: 'a_la_carte' | 'pack_5' | 'recurring_weekly' =
    !canBeDiscounted
      ? 'a_la_carte'
      : isUsingCredit
      ? 'pack_5'
      : bookingType;

  const requiresCardVerify = !isUsingCredit && (effectiveBookingType === 'recurring_weekly' || isConsultWithCard);

  const getRateFor = (
    srv: ServiceItem | undefined,
    fmt: 'online' | 'in-person',
    discounted: boolean
  ): number => {
    if (!srv || srv.priceUsd === 0) return 0;
    if (fmt === 'in-person') {
      if (discounted) {
        return srv.inPersonRecurringPriceUsd ?? (srv.recurringPriceUsd ? srv.recurringPriceUsd + 10 : srv.priceUsd + 10);
      }
      return srv.inPersonPriceUsd ?? srv.priceUsd + 10;
    }
    return discounted ? srv.recurringPriceUsd ?? srv.priceUsd : srv.priceUsd;
  };

  const singleUnitRate = getRateFor(selectedService, effectiveFormat, false);
  const discountedUnitRate = getRateFor(selectedService, effectiveFormat, true);
  const finalUnitRate =
    effectiveBookingType === 'recurring_weekly' || effectiveBookingType === 'pack_5'
      ? discountedUnitRate
      : singleUnitRate;
  const totalPackPrice = discountedUnitRate * 5;
  const totalDueNow = isUsingCredit
    ? 0
    : requiresCardVerify
    ? 0
    : effectiveBookingType === 'pack_5'
    ? totalPackPrice
    : singleUnitRate;

  useEffect(() => {
    if (selectedService && !selectedService.teacherIds.includes(teacherId) && eligibleTeachers[0]) {
      setTeacherId(eligibleTeachers[0].id);
    }
    if (selectedService?.format === 'online') {
      setFormat('online');
    }
    if (selectedService?.priceUsd === 0) {
      setBookingType('a_la_carte');
    }
    setSelectedCreditId('');
    setExtraSlots([]);
  }, [serviceId]);

  useEffect(() => {
    if (selectedTeacher && selectedTeacher.teachesInPerson === false) {
      setFormat('online');
    }
    setExtraSlots([]);
  }, [selectedTeacher?.id, selectedTeacher?.teachesInPerson]);

  useEffect(() => {
    setSelectedCreditId('');
  }, [effectiveFormat]);

  useEffect(() => {
    if (user) {
      if (!studentName) setStudentName(user.displayName);
      if (!studentEmail) setStudentEmail(user.email || '');
      if (!studentPhone && user.phone) setStudentPhone(user.phone);
      if (!street && user.address?.street) setStreet(user.address.street);
      if (!unit && user.address?.unit) setUnit(user.address.unit);
      if (!city && user.address?.city) setCity(user.address.city);
      if (!stateCode && user.address?.state) setStateCode(user.address.state);
      if (!postalCode && user.address?.postalCode) setPostalCode(user.address.postalCode);
      if (!country && user.address?.country) setCountry(user.address.country);
    }
  }, [user]);

  useEffect(() => {
    if (!selectedTeacher || !selectedService || !selectedDate) return;
    setSlotsLoading(true);
    setSelectedTime('');
    fetch(
      `/api/availability?teacherId=${encodeURIComponent(selectedTeacher.id)}&date=${encodeURIComponent(
        selectedDate
      )}&duration=${selectedService.durationMinutes}`
    )
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        setSlots(Array.isArray(data.slots) ? data.slots : []);
      })
      .catch(() => setSlots([]))
      .finally(() => setSlotsLoading(false));
  }, [selectedTeacher?.id, selectedService?.durationMinutes, selectedDate]);

  useEffect(() => {
    if (!selectedTeacher || !selectedService || !extraPickerDate || effectiveBookingType !== 'pack_5' || isUsingCredit) return;
    setExtraPickerLoading(true);
    fetch(
      `/api/availability?teacherId=${encodeURIComponent(selectedTeacher.id)}&date=${encodeURIComponent(
        extraPickerDate
      )}&duration=${selectedService.durationMinutes}`
    )
      .then((r) => r.json())
      .then((data) => {
        setExtraPickerSlots(Array.isArray(data.slots) ? data.slots : []);
      })
      .catch(() => setExtraPickerSlots([]))
      .finally(() => setExtraPickerLoading(false));
  }, [selectedTeacher?.id, selectedService?.durationMinutes, extraPickerDate, effectiveBookingType, isUsingCredit]);

  useEffect(() => {
    if (!helcimConfigured) return;
    if (document.getElementById('helcim-checkout-script')) return;
    const script = document.createElement('script');
    script.id = 'helcim-checkout-script';
    script.src = 'https://secure.helcim.com/js/checkout.js';
    script.async = true;
    document.body.appendChild(script);
  }, [helcimConfigured]);

  const confirmBookingOnServer = async (
    checkoutToken: string,
    helcimResponse?: unknown,
    savedCardInput?: {
      brand: string;
      last4: string;
      expMonth: string;
      expYear: string;
      cardholderName: string;
    }
  ) => {
    const res = await fetch('/api/payments/helcim/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkoutToken, helcimResponse, savedCardInput }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Booking confirmation failed.');
    setConfirmedBooking(data.booking);
    setConfirmedList(Array.isArray(data.recurringBookings) ? data.recurringBookings : [data.booking]);
    setConfirmedCreditsGranted(Number(data.creditsGranted || 0));
    if (data.token && data.user && onAuthenticatedFromBooking) {
      onAuthenticatedFromBooking(data.token, data.user);
    }
    setStep(5);
    setShowAlwaysModal(true);
  };

  useEffect(() => {
    const handler = (event: Event) => {
      const customEv = event as CustomEvent;
      const detail = customEv.detail;
      if (!checkoutState.checkoutToken) return;
      if (detail?.status === 'APPROVED' || detail?.data?.status === 'APPROVED') {
        setProcessing(true);
        void confirmBookingOnServer(checkoutState.checkoutToken, detail)
          .catch((err) => setError(err instanceof Error ? err.message : 'Payment confirmation failed.'))
          .finally(() => {
            setProcessing(false);
            window.removeHelcimPayModal?.();
          });
      } else if (detail?.status === 'HIDE' || detail?.status === 'DECLINED') {
        setProcessing(false);
        setError('Helcim checkout was closed or declined. Please try again.');
      }
    };
    window.addEventListener('helcimPayResult', handler);
    return () => window.removeEventListener('helcimPayResult', handler);
  }, [checkoutState.checkoutToken]);

  const handleInlineLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInlineLoginBusy(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: inlineLoginEmail, password: inlineLoginPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sign in failed.');
      if (data.token && data.user && onAuthenticatedFromBooking) {
        onAuthenticatedFromBooking(data.token, data.user);
      }
      setStudentName(data.user.displayName || `${data.user.firstName} ${data.user.lastName || ''}`.trim());
      setStudentEmail(data.user.email || '');
      if (data.user.phone) setStudentPhone(data.user.phone);
      if (data.user.address) {
        setStreet(data.user.address.street || '');
        setUnit(data.user.address.unit || '');
        setCity(data.user.address.city || '');
        setStateCode(data.user.address.state || '');
        setPostalCode(data.user.address.postalCode || '');
        setCountry(data.user.address.country || 'United States');
      }
      setShowInlineLogin(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setInlineLoginBusy(false);
    }
  };

  const handleInitializePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if ((effectiveBookingType === 'recurring_weekly' || isConsultWithCard) && !recurringConsentAccepted) {
      setError('Please check the authorization box to save your card in Helcim and confirm the 24-hour billing policy.');
      return;
    }
    setProcessing(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const hasAddress = Boolean(street.trim() && city.trim() && stateCode.trim() && postalCode.trim());
      const res = await fetch('/api/payments/helcim/initialize', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          serviceId: selectedService.id,
          teacherId: selectedTeacher.id,
          studentName,
          studentEmail,
          studentPhone,
          password: accountPassword || undefined,
          address: hasAddress
            ? { street, unit: unit || undefined, city, state: stateCode, postalCode, country }
            : undefined,
          recurringConsentAccepted,
          format: effectiveFormat,
          date: selectedDate,
          startTime: selectedTime,
          extraSlots: effectiveBookingType === 'pack_5' && !isUsingCredit ? extraSlots : undefined,
          useCreditId: isUsingCredit ? selectedCreditId : undefined,
          notes,
          bookingType: effectiveBookingType,
          isRecurring: effectiveBookingType === 'recurring_weekly',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not start Helcim checkout.');

      if (data.mode === 'complimentary' || data.mode === 'credit_redemption') {
        await confirmBookingOnServer(data.checkoutToken);
        return;
      }

      setCardholderName(studentName);
      setCheckoutState(data);
      if (data.mode === 'helcim_live' && window.appendHelcimPayModal) {
        window.appendHelcimPayModal(data.checkoutToken);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout error.');
    } finally {
      setProcessing(false);
    }
  };

  const downloadIcsInvite = (b: BookingRecord) => {
    const stamp = `${b.date.replace(/-/g, '')}T${b.startTime.replace(':', '')}00`;
    const endStamp = `${b.date.replace(/-/g, '')}T${b.endTime.replace(':', '')}00`;
    const roomUrl = `${window.location.origin}/#studio/${b.roomId}`;
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      `UID:${b.id}@vocalmasteryvoicestudio.com`,
      `DTSTART:${stamp}`,
      `DTEND:${endStamp}`,
      `SUMMARY:${b.serviceName} with ${b.teacherName}`,
      `LOCATION:${b.format === 'in-person' ? '600 Block S. Conestoga St., Philadelphia, PA 19143' : roomUrl}`,
      `DESCRIPTION:Video Studio Link: ${roomUrl}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const blob = new Blob([ics], { type: 'text/calendar' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vocal-mastery-${b.date}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-[calc(100vh-73px)] bg-black-brick py-10 text-white">
      <div className="mx-auto max-w-[1040px] px-6">
        <button
          type="button"
          onClick={onBackHome}
          className="inline-flex items-center gap-2 text-xs font-bold text-[#D4D4D8] hover:text-white mb-6 cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Vocal Mastery Home
        </button>

        <div className="bg-[#121216] border border-white/15 overflow-hidden">
          <div className="border-b border-white/15 px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#09090B]">
            <div>
              <p className="text-xs font-bold text-[#97ECFA]">Online Studio Scheduling &amp; Helcim Checkout</p>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
                Reserve Your Voice Lesson
              </h1>
            </div>
            {step < 5 && (
              <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-[#A1A1AA]">
                <span className={step >= 1 ? 'text-[#97ECFA] font-bold' : ''}>01. Service</span>
                <span>/</span>
                <span className={step >= 2 ? 'text-[#97ECFA] font-bold' : ''}>02. Faculty</span>
                <span>/</span>
                <span className={step >= 3 ? 'text-[#97ECFA] font-bold' : ''}>03. Time</span>
                <span>/</span>
                <span className={step >= 4 ? 'text-[#97ECFA] font-bold' : ''}>04. Helcim</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12">
            <div className="lg:col-span-8 p-6 sm:p-8">
              {step === 1 && (
                <div>
                  <h2 className="font-display text-2xl font-extrabold text-white mb-4">
                    1. Choose Your Session Length
                  </h2>
                  <div className="divide-y divide-white/12 border-y border-white/12 mb-6">
                    {serviceList.map((srv) => {
                      const active = srv.id === serviceId;
                      const singleShown = getRateFor(srv, effectiveFormat, false);
                      const discShown = getRateFor(srv, effectiveFormat, true);
                      return (
                        <button
                          key={srv.id}
                          type="button"
                          onClick={() => setServiceId(srv.id)}
                          className={`w-full text-left py-4 px-4 flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                            active ? 'bg-[#97ECFA]/15 border border-[#97ECFA]' : 'hover:bg-white/5'
                          }`}
                        >
                          <div>
                            <p className="font-bold text-sm text-white">{srv.name}</p>
                            <p className="text-xs text-[#A1A1AA] mt-0.5">
                              {srv.durationMinutes} min ·{' '}
                              {srv.id === 'consult-15'
                                ? 'Online with Founder Alize · Card on File Mandatory'
                                : srv.format === 'both'
                                ? 'In-Person (Alize) or Online Studio (Alize & Alan)'
                                : 'Online Studio'}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            {srv.priceUsd === 0 ? (
                              <p className="font-mono text-base font-bold text-white tabular-nums">Free</p>
                            ) : (
                              <>
                                <p className="font-mono text-sm font-bold text-white tabular-nums">
                                  ${srv.priceUsd} Online{srv.inPersonPriceUsd ? ` / $${srv.inPersonPriceUsd} In-Person` : ''}
                                </p>
                                {srv.recurringPriceUsd && (
                                  <p className="text-[11px] text-[#97ECFA] font-mono tabular-nums">
                                    ${discShown}/lesson weekly or 5-pack ({effectiveFormat === 'in-person' ? 'In-Person' : 'Online'} · ${singleShown} single)
                                  </p>
                                )}
                              </>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {isConsultWithCard && (
                    <div className="mb-6 border border-[#97ECFA]/40 bg-[#09090B] p-4 text-xs text-[#DED3BE] leading-relaxed">
                      <strong className="text-[#97ECFA]">New-Student 15-Minute Consultation:</strong> Always held online
                      with Founder Alize Francheska Rozsnyai, who assesses your goals and helps pair you with the
                      best-fit teacher. A card on file is mandatory ($0.00 to attend; $5.00 fee for no-shows or
                      cancellations with less than 24 hours&rsquo; notice).
                    </div>
                  )}

                  {selectedService?.format === 'both' && teacherAllowsInPerson && (
                    <div className="mb-6">
                      <p className="text-xs font-bold text-[#D4D4D8] mb-2">Lesson Format &amp; Rate Tier</p>
                      <div className="grid grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() => setFormat('online')}
                          className={`border px-4 py-3 text-left text-sm cursor-pointer ${
                            effectiveFormat === 'online'
                              ? 'border-[#97ECFA] bg-[#97ECFA]/15 text-white'
                              : 'border-white/15 text-[#A1A1AA]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-bold">Online Musician Studio</p>
                            <span className="font-mono text-xs text-[#97ECFA] font-bold">
                              ${getRateFor(selectedService, 'online', false)}
                            </span>
                          </div>
                          <p className="text-xs text-[#A1A1AA]">
                            ${getRateFor(selectedService, 'online', true)}/lesson weekly or 5-pack
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => setFormat('in-person')}
                          className={`border px-4 py-3 text-left text-sm cursor-pointer ${
                            effectiveFormat === 'in-person'
                              ? 'border-[#97ECFA] bg-[#97ECFA]/15 text-white'
                              : 'border-white/15 text-[#A1A1AA]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-bold">In-Person West Philly</p>
                            <span className="font-mono text-xs text-[#97ECFA] font-bold">
                              ${getRateFor(selectedService, 'in-person', false)}
                            </span>
                          </div>
                          <p className="text-xs text-[#A1A1AA]">
                            ${getRateFor(selectedService, 'in-person', true)}/lesson weekly or 5-pack (Alize)
                          </p>
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedService?.format === 'both' && !teacherAllowsInPerson && (
                    <div className="mb-6 border border-white/15 bg-[#09090B] px-4 py-3 text-xs text-[#DED3BE]">
                      <strong className="text-[#97ECFA]">Online Musician Video Studio:</strong> {selectedTeacher?.name}{' '}
                      teaches online sessions exclusively.
                    </div>
                  )}

                  {matchingCredit && (
                    <div className="mb-6 border border-[#97ECFA] bg-[#97ECFA]/12 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs">
                        <p className="font-bold text-[#97ECFA]">
                          You have {matchingCredit.remainingCount} Prepaid 5-Pack Credit(s) ({matchingCredit.format})
                        </p>
                        <p className="text-[#D4D4D8] mt-0.5">
                          Schedule this {selectedService?.name} right now for $0.00 using one of your upfront pack
                          credits.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedCreditId(isUsingCredit ? '' : matchingCredit.id)}
                        className={`px-4 py-2 text-xs font-extrabold cursor-pointer shrink-0 ${
                          isUsingCredit
                            ? 'bg-white text-[#09090B]'
                            : 'bg-[#97ECFA] text-[#09090B] hover:bg-[#7DE2F4]'
                        }`}
                      >
                        {isUsingCredit ? 'Using Credit ($0 Due) ✓' : 'Redeem 1 Pack Credit ($0 Due)'}
                      </button>
                    </div>
                  )}

                  {canBeDiscounted && selectedService && !isUsingCredit && (
                    <div className="mb-6">
                      <p className="text-xs font-bold text-[#DED3BE] uppercase tracking-wider mb-2">
                        2. Choose How You Would Like to Book ({effectiveFormat === 'in-person' ? 'In-Person Rate' : 'Online Rate'})
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <button
                          type="button"
                          onClick={() => setBookingType('a_la_carte')}
                          className={`border p-4 text-left transition-colors cursor-pointer ${
                            effectiveBookingType === 'a_la_carte'
                              ? 'border-[#97ECFA] bg-[#97ECFA]/12'
                              : 'border-white/15 bg-[#09090B] hover:border-white/35'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-bold text-sm text-white">Single À La Carte</span>
                            <span className="font-mono text-sm font-extrabold text-white">
                              ${singleUnitRate}
                            </span>
                          </div>
                          <p className="text-xs text-[#A1A1AA] leading-relaxed">
                            1 flexible lesson at full {effectiveFormat} rate, pre-paid via Helcim.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setBookingType('pack_5')}
                          className={`border p-4 text-left transition-colors cursor-pointer ${
                            effectiveBookingType === 'pack_5'
                              ? 'border-[#97ECFA] bg-[#97ECFA]/15'
                              : 'border-white/15 bg-[#09090B] hover:border-white/35'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-bold text-sm text-[#DED3BE]">5-Lesson Flexible Pack</span>
                            <span className="font-mono text-sm font-extrabold text-[#97ECFA]">
                              ${totalPackPrice}
                            </span>
                          </div>
                          <p className="text-xs text-[#D4D4D8] leading-relaxed">
                            <strong className="text-[#97ECFA]">${discountedUnitRate}/lesson</strong> (recurring discount
                            with no weekly schedule required) paid upfront for 5 lessons via Helcim.
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setBookingType('recurring_weekly')}
                          className={`border p-4 text-left transition-colors cursor-pointer ${
                            effectiveBookingType === 'recurring_weekly'
                              ? 'border-[#97ECFA] bg-[#97ECFA]/15'
                              : 'border-white/15 bg-[#09090B] hover:border-white/35'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="font-bold text-sm text-[#97ECFA] inline-flex items-center gap-1.5">
                              <Repeat className="w-3.5 h-3.5" />
                              Weekly Recurring
                            </span>
                            <span className="font-mono text-sm font-extrabold text-[#97ECFA]">
                              ${discountedUnitRate}/wk
                            </span>
                          </div>
                          <p className="text-xs text-[#D4D4D8] leading-relaxed">
                            Locks your weekly slot with a saved Helcim card ($0 due now). Includes Student Portal
                            access.
                          </p>
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="bg-[#97ECFA] px-6 py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] cursor-pointer"
                  >
                    Continue to Teacher Selection
                  </button>
                </div>
              )}

              {step === 2 && (
                <div>
                  <h2 className="font-display text-2xl font-extrabold text-white mb-2">
                    Select Your Voice Teacher
                  </h2>
                  {isConsult && (
                    <p className="text-xs text-[#97ECFA] mb-4">
                      All 15-minute new-student consultations take place online with Founder Alize Francheska
                      Rozsnyai, who assigns the best teacher fit for your goals.
                    </p>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6">
                    {eligibleTeachers.map((t) => {
                      const active = t.id === selectedTeacher?.id;
                      const isOnlineOnly = t.teachesInPerson === false;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => {
                            setTeacherId(t.id);
                            if (isOnlineOnly) setFormat('online');
                          }}
                          className={`border p-4 text-left transition-colors cursor-pointer ${
                            active ? 'border-[#97ECFA] bg-[#97ECFA]/15' : 'border-white/15 hover:border-white/40'
                          }`}
                        >
                          <div className="flex items-center gap-3 mb-3">
                            <img
                              src={t.imageUrl}
                              alt={t.name}
                              referrerPolicy="no-referrer"
                              className="w-12 h-12 object-cover object-top border border-white/15"
                            />
                            <div>
                              <p className="font-bold text-sm text-white">{t.name}</p>
                              <p className="text-xs text-[#97ECFA]">{t.title}</p>
                            </div>
                          </div>
                          <p className="text-xs text-[#A1A1AA]">{t.specialties.slice(0, 3).join(' · ')}</p>
                          <p className="text-[11px] font-bold text-[#DED3BE] mt-2">
                            {t.id === 'alize'
                              ? 'In-Person West Philly & Online · Ages 15+ (By Audition Only)'
                              : t.id === 'alan'
                              ? 'Online Studio Only · All Ages & All Levels Welcome'
                              : isOnlineOnly
                              ? 'Online Studio Only'
                              : 'In-Person West Philly & Online'}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  {selectedService?.format === 'both' && (
                    <div className="mb-6">
                      <p className="text-xs font-bold text-[#D4D4D8] mb-2">Lesson Format</p>
                      {teacherAllowsInPerson ? (
                        <div className="grid grid-cols-2 gap-3">
                          <button
                            type="button"
                            onClick={() => setFormat('online')}
                            className={`border px-4 py-3 text-left text-sm cursor-pointer ${
                              effectiveFormat === 'online'
                                ? 'border-[#97ECFA] bg-[#97ECFA]/15 text-white'
                                : 'border-white/15 text-[#A1A1AA]'
                            }`}
                          >
                            <p className="font-bold">Online Musician Studio</p>
                            <p className="text-xs text-[#A1A1AA]">Built-in 48kHz video + piano</p>
                          </button>
                          <button
                            type="button"
                            onClick={() => setFormat('in-person')}
                            className={`border px-4 py-3 text-left text-sm cursor-pointer ${
                              effectiveFormat === 'in-person'
                                ? 'border-[#97ECFA] bg-[#97ECFA]/15 text-white'
                                : 'border-white/15 text-[#A1A1AA]'
                            }`}
                          >
                            <p className="font-bold">In-Person West Philly</p>
                            <p className="text-xs text-[#A1A1AA]">600 Block S. Conestoga St.</p>
                          </button>
                        </div>
                      ) : (
                        <div className="border border-[#97ECFA]/40 bg-[#09090B] px-4 py-3 text-xs text-[#DED3BE]">
                          <strong className="text-[#97ECFA]">Online Musician Video Studio:</strong>{' '}
                          {selectedTeacher?.name} teaches online sessions exclusively (in-person lessons are not
                          offered with Alan).
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setStep(1)}
                      className="border border-white/20 px-4 py-2.5 text-sm text-[#D4D4D8] cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={() => setStep(3)}
                      className="bg-[#97ECFA] px-6 py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] cursor-pointer"
                    >
                      Check Calendar Availability
                    </button>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div>
                  <div className="flex items-center justify-between gap-4 mb-4">
                    <h2 className="font-display text-2xl font-extrabold text-white">
                      Pick a Date &amp; Time
                    </h2>
                    <span className="text-xs text-[#A1A1AA] flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[#97ECFA]" />
                      2-way synced with faculty schedule
                    </span>
                  </div>

                  {effectiveBookingType === 'recurring_weekly' && (
                    <div className="mb-4 border border-[#97ECFA]/35 bg-[#09090B] px-4 py-3 text-xs text-[#DED3BE]">
                      Your selected weekday &amp; time automatically reserves the next{' '}
                      <strong className="text-white">4 consecutive weekly sessions</strong> on {selectedTeacher?.name}
                      &rsquo;s calendar.
                    </div>
                  )}

                      <div className="grid grid-cols-4 sm:grid-cols-7 gap-2 mb-6">
                    {upcomingDates.slice(0, 14).map((d) => (
                      <button
                        key={d.iso}
                        type="button"
                        onClick={() => setSelectedDate(d.iso)}
                        className={`border py-2.5 px-2 text-center transition-colors cursor-pointer ${
                          selectedDate === d.iso
                            ? 'border-[#97ECFA] bg-[#97ECFA] text-[#09090B] font-extrabold'
                            : 'border-white/15 hover:border-white/40 text-white'
                        }`}
                      >
                        <p className="text-[11px] opacity-80">{d.weekday}</p>
                        <p className="text-xs font-mono font-bold mt-0.5">{d.label}</p>
                      </button>
                    ))}
                  </div>

                  <div className="mb-6">
                    <p className="text-xs font-bold text-[#D4D4D8] mb-2">
                      {effectiveBookingType === 'pack_5' && !isUsingCredit
                        ? `Lesson #1 of 5 — Available Times for ${selectedTeacher?.name} (${selectedDate})`
                        : `Available Times for ${selectedTeacher?.name} (${selectedDate})`}
                    </p>
                    {slotsLoading ? (
                      <p className="text-sm text-[#A1A1AA] py-6">Checking live teacher availability...</p>
                    ) : slots.length === 0 ? (
                      <p className="text-sm text-[#A1A1AA] py-6 border border-dashed border-white/20 px-4">
                        No open slots on this date. Please select another day.
                      </p>
                    ) : (
                      <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                        {slots.map((time) => (
                          <button
                            key={time}
                            type="button"
                            onClick={() => setSelectedTime(time)}
                            className={`border py-2 text-xs font-mono tabular-nums cursor-pointer transition-colors ${
                              selectedTime === time
                                ? 'border-[#97ECFA] bg-[#97ECFA]/15 text-[#97ECFA] font-bold'
                                : 'border-white/15 hover:border-white/40 text-white'
                            }`}
                          >
                            {time}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {effectiveBookingType === 'pack_5' && !isUsingCredit && selectedTime && (
                    <div className="mb-6 border border-[#DED3BE]/35 bg-[#09090B] p-4 space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="font-bold text-[#97ECFA]">
                            Optional: Schedule Remaining Lessons 2–5 Now ({extraSlots.length}/4 added)
                          </p>
                          <p className="text-[#A1A1AA] mt-0.5">
                            Pick flexible dates/times now, or leave any unscheduled—they save automatically as Prepaid
                            Credits in your Student Portal!
                          </p>
                        </div>
                        <span className="font-mono text-[#DED3BE]">
                          {5 - 1 - extraSlots.length} saved as Portal Credit(s)
                        </span>
                      </div>

                      {extraSlots.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {extraSlots.map((ex, idx) => (
                            <span
                              key={`${ex.date}-${ex.startTime}`}
                              className="border border-[#97ECFA]/50 bg-[#97ECFA]/15 px-2.5 py-1 font-mono text-white inline-flex items-center gap-2"
                            >
                              #{idx + 2}: {ex.date} @ {ex.startTime}
                              <button
                                type="button"
                                onClick={() =>
                                  setExtraSlots((prev) =>
                                    prev.filter((item) => !(item.date === ex.date && item.startTime === ex.startTime))
                                  )
                                }
                                className="text-[#FCA5A5] font-bold cursor-pointer"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      {extraSlots.length < 4 && (
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
                          <div className="sm:col-span-5">
                            <label className="block text-[#D4D4D8] mb-1">Add Flexible Date</label>
                            <select
                              value={extraPickerDate}
                              onChange={(e) => setExtraPickerDate(e.target.value)}
                              className="w-full border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                            >
                              {upcomingDates.map((d) => (
                                <option key={d.iso} value={d.iso}>
                                  {d.weekday} {d.label} ({d.iso})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-7">
                            <label className="block text-[#D4D4D8] mb-1">Tap Open Time to Add</label>
                            {extraPickerLoading ? (
                              <p className="text-[#A1A1AA] py-1.5">Loading slots...</p>
                            ) : (
                              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                                {extraPickerSlots
                                  .filter(
                                    (t) =>
                                      !(extraPickerDate === selectedDate && t === selectedTime) &&
                                      !extraSlots.some((x) => x.date === extraPickerDate && x.startTime === t)
                                  )
                                  .map((t) => (
                                    <button
                                      key={t}
                                      type="button"
                                      onClick={() =>
                                        setExtraSlots((prev) =>
                                          prev.length >= 4 ? prev : [...prev, { date: extraPickerDate, startTime: t }]
                                        )
                                      }
                                      className="border border-white/20 hover:border-[#97ECFA] px-2 py-1 font-mono text-white cursor-pointer"
                                    >
                                      + {t}
                                    </button>
                                  ))}
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setStep(2)}
                      className="border border-white/20 px-4 py-2.5 text-sm text-[#D4D4D8] cursor-pointer"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      disabled={!selectedTime}
                      onClick={() => setStep(4)}
                      className="bg-[#97ECFA] px-6 py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] disabled:opacity-40 cursor-pointer"
                    >
                      {isUsingCredit
                        ? 'Review & Confirm Credit Lesson ($0.00)'
                        : isConsultWithCard
                        ? 'Continue to Card Verification'
                        : effectiveBookingType === 'recurring_weekly'
                        ? 'Continue to Registration & Saved Card'
                        : effectiveBookingType === 'pack_5'
                        ? `Continue to Helcim 5-Pack Checkout ($${totalPackPrice})`
                        : 'Continue to Helcim Payment'}
                    </button>
                  </div>
                </div>
              )}

              {step === 4 && (
                <div>
                  <h2 className="font-display text-2xl font-extrabold text-white mb-2">
                    {isUsingCredit
                      ? 'Confirm Booking Using Prepaid 5-Pack Credit'
                      : isConsultWithCard
                      ? 'New-Student Consultation & Mandatory Card on File'
                      : effectiveBookingType === 'recurring_weekly'
                      ? 'Weekly Student Registration & Helcim Card Setup'
                      : effectiveBookingType === 'pack_5'
                      ? '5-Lesson Flexible Pack Checkout (Pay Upfront)'
                      : 'Student Information & Helcim Pre-Payment'}
                  </h2>

                  {isConsultWithCard && (
                    <p className="text-xs text-[#DED3BE] mb-5">
                      Your 15-minute consultation with Founder Alize is complimentary ($0.00 to attend). A valid card
                      on file in Helcim is mandatory; a $5.00 cancellation fee is charged only for no-shows or
                      cancellations with less than 24 hours&rsquo; notice.
                    </p>
                  )}

                  {effectiveBookingType === 'pack_5' && !isUsingCredit && (
                    <p className="text-xs text-[#DED3BE] mb-5">
                      Pay upfront for all 5 flexible {effectiveFormat} lessons at your recurring discounted rate ($
                      {discountedUnitRate}/lesson = ${totalPackPrice} total). Booked slots appear immediately on your
                      calendar and any remaining unscheduled lessons are saved as Portal Credits.
                    </p>
                  )}

                  {effectiveBookingType === 'recurring_weekly' && (
                    <p className="text-xs text-[#DED3BE] mb-5">
                      Register your student profile with your name, address, phone, and email, then verify your card
                      in Helcim. You can log in to cancel or reschedule free more than 24 hours before class.
                    </p>
                  )}

                  {checkoutState.mode === 'helcim_preview' && checkoutState.checkoutToken ? (
                    <div className="border border-white/15 bg-[#09090B] p-6 space-y-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 text-sm font-bold text-white">
                          <CreditCard className="w-4 h-4 text-[#97ECFA]" />
                          {checkoutState.requiresCardOnFile
                            ? 'Helcim Card Vault Verification (Preview Sandbox)'
                            : 'Helcim Payment Checkout (Preview Sandbox)'}
                        </div>
                        <span className="font-mono text-base font-bold text-[#97ECFA] tabular-nums">
                          {isConsultWithCard
                            ? '$0.00 today · $5.00 no-show fee'
                            : checkoutState.bookingType === 'recurring_weekly'
                            ? `$0.00 today · $${checkoutState.amountUsd}/wk at 24h`
                            : `$${checkoutState.amountUsd}.00 USD`}
                        </span>
                      </div>

                      <p className="text-xs text-[#A1A1AA] leading-relaxed">
                        {isConsultWithCard
                          ? 'In live mode (HELCIM_API_TOKEN set), HelcimPay.js tokenizes your card via paymentType "verify" with $0 immediate charge. Only no-shows or cancellations with less than 24 hours’ notice incur the $5.00 fee.'
                          : checkoutState.bookingType === 'recurring_weekly'
                          ? 'In live mode (HELCIM_API_TOKEN set), HelcimPay.js tokenizes your card via paymentType "verify" with $0 immediate charge so your weekly lessons process automatically at the 24-hour mark.'
                          : 'Helcim API v2 checkout is ready. Complete the sandbox pre-payment below to confirm your booking, sync calendars, and generate your Musician Video Studio link.'}
                      </p>

                      {checkoutState.requiresCardOnFile && (
                        <div className="border border-white/15 bg-[#121216] p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                          <div className="sm:col-span-2">
                            <label className="block text-[#D4D4D8] mb-1">Name on Card</label>
                            <input
                              value={cardholderName}
                              onChange={(e) => setCardholderName(e.target.value)}
                              className="w-full border border-white/20 bg-[#09090B] px-2.5 py-1.5 text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[#D4D4D8] mb-1">Card Brand</label>
                            <select
                              value={cardBrand}
                              onChange={(e) =>
                                setCardBrand(e.target.value as 'Visa' | 'Mastercard' | 'Amex' | 'Discover')
                              }
                              className="w-full border border-white/20 bg-[#09090B] px-2.5 py-1.5 text-white"
                            >
                              <option value="Visa">Visa</option>
                              <option value="Mastercard">Mastercard</option>
                              <option value="Amex">Amex</option>
                              <option value="Discover">Discover</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[#D4D4D8] mb-1">Last 4 Digits</label>
                            <input
                              maxLength={4}
                              value={cardLast4}
                              onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                              className="w-full border border-white/20 bg-[#09090B] px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[#D4D4D8] mb-1">Exp Month</label>
                            <input
                              maxLength={2}
                              value={cardExpMonth}
                              onChange={(e) => setCardExpMonth(e.target.value.replace(/\D/g, '').slice(0, 2))}
                              className="w-full border border-white/20 bg-[#09090B] px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[#D4D4D8] mb-1">Exp Year</label>
                            <input
                              maxLength={4}
                              value={cardExpYear}
                              onChange={(e) => setCardExpYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
                              className="w-full border border-white/20 bg-[#09090B] px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                          {street && (
                            <div className="sm:col-span-2 flex items-end text-[11px] text-[#A1A1AA]">
                              Billing Address verified: {street}, {city}, {stateCode} {postalCode}
                            </div>
                          )}
                        </div>
                      )}

                      {error && (
                        <p className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#DC2626]/40 p-2.5">
                          {error}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-3 pt-2">
                        <button
                          type="button"
                          disabled={processing}
                          onClick={() => {
                            setProcessing(true);
                            void confirmBookingOnServer(
                              checkoutState.checkoutToken!,
                              undefined,
                              checkoutState.requiresCardOnFile
                                ? {
                                    brand: cardBrand,
                                    last4: cardLast4 || '4242',
                                    expMonth: cardExpMonth || '09',
                                    expYear: cardExpYear || '2029',
                                    cardholderName: cardholderName || studentName,
                                  }
                                : undefined
                            )
                              .catch((err) => setError(err instanceof Error ? err.message : 'Confirmation failed.'))
                              .finally(() => setProcessing(false));
                          }}
                          className="bg-[#97ECFA] px-5 py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] cursor-pointer"
                        >
                          {processing
                            ? 'Processing...'
                            : isConsultWithCard
                            ? 'Verify Card on File & Book Free Consult ($0.00)'
                            : checkoutState.bookingType === 'recurring_weekly'
                            ? 'Save Card to Helcim & Confirm Weekly Slot'
                            : `Complete Preview Payment ($${checkoutState.amountUsd}.00)`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCheckoutState({})}
                          className="border border-white/20 px-4 py-2.5 text-sm text-[#D4D4D8] cursor-pointer"
                        >
                          Edit Details
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {!user && (
                        <div className="border border-white/15 bg-[#09090B] p-4 space-y-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[#D4D4D8]">
                              Already have a Vocal Mastery client account? Sign in right here without losing your slot.
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowInlineLogin((v) => !v)}
                              className="border border-[#97ECFA] px-3 py-1 font-bold text-[#97ECFA] hover:bg-[#97ECFA]/15 cursor-pointer"
                            >
                              {showInlineLogin ? 'Register New Account Instead' : 'Sign In Existing Client'}
                            </button>
                          </div>
                          {showInlineLogin && (
                            <form onSubmit={handleInlineLogin} className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-white/10">
                              <input
                                required
                                type="email"
                                value={inlineLoginEmail}
                                onChange={(e) => setInlineLoginEmail(e.target.value)}
                                placeholder="Account Email"
                                className="border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                              />
                              <input
                                required
                                type="password"
                                value={inlineLoginPassword}
                                onChange={(e) => setInlineLoginPassword(e.target.value)}
                                placeholder="Password"
                                className="border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                              />
                              <button
                                type="submit"
                                disabled={inlineLoginBusy}
                                className="bg-[#97ECFA] text-[#09090B] font-extrabold py-1.5 cursor-pointer"
                              >
                                {inlineLoginBusy ? 'Signing In...' : 'Sign In & Prefill'}
                              </button>
                            </form>
                          )}
                        </div>
                      )}

                      <form onSubmit={handleInitializePayment} className="space-y-4 text-sm">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                              Student Full Name *
                            </label>
                            <input
                              required
                              value={studentName}
                              onChange={(e) => setStudentName(e.target.value)}
                              className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                              placeholder="Maya Reynolds"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                              Student Email *
                            </label>
                            <input
                              required
                              type="email"
                              value={studentEmail}
                              onChange={(e) => setStudentEmail(e.target.value)}
                              className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                              placeholder="maya@example.com"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                              Cell Phone * (for 1h SMS reminders)
                            </label>
                            <input
                              required
                              value={studentPhone}
                              onChange={(e) => setStudentPhone(e.target.value)}
                              className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                              placeholder="(215) 555-0144"
                            />
                          </div>

                          {!user && (
                            <div>
                              <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                                Create Client Portal Password {(effectiveBookingType === 'recurring_weekly' || (effectiveBookingType === 'pack_5' && !isUsingCredit)) ? '*' : '(Recommended)'}
                              </label>
                              <input
                                required={effectiveBookingType === 'recurring_weekly' || (effectiveBookingType === 'pack_5' && !isUsingCredit)}
                                type="password"
                                minLength={6}
                                value={accountPassword}
                                onChange={(e) => setAccountPassword(e.target.value)}
                                className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                                placeholder="Min 6 chars (reschedules, notes & portal)"
                              />
                            </div>
                          )}
                        </div>

                        <div className="border border-white/15 bg-[#09090B] p-4 space-y-3">
                          <p className="text-xs font-bold text-[#97ECFA] flex items-center gap-1.5">
                            <UserCheck className="w-3.5 h-3.5" />
                            Billing &amp; Registration Street Address *
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-2">
                              <label className="block text-xs text-[#D4D4D8] mb-1">Street Address *</label>
                              <input
                                required
                                value={street}
                                onChange={(e) => setStreet(e.target.value)}
                                className="w-full border border-white/20 bg-[#121216] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                                placeholder="612 S. Conestoga St."
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#D4D4D8] mb-1">Apt / Unit</label>
                              <input
                                value={unit}
                                onChange={(e) => setUnit(e.target.value)}
                                className="w-full border border-white/20 bg-[#121216] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                                placeholder="Apt 2B"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <div>
                              <label className="block text-xs text-[#D4D4D8] mb-1">City *</label>
                              <input
                                required
                                value={city}
                                onChange={(e) => setCity(e.target.value)}
                                className="w-full border border-white/20 bg-[#121216] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                                placeholder="Philadelphia"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#D4D4D8] mb-1">State *</label>
                              <input
                                required
                                value={stateCode}
                                onChange={(e) => setStateCode(e.target.value)}
                                className="w-full border border-white/20 bg-[#121216] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                                placeholder="PA"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#D4D4D8] mb-1">Postal Code *</label>
                              <input
                                required
                                value={postalCode}
                                onChange={(e) => setPostalCode(e.target.value)}
                                className="w-full border border-white/20 bg-[#121216] px-3 py-2 font-mono text-white focus:border-[#97ECFA] focus:outline-none"
                                placeholder="19143"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#D4D4D8] mb-1">Country *</label>
                              <input
                                required
                                value={country}
                                onChange={(e) => setCountry(e.target.value)}
                                className="w-full border border-white/20 bg-[#121216] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                                placeholder="United States"
                              />
                            </div>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                            Vocal Goals / Repertoire Notes
                          </label>
                          <textarea
                            rows={2}
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                            placeholder="Tell your teacher what genres (classical, opera, pop, rock, musical theatre) or goals you are working on..."
                          />
                        </div>

                        <div className="border border-white/15 bg-[#09090B] p-4 flex items-start gap-3 text-xs text-[#D4D4D8]">
                          <ShieldCheck className="w-4 h-4 text-[#97ECFA] shrink-0 mt-0.5" />
                          <div className="space-y-2">
                            <p className="font-bold text-white">
                              {isUsingCredit
                                ? 'Redeeming 1 Prepaid 5-Lesson Pack Credit ($0.00 Due)'
                                : isConsultWithCard
                                ? 'Mandatory Card on File · $0.00 Consultation ($5.00 No-Show / <24h Fee)'
                                : effectiveBookingType === 'recurring_weekly'
                                ? 'Helcim Card Verification · Exact 24-Hour Per-Appointment Billing'
                                : effectiveBookingType === 'pack_5'
                                ? `5-Lesson Upfront Helcim Pre-Payment ($${discountedUnitRate}/lesson × 5 = $${totalPackPrice})`
                                : 'Secured by Helcim Credit Card Pre-Payment'}
                            </p>
                            <p className="text-[#A1A1AA] leading-relaxed">
                              {isUsingCredit
                                ? 'This session deducts 1 credit from your existing 5-lesson pack balance with zero charge.'
                                : isConsultWithCard
                                ? 'Your card is verified in Helcim with $0.00 charged today. A $5.00 cancellation fee applies only for a no-show or cancellation with less than 24 hours’ notice.'
                                : effectiveBookingType === 'recurring_weekly'
                                ? `Nothing is charged today. Each weekly lesson bills automatically to your saved Helcim card exactly 24 hours before that appointment starts. Cancel or reschedule free more than 24 hours ahead.`
                                : effectiveBookingType === 'pack_5'
                                ? `Paying upfront unlocks the recurring discount ($${discountedUnitRate}/lesson ${effectiveFormat}) with zero weekly lock-in.`
                                : `Full ${effectiveFormat} single-lesson rate ($${singleUnitRate}) pre-payment via Helcim reserves your teacher’s calendar slot immediately.`}
                            </p>
                            {(effectiveBookingType === 'recurring_weekly' || isConsultWithCard) && (
                              <label className="flex items-start gap-2.5 text-white font-medium cursor-pointer pt-1">
                                <input
                                  type="checkbox"
                                  required
                                  checked={recurringConsentAccepted}
                                  onChange={(e) => setRecurringConsentAccepted(e.target.checked)}
                                  className="mt-0.5"
                                />
                                <span>
                                  {isConsultWithCard
                                    ? 'I authorize Vocal Mastery Voice Studio to keep this card on file in Helcim and charge a $5.00 fee only if I miss or cancel with less than 24 hours’ notice.'
                                    : `I authorize Vocal Mastery Voice Studio to save this card in Helcim and charge $${discountedUnitRate}.00 automatically exactly 24 hours prior to each scheduled weekly lesson unless cancelled or rescheduled >24 hours ahead.`}
                                </span>
                              </label>
                            )}
                          </div>
                        </div>

                        {error && (
                          <p className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#DC2626]/40 p-2.5">
                            {error}
                          </p>
                        )}

                        <div className="flex items-center gap-3 pt-2">
                          <button
                            type="button"
                            onClick={() => setStep(3)}
                            className="border border-white/20 px-4 py-2.5 text-sm text-[#D4D4D8] cursor-pointer"
                          >
                            Back
                          </button>
                          <button
                            type="submit"
                            disabled={processing}
                            className="bg-[#97ECFA] px-6 py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] disabled:opacity-50 cursor-pointer"
                          >
                            {processing
                              ? 'Connecting to Helcim...'
                              : isUsingCredit
                              ? 'Confirm Booking Using 1 Credit ($0.00)'
                              : isConsultWithCard
                              ? 'Continue to Helcim Card Verification ($0.00)'
                              : effectiveBookingType === 'recurring_weekly'
                              ? `Register & Save Card with Helcim ($${discountedUnitRate}.00/wk)`
                              : effectiveBookingType === 'pack_5'
                              ? `Pre-Pay 5-Lesson Pack ($${totalPackPrice}.00) with Helcim`
                              : `Pre-Pay $${singleUnitRate}.00 with Helcim`}
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </div>
              )}

              {step === 5 && confirmedBooking && (
                <div className="py-4 space-y-5">
                  <div className="flex items-center gap-3 text-[#4ADE80]">
                    <CheckCircle2 className="w-6 h-6" />
                    <h2 className="font-display text-3xl font-extrabold text-white">
                      {confirmedBooking.bookingType === 'pack_5' && !isUsingCredit
                        ? `5-Lesson Pack Purchased (${confirmedList.length} Booked + ${confirmedCreditsGranted} Credits Saved)`
                        : confirmedList.length > 1
                        ? `Weekly Recurring Series Confirmed (${confirmedList.length} Weeks)`
                        : 'Session Confirmed'}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border border-white/15 bg-[#09090B] px-4 py-3 text-xs font-mono">
                    <span className="text-[#97ECFA] font-bold">
                      Confirmation #: {confirmedBooking.confirmationNumber || confirmedBooking.id}
                    </span>
                    <span className="text-[#DED3BE]">
                      Timezone: {confirmedBooking.timeZone || 'America/New_York'}
                    </span>
                  </div>

                  <p className="text-sm text-[#D4D4D8]">
                    Your <strong>{confirmedBooking.serviceName}</strong> with{' '}
                    <strong>{confirmedBooking.teacherName}</strong> ({confirmedBooking.format}) is confirmed for{' '}
                    <span className="font-mono text-[#97ECFA]">{confirmedBooking.date}</span> at{' '}
                    <span className="font-mono text-[#97ECFA]">{confirmedBooking.startTime}</span>. You&rsquo;ll receive an
                    email reminder 48 hours prior and a cell phone text reminder 1 hour prior (and your teacher receives
                    your logged practice report 12 hours before class).
                  </p>

                  {isConsultWithCard && (
                    <div className="border border-[#97ECFA]/35 bg-[#09090B] p-4 text-xs text-[#DED3BE]">
                      <strong className="text-[#97ECFA]">Card Verified on File ($0.00 Charged):</strong> There is no
                      charge to attend your consultation with Alize. A $5.00 fee applies only for a no-show or
                      cancellation with less than 24 hours&rsquo; notice.
                    </div>
                  )}

                  {confirmedCreditsGranted > 0 && (
                    <div className="border border-[#97ECFA]/45 bg-[#09090B] p-4 text-xs text-[#DED3BE]">
                      <strong className="text-[#97ECFA]">
                        {confirmedCreditsGranted} Flexible Pack Credit(s) Saved:
                      </strong>{' '}
                      Log into your Student Portal anytime to schedule your remaining pre-paid lessons at $0.00.
                    </div>
                  )}

                  {confirmedList.length > 1 && (
                    <div className="border border-white/15 bg-[#09090B] p-4 space-y-2 text-xs">
                      <p className="font-bold text-[#97ECFA] uppercase tracking-wider">
                        {confirmedBooking.bookingType === 'pack_5'
                          ? 'Booked 5-Pack Lesson Dates (Paid Upfront)'
                          : 'Reserved Weekly Dates & Exact 24h Card Billing'}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {confirmedList.map((bk) => (
                          <div key={bk.id} className="border border-white/10 px-3 py-2 flex items-center justify-between">
                            <span className="font-mono text-white">
                              {bk.date} · {bk.startTime}
                            </span>
                            <span className="text-[#DED3BE]">
                              {bk.paymentStatus === 'paid'
                                ? `$${bk.amountUsd} Paid Upfront`
                                : bk.paymentStatus === 'charged_24h'
                                ? 'Charged (within 24h)'
                                : 'Billed 24h before start'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {confirmedBooking.helcimTransactionId && (
                    <p className="text-xs font-mono text-[#A1A1AA]">
                      Helcim Receipt Reference: {confirmedBooking.helcimTransactionId}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => onEnterStudioRoom(confirmedBooking.roomId)}
                      className="bg-[#97ECFA] px-5 py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Video className="w-4 h-4" />
                      Open Musician Video Room
                    </button>
                    {onOpenStudentPortal && (
                      <button
                        type="button"
                        onClick={onOpenStudentPortal}
                        className="border border-[#97ECFA] px-5 py-2.5 text-sm font-bold text-[#97ECFA] hover:bg-[#97ECFA]/15 inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Sparkles className="w-4 h-4" />
                        Open Student Portal (Manage Credits, Schedule &amp; Games)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => downloadIcsInvite(confirmedBooking)}
                      className="border border-[#DED3BE]/50 px-5 py-2.5 text-sm font-bold text-[#DED3BE] hover:border-[#97ECFA] hover:text-[#97ECFA] cursor-pointer"
                    >
                      Add to Calendar (.ics)
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right Summary Sidebar */}
            <aside className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-white/15 bg-[#09090B] p-6 sm:p-8 flex flex-col justify-between">
              <div>
                <p className="text-xs font-bold text-[#97ECFA] mb-4">Booking Summary</p>
                <div className="space-y-4 text-sm">
                  <div>
                    <p className="text-xs text-[#A1A1AA]">Session</p>
                    <p className="font-bold text-white">{selectedService?.name}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#A1A1AA]">Booking Plan</p>
                    <p className="font-bold text-[#DED3BE]">
                      {isUsingCredit
                        ? 'Redeeming Prepaid 5-Pack Credit'
                        : isConsultWithCard
                        ? 'Free Consult (Mandatory Card · $5 No-Show Fee)'
                        : effectiveBookingType === 'pack_5'
                        ? `5-Lesson Flexible Pack ($${discountedUnitRate}/lesson × 5)`
                        : effectiveBookingType === 'recurring_weekly'
                        ? 'Weekly Recurring (Card Saved in Helcim)'
                        : 'À La Carte Single Lesson'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#A1A1AA]">Faculty</p>
                    <p className="font-bold text-white">{selectedTeacher?.name}</p>
                  </div>
                  <div>
                    <p className="text-xs text-[#A1A1AA]">Format</p>
                    <p className="font-medium text-[#E4E4E7]">
                      {effectiveFormat === 'in-person'
                        ? 'In-Person · 600 Block S. Conestoga St.'
                        : 'Online · Built-in Musician Video Studio'}
                    </p>
                  </div>
                  {selectedDate && (
                    <div className="flex items-center gap-2 text-xs font-mono text-[#97ECFA]">
                      <Clock className="w-3.5 h-3.5" />
                      <span>
                        {selectedDate} {selectedTime ? `at ${selectedTime}` : ''}
                      </span>
                    </div>
                  )}
                  {effectiveBookingType === 'pack_5' && !isUsingCredit && extraSlots.length > 0 && (
                    <div className="text-[11px] font-mono text-[#DED3BE] space-y-0.5">
                      {extraSlots.map((ex, idx) => (
                        <p key={`${ex.date}-${ex.startTime}`}>
                          + Slot #{idx + 2}: {ex.date} at {ex.startTime}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-8 pt-4 border-t border-white/15 space-y-1">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs text-[#A1A1AA]">
                    {isUsingCredit
                      ? 'Due Today (Credit)'
                      : requiresCardVerify
                      ? 'Due Today (Card Verify)'
                      : effectiveBookingType === 'pack_5'
                      ? '5-Pack Upfront Total'
                      : 'Total Due Today'}
                  </span>
                  <span className="font-mono text-2xl font-extrabold text-white tabular-nums">
                    {isUsingCredit
                      ? '$0.00'
                      : requiresCardVerify
                      ? '$0.00'
                      : totalDueNow === 0
                      ? 'Free'
                      : `$${totalDueNow}.00`}
                  </span>
                </div>
                {isConsultWithCard && (
                  <p className="text-[11px] text-[#97ECFA] text-right font-mono">
                    $5 fee only if no-show or &lt;24h cancel
                  </p>
                )}
                {!isConsultWithCard && effectiveBookingType === 'recurring_weekly' && finalUnitRate > 0 && (
                  <p className="text-[11px] text-[#97ECFA] text-right font-mono">
                    ${finalUnitRate}.00/wk billed per 24h schedule
                  </p>
                )}
                {effectiveBookingType === 'pack_5' && !isUsingCredit && (
                  <p className="text-[11px] text-[#97ECFA] text-right font-mono">
                    Saves ${(singleUnitRate - discountedUnitRate) * 5}.00 across 5 lessons!
                  </p>
                )}
              </div>
            </aside>
          </div>
        </div>
      </div>

      <AlwaysAStudentModal
        isOpen={showAlwaysModal}
        contextLabel={
          confirmedBooking
            ? `${confirmedBooking.serviceName} with ${confirmedBooking.teacherName} · ${confirmedBooking.date} at ${confirmedBooking.startTime}`
            : undefined
        }
        onClose={() => setShowAlwaysModal(false)}
      />
    </div>
  );
}
