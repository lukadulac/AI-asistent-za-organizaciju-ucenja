import { env } from "../config/env.js";
import { fakePlanGenerator } from "./fakePlanGenerator.js";

export type Priority = "low" | "medium" | "high";

// Zadatak kakav ide AI-ju: bez opisa i bez podataka o korisniku
export type PlanTaskInput = {
	id: number;
	title: string;
	subjectName: string;
	dueDate: string;
	priority: Priority;
	estimatedMinutes: number;
	isOverdue: boolean;
};

export type PlanGeneratorInput = {
	today: string;
	periodStart: string;
	periodEnd: string;
	days: { date: string; availableMinutes: number }[];
	tasks: PlanTaskInput[];
};

export type ProposedActivity = {
	date: string;
	taskId: number;
	durationMinutes: number;
	note: string | null;
};

export type PlanProposal = {
	summary: string;
	activities: ProposedActivity[];
};

// Svaki AI servis (fake, Gemini, ...) implementira samo ovo
export interface PlanGenerator {
	generatePlan(input: PlanGeneratorInput): Promise<PlanProposal>;
}

export function getPlanGenerator(): PlanGenerator {
	switch (env.AI_PROVIDER) {
		case "fake":
			return fakePlanGenerator;
	}
}
