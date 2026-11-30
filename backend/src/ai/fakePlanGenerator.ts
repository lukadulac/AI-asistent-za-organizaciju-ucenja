import type {
	PlanGenerator,
	PlanGeneratorInput,
	PlanProposal,
	PlanTaskInput,
	Priority,
	ProposedActivity,
} from "./planGenerator.js";

const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

// Zakasneli prvo, pa raniji rok, pa veći prioritet, pa manji id
function compareTasks(a: PlanTaskInput, b: PlanTaskInput) {
	if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
	if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
	if (a.priority !== b.priority) return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
	return a.id - b.id;
}

// Predvidiv "AI" bez mreže: svaki zadatak redom popunjava dane od početka perioda,
// do slobodnog vremena dana i nikad posle svog roka (zakasneli mogu bilo gde)
export const fakePlanGenerator: PlanGenerator = {
	async generatePlan(input: PlanGeneratorInput): Promise<PlanProposal> {
		const freeMinutes = new Map(input.days.map((d) => [d.date, d.availableMinutes]));
		const activities: ProposedActivity[] = [];

		for (const task of [...input.tasks].sort(compareTasks)) {
			let remaining = task.estimatedMinutes;

			for (const { date } of input.days) {
				if (remaining === 0) break;
				if (!task.isOverdue && date > task.dueDate) break;

				const free = freeMinutes.get(date)!;
				if (free === 0) continue;

				const minutes = Math.min(free, remaining);
				activities.push({ date, taskId: task.id, durationMinutes: minutes, note: task.title });
				freeMinutes.set(date, free - minutes);
				remaining -= minutes;
			}
		}

		return {
			summary: "Plan je napravljen automatski (test režim): zadaci su raspoređeni po roku i prioritetu.",
			activities,
		};
	},
};
