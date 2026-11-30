import { z } from "zod";
import type { PlanGeneratorInput, PlanProposal } from "../ai/planGenerator.js";

const MAX_ACTIVITIES = 500;
const MAX_ACTIVITIES_PER_DAY = 255; // sort_order je TINYINT UNSIGNED
const MAX_SUMMARY_LENGTH = 1000;
const MAX_NOTE_LENGTH = 255;

// Oblik koji AI mora da vrati; tipove ne verujemo dok ih ne proverimo
const proposalShape = z.strictObject({
	summary: z.string(),
	activities: z
		.array(
			z.strictObject({
				date: z.iso.date(),
				taskId: z.number().int(),
				durationMinutes: z.number().int().min(1),
				note: z.string().nullable().optional(),
			}),
		)
		.max(MAX_ACTIVITIES),
});

export type ProposalCheck =
	| { ok: true; proposal: PlanProposal }
	| { ok: false; reason: string };

// Proverava predlog AI-ja prema pravilima iz speca i vraća ga sređenog (skraćen tekst, beleške).
// Ne baca grešku: pozivalac odlučuje da li ponavlja poziv.
export function checkProposal(raw: unknown, input: PlanGeneratorInput): ProposalCheck {
	const parsed = proposalShape.safeParse(raw);
	if (!parsed.success) {
		return { ok: false, reason: `neispravan oblik: ${parsed.error.issues[0]?.message}` };
	}

	const freeByDate = new Map(input.days.map((d) => [d.date, d.availableMinutes]));
	const tasksById = new Map(input.tasks.map((t) => [t.id, t]));
	const minutesByDate = new Map<string, number>();
	const countByDate = new Map<string, number>();
	const minutesByTask = new Map<number, number>();

	for (const a of parsed.data.activities) {
		const free = freeByDate.get(a.date);
		if (free === undefined) {
			return { ok: false, reason: `datum ${a.date} je van perioda` };
		}
		if (free === 0) {
			return { ok: false, reason: `dan ${a.date} nema slobodnog vremena` };
		}

		const task = tasksById.get(a.taskId);
		if (!task) {
			return { ok: false, reason: `zadatak ${a.taskId} nije poslat` };
		}
		if (!task.isOverdue && a.date > task.dueDate) {
			return { ok: false, reason: `zadatak ${a.taskId} je planiran posle roka (${a.date})` };
		}

		minutesByDate.set(a.date, (minutesByDate.get(a.date) ?? 0) + a.durationMinutes);
		countByDate.set(a.date, (countByDate.get(a.date) ?? 0) + 1);
		minutesByTask.set(a.taskId, (minutesByTask.get(a.taskId) ?? 0) + a.durationMinutes);
	}

	for (const [date, minutes] of minutesByDate) {
		if (minutes > freeByDate.get(date)!) {
			return { ok: false, reason: `dan ${date} je prepunjen (${minutes} > ${freeByDate.get(date)} min)` };
		}
		if (countByDate.get(date)! > MAX_ACTIVITIES_PER_DAY) {
			return { ok: false, reason: `dan ${date} ima previše aktivnosti` };
		}
	}
	for (const [taskId, minutes] of minutesByTask) {
		if (minutes > tasksById.get(taskId)!.estimatedMinutes) {
			return { ok: false, reason: `zadatak ${taskId} ima više minuta od procene` };
		}
	}

	return {
		ok: true,
		proposal: {
			summary: parsed.data.summary.trim().slice(0, MAX_SUMMARY_LENGTH),
			activities: parsed.data.activities.map((a) => ({
				date: a.date,
				taskId: a.taskId,
				durationMinutes: a.durationMinutes,
				// Prazna beleška → naslov zadatka, da tekst ostane i kad se zadatak obriše
				note: (a.note?.trim() || tasksById.get(a.taskId)!.title).slice(0, MAX_NOTE_LENGTH),
			})),
		},
	};
}
