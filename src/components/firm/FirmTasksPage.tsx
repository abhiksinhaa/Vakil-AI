'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import FirmLayout from './FirmLayout';
import { useApp } from '../../context/AppContext';
import { getIstDateKey } from '../../lib/plans';
import { supabase } from '../../lib/supabase';

const TASK_STATUSES = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'To Do' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'blocked', label: 'Blocked' },
] as const;

export default function FirmTasksPage() {
  const { activeFirm, hasFirmPermission } = useApp();
  const [tasks, setTasks] = useState<any[]>([]);
  const [matters, setMatters] = useState<any[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const todayIst = getIstDateKey();

  // Create state
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [matterId, setMatterId] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [priority, setPriority] = useState<'normal' | 'high'>('normal');

  const loadData = useCallback(async () => {
    if (!activeFirm?.orgId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return;
      const [tRes, mRes, teamRes] = await Promise.all([
        fetch(`/api/firm/tasks?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        }),
        hasFirmPermission('matters.view')
          ? fetch(`/api/firm/matters?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
              headers: { Authorization: `Bearer ${token}` },
              cache: 'no-store',
            })
          : Promise.resolve(null),
        hasFirmPermission('firm.members.view')
          ? fetch(`/api/firm/team?orgId=${encodeURIComponent(activeFirm.orgId)}`, {
              headers: { Authorization: `Bearer ${token}` },
              cache: 'no-store',
            })
          : Promise.resolve(null),
      ]);
      const tJson = await tRes.json().catch(() => ({}));
      if (!tRes.ok) throw new Error(tJson?.error || 'Could not load tasks.');
      setTasks(tJson.tasks ?? []);
      if (mRes?.ok) setMatters((await mRes.json().catch(() => ({}))).matters ?? []);
      if (teamRes?.ok) {
        const membersList = ((await teamRes.json().catch(() => ({}))).members ?? []).filter((m: any) => m.status === 'active' && m.user_id);
        setMembers(membersList);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load tasks.');
    } finally {
      setLoading(false);
    }
  }, [activeFirm?.orgId, hasFirmPermission]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const mutateTask = async (body: Record<string, unknown>) => {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    const res = await fetch('/api/firm/tasks', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ orgId: activeFirm?.orgId, ...body }),
    });
    if (res.ok) await loadData();
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    await mutateTask({
      action: 'create',
      title,
      description,
      matter_id: matterId || null,
      assigned_to: assignedTo || null,
      due_date: dueDate || null,
      priority,
    });
    setTitle('');
    setDescription('');
    setShowCreate(false);
  };

  const visibleTasks = tasks.filter((t) => statusFilter === 'all' || t.status === statusFilter);

  return (
    <FirmLayout
      title="Firm Tasks & Deadlines"
      subtitle="Assign tasks across matters, track overdue items in IST, and monitor workload"
      actions={
        hasFirmPermission('tasks.create') ? (
          <button
            type="button"
            onClick={() => setShowCreate((prev) => !prev)}
            className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white cursor-pointer"
          >
            {showCreate ? 'Close' : '+ Create Task'}
          </button>
        ) : null
      }
    >
      {error && (
        <div className="mb-4 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {showCreate && (
        <form onSubmit={handleCreate} className="mb-6 rounded-xl border border-[#d1e0f5] bg-white p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs text-[#526b91] mb-1">Task Title *</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. File Rejoinder Affidavit & Pagination Index"
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as any)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="normal">Normal</option>
                <option value="high">High Priority</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Matter</label>
              <select
                value={matterId}
                onChange={(e) => setMatterId(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="">General Firm Task</option>
                {matters.map((m) => (
                  <option key={m.id} value={m.id}>{m.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Assign To</label>
              <select
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm bg-white"
              >
                <option value="">Assign to myself</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>{m.displayName}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#526b91] mb-1">Due Date (IST)</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs text-[#526b91] mb-1">Instructions</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-lg border border-[#d1e0f5] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="rounded-lg bg-[#1d4ed8] px-4 py-2 text-sm font-medium text-white cursor-pointer">
              Save Task
            </button>
          </div>
        </form>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        {TASK_STATUSES.map((st) => (
          <button
            key={st.value}
            type="button"
            onClick={() => setStatusFilter(st.value)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium border cursor-pointer ${
              statusFilter === st.value
                ? 'bg-[#1d4ed8] text-white border-[#1d4ed8]'
                : 'bg-white text-[#526b91] border-[#d1e0f5]'
            }`}
          >
            {st.label}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-[#d1e0f5] bg-white divide-y divide-[#eef4fc]">
        {loading ? (
          <p className="p-5 text-sm text-[#526b91]">Loading tasks…</p>
        ) : visibleTasks.length === 0 ? (
          <p className="p-8 text-center text-sm text-[#526b91]">No tasks found in this status.</p>
        ) : (
          visibleTasks.map((t) => {
            const isOverdue = Boolean(t.due_date && t.status !== 'completed' && String(t.due_date).slice(0, 10) < todayIst);
            return (
              <div key={t.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <p className="font-semibold text-[#142d57]">
                    {t.title}{' '}
                    {isOverdue && (
                      <span className="ml-1.5 text-[11px] font-medium text-red-600">Overdue</span>
                    )}
                  </p>
                  <p className="text-xs text-[#526b91]">
                    {t.matter_title ? `${t.matter_title} • ` : ''}
                    Priority: {t.priority} • Due: {t.due_date ? String(t.due_date).slice(0, 10) : 'None'}
                  </p>
                </div>
                {hasFirmPermission('tasks.edit') && (
                  <select
                    value={t.status}
                    onChange={(e) => mutateTask({ action: 'update', taskId: t.id, status: e.target.value })}
                    className="rounded border border-[#d1e0f5] px-2.5 py-1 text-xs bg-white"
                  >
                    <option value="pending">To Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                    <option value="blocked">Blocked</option>
                  </select>
                )}
              </div>
            );
          })
        )}
      </div>
    </FirmLayout>
  );
}
