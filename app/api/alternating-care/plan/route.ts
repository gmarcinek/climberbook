import {
  applyCareAssignments,
  CareEventValidationError,
  type CareAssignment,
} from '@/lib/server/care-event-range-repository';
import { getExperimentalActorId } from '@/lib/server/experimental-actor';
import { queryPostgres, withPostgresTransaction } from '@/lib/server/postgres';
import { caregiverBackground } from '@utils/caregiverColors';

export const runtime = 'nodejs';

type Phase = {
  caregiverId: string;
  days: number;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const addDays = (date: string, amount: number) => {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
};

export async function GET(request: Request) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== 'string') return actorId;
  const result = await queryPostgres<{
    start_date: string;
    end_date: string;
    phases: Phase[];
  }>(
    `select start_date, end_date, phases
     from care_plans
     where owner_user_id = $1
     order by updated_at desc
     limit 1`,
    [actorId]
  );
  const plan = result.rows[0];
  return Response.json({
    plan: plan
      ? {
          startDate: plan.start_date,
          endDate: plan.end_date,
          phases: plan.phases,
        }
      : null,
  });
}

export async function PUT(request: Request) {
  const actorId = await getExperimentalActorId(request);
  if (typeof actorId !== 'string') return actorId;
  const body = (await request.json()) as {
    startDate?: string;
    endDate?: string;
    phases?: Phase[];
    wardIds?: unknown[];
  };
  if (
    !body.startDate ||
    !body.endDate ||
    !DATE_PATTERN.test(body.startDate) ||
    !DATE_PATTERN.test(body.endDate) ||
    body.endDate <= body.startDate ||
    !Array.isArray(body.phases) ||
    body.phases.length === 0
  ) {
    return Response.json({ error: 'Nieprawidłowy plan opieki.' }, { status: 400 });
  }
  const startDate = body.startDate;
  const endDate = body.endDate;

  const phases = body.phases.filter(
    (phase) =>
      typeof phase.caregiverId === 'string' &&
      phase.caregiverId.length <= 256 &&
      Number.isInteger(phase.days) &&
      phase.days >= 1 &&
      phase.days <= 31
  );
  if (phases.length !== body.phases.length) {
    return Response.json(
      { error: 'Każdy etap musi mieć opiekuna i 1–31 dni.' },
      { status: 400 }
    );
  }

  const days = Math.round(
    (Date.parse(`${endDate}T00:00:00Z`) -
      Date.parse(`${startDate}T00:00:00Z`)) /
      86_400_000
  ) + 1;
  if (days < 1 || days > 3660) {
    return Response.json(
      { error: 'Zakres planu może mieć od 1 dnia do 10 lat.' },
      { status: 400 }
    );
  }

  const cycleDays = phases.reduce((sum, phase) => sum + phase.days, 0);
  if (cycleDays < 1) {
    return Response.json({ error: 'Cykl jest pusty.' }, { status: 400 });
  }
  const wardIds = Array.isArray(body.wardIds)
    ? [...new Set(body.wardIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
    : [];
  const scopes: Array<string | null> = wardIds.length ? wardIds : [null];
  const assignments: CareAssignment[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const date = addDays(startDate, offset);
    let cycleOffset = offset % cycleDays;
    const phase =
      phases.find((item) => {
        if (cycleOffset < item.days) return true;
        cycleOffset -= item.days;
        return false;
      }) ?? phases[0];
    for (const wardId of scopes) {
      assignments.push({
        date,
        subjectId: phase.caregiverId,
        wardId,
        style: {
          background: phase.caregiverId.startsWith('self:')
            ? undefined
            : caregiverBackground(phase.caregiverId),
          color: '#ffffff',
        } as CareAssignment['style'],
      });
    }
  }

  try {
    await withPostgresTransaction(async (client) => {
      await client.query(
        `
          insert into care_plans(owner_user_id, start_date, end_date, phases)
          values ($1, $2, $3, $4::jsonb)
          on conflict (owner_user_id)
          do update set
            start_date = excluded.start_date,
            end_date = excluded.end_date,
            phases = excluded.phases,
            updated_at = now()
        `,
        [actorId, startDate, endDate, JSON.stringify(phases)]
      );
      await applyCareAssignments(client, actorId, assignments);
    });
  } catch (error) {
    if (error instanceof CareEventValidationError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }

  return Response.json({ ok: true });
}
