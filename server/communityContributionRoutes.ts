import type { Express, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';

export function registerCommunityContributionRoutes(
  app: Express,
  deps: {
    getSupabaseClient: () => SupabaseClient | null;
    verifyFirebaseUser: (req: Request) => Promise<any | null>;
    isAdminUser: (supabase: SupabaseClient, user: any) => Promise<boolean>;
    requireAdmin: (req: Request, res: Response) => Promise<{ supabase: SupabaseClient; user: any } | null>;
    writeAuditLog: (supabase: SupabaseClient, user: any, action: string, entityType: string, entityId: string | null, metadata?: Record<string, unknown>) => Promise<void>;
    cleanStr: (val: unknown, maxLen: number) => string;
    cleanNullableStr: (val: unknown, maxLen: number) => string | null;
    cleanSafeUrl: (val: unknown) => string | null;
  }
) {
  const {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl,
  } = deps;

  // 1. List contributions (members see their own; admins see all)
  app.get('/api/historical-db/contributions', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });

    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to view contributions.' });

    const admin = await isAdminUser(supabase, user);

    let query = supabase.from('historical_contributions').select('*').order('created_at', { ascending: false });
    if (!admin) {
      query = query.eq('contributor_user_id', user.uid);
    }

    const { data, error } = await query.limit(200);
    if (error) {
      // If table doesn't exist yet, return empty list gracefully
      return res.json({ contributions: [], admin });
    }

    return res.json({ contributions: data || [], admin });
  });

  // 2. Submit a new historical record, document, or transcription
  app.post('/api/historical-db/contributions', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });

    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to submit historical records.' });

    const {
      moduleType,
      fullName,
      firstName,
      middleName,
      surname,
      maidenName,
      birthDate,
      birthPlace,
      deathDate,
      deathPlace,
      eventDate,
      eventLocation,
      sourceTitle,
      sourceUrl,
      originalLocation,
      licensingInfo,
      transcript,
      documentData,
    } = req.body || {};

    const cleanFullName = cleanStr(fullName, 140);
    const cleanSourceTitle = cleanStr(sourceTitle, 200);
    const cleanOriginalLocation = cleanStr(originalLocation, 200);
    const cleanLicensing = cleanStr(licensingInfo, 200);

    if (!cleanFullName) {
      return res.status(400).json({ error: 'Full name is required for historical record submission.' });
    }
    if (!cleanSourceTitle) {
      return res.status(400).json({ error: 'Source name / title is required.' });
    }
    if (!cleanOriginalLocation) {
      return res.status(400).json({ error: 'Original location or repository reference is required.' });
    }
    if (!cleanLicensing) {
      return res.status(400).json({ error: 'Licensing and authorization information is required.' });
    }

    // Duplicate detection: prevent duplicate submissions with identical name and source
    const { data: existingDup } = await supabase
      .from('historical_contributions')
      .select('id, status')
      .eq('full_name', cleanFullName)
      .eq('source_title', cleanSourceTitle)
      .in('status', ['pending', 'approved'])
      .maybeSingle();

    if (existingDup) {
      return res.status(409).json({
        error: `A submission for "${cleanFullName}" with source "${cleanSourceTitle}" is already recorded (status: ${existingDup.status}). Duplicate submissions are prevented.`,
      });
    }

    const payload = {
      contributor_user_id: user.uid,
      contributor_name: cleanStr(user.name || user.email || 'Heritage Ledger Member', 100),
      module_type: cleanStr(moduleType, 50) || 'ancestor',
      full_name: cleanFullName,
      first_name: cleanNullableStr(firstName, 60),
      middle_name: cleanNullableStr(middleName, 60),
      surname: cleanNullableStr(surname, 60),
      maiden_name: cleanNullableStr(maidenName, 60),
      birth_date: cleanNullableStr(birthDate, 40),
      birth_place: cleanNullableStr(birthPlace, 120),
      death_date: cleanNullableStr(deathDate, 40),
      death_place: cleanNullableStr(deathPlace, 120),
      event_date: cleanNullableStr(eventDate, 40),
      event_location: cleanNullableStr(eventLocation, 120),
      source_title: cleanSourceTitle,
      source_url: cleanSafeUrl(sourceUrl),
      original_location: cleanOriginalLocation,
      licensing_info: cleanLicensing,
      transcript: cleanNullableStr(transcript, 5000),
      document_data: cleanNullableStr(documentData, 2000000), // Base64 or URL
      status: 'pending',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('historical_contributions')
      .insert(payload)
      .select('*')
      .single();

    if (error) {
      return res.status(500).json({ error: 'Failed to save contribution. Please verify database schema.' });
    }

    await writeAuditLog(supabase, user, 'submit_contribution', 'historical_contributions', data.id, {
      fullName: cleanFullName,
      sourceTitle: cleanSourceTitle,
    });

    return res.status(201).json({ contribution: data, message: 'Contribution submitted successfully and placed in admin review queue.' });
  });

  // 3. Edit Contribution (members can edit pending/correction records; admins can edit any)
  app.put('/api/historical-db/contributions/:id', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });

    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to edit contributions.' });

    const admin = await isAdminUser(supabase, user);
    const contributionId = req.params.id;

    const { data: existing, error: fetchErr } = await supabase
      .from('historical_contributions')
      .select('*')
      .eq('id', contributionId)
      .maybeSingle();

    if (fetchErr || !existing) {
      return res.status(404).json({ error: 'Contribution not found.' });
    }

    if (!admin && existing.contributor_user_id !== user.uid) {
      return res.status(403).json({ error: 'You can only edit your own contributions.' });
    }

    const {
      fullName,
      birthDate,
      birthPlace,
      deathDate,
      deathPlace,
      sourceTitle,
      sourceUrl,
      originalLocation,
      licensingInfo,
      transcript,
    } = req.body || {};

    const cleanFullName = cleanStr(fullName || existing.full_name, 140);
    const cleanSourceTitle = cleanStr(sourceTitle || existing.source_title, 200);
    const cleanOriginalLocation = cleanStr(originalLocation || existing.original_location, 200);
    const cleanLicensing = cleanStr(licensingInfo || existing.licensing_info, 200);

    const updatePayload: Record<string, unknown> = {
      full_name: cleanFullName,
      birth_date: cleanNullableStr(birthDate !== undefined ? birthDate : existing.birth_date, 40),
      birth_place: cleanNullableStr(birthPlace !== undefined ? birthPlace : existing.birth_place, 120),
      death_date: cleanNullableStr(deathDate !== undefined ? deathDate : existing.death_date, 40),
      death_place: cleanNullableStr(deathPlace !== undefined ? deathPlace : existing.death_place, 120),
      source_title: cleanSourceTitle,
      source_url: cleanSafeUrl(sourceUrl !== undefined ? sourceUrl : existing.source_url),
      original_location: cleanOriginalLocation,
      licensing_info: cleanLicensing,
      transcript: cleanNullableStr(transcript !== undefined ? transcript : existing.transcript, 5000),
      updated_at: new Date().toISOString(),
    };

    if (existing.status === 'needs_correction' && !admin) {
      updatePayload.status = 'pending'; // re-submit for review
    }

    const { data: updated, error: updateErr } = await supabase
      .from('historical_contributions')
      .update(updatePayload)
      .eq('id', contributionId)
      .select('*')
      .single();

    if (updateErr) {
      return res.status(500).json({ error: 'Failed to update contribution.' });
    }

    await writeAuditLog(supabase, user, 'edit_contribution', 'historical_contributions', contributionId, {
      fullName: cleanFullName,
      sourceTitle: cleanSourceTitle,
    });

    return res.json({ contribution: updated, message: 'Contribution updated successfully.' });
  });

  // 3. Admin Review (Approve, Reject, Request Correction)
  app.patch('/api/historical-db/contributions/:id/review', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const contributionId = req.params.id;

    const { status, adminNotes, publishToDatabase } = req.body || {};
    if (!['approved', 'rejected', 'needs_correction'].includes(status)) {
      return res.status(400).json({ error: 'Invalid review status.' });
    }

    const { data: existing, error: fetchErr } = await supabase
      .from('historical_contributions')
      .select('*')
      .eq('id', contributionId)
      .maybeSingle();

    if (fetchErr || !existing) {
      return res.status(404).json({ error: 'Contribution not found.' });
    }

    const { data: updated, error: updateErr } = await supabase
      .from('historical_contributions')
      .update({
        status,
        admin_notes: cleanNullableStr(adminNotes, 500),
        updated_at: new Date().toISOString(),
      })
      .eq('id', contributionId)
      .select('*')
      .single();

    if (updateErr) {
      return res.status(500).json({ error: 'Failed to update contribution status.' });
    }

    let publishedRecordId: string | null = null;

    // If approved and publish requested, insert into historical_records
    if (status === 'approved' && (publishToDatabase !== false)) {
      const birthYear = existing.birth_date ? parseInt(existing.birth_date.slice(0, 4), 10) || null : null;
      const deathYear = existing.death_date ? parseInt(existing.death_date.slice(0, 4), 10) || null : null;

      const recordPayload = {
        module_type: existing.module_type,
        subtype: 'community_contribution',
        full_name: existing.full_name,
        first_name: existing.first_name,
        middle_name: existing.middle_name,
        surname: existing.surname,
        maiden_name: existing.maiden_name,
        birth_date: existing.birth_date,
        birth_year: birthYear,
        birth_place: existing.birth_place,
        death_date: existing.death_date,
        death_year: deathYear,
        death_place: existing.death_place,
        event_date: existing.event_date,
        event_location: existing.event_location,
        source_title: `${existing.source_title} (Contributed by ${existing.contributor_name})`,
        source_url: existing.source_url,
        reference_code: `CONTRIB-${existing.id.slice(0, 8).toUpperCase()}`,
        transcript: existing.transcript || `Contributed by member ${existing.contributor_name} under license: ${existing.licensing_info}`,
        is_public: true,
        is_living: false,
        is_private: false,
      };

      // Duplicate prevention: check if record already exists in historical_records
      const { data: existingRec } = await supabase
        .from('historical_records')
        .select('id')
        .eq('full_name', existing.full_name)
        .eq('source_title', `${existing.source_title} (Contributed by ${existing.contributor_name})`)
        .maybeSingle();

      if (existingRec) {
        publishedRecordId = existingRec.id;
      } else {
        const { data: insertedRec, error: insertRecErr } = await supabase
          .from('historical_records')
          .insert(recordPayload)
          .select('id')
          .single();

        if (!insertRecErr && insertedRec) {
          publishedRecordId = insertedRec.id;
        }
      }
    }

    await writeAuditLog(supabase, user, 'review_contribution', 'historical_contributions', contributionId, {
      status,
      publishedRecordId,
    });

    return res.json({ contribution: updated, publishedRecordId });
  });

  // 4. Contributor Leaderboard / Credits
  app.get('/api/historical-db/contributors/leaderboard', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });

    const { data, error } = await supabase
      .from('historical_contributions')
      .select('contributor_name, contributor_user_id, status, created_at')
      .eq('status', 'approved');

    if (error || !data) {
      return res.json({ leaderboard: [] });
    }

    const counts: Record<string, { name: string; approvedCount: number; lastSubmitted: string }> = {};
    for (const row of data) {
      const uid = row.contributor_user_id;
      if (!counts[uid]) {
        counts[uid] = { name: row.contributor_name || 'Member', approvedCount: 0, lastSubmitted: row.created_at };
      }
      counts[uid].approvedCount++;
      if (row.created_at > counts[uid].lastSubmitted) {
        counts[uid].lastSubmitted = row.created_at;
      }
    }

    const leaderboard = Object.values(counts).sort((a, b) => b.approvedCount - a.approvedCount);
    return res.json({ leaderboard });
  });
}
