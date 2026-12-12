'use client';

import { supabase } from './supabase';

export async function getRecordAccessToken() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  const token = data.session?.access_token;
  if (!token) throw new Error('Authentication required. Please sign in again.');
  return token;
}

export async function authenticatedRecordRequest(path: string, init: RequestInit = {}) {
  const token = await getRecordAccessToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, { ...init, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'The record request failed.');
  }
  return data;
}

export async function createRecord(record: Record<string, unknown>) {
  return authenticatedRecordRequest('/api/records', {
    method: 'POST',
    body: JSON.stringify(record),
  });
}

export async function updateRecord(recordId: string, update: Record<string, unknown>) {
  return authenticatedRecordRequest(`/api/records/${encodeURIComponent(recordId)}`, {
    method: 'PATCH',
    body: JSON.stringify(update),
  });
}

export async function fetchAuthenticatedBlob(path: string) {
  const token = await getRecordAccessToken();
  const response = await fetch(path, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Unable to load the private document.');
  }

  return response.blob();
}
