// Alati samo za testove taskova.
// Taskovi se prave preko API-ja; baza se koristi samo za pripremu stanja koje API ne nudi
// (npr. stari created_at / completed_at) i za proveru da se nešto nije promenilo.
import assert from "node:assert/strict";
import type { RowDataPacket } from "mysql2";
import { api, db } from "../helpers.js";

export { createSubject } from "../subjects/helpers.js";
export { INVALID_IDS } from "../subjects/helpers.js";

export type TaskDto = {
	id: number;
	subject: { id: number; name: string };
	title: string;
	description: string | null;
	dueDate: string;
	priority: "low" | "medium" | "high";
	estimatedMinutes: number;
	status: "todo" | "done";
	completedAt: string | null;
	isOverdue: boolean;
	createdAt: string;
	updatedAt: string;
};

export type TaskInput = {
	subjectId: number;
	title: string;
	description?: string | null;
	dueDate: string;
	priority: "low" | "medium" | "high";
	estimatedMinutes: number;
};

// Datum (UTC) pomeren za n dana od danas, u formatu YYYY-MM-DD
export function daysFromToday(n: number) {
	const d = new Date();
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
}

export function validTaskBody(subjectId: number, overrides: Partial<TaskInput> = {}): TaskInput {
	return {
		subjectId,
		title: "Pročitati poglavlje 3",
		dueDate: daysFromToday(7),
		priority: "medium",
		estimatedMinutes: 60,
		...overrides,
	};
}

export async function createTask(
	token: string,
	subjectId: number,
	overrides: Partial<TaskInput> = {},
): Promise<TaskDto> {
	const res = await api("POST", "/tasks", { token, body: validTaskBody(subjectId, overrides) });
	if (res.status !== 201) throw new Error(`Kreiranje taska nije uspelo: ${res.status} ${res.text}`);
	return res.body.data.task;
}

export async function patchTask(token: string, id: number, body: unknown) {
	return api("PATCH", `/tasks/${id}`, { token, body });
}

export async function listTasks(token: string, query: Record<string, string | number> = {}) {
	const params = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
	const qs = params.toString();
	return api("GET", `/tasks${qs ? `?${qs}` : ""}`, { token });
}

export function titles(res: { body: any }) {
	return res.body.data.tasks.map((t: TaskDto) => t.title);
}

export async function getTaskRow(id: number) {
	const [rows] = await db().execute<RowDataPacket[]>("SELECT * FROM tasks WHERE id = ?", [id]);
	return rows[0];
}

export async function setTaskTimestamps(
	id: number,
	values: { createdAt?: string; completedAt?: string },
) {
	if (values.createdAt) {
		await db().execute("UPDATE tasks SET created_at = ? WHERE id = ?", [values.createdAt, id]);
	}
	if (values.completedAt) {
		await db().execute("UPDATE tasks SET completed_at = ? WHERE id = ?", [values.completedAt, id]);
	}
}

const TASK_KEYS = [
	"completedAt",
	"createdAt",
	"description",
	"dueDate",
	"estimatedMinutes",
	"id",
	"isOverdue",
	"priority",
	"status",
	"subject",
	"title",
	"updatedAt",
];

// Tačan oblik taska: bez internih polja (user_id, subject_id), tipovi kao u spec-u
export function assertTaskShape(task: unknown) {
	assert.ok(task && typeof task === "object", "task mora biti objekat");
	assert.deepEqual(Object.keys(task).sort(), TASK_KEYS);
	const t = task as TaskDto;
	assert.equal(typeof t.id, "number");
	assert.deepEqual(Object.keys(t.subject).sort(), ["id", "name"]);
	assert.equal(typeof t.subject.id, "number");
	assert.equal(typeof t.subject.name, "string");
	assert.equal(typeof t.title, "string");
	assert.ok(t.description === null || typeof t.description === "string");
	assert.match(t.dueDate, /^\d{4}-\d{2}-\d{2}$/, "dueDate je YYYY-MM-DD");
	assert.ok(["low", "medium", "high"].includes(t.priority));
	assert.equal(typeof t.estimatedMinutes, "number");
	assert.ok(["todo", "done"].includes(t.status));
	assert.equal(typeof t.isOverdue, "boolean", "isOverdue mora biti boolean, ne 0/1");
	assert.ok(t.completedAt === null || !Number.isNaN(Date.parse(t.completedAt)));
	assert.ok(!Number.isNaN(Date.parse(t.createdAt)));
	assert.ok(!Number.isNaN(Date.parse(t.updatedAt)));
}

// completedAt je "sada" (dozvoljeno malo odstupanje sata servera i baze)
export function assertRecent(iso: string | null, toleranceMs = 2 * 60 * 1000) {
	assert.ok(iso, "vreme je postavljeno");
	const diff = Math.abs(Date.now() - Date.parse(iso));
	assert.ok(diff < toleranceMs, `vreme ${iso} nije blizu sadašnjeg`);
}
