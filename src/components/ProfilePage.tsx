'use client';

import { useEffect, useState, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Navbar from './Navbar';
import { useApp } from '../context/AppContext';
import { supabase } from '../lib/supabase';
import { isProfileComplete } from '../lib/isProfileComplete';
import { getEffectivePlan } from '../lib/planExpiry';
import { updateProfile } from '../lib/userAccount';
import {
  cancelAutopaySubscriptionClient,
  fetchAutopayStatus,
  type AutopayStatusResponse,
} from '../lib/razorpay';
import {
  fetchNotificationPreferences,
  getActivePushSubscription,
  isIosOutsideHomeScreen,
  isWebPushSupported,
  subscribeBrowserPush,
  unsubscribeBrowserPush,
  updateNotificationPreferences,
  type NotificationPreferences,
} from '../lib/webPushClient';

const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar',
  'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra',
  'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab',
  'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura',
  'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli',
  'Daman and Diu', 'Delhi', 'Jammu and Kashmir', 'Ladakh',
  'Lakshadweep', 'Puducherry'
];

const COURT_LEVELS = [
  'District Court / Sessions Court',
  'High Court',
  'Supreme Court of India',
  'Consumer Court (DCDRC/SCDRC/NCDRC)',
  'Family Court',
  'Tribunal',
  'Lok Adalat',
  'Magistrate Court',
  'Revenue Court',
];

export default function ProfilePage() {
  const router = useRouter();
  const { session, setProfile: setGlobalProfile } = useApp();
  
  const [localProfile, setLocalProfile] = useState<any>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  
  const [form, setForm] = useState({
    full_name: '',
    advocate_name: '', // used for display_name
    state: '',
    city: '',
    email: '',
    whatsapp_number: '',
    court_level: '',
  });
  
  const [bio, setBio] = useState('');
  const [currentPlan, setCurrentPlan] = useState('free');
  
  const [isEditing, setIsEditing] = useState(false);
  const [message, setMessage] = useState('');
  const [drafts, setDrafts] = useState<any[]>([]);
  const [loadingDrafts, setLoadingDrafts] = useState(false);
  const [copiedStates, setCopiedStates] = useState<Record<string, boolean>>({});
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // Notification settings state
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>({
    task_reminders: true,
    product_updates: false,
  });
  const [savingPrefKey, setSavingPrefKey] = useState<keyof NotificationPreferences | null>(null);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushSupported, setPushSupported] = useState(false);
  const [iosNeedsInstall, setIosNeedsInstall] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [notifStatusMessage, setNotifStatusMessage] = useState('');
  const [autopaySub, setAutopaySub] = useState<AutopayStatusResponse['subscription']>(null);
  const [autopayEligible, setAutopayEligible] = useState(false);
  const [cancellingAutopay, setCancellingAutopay] = useState(false);
  const [autopayMessage, setAutopayMessage] = useState('');

  // Fetch profile
  const fetchProfile = async () => {
    if (!session?.user?.id) return;
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('user_id', session.user.id)
        .single();
        
      if (error && error.code !== 'PGRST116') throw error;
      
      if (data) {
        setLocalProfile(data);
        setForm({
          full_name: data.full_name || '',
          advocate_name: data.advocate_name || '',
          state: data.state || '',
          city: data.city || '',
          email: data.email || '',
          whatsapp_number: data.whatsapp_number || '',
          court_level: data.court_level || '',
        });
        setBio(data.bio || '');
        setGlobalProfile(data); // Sync global context
      }
    } catch (err) {
      console.error('Failed to fetch profile:', err);
    } finally {
      setLoadingProfile(false);
    }
  };

  // Fetch drafts
  const fetchDrafts = async () => {
    if (!session?.user?.id) return;
    setLoadingDrafts(true);
    try {
      const { data, error } = await supabase
        .from('drafts')
        .select('*')
        .eq('user_id', session.user.id)
        .neq('draft_type', '_TMP_UPLOAD_')
        .order('created_at', { ascending: false });
        
      if (!error && data) {
        setDrafts(data);
      }
    } catch (err) {
      console.error('Failed to fetch drafts:', err);
    } finally {
      setLoadingDrafts(false);
    }
  };

  const fetchPlan = async () => {
    if (!session?.user?.id) return;
    try {
      const { data: profile } = await supabase
        .from('profiles')
        .select('plan, drafts_used, drafts_limit, plan_expires_at, org_id, organizations(*)')
        .eq('id', session.user.id)
        .single();
      if (profile) {
        setCurrentPlan(getEffectivePlan(profile));
      }
    } catch (err) {
      console.error('Failed to fetch plan:', err);
    }
  };

  useEffect(() => {
    setIosNeedsInstall(isIosOutsideHomeScreen());
    setPushSupported(isWebPushSupported());
    if (isWebPushSupported()) {
      void getActivePushSubscription()
        .then((sub) => setPushSubscribed(Boolean(sub)))
        .catch(() => setPushSubscribed(false));
    }

    if (session?.user?.id) {
      fetchProfile();
      fetchPlan();
      fetchDrafts();
      void fetchAutopayStatus()
        .then((res) => {
          if (res) {
            setAutopayEligible(res.eligible);
            setAutopaySub(res.subscription);
          }
        })
        .catch((err) => console.error('Failed to load autopay status:', err));
      void fetchNotificationPreferences()
        .then((prefs) => setNotifPrefs(prefs))
        .catch((err) => console.error('Failed to load notification preferences:', err));
    } else {
      setLoadingProfile(false);
    }
  }, [session?.user?.id]);

  const handleToggleNotifPref = async (key: keyof NotificationPreferences) => {
    if (savingPrefKey) return;
    const nextValue = !notifPrefs[key];
    setNotifPrefs((prev) => ({ ...prev, [key]: nextValue }));
    setSavingPrefKey(key);
    setNotifStatusMessage('');
    try {
      const saved = await updateNotificationPreferences({ [key]: nextValue });
      setNotifPrefs(saved);
    } catch (err) {
      setNotifPrefs((prev) => ({ ...prev, [key]: !nextValue }));
      setNotifStatusMessage(
        err instanceof Error ? err.message : 'Could not update preference.',
      );
    } finally {
      setSavingPrefKey(null);
    }
  };

  const handleEnableDevicePush = async () => {
    setPushBusy(true);
    setNotifStatusMessage('');
    try {
      await subscribeBrowserPush();
      setPushSubscribed(true);
      setNotifStatusMessage('Push notifications enabled on this device.');
    } catch (err) {
      setNotifStatusMessage(
        err instanceof Error ? err.message : 'Could not enable push notifications.',
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleCancelAutopay = async () => {
    if (cancellingAutopay) return;
    setCancellingAutopay(true);
    setAutopayMessage('');
    try {
      const res = await cancelAutopaySubscriptionClient();
      if (res?.subscription) {
        setAutopaySub(res.subscription);
      }
      await fetchPlan();
      setAutopayMessage(
        res?.immediate
          ? 'Autopay cancelled immediately before the first charge.'
          : 'Autopay cancelled. Your current plan access stays active until the end of the billing period.',
      );
    } catch (err) {
      setAutopayMessage(
        err instanceof Error ? err.message : 'Could not cancel Autopay.',
      );
    } finally {
      setCancellingAutopay(false);
    }
  };

  const handleDisableDevicePush = async () => {
    setPushBusy(true);
    setNotifStatusMessage('');
    try {
      await unsubscribeBrowserPush();
      setPushSubscribed(false);
      setNotifStatusMessage('Push notifications turned off for this device.');
    } catch (err) {
      setNotifStatusMessage(
        err instanceof Error ? err.message : 'Could not turn off push notifications.',
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleSaveForm = async () => {
    if (!session?.user?.id) {
      setMessage('Please log in first.');
      return;
    }
    try {
      const payload = {
        full_name: form.full_name,
        advocate_name: form.advocate_name,
        state: form.state,
        city: form.city,
        email: form.email,
        whatsapp_number: form.whatsapp_number,
        court_level: form.court_level,
      };

      await updateProfile(payload);

      setMessage('Profile saved successfully!');
      setIsEditing(false);
      await fetchProfile(); // Refetch to update UI state B

      setTimeout(() => setMessage(''), 3000);
    } catch (err: any) {
      console.error('Save error:', err);
      setMessage('Error: ' + err.message);
    }
  };

  const handleSaveBio = async () => {
    if (!session?.user?.id) return;
    try {
      await updateProfile({ bio });
      await fetchProfile();
    } catch (err) {
      console.error('Bio save error:', err);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !session?.user?.id) return;
    
    setUploadingAvatar(true);
    try {
      const fileExt = file.name.split('.').pop();
      const fileName = `avatar.${fileExt}`;
      const filePath = `${session.user.id}/${fileName}`;
      
      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(filePath, file, { upsert: true });
        
      if (uploadError) throw uploadError;
      
      const { data: { publicUrl } } = supabase.storage
        .from('avatars')
        .getPublicUrl(filePath);
        
      await updateProfile({ avatar_url: publicUrl });
      
      await fetchProfile();
    } catch (err: any) {
      console.error('Avatar upload failed:', err);
      alert('Failed to upload photo: ' + err.message);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const formatDate = (iso: string) => {
    if (!iso) return '';
    return new Date(iso).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  const handleCopyDraft = async (id: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedStates({ ...copiedStates, [id]: true });
      setTimeout(() => {
        setCopiedStates((prev) => ({ ...prev, [id]: false }));
      }, 2000);
    } catch (err) {
      console.error('Copy failed', err);
    }
  };

  const handleTxtDownload = (draft: any) => {
    const content = draft.generated_draft || draft.draftContent || '';
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${draft.draft_type || 'Draft'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const requireProfileComplete = (callback: () => void) => {
    if (!localProfile || !isProfileComplete(localProfile)) {
      alert("Please complete your profile to use this feature.");
      if (!isEditing) setIsEditing(true);
      return;
    }
    callback();
  };

  const handlePdfDownload = (draft: any) => {
    requireProfileComplete(() => {
      // For now, trigger print if no existing PDF logic
      window.print(); 
    });
  };

  const handleWhatsAppShare = (draft: any) => {
    requireProfileComplete(() => {
      const content = draft.generated_draft || draft.draftContent || '';
      window.open(`https://wa.me/?text=${encodeURIComponent(content)}`);
    });
  };

  const handleEmailShare = (draft: any) => {
    requireProfileComplete(() => {
      const content = draft.generated_draft || draft.draftContent || '';
      window.open(`mailto:?subject=Legal Draft&body=${encodeURIComponent(content)}`);
    });
  };

  if (loadingProfile) {
    return (
      <div className="min-h-screen bg-white flex flex-col">
        <Navbar />
        <main className="flex-1 flex items-center justify-center">
          <div className="text-[#1d5ed8]">Loading Profile...</div>
        </main>
      </div>
    );
  }

  const isComplete = localProfile ? isProfileComplete(localProfile) : false;
  const showForm = !isComplete || isEditing;

  return (
    <div className="min-h-screen bg-white flex flex-col text-[#142d57]">
      <Navbar />

      <main className="flex-1 max-w-2xl mx-auto w-full px-4 sm:px-6 py-8">
        
        {/* Profile Completion Banner */}
        {!isComplete && (
          <div style={{
            border: '1px solid #1d5ed8',
            borderRadius: '6px',
            padding: '14px 18px',
            marginBottom: '24px',
            background: '#ffffff',
            color: '#142d57',
            fontSize: '0.9rem',
          }}>
            Complete your profile to unlock PDF download, WhatsApp sharing and more.
          </div>
        )}

        {showForm ? (
          /* STATE A: INCOMPLETE / EDITING FORM */
          <section className="space-y-6 mb-8 p-6 bg-white border border-[#d1e0f5] rounded-md">
            <h1 className="font-display text-3xl text-[#1d5ed8] mb-6">
              {isEditing && isComplete ? 'Edit Profile' : 'Complete Profile'}
            </h1>

            <div className="space-y-4">
              <p style={{
                fontSize: '0.78rem',
                color: '#1d5ed8',
                opacity: 0.8,
                marginBottom: '16px',
              }}>
                (* All fields are mandatory)
              </p>
              <label className="block space-y-2 text-sm text-[#142d57]/80">
                <span>Full Name</span>
                <input
                  className="w-full rounded-md border border-[#d1e0f5] bg-white px-4 py-3 text-[#142d57] placeholder:text-[#142d57]/40"
                  placeholder="Your full name"
                  value={form.full_name}
                  onChange={(e) => setForm((prev) => ({ ...prev, full_name: e.target.value }))}
                />
              </label>

              <label className="block space-y-2 text-sm text-[#142d57]/80">
                <span>Display Name</span>
                <input
                  className="w-full rounded-md border border-[#d1e0f5] bg-white px-4 py-3 text-[#142d57] placeholder:text-[#142d57]/40"
                  placeholder="How you want to appear"
                  value={form.advocate_name}
                  onChange={(e) => setForm((prev) => ({ ...prev, advocate_name: e.target.value }))}
                />
              </label>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block space-y-2 text-sm text-[#142d57]/80">
                  <span>State</span>
                  <select
                    className="w-full rounded-md border border-[#d1e0f5] bg-white px-4 py-3 text-[#142d57] appearance-none focus:outline-none focus:border-[#1d5ed8]/50 transition"
                    value={form.state}
                    onChange={(e) => setForm((prev) => ({ ...prev, state: e.target.value }))}
                  >
                    <option value="">Select State</option>
                    {INDIAN_STATES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-2 text-sm text-[#142d57]/80">
                  <span>Default Court Level</span>
                  <select
                    className="w-full rounded-md border border-[#d1e0f5] bg-white px-4 py-3 text-[#142d57] appearance-none focus:outline-none focus:border-[#1d5ed8]/50 transition"
                    value={form.court_level}
                    onChange={(e) => setForm((prev) => ({ ...prev, court_level: e.target.value }))}
                  >
                    <option value="">Select Court Level</option>
                    {COURT_LEVELS.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-2 text-sm text-[#142d57]/80">
                <span>City</span>
                <input
                  className="w-full rounded-md border border-[#d1e0f5] bg-white px-4 py-3 text-[#142d57] placeholder:text-[#142d57]/40"
                  placeholder="Mumbai"
                  value={form.city}
                  onChange={(e) => setForm((prev) => ({ ...prev, city: e.target.value }))}
                />
              </label>

              <label className="block space-y-2 text-sm text-[#142d57]/80">
                <span>Email Address</span>
                <input
                  type="email"
                  className="w-full rounded-md border border-[#d1e0f5] bg-white px-4 py-3 text-[#142d57] placeholder:text-[#142d57]/40"
                  placeholder="your@email.com"
                  value={form.email}
                  onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
                />
              </label>

              <label className="block space-y-2 text-sm text-[#142d57]/80">
                <span>WhatsApp Number</span>
                <input
                  type="tel"
                  className="w-full rounded-md border border-[#d1e0f5] bg-white px-4 py-3 text-[#142d57] placeholder:text-[#142d57]/40"
                  placeholder="+91 98765 43210"
                  maxLength={10}
                  value={form.whatsapp_number}
                  onChange={(e) => {
                    const val = e.target.value.replace(/\D/g, '');
                    setForm((prev) => ({ ...prev, whatsapp_number: val }));
                  }}
                />
              </label>
            </div>

            {message && (
              <div className="rounded-md border px-4 py-3 text-sm text-[#142d57]/90 bg-white border-[#1d5ed8]/50">
                {message}
              </div>
            )}

            <div className="flex gap-4 pt-4">
              {isEditing && isComplete && (
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="flex-1 rounded-md border border-[#1d5ed8] px-5 py-3 text-sm font-semibold text-[#1d5ed8] hover:bg-[#1d5ed8]/10 transition"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveForm}
                className="keep-action-box flex-1 rounded-md bg-[#1d5ed8] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#1d5ed8]/90"
              >
                Save Profile
              </button>
            </div>
          </section>
        ) : (
          /* STATE B: COMPLETE PROFILE VIEW */
          <div className="space-y-8">
            <section className="flex flex-col items-center text-center">
              <div className="relative group mb-4">
                {localProfile.avatar_url ? (
                  <img 
                    src={localProfile.avatar_url} 
                    alt="Profile Avatar" 
                    className="w-[90px] h-[90px] rounded-md object-cover border border-[#d1e0f5]"
                  />
                ) : (
                  <div className="w-[90px] h-[90px] rounded-md bg-[#1d5ed8] text-white flex items-center justify-center text-3xl font-bold border border-[#d1e0f5]">
                    {(localProfile.full_name || localProfile.advocate_name || 'A').charAt(0).toUpperCase()}
                  </div>
                )}
                
                <div 
                  className="absolute inset-0 bg-[#142d57]/60 rounded-md flex items-center justify-center opacity-0 group-hover:opacity-100 cursor-pointer transition"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <span className="text-xs font-semibold text-white">
                    {uploadingAvatar ? 'Uploading...' : 'Change'}
                  </span>
                </div>
                <input 
                  type="file" 
                  ref={fileInputRef} 
                  onChange={handlePhotoUpload} 
                  accept="image/*" 
                  className="hidden" 
                />
              </div>

              <h1 className="text-3xl font-bold text-[#142d57] mb-1">
                {localProfile.full_name || 'User'}
              </h1>
              <p className="text-[#1d5ed8] text-sm mb-4">
                {localProfile.advocate_name || 'Display Name'}
              </p>

              <div className="w-full max-w-md">
                <textarea
                  className="w-full rounded-md border border-[#d1e0f5] bg-white px-4 py-3 text-sm text-center text-[#142d57] placeholder:text-[#142d57]/40 resize-none outline-none focus:border-[#1d5ed8]/50 transition"
                  placeholder="Write something about yourself..."
                  rows={2}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  onBlur={handleSaveBio}
                />
              </div>

              <div style={{
                display: 'inline-flex', alignItems: 'center', gap: '8px',
                background: '#ffffff', border: '1px solid #d1e0f5',
                borderRadius: '6px', padding: '8px 18px', marginTop: '16px'
              }}>
                <span style={{ fontSize: '0.8rem', opacity: 0.6 }}>
                  Current Plan
                </span>
                <span style={{
                  color: '#1d5ed8', fontWeight: 700, fontSize: '0.9rem'
                }}>
                  {currentPlan === 'free' ? 'Free' : currentPlan.charAt(0).toUpperCase() + currentPlan.slice(1)}
                </span>
              </div>

              <div className="mt-6">
                <button
                  onClick={() => setIsEditing(true)}
                  className="rounded-md border border-[#1d5ed8]/50 text-[#1d5ed8] hover:bg-[#1d5ed8]/10 px-6 py-2 text-sm font-semibold transition"
                >
                  Edit Profile
                </button>
              </div>
            </section>

            {/* AUTOPAY SUBSCRIPTION */}
            {(autopaySub || autopayEligible) && (
              <section className="pt-8 border-t border-[#d1e0f5]">
                <h2 className="text-xl font-bold text-[#142d57] mb-2">Autopay</h2>
                {autopaySub ? (
                  <div className="keep-box rounded-md border border-[#d1e0f5] bg-white p-4 space-y-2 text-sm text-[#142d57]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">
                        {autopaySub.isTest
                          ? 'Test Plan (grants Basic)'
                          : autopaySub.grantedPlan.charAt(0).toUpperCase() + autopaySub.grantedPlan.slice(1)}{' '}
                        · {autopaySub.billingCycle === 'annual' ? 'Annual' : 'Monthly'}
                      </span>
                      <span className="text-xs font-semibold uppercase text-[#1d5ed8]">
                        {autopaySub.cancelAtPeriodEnd
                          ? 'Cancels at period end'
                          : autopaySub.status}
                      </span>
                    </div>

                    {autopaySub.startAt && !autopaySub.hasCharged ? (
                      <p className="text-xs text-[#142d57]/75">
                        First charge scheduled after {formatDate(autopaySub.startAt)}.
                      </p>
                    ) : null}

                    {autopaySub.currentEnd || localProfile?.plan_expires_at ? (
                      <p className="text-xs text-[#142d57]/75">
                        Current period ends:{' '}
                        {formatDate(autopaySub.currentEnd || localProfile?.plan_expires_at)}
                      </p>
                    ) : null}

                    {['authenticated', 'active', 'pending', 'halted'].includes(autopaySub.status) &&
                    !autopaySub.cancelAtPeriodEnd ? (
                      <div className="pt-2">
                        <button
                          type="button"
                          onClick={() => void handleCancelAutopay()}
                          disabled={cancellingAutopay}
                          className="rounded-md border border-red-300 bg-white px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 transition disabled:opacity-50"
                        >
                          {cancellingAutopay ? 'Cancelling autopay...' : 'Cancel autopay'}
                        </button>
                        <p className="mt-1.5 text-xs text-[#142d57]/65">
                          {autopaySub.hasCharged
                            ? 'Stops future renewals; your access stays active until the current period ends.'
                            : 'Scheduled mandate has not charged yet and will cancel immediately.'}
                        </p>
                      </div>
                    ) : null}

                    {autopayMessage ? (
                      <p className="text-xs font-medium text-[#1d5ed8] pt-1">{autopayMessage}</p>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-sm text-[#142d57]/65">
                    No Autopay subscription is active.{' '}
                    <Link href="/pricing" className="text-[#1d5ed8] underline">
                      View plans
                    </Link>
                  </p>
                )}
              </section>
            )}

            {/* NOTIFICATION PREFERENCES */}
            <section className="pt-8 border-t border-[#d1e0f5]">
              <h2 className="text-xl font-bold text-[#142d57] mb-2">Notifications</h2>
              <p className="text-sm text-[#142d57]/65 mb-5">
                Choose which reminders and updates you receive.
              </p>

              <div className="keep-box rounded-md border border-[#d1e0f5] bg-white divide-y divide-[#d1e0f5]">
                <div className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-[#142d57]">Task reminders</div>
                    <p className="text-xs text-[#142d57]/65 mt-0.5">
                      Daily summary at 9 AM IST for pending and overdue tasks.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={notifPrefs.task_reminders}
                    aria-label="Toggle task reminders"
                    disabled={savingPrefKey === 'task_reminders'}
                    onClick={() => void handleToggleNotifPref('task_reminders')}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                      notifPrefs.task_reminders
                        ? 'bg-[#1d5ed8] border-[#1d5ed8]'
                        : 'bg-slate-200 border-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        notifPrefs.task_reminders ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-[#142d57]">Product updates &amp; offers</div>
                    <p className="text-xs text-[#142d57]/65 mt-0.5">
                      Optional push alerts for new features and plan offers.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={notifPrefs.product_updates}
                    aria-label="Toggle product updates"
                    disabled={savingPrefKey === 'product_updates'}
                    onClick={() => void handleToggleNotifPref('product_updates')}
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                      notifPrefs.product_updates
                        ? 'bg-[#1d5ed8] border-[#1d5ed8]'
                        : 'bg-slate-200 border-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                        notifPrefs.product_updates ? 'translate-x-5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>

                <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-[#142d57]">Device push notifications</div>
                    <p className="text-xs text-[#142d57]/65 mt-0.5">
                      {iosNeedsInstall
                        ? 'On iPhone, tap Share then Add to Home Screen, and open Draftee from your Home Screen to enable push alerts.'
                        : pushSubscribed
                          ? 'This browser is subscribed for background push notifications.'
                          : pushSupported
                            ? 'Allow this browser to show alerts when Draftee is closed.'
                            : 'Browser push is not supported in this browser.'}
                    </p>
                  </div>
                  {!iosNeedsInstall && pushSupported && (
                    pushSubscribed ? (
                      <button
                        type="button"
                        onClick={() => void handleDisableDevicePush()}
                        disabled={pushBusy}
                        className="rounded-md border border-[#d1e0f5] px-4 py-2 text-xs font-semibold text-[#142d57] hover:border-[#1d5ed8] hover:text-[#1d5ed8] transition disabled:opacity-50"
                      >
                        {pushBusy ? 'Updating…' : 'Turn off on this device'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleEnableDevicePush()}
                        disabled={pushBusy}
                        className="keep-action-box rounded-md bg-[#1d5ed8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1d5ed8]/90 transition disabled:opacity-50"
                      >
                        {pushBusy ? 'Enabling…' : 'Enable push'}
                      </button>
                    )
                  )}
                </div>
              </div>

              {notifStatusMessage && (
                <p className="mt-3 text-xs text-[#1d5ed8]">{notifStatusMessage}</p>
              )}
            </section>

            {/* MY DRAFTS SECTION */}
            <section className="pt-8 border-t border-[#d1e0f5]">
              <h2 className="text-xl font-bold text-[#142d57] mb-6">My Drafts</h2>
              
              {loadingDrafts ? (
                <div className="text-center py-8 text-[#142d57]/50">Loading drafts...</div>
              ) : drafts.length === 0 ? (
                <div className="text-center py-12 bg-white rounded-md border border-[#d1e0f5]">
                  <p className="text-[#142d57]/60 mb-4">No drafts yet. Create your first draft!</p>
                  <Link 
                    href="/generate"
                    className="inline-block rounded-md bg-[#1d5ed8] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#1d5ed8]/90"
                  >
                    Generate Draft
                  </Link>
                </div>
              ) : (
                <div className="space-y-4">
                  {drafts.map((draft) => {
                    const content = draft.generated_draft || draft.draftContent || '';
                    const title = draft.party1_name 
                      ? (draft.party2_name ? `${draft.party1_name} vs ${draft.party2_name}` : draft.party1_name)
                      : (draft.draft_type || 'Untitled Draft');
                      
                    return (
                      <div
                        key={draft.id}
                        onClick={() => router.push('/draft/' + draft.id)}
                        style={{
                          cursor: 'pointer',
                          background: '#ffffff',
                          border: '1px solid #d1e0f5',
                          borderRadius: '6px',
                          padding: '16px 18px',
                          marginBottom: '12px',
                        }}
                        className="hover:border-[#1d5ed8]/30 transition"
                      >
                        <div style={{ fontWeight: 600, marginBottom: '4px', color: '#142d57' }}>
                          {title}
                        </div>
                        <div style={{ fontSize: '0.78rem', opacity: 0.55, color: '#142d57' }}>
                          {formatDate(draft.created_at)}
                        </div>
                        {draft.status && (
                          <div style={{ 
                            marginTop: '8px',
                            fontSize: '0.75rem',
                            color: draft.status === 'completed' ? '#00d4aa' : '#1d5ed8'
                          }}>
                            {draft.status}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
