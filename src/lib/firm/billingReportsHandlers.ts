import { recordFirmAuditLog } from './audit';
import { canAccessFirmMatter, canAccessMatterScope } from './permissions';
import { assertFirmMatterAccess, resolveFirmAccess } from './workspace';

export type FirmBillingReportsDeps = {
  requireUser: (req: Request) => Promise<{ id: string; email?: string | null }>;
  adminDb: () => any;
};

function unauthorized() {
  return Response.json({ error: 'Authentication required.' }, { status: 401 });
}

async function authenticate(req: Request, deps: FirmBillingReportsDeps) {
  try {
    return await deps.requireUser(req);
  } catch {
    return null;
  }
}

/* ================= FIRM CLIENT BILLING & INVOICING ================= */

export async function handleGetFirmBilling(req: Request, deps: FirmBillingReportsDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, 'billing.view', {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const [invoicesRes, paymentsRes, timeEntriesRes, clientsRes, mattersRes, mmRes, wallsRes] = await Promise.all([
      db.from('firm_invoices').select('*').eq('org_id', orgId).order('created_at', { ascending: false }),
      db.from('firm_client_payments').select('*').eq('org_id', orgId).order('paid_at', { ascending: false }),
      db.from('firm_time_entries').select('*').eq('org_id', orgId).order('entry_date', { ascending: false }).limit(50),
      db.from('clients').select('id, full_name').eq('org_id', orgId),
      db.from('matters').select('id, title, access_scope, created_by, assigned_partner').eq('org_id', orgId),
      db.from('matter_members').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      db.from('ethical_walls').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
    ]);
    if (invoicesRes.error) throw invoicesRes.error;

    const clientMap = new Map<string, string>((clientsRes.data ?? []).map((c: any) => [c.id, c.full_name]));
    const matterMap = new Map<string, any>((mattersRes.data ?? []).map((m: any) => [m.id, m]));
    const memberSet = new Set((mmRes.data ?? []).map((r: any) => r.matter_id));
    const wallSet = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));

    const canSeeMatterChild = (matterId: string | null | undefined) => {
      if (!matterId) return true;
      if (wallSet.has(matterId)) return false;
      const m = matterMap.get(matterId);
      if (!m) return false;
      return canAccessMatterScope({
        userId: user.id,
        matter: m,
        isExplicitMember: memberSet.has(m.id),
        isEthicallyWalled: wallSet.has(m.id),
      });
    };

    const visibleMatters = (mattersRes.data ?? []).filter((m: any) => canSeeMatterChild(m.id));
    const invoices = (invoicesRes.data ?? [])
      .filter((inv: any) => canSeeMatterChild(inv.matter_id))
      .map((inv: any) => ({
        ...inv,
        client_name: clientMap.get(inv.client_id) || 'Client',
        matter_title: inv.matter_id ? (matterMap.get(inv.matter_id)?.title || null) : null,
        balance_paise: Math.max(0, Number(inv.total_amount || 0) - Number(inv.paid_amount || 0)),
      }));
    const visibleInvoiceIds = new Set(invoices.map((i: any) => i.id));
    const visiblePayments = (paymentsRes.data ?? []).filter((p: any) => visibleInvoiceIds.has(p.invoice_id));
    const visibleTimeEntries = (timeEntriesRes.data ?? []).filter((t: any) => canSeeMatterChild(t.matter_id));

    const totalBilledPaise = invoices.reduce((sum: number, i: any) => sum + Number(i.total_amount || 0), 0);
    const totalCollectedPaise = invoices.reduce((sum: number, i: any) => sum + Number(i.paid_amount || 0), 0);
    const totalOutstandingPaise = Math.max(0, totalBilledPaise - totalCollectedPaise);

    return Response.json({
      invoices,
      payments: visiblePayments,
      timeEntries: visibleTimeEntries,
      clients: clientsRes.data ?? [],
      matters: visibleMatters.map((m: any) => ({ id: m.id, title: m.title })),
      summary: {
        totalBilledPaise,
        totalCollectedPaise,
        totalOutstandingPaise,
      },
    });
  } catch (error) {
    console.error('[firm/billing/get]', error);
    return Response.json({ error: 'Unable to load firm client billing.' }, { status: 500 });
  }
}

export async function handleMutateFirmBilling(req: Request, deps: FirmBillingReportsDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();

  try {
    const body = await req.json().catch(() => ({}));
    const orgId = typeof body?.orgId === 'string' ? body.orgId.trim() : '';
    const action = typeof body?.action === 'string' ? body.action.trim() : '';
    if (!orgId || !action) return Response.json({ error: 'orgId and action are required.' }, { status: 400 });

    const requiredPerm = action === 'record_payment'
      ? 'payments.record'
      : action === 'update_invoice_status'
        ? 'billing.manage'
        : 'billing.create';

    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, requiredPerm);
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const now = new Date().toISOString();

    if (action === 'create_invoice') {
      const clientId = typeof body?.clientId === 'string' ? body.clientId.trim() : '';
      const matterId = typeof body?.matterId === 'string' && body.matterId.trim() ? body.matterId.trim() : null;
      const items = Array.isArray(body?.items) ? body.items : [];
      const taxPercent = Number(body?.taxPercent ?? 0);

      if (!clientId || items.length === 0) {
        return Response.json({ error: 'Client and at least one fee/expense line item are required.' }, { status: 400 });
      }

      const { data: clientRow } = await db
        .from('clients')
        .select('id')
        .eq('id', clientId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (!clientRow) {
        return Response.json({ error: 'Client not found in this organization.' }, { status: 400 });
      }
      if (matterId) {
        const mCheck = await assertFirmMatterAccess(db, authz.access, matterId, {
          requireMatterViewPermission: false,
        });
        if (!mCheck.allowed) {
          return Response.json({ error: mCheck.reason || 'Matter access denied.' }, { status: 403 });
        }
      }

      let subtotalPaise = 0;
      const normalizedItems = items.map((item: any) => {
        const qty = Math.max(1, Number(item.quantity || 1));
        const unitPaise = Math.max(0, Math.round(Number(item.unitAmountRupees || 0) * 100));
        const totalPaise = Math.round(qty * unitPaise);
        subtotalPaise += totalPaise;
        return {
          item_type: ['professional_fee', 'matter_fee', 'expense'].includes(item.itemType) ? item.itemType : 'professional_fee',
          description: String(item.description || 'Legal Services').trim(),
          quantity: qty,
          unit_amount_paise: unitPaise,
          total_paise: totalPaise,
        };
      });

      const taxPaise = Math.round((subtotalPaise * Math.max(0, Math.min(taxPercent, 28))) / 100);
      const totalAmount = subtotalPaise + taxPaise;
      const invoiceNumber = `INV-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`;

      const { data: invoice, error: iErr } = await db
        .from('firm_invoices')
        .insert({
          org_id: orgId,
          client_id: clientId,
          matter_id: matterId,
          invoice_number: invoiceNumber,
          subtotal_paise: subtotalPaise,
          tax_paise: taxPaise,
          total_amount: totalAmount,
          paid_amount: 0,
          due_date: typeof body?.dueDate === 'string' && body.dueDate.trim() ? body.dueDate.trim() : null,
          status: 'sent',
          notes: typeof body?.notes === 'string' ? body.notes.trim() || null : null,
          created_by: user.id,
          created_at: now,
          updated_at: now,
        })
        .select('*')
        .single();
      if (iErr) throw iErr;

      await db.from('firm_invoice_items').insert(
        normalizedItems.map((it: any) => ({ ...it, org_id: orgId, invoice_id: invoice.id })),
      );

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'firm_invoice',
        entityId: invoice.id,
        action: 'invoice.created',
        metadata: { invoiceNumber, totalAmount },
      });

      return Response.json({ invoice }, { status: 201 });
    }

    if (action === 'record_payment') {
      const invoiceId = typeof body?.invoiceId === 'string' ? body.invoiceId.trim() : '';
      const amountPaise = Math.round(Number(body?.amountRupees || 0) * 100);
      const method = typeof body?.paymentMethod === 'string' ? body.paymentMethod.trim() : 'bank_transfer';
      const reference = typeof body?.transactionReference === 'string' ? body.transactionReference.trim() || null : null;

      if (!invoiceId || amountPaise <= 0) {
        return Response.json({ error: 'Valid invoice and positive payment amount are required.' }, { status: 400 });
      }

      const { data: invoice, error: invErr } = await db
        .from('firm_invoices')
        .select('*')
        .eq('id', invoiceId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (invErr) throw invErr;
      if (!invoice) return Response.json({ error: 'Invoice not found.' }, { status: 404 });
      if (invoice.matter_id) {
        const mCheck = await assertFirmMatterAccess(db, authz.access, invoice.matter_id, {
          requireMatterViewPermission: false,
        });
        if (!mCheck.allowed) {
          return Response.json({ error: mCheck.reason || 'Access denied.' }, { status: 403 });
        }
      }

      const newPaid = Number(invoice.paid_amount || 0) + amountPaise;
      const total = Number(invoice.total_amount || 0);
      const nextStatus = newPaid >= total ? 'paid' : 'partially_paid';
      const receiptNumber = `RCPT-${Date.now().toString().slice(-6)}`;

      await db.from('firm_client_payments').insert({
        org_id: orgId,
        invoice_id: invoiceId,
        amount_paise: amountPaise,
        payment_method: method,
        transaction_reference: reference,
        receipt_number: receiptNumber,
        paid_at: now,
        recorded_by: user.id,
        created_at: now,
      });

      const { data: updated } = await db
        .from('firm_invoices')
        .update({ paid_amount: newPaid, status: nextStatus, updated_at: now })
        .eq('id', invoiceId)
        .eq('org_id', orgId)
        .select('*')
        .single();

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'firm_invoice',
        entityId: invoiceId,
        action: 'invoice.payment_recorded',
        metadata: { amountPaise, receiptNumber, nextStatus },
      });

      return Response.json({ invoice: updated, receiptNumber });
    }

    if (action === 'update_invoice_status') {
      const invoiceId = typeof body?.invoiceId === 'string' ? body.invoiceId.trim() : '';
      const nextStatus = typeof body?.status === 'string' ? body.status.trim().toLowerCase() : '';
      const allowedStatuses = new Set(['draft', 'sent', 'partially_paid', 'paid', 'overdue', 'cancelled']);
      if (!invoiceId || !allowedStatuses.has(nextStatus)) {
        return Response.json({ error: 'Valid invoiceId and invoice status are required.' }, { status: 400 });
      }

      const { data: invoice, error: invErr } = await db
        .from('firm_invoices')
        .select('id, matter_id, status')
        .eq('id', invoiceId)
        .eq('org_id', orgId)
        .maybeSingle();
      if (invErr) throw invErr;
      if (!invoice) return Response.json({ error: 'Invoice not found.' }, { status: 404 });

      if (invoice.matter_id) {
        const mCheck = await assertFirmMatterAccess(db, authz.access, invoice.matter_id, {
          requireMatterViewPermission: false,
        });
        if (!mCheck.allowed) {
          return Response.json({ error: mCheck.reason || 'Access denied.' }, { status: 403 });
        }
      }

      const { data: updated, error: updErr } = await db
        .from('firm_invoices')
        .update({ status: nextStatus, updated_at: now })
        .eq('id', invoiceId)
        .eq('org_id', orgId)
        .select('*')
        .single();
      if (updErr) throw updErr;

      await recordFirmAuditLog(db, {
        orgId,
        actorId: user.id,
        entityType: 'firm_invoice',
        entityId: invoiceId,
        action: 'invoice.status_updated',
        metadata: { previousStatus: invoice.status, nextStatus },
      });

      return Response.json({ invoice: updated });
    }

    if (action === 'add_entry') {
      const description = typeof body?.description === 'string' ? body.description.trim() : '';
      const entryType = ['fee', 'expense', 'time'].includes(body?.entryType) ? body.entryType : 'fee';
      const amountPaise = Math.round(Number(body?.amountRupees || 0) * 100);
      const clientId = typeof body?.clientId === 'string' && body.clientId.trim() ? body.clientId.trim() : null;
      const matterId = typeof body?.matterId === 'string' && body.matterId.trim() ? body.matterId.trim() : null;
      if (!description || amountPaise <= 0) {
        return Response.json({ error: 'Description and amount are required.' }, { status: 400 });
      }
      if (clientId) {
        const { data: clientRow } = await db
          .from('clients')
          .select('id')
          .eq('id', clientId)
          .eq('org_id', orgId)
          .maybeSingle();
        if (!clientRow) {
          return Response.json({ error: 'Client not found in this organization.' }, { status: 400 });
        }
      }
      if (matterId) {
        const mCheck = await assertFirmMatterAccess(db, authz.access, matterId, {
          requireMatterViewPermission: false,
        });
        if (!mCheck.allowed) {
          return Response.json({ error: mCheck.reason || 'Matter access denied.' }, { status: 403 });
        }
      }
      const { data: entry, error } = await db
        .from('firm_time_entries')
        .insert({
          org_id: orgId,
          matter_id: matterId,
          client_id: clientId,
          user_id: user.id,
          entry_type: entryType,
          description,
          amount_paise: amountPaise,
          created_at: now,
        })
        .select('*')
        .single();
      if (error) throw error;
      return Response.json({ entry }, { status: 201 });
    }

    return Response.json({ error: 'Unsupported billing action.' }, { status: 400 });
  } catch (error) {
    console.error('[firm/billing/mutate]', error);
    return Response.json({ error: 'Unable to update firm billing.' }, { status: 500 });
  }
}

/* ==================== FIRM ANALYTICS & REPORTS ==================== */

export async function handleGetFirmReports(req: Request, deps: FirmBillingReportsDeps) {
  const user = await authenticate(req, deps);
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const orgId = url.searchParams.get('orgId')?.trim() || '';
  const practiceAreaFilter = url.searchParams.get('practiceArea')?.trim().toLowerCase() || '';
  if (!orgId) return Response.json({ error: 'orgId is required.' }, { status: 400 });

  try {
    const db = deps.adminDb();
    const authz = await resolveFirmAccess(db, user.id, orgId, undefined, {
      requireActiveSubscription: false,
    });
    if (!authz.access) {
      return Response.json({ error: authz.error || 'Forbidden' }, { status: authz.status || 403 });
    }

    const perms = new Set(authz.access.permissions);

    const [clientsRes, mattersRes, draftsRes, hearingsRes, tasksRes, invoicesRes, mmRes, wallsRes] =
      await Promise.all([
        perms.has('clients.view') ? db.from('clients').select('id, created_at, status').eq('org_id', orgId) : Promise.resolve({ data: [] }),
        perms.has('matters.view') ? db.from('matters').select('*').eq('org_id', orgId) : db.from('matters').select('id, access_scope, created_by, assigned_partner, practice_area').eq('org_id', orgId),
        perms.has('drafts.view') ? db.from('drafts').select('id, matter_id, approval_status, created_at').eq('org_id', orgId) : Promise.resolve({ data: [] }),
        perms.has('hearings.view') ? db.from('hearings').select('id, matter_id, hearing_date, status').eq('org_id', orgId) : Promise.resolve({ data: [] }),
        perms.has('tasks.view') ? db.from('tasks').select('id, matter_id, assigned_to, status, due_date').eq('org_id', orgId) : Promise.resolve({ data: [] }),
        perms.has('billing.view') ? db.from('firm_invoices').select('id, matter_id, total_amount, paid_amount, status').eq('org_id', orgId) : Promise.resolve({ data: [] }),
        db.from('matter_members').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
        db.from('ethical_walls').select('matter_id').eq('org_id', orgId).eq('user_id', user.id),
      ]);

    const memberSet = new Set((mmRes.data ?? []).map((r: any) => r.matter_id));
    const wallSet = new Set((wallsRes.data ?? []).map((r: any) => r.matter_id));
    const matterMap = new Map<string, any>((mattersRes.data ?? []).map((m: any) => [m.id, m]));

    const visibleMatters = (mattersRes.data ?? [])
      .filter((m: any) =>
        canAccessFirmMatter({
          userId: user.id,
          permissions: authz.access!.permissions,
          matter: m,
          isExplicitMember: memberSet.has(m.id),
          isEthicallyWalled: wallSet.has(m.id),
        }),
      )
      .filter((m: any) => !practiceAreaFilter || String(m.practice_area || '').toLowerCase() === practiceAreaFilter);

    const isRowVisible = (r: any) => {
      if (!r.matter_id) return true;
      if (wallSet.has(r.matter_id)) return false;
      const m = matterMap.get(r.matter_id);
      if (!m) return false;
      return canAccessMatterScope({
        userId: user.id,
        matter: m,
        isExplicitMember: memberSet.has(m.id),
        isEthicallyWalled: wallSet.has(m.id),
      });
    };

    const visibleDrafts = (draftsRes.data ?? []).filter(isRowVisible);
    const visibleHearings = (hearingsRes.data ?? []).filter(isRowVisible);
    const visibleTasks = (tasksRes.data ?? []).filter(isRowVisible);

    const byPracticeArea: Record<string, number> = {};
    for (const m of visibleMatters) {
      const area = m.practice_area || 'General';
      byPracticeArea[area] = (byPracticeArea[area] || 0) + 1;
    }

    const invoices = (invoicesRes.data ?? []).filter(isRowVisible);
    const totalRevenuePaise = invoices.reduce((s: number, i: any) => s + Number(i.paid_amount || 0), 0);
    const outstandingPaise = invoices.reduce(
      (s: number, i: any) => s + Math.max(0, Number(i.total_amount || 0) - Number(i.paid_amount || 0)),
      0,
    );

    return Response.json({
      reports: {
        totalClients: perms.has('clients.view') ? (clientsRes.data ?? []).length : null,
        totalMatters: perms.has('matters.view') ? visibleMatters.length : null,
        activeMatters: perms.has('matters.view')
          ? visibleMatters.filter((m: any) => !['closed', 'archived'].includes(String(m.status || '').toLowerCase())).length
          : null,
        closedMatters: perms.has('matters.view')
          ? visibleMatters.filter((m: any) => String(m.status || '').toLowerCase() === 'closed').length
          : null,
        mattersByPracticeArea: perms.has('matters.view') ? byPracticeArea : null,
        draftsGenerated: perms.has('drafts.view') ? visibleDrafts.length : null,
        draftsPendingReview: perms.has('drafts.view')
          ? visibleDrafts.filter((d: any) => (d.approval_status || 'DRAFT') === 'IN_REVIEW').length
          : null,
        draftsApproved: perms.has('drafts.view')
          ? visibleDrafts.filter((d: any) => ['APPROVED', 'FINALIZED'].includes(d.approval_status)).length
          : null,
        upcomingHearings: perms.has('hearings.view')
          ? visibleHearings.filter((h: any) => h.status !== 'cancelled' && h.status !== 'completed').length
          : null,
        pendingTasks: perms.has('tasks.view')
          ? visibleTasks.filter((t: any) => t.status !== 'completed').length
          : null,
        totalRevenuePaise: perms.has('billing.view') ? totalRevenuePaise : null,
        outstandingPaise: perms.has('billing.view') ? outstandingPaise : null,
      },
    });
  } catch (error) {
    console.error('[firm/reports/get]', error);
    return Response.json({ error: 'Unable to load reports.' }, { status: 500 });
  }
}
