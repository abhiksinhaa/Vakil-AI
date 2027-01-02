'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Building2, UserPlus } from 'lucide-react';
import { INDIAN_STATES_AND_UTS } from '../../data/indianStates';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

const FIRM_TYPES = [
  { value: 'law_firm', label: 'Law Firm' },
  { value: 'chamber', label: 'Chamber' },
  { value: 'legal_practice', label: 'Legal Practice' },
  { value: 'other', label: 'Other' },
];

const TEAM_SIZES = ['1-5', '6-10', '11-25', '26-50', '51-100', '100+'];

const PRACTICE_AREAS = [
  'Civil',
  'Criminal',
  'Corporate',
  'Family',
  'Property',
  'Tax',
  'Consumer',
  'Labour',
  'Constitutional',
  'Intellectual Property',
  'Arbitration',
  'Banking & IBC',
];

function extractToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.includes('http://') || trimmed.includes('https://') || trimmed.includes('token=')) {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://draftee.in/firm/join?${trimmed.replace(/^\?/, '')}`);
      return url.searchParams.get('token')?.trim() || trimmed;
    }
  } catch {
    // Fallback to raw token text
  }
  return trimmed;
}

export default function FirmOnboardingPage() {
  const router = useRouter();
  const { session, refreshAccount, isFirmOnly } = useApp();
  const [mode, setMode] = useState<'choose' | 'create' | 'join'>('choose');

  // Create Firm form state
  const [name, setName] = useState('');
  const [organizationType, setOrganizationType] = useState('law_firm');
  const [country, setCountry] = useState('India');
  const [state, setState] = useState('Delhi');
  const [district, setDistrict] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState(session?.user?.email || '');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [teamSize, setTeamSize] = useState('1-5');
  const [practiceAreas, setPracticeAreas] = useState<string[]>(['Civil']);
  const [logoUrl, setLogoUrl] = useState('');
  const [creating, setCreating] = useState(false);

  // Join Firm state
  const [tokenInput, setTokenInput] = useState('');
  const [invitePreview, setInvitePreview] = useState<{
    orgName: string;
    roleName: string;
    invitedEmail: string;
    emailMatches: boolean;
  } | null>(null);
  const [checkingInvite, setCheckingInvite] = useState(false);
  const [acceptingInvite, setAcceptingInvite] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleArea = (area: string) => {
    setPracticeAreas((prev) =>
      prev.includes(area) ? prev.filter((item) => item !== area) : [...prev, area],
    );
  };

  const getToken = async () => {
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (!data.session?.access_token) throw new Error('Please sign in again.');
    return data.session.access_token;
  };

  const handleCreateFirm = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const token = await getToken();
      const res = await fetch('/api/firm/onboarding', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name,
          organizationType,
          country,
          state,
          district,
          city,
          address,
          email: email || session?.user?.email,
          phone,
          website,
          teamSize,
          practiceAreas,
          logoUrl,
          firmTier: 'law_firm',
        }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Could not create your firm workspace.');
      }

      await refreshAccount();
      router.replace('/firm/dashboard');
    } catch (err: any) {
      setError(err?.message || 'Unable to create firm workspace.');
      setCreating(false);
    }
  };

  const handleLookupInvite = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInvitePreview(null);
    const parsedToken = extractToken(tokenInput);
    if (!parsedToken) {
      setError('Enter the invitation link or token shared by your Firm Owner.');
      return;
    }

    setCheckingInvite(true);
    try {
      const token = await getToken();
      const res = await fetch(
        `/api/firm/invitations/accept?token=${encodeURIComponent(parsedToken)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        },
      );
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Invitation could not be verified.');
      }
      setInvitePreview(payload.invitation);
    } catch (err: any) {
      setError(err?.message || 'Unable to validate invitation.');
    } finally {
      setCheckingInvite(false);
    }
  };

  const handleAcceptInvite = async () => {
    setError(null);
    setAcceptingInvite(true);
    try {
      const token = await getToken();
      const parsedToken = extractToken(tokenInput);
      const res = await fetch('/api/firm/invitations/accept', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ token: parsedToken }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(payload?.error || 'Could not accept invitation.');
      }
      await refreshAccount();
      router.replace('/firm/dashboard');
    } catch (err: any) {
      setError(err?.message || 'Unable to accept invitation.');
      setAcceptingInvite(false);
    }
  };

  return (
    <div className="firm-modern-ui min-h-screen bg-[#f8fbff] text-[#142d57] px-4 py-10 sm:py-14">
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between gap-4 mb-8">
          <button
            type="button"
            onClick={() => (mode === 'choose' ? router.back() : setMode('choose'))}
            className="inline-flex items-center gap-1.5 text-sm text-[#526b91] hover:text-[#142d57] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </button>
          {!isFirmOnly && (
            <Link href="/dashboard" className="text-sm text-[#1d4ed8] hover:underline">
              Use Personal Workspace
            </Link>
          )}
        </div>

        <div className="mb-8">
          <span className="text-xs font-medium uppercase tracking-wider text-[#1d4ed8]">
            Draftee Firm Edition
          </span>
          <h1 className="font-display text-3xl font-semibold text-[#142d57] mt-1">
            {mode === 'choose'
              ? 'How would you like to get started?'
              : mode === 'create'
                ? 'Set up your Law Firm / Chamber'
                : 'Join an Existing Firm'}
          </h1>
        </div>

        {error && (
          <div className="mb-6 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {mode === 'choose' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setMode('create');
              }}
              className="text-left rounded-xl border border-[#d1e0f5] p-6 hover:border-[#1d4ed8] transition-colors cursor-pointer bg-white"
            >
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#e8f0fe] text-[#1d4ed8] mb-4">
                <Building2 className="w-5 h-5" />
              </div>
              <h2 className="text-lg font-semibold text-[#142d57] mb-1.5">
                1. Create a New Firm
              </h2>
              <p className="text-sm text-[#526b91]">
                Create your organization workspace, configure team roles, manage clients and matters, and invite members.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setError(null);
                setMode('join');
              }}
              className="text-left rounded-xl border border-[#d1e0f5] p-6 hover:border-[#1d4ed8] transition-colors cursor-pointer bg-white"
            >
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#e8f0fe] text-[#1d4ed8] mb-4">
                <UserPlus className="w-5 h-5" />
              </div>
              <h2 className="text-lg font-semibold text-[#142d57] mb-1.5">
                2. Join an Existing Firm
              </h2>
              <p className="text-sm text-[#526b91]">
                Accept a secure invitation link or token from your Firm Owner or administrator.
              </p>
            </button>
          </div>
        )}

        {mode === 'create' && (
          <form onSubmit={handleCreateFirm} className="space-y-6 rounded-xl border border-[#d1e0f5] p-6 bg-white">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="firm-name" className="block text-sm font-medium text-[#142d57] mb-1">
                  Firm Name *
                </label>
                <input
                  id="firm-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Sharma & Associates Advocates"
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57]"
                />
              </div>

              <div>
                <label htmlFor="firm-type" className="block text-sm font-medium text-[#142d57] mb-1">
                  Firm Type *
                </label>
                <select
                  id="firm-type"
                  value={organizationType}
                  onChange={(e) => setOrganizationType(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57] bg-white"
                >
                  {FIRM_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <span className="block text-sm font-medium text-[#142d57] mb-1">
                  Firm Plan
                </span>
                <div className="rounded-lg border border-[#bfdbfe] bg-[#f8fbff] px-3 py-2 text-xs text-[#142d57]">
                  <strong>Draftee Firm Edition</strong> — ₹1,999/month (5 members &amp; 500 shared pooled drafts/month included; ₹299/additional active member/month)
                </div>
              </div>

              <div>
                <label htmlFor="firm-country" className="block text-sm font-medium text-[#142d57] mb-1">
                  Country
                </label>
                <input
                  id="firm-country"
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57]"
                />
              </div>

              <div>
                <label htmlFor="firm-state" className="block text-sm font-medium text-[#142d57] mb-1">
                  State / Union Territory *
                </label>
                <select
                  id="firm-state"
                  required
                  value={state}
                  onChange={(e) => setState(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57] bg-white"
                >
                  {INDIAN_STATES_AND_UTS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="firm-district" className="block text-sm font-medium text-[#142d57] mb-1">
                  District
                </label>
                <input
                  id="firm-district"
                  type="text"
                  value={district}
                  onChange={(e) => setDistrict(e.target.value)}
                  placeholder="e.g. New Delhi / Kamrup Metro"
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57]"
                />
              </div>

              <div>
                <label htmlFor="firm-city" className="block text-sm font-medium text-[#142d57] mb-1">
                  City
                </label>
                <input
                  id="firm-city"
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="e.g. Bengaluru"
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57]"
                />
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="firm-address" className="block text-sm font-medium text-[#142d57] mb-1">
                  Office Address
                </label>
                <input
                  id="firm-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Chamber / Office street address"
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57]"
                />
              </div>

              <div>
                <label htmlFor="firm-email" className="block text-sm font-medium text-[#142d57] mb-1">
                  Official Email
                </label>
                <input
                  id="firm-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="office@firm.in"
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57]"
                />
              </div>

              <div>
                <label htmlFor="firm-phone" className="block text-sm font-medium text-[#142d57] mb-1">
                  Contact Number
                </label>
                <input
                  id="firm-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98XXXXXXXX"
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57]"
                />
              </div>

              <div>
                <label htmlFor="firm-website" className="block text-sm font-medium text-[#142d57] mb-1">
                  Website (optional)
                </label>
                <input
                  id="firm-website"
                  type="text"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://firm.in"
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57]"
                />
              </div>

              <div>
                <label htmlFor="firm-team-size" className="block text-sm font-medium text-[#142d57] mb-1">
                  Approximate Team Size
                </label>
                <select
                  id="firm-team-size"
                  value={teamSize}
                  onChange={(e) => setTeamSize(e.target.value)}
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57] bg-white"
                >
                  {TEAM_SIZES.map((size) => (
                    <option key={size} value={size}>
                      {size} members
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label htmlFor="firm-logo" className="block text-sm font-medium text-[#142d57] mb-1">
                  Firm Logo URL (optional)
                </label>
                <input
                  id="firm-logo"
                  type="url"
                  value={logoUrl}
                  onChange={(e) => setLogoUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57]"
                />
              </div>
            </div>

            <div>
              <span className="block text-sm font-medium text-[#142d57] mb-2">
                Primary Practice Areas
              </span>
              <div className="flex flex-wrap gap-2">
                {PRACTICE_AREAS.map((area) => {
                  const selected = practiceAreas.includes(area);
                  return (
                    <button
                      key={area}
                      type="button"
                      onClick={() => toggleArea(area)}
                      className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#1d4ed8] text-white border-[#1d4ed8]'
                          : 'bg-white text-[#142d57] border-[#d1e0f5] hover:border-[#1d4ed8]'
                      }`}
                    >
                      {area}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-end gap-3 border-t border-[#e5eefb]">
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-[#1d4ed8] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1e40af] disabled:opacity-60 cursor-pointer"
              >
                {creating ? 'Creating Firm Workspace…' : 'Create Firm Workspace'}
              </button>
            </div>
          </form>
        )}

        {mode === 'join' && (
          <div className="rounded-xl border border-[#d1e0f5] p-6 bg-white space-y-5">
            <form onSubmit={handleLookupInvite} className="space-y-4">
              <div>
                <label htmlFor="invite-token" className="block text-sm font-medium text-[#142d57] mb-1">
                  Invitation Link or Token
                </label>
                <input
                  id="invite-token"
                  type="text"
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Paste the invite link or token from your Firm Owner"
                  className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm text-[#142d57]"
                />
              </div>
              <button
                type="submit"
                disabled={checkingInvite}
                className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af] disabled:opacity-60 cursor-pointer"
              >
                {checkingInvite ? 'Checking Invitation…' : 'Verify Invitation'}
              </button>
            </form>

            {invitePreview && (
              <div className="rounded-lg border border-[#bfdbfe] bg-[#f8fbff] p-4 space-y-3">
                <div>
                  <p className="text-xs uppercase tracking-wider text-[#1d4ed8] font-medium">
                    Verified Firm Invitation
                  </p>
                  <p className="text-lg font-semibold text-[#142d57] mt-0.5">
                    {invitePreview.orgName}
                  </p>
                  <p className="text-sm text-[#526b91]">
                    Assigned Role: <strong className="text-[#142d57]">{invitePreview.roleName}</strong>
                  </p>
                  <p className="text-xs text-[#526b91] mt-1">
                    Invited Email: {invitePreview.invitedEmail}
                  </p>
                </div>

                {!invitePreview.emailMatches ? (
                  <p className="text-sm text-red-600">
                    Signed-in account email ({session?.user?.email}) does not match the invited email. Please sign in with {invitePreview.invitedEmail}.
                  </p>
                ) : (
                  <button
                    type="button"
                    disabled={acceptingInvite}
                    onClick={handleAcceptInvite}
                    className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1e40af] disabled:opacity-60 cursor-pointer"
                  >
                    {acceptingInvite ? 'Joining Firm…' : 'Accept & Open Firm Workspace'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
