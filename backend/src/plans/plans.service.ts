import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { inTransaction, pool } from "../db/pool.js";
import { HttpError } from "../utils/HttpError.js";
import { eachDay, todayUtc } from "../utils/dates.js";
import { getPlanGenerator } from "../ai/planGenerator.js";
import { AiInvalidResponseError, AiUnavailableError } from "../ai/errors.js";
import type { PlanGeneratorInput, PlanProposal, PlanTaskInput, Priority, ProposedActivity } from "../ai/planGenerator.js";
import { checkProposal } from "./plans.proposal.js";
import type { PlanCreateInput } from "./plans.schemas.js";

const MAX_TASKS_FOR_AI = 100;
const AI_ATTEMPTS = 2;

const planNotFound = () => new HttpError(404, "PLAN_NOT_FOUND", "Plan nije pronađen.");

// "2026-12-01" → "01.12."
const shortDate = (date: string) => `${date.slice(8, 10)}.${date.slice(5, 7)}.`;

async function loadOpenTasks(userId: number): Promise<PlanTaskInput[]> {
	const [rows] = await pool.execute<RowDataPacket[]>(
		`SELECT t.id, t.title, s.name AS subjectName, t.due_date AS dueDate, t.priority,
		        t.estimated_minutes AS estimatedMinutes, (t.due_date < UTC_DATE()) AS isOverdue
		 FROM tasks t
		 JOIN subjects s ON s.id = t.subject_id
		 WHERE t.user_id = ? AND t.status = 'todo'
		 ORDER BY t.due_date, t.id`,
		[userId],
	);
	return rows.map((row) => ({
		id: row.id as number,
		title: row.title as string,
		subjectName: row.subjectName as string,
		dueDate: row.dueDate as string,
		priority: row.priority as Priority,
		estimatedMinutes: row.estimatedMinutes as number,
		isOverdue: row.isOverdue === 1,
	}));
}

// Izvodljiv = svaki otvoren zadatak sa rokom do kraja perioda ima dovoljno isplaniranih minuta
// do svog roka (zakasneli: bilo gde u periodu). Zadaci sa rokom posle perioda se ne računaju.
export function computeIsFeasible(
	openTasks: PlanTaskInput[],
	activities: { date: string; taskId: number | null; durationMinutes: number }[],
	periodEnd: string,
) {
	return openTasks
		.filter((task) => task.dueDate <= periodEnd)
		.every((task) => {
			const planned = activities
				.filter((a) => a.taskId === task.id && (task.isOverdue || a.date <= task.dueDate))
				.reduce((sum, a) => sum + a.durationMinutes, 0);
			return planned >= task.estimatedMinutes;
		});
}

// Predlog se proverava pre čuvanja; neispravan se ponavlja jednom, pa 502 (ništa se ne čuva)
async function generateValidProposal(input: PlanGeneratorInput): Promise<PlanProposal> {
	const generator = getPlanGenerator();

	for (let attempt = 1; attempt <= AI_ATTEMPTS; attempt++) {
		let raw: unknown;
		try {
			raw = await generator.generatePlan(input);
		} catch (err) {
			if (err instanceof AiUnavailableError) {
				throw new HttpError(503, "AI_UNAVAILABLE", "AI servis trenutno nije dostupan, pokušajte kasnije.");
			}
			if (!(err instanceof AiInvalidResponseError)) throw err;
			console.warn(`AI predlog odbijen (pokušaj ${attempt}): ${err.message}`);
			continue;
		}

		const check = checkProposal(raw, input);
		if (check.ok) return check.proposal;
		console.warn(`AI predlog odbijen (pokušaj ${attempt}): ${check.reason}`);
	}

	throw new HttpError(502, "AI_INVALID_RESPONSE", "AI je vratio neispravan plan. Pokušajte ponovo.");
}

export async function createPlan(userId: number, input: PlanCreateInput) {
	const { periodStart, periodEnd } = input;
	const name = input.name ?? `Plan ${shortDate(periodStart)}–${shortDate(periodEnd)}`;

	const minutesByDate = new Map(input.availability.map((a) => [a.date, a.minutes]));
	const days = eachDay(periodStart, periodEnd).map((date) => ({
		date,
		availableMinutes: minutesByDate.get(date) ?? 0,
	}));

	const openTasks = await loadOpenTasks(userId);
	if (openTasks.length === 0) {
		throw new HttpError(422, "NO_OPEN_TASKS", "Nemate otvorenih zadataka za planiranje.");
	}

	// AI poziv je van transakcije: može da traje sekundama
	const proposal = await generateValidProposal({
		today: todayUtc(),
		periodStart,
		periodEnd,
		days,
		tasks: openTasks.slice(0, MAX_TASKS_FOR_AI),
	});

	const isFeasible = computeIsFeasible(openTasks, proposal.activities, periodEnd);

	const planId = await inTransaction(async (connection) => {
		const [result] = await connection.execute<ResultSetHeader>(
			`INSERT INTO plans (user_id, name, period_start, period_end, ai_summary, is_feasible)
			 VALUES (?, ?, ?, ?, ?, ?)`,
			[userId, name, periodStart, periodEnd, proposal.summary, isFeasible],
		);
		const id = result.insertId;

		await connection.execute(
			`INSERT INTO plan_availability (plan_id, day, available_minutes)
			 VALUES ${days.map(() => "(?, ?, ?)").join(", ")}`,
			days.flatMap((d) => [id, d.date, d.availableMinutes]),
		);

		if (proposal.activities.length > 0) {
			await connection.execute(
				`INSERT INTO plan_activities (plan_id, task_id, activity_date, duration_minutes, note, sort_order)
				 VALUES ${proposal.activities.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}`,
				withSortOrder(proposal.activities).flatMap((a) => [
					id, a.taskId, a.date, a.durationMinutes, a.note, a.sortOrder,
				]),
			);
		}

		return id;
	});

	return getPlan(userId, planId);
}

// Redosled u danu = redosled u kom je AI naveo aktivnosti (0, 1, 2 ... za svaki dan posebno)
function withSortOrder(activities: ProposedActivity[]) {
	const nextOrder = new Map<string, number>();
	return activities.map((a) => {
		const sortOrder = nextOrder.get(a.date) ?? 0;
		nextOrder.set(a.date, sortOrder + 1);
		return { ...a, sortOrder };
	});
}

export async function listPlans(userId: number) {
	const [rows] = await pool.execute<RowDataPacket[]>(
		`SELECT id, name, period_start AS periodStart, period_end AS periodEnd,
		        is_feasible AS isFeasible, created_at AS createdAt
		 FROM plans
		 WHERE user_id = ?
		 ORDER BY created_at DESC, id DESC`,
		[userId],
	);
	return rows.map((row) => ({
		id: row.id as number,
		name: row.name as string,
		periodStart: row.periodStart as string,
		periodEnd: row.periodEnd as string,
		isFeasible: row.isFeasible === 1,
		createdAt: row.createdAt as Date,
	}));
}

export async function getPlan(userId: number, planId: number) {
	const [plans] = await pool.execute<RowDataPacket[]>(
		`SELECT id, name, period_start AS periodStart, period_end AS periodEnd,
		        is_feasible AS isFeasible, ai_summary AS aiSummary, created_at AS createdAt
		 FROM plans
		 WHERE id = ? AND user_id = ?`,
		[planId, userId],
	);
	if (plans.length === 0) {
		throw planNotFound();
	}
	const plan = plans[0]!;

	const [availability] = await pool.execute<RowDataPacket[]>(
		`SELECT day, available_minutes AS availableMinutes
		 FROM plan_availability
		 WHERE plan_id = ?
		 ORDER BY day`,
		[planId],
	);

	// LEFT JOIN: obrisan zadatak ostavlja aktivnost sa task_id = NULL i njenom beleškom
	const [activities] = await pool.execute<RowDataPacket[]>(
		`SELECT a.id, a.activity_date AS date, a.duration_minutes AS durationMinutes, a.note,
		        a.sort_order AS sortOrder, t.id AS taskId, t.title AS taskTitle,
		        s.id AS subjectId, s.name AS subjectName
		 FROM plan_activities a
		 LEFT JOIN tasks t ON t.id = a.task_id
		 LEFT JOIN subjects s ON s.id = t.subject_id
		 WHERE a.plan_id = ?
		 ORDER BY a.activity_date, a.sort_order, a.id`,
		[planId],
	);

	const days = availability.map((day) => {
		const dayActivities = activities
			.filter((a) => a.date === day.day)
			.map((a) => ({
				id: a.id as number,
				task:
					a.taskId === null
						? null
						: {
								id: a.taskId as number,
								title: a.taskTitle as string,
								subject: { id: a.subjectId as number, name: a.subjectName as string },
							},
				durationMinutes: a.durationMinutes as number,
				note: a.note as string | null,
				sortOrder: a.sortOrder as number,
			}));

		return {
			date: day.day as string,
			availableMinutes: day.availableMinutes as number,
			plannedMinutes: dayActivities.reduce((sum, a) => sum + a.durationMinutes, 0),
			activities: dayActivities,
		};
	});

	return {
		id: plan.id as number,
		name: plan.name as string,
		periodStart: plan.periodStart as string,
		periodEnd: plan.periodEnd as string,
		isFeasible: plan.isFeasible === 1,
		aiSummary: plan.aiSummary as string | null,
		createdAt: plan.createdAt as Date,
		days,
	};
}

// Dostupnost i aktivnosti briše baza (ON DELETE CASCADE); zadaci ostaju
export async function deletePlan(userId: number, planId: number) {
	const [result] = await pool.execute<ResultSetHeader>(
		"DELETE FROM plans WHERE id = ? AND user_id = ?",
		[planId, userId],
	);
	if (result.affectedRows === 0) {
		throw planNotFound();
	}
}
