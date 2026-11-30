import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { api, cleanup, createLoggedInUser, expectError } from "../helpers.js";
import {
	assertRecent,
	assertTaskShape,
	createSubject,
	createTask,
	daysFromToday,
	getTaskRow,
	INVALID_IDS,
	patchTask,
	setTaskTimestamps,
} from "./helpers.js";

after(cleanup);

async function setup() {
	const session = await createLoggedInUser();
	const subject = await createSubject(session.accessToken, "Matematika");
	const task = await createTask(session.accessToken, subject.id, {
		title: "Original",
		description: "Opis",
		dueDate: "2030-06-15",
		priority: "medium",
		estimatedMinutes: 60,
	});
	return { ...session, subject, task };
}

describe("PATCH /tasks/:id", () => {
	describe("delimična izmena", () => {
		const changes: Array<[string, Record<string, unknown>]> = [
			["title", { title: "Novi naslov" }],
			["description", { description: "Novi opis" }],
			["dueDate", { dueDate: "2031-01-31" }],
			["priority", { priority: "high" }],
			["estimatedMinutes", { estimatedMinutes: 240 }],
		];

		for (const [field, change] of changes) {
			it(`samo ${field} -> menja se samo to polje`, async () => {
				const { accessToken, task } = await setup();
				const res = await patchTask(accessToken, task.id, change);

				assert.equal(res.status, 200, res.text);
				assert.equal(res.body.success, true);
				assertTaskShape(res.body.data.task);

				const { updatedAt: _u1, ...before } = task;
				const { updatedAt: _u2, ...after } = res.body.data.task;
				assert.deepEqual(after, { ...before, ...change });

				const get = await api("GET", `/tasks/${task.id}`, { token: accessToken });
				assert.deepEqual(get.body.data.task, res.body.data.task, "izmena je sačuvana");
			});
		}

		it("više polja odjednom", async () => {
			const { accessToken, task } = await setup();
			const res = await patchTask(accessToken, task.id, { title: "X", priority: "low", estimatedMinutes: 15 });
			assert.equal(res.body.data.task.title, "X");
			assert.equal(res.body.data.task.priority, "low");
			assert.equal(res.body.data.task.estimatedMinutes, 15);
			assert.equal(res.body.data.task.description, "Opis");
		});

		it("description: null -> briše opis", async () => {
			const { accessToken, task } = await setup();
			const res = await patchTask(accessToken, task.id, { description: null });
			assert.equal(res.body.data.task.description, null);
		});

		it("description: \"\" -> null", async () => {
			const { accessToken, task } = await setup();
			const res = await patchTask(accessToken, task.id, { description: "" });
			assert.equal(res.body.data.task.description, null);
		});

		it("title se trim-uje", async () => {
			const { accessToken, task } = await setup();
			const res = await patchTask(accessToken, task.id, { title: "  Trim  " });
			assert.equal(res.body.data.task.title, "Trim");
		});

		it("pomeranje roka u prošlost -> isOverdue postaje true", async () => {
			const { accessToken, task } = await setup();
			const res = await patchTask(accessToken, task.id, { dueDate: daysFromToday(-2) });
			assert.equal(res.body.data.task.isOverdue, true);
		});

		it("iste vrednosti kao trenutne -> 200", async () => {
			const { accessToken, task } = await setup();
			const res = await patchTask(accessToken, task.id, { title: "Original" });
			assert.equal(res.status, 200, res.text);
		});
	});

	describe("premeštanje u drugi predmet", () => {
		it("u svoj drugi predmet -> 200, subject u odgovoru je nov", async () => {
			const { accessToken, task } = await setup();
			const physics = await createSubject(accessToken, "Fizika");

			const res = await patchTask(accessToken, task.id, { subjectId: physics.id });
			assert.equal(res.status, 200, res.text);
			assert.deepEqual(res.body.data.task.subject, { id: physics.id, name: "Fizika" });
			assert.equal((await getTaskRow(task.id))?.subject_id, physics.id);
		});

		it("brojači oba predmeta se ažuriraju", async () => {
			const { accessToken, subject, task } = await setup();
			const physics = await createSubject(accessToken, "Fizika");
			await patchTask(accessToken, task.id, { subjectId: physics.id });

			const from = await api("GET", `/subjects/${subject.id}`, { token: accessToken });
			const to = await api("GET", `/subjects/${physics.id}`, { token: accessToken });
			assert.equal(from.body.data.subject.totalTasks, 0);
			assert.equal(to.body.data.subject.totalTasks, 1);
		});

		it("u tuđi predmet -> 404 SUBJECT_NOT_FOUND i task ostaje gde je bio", async () => {
			const { accessToken, subject, task } = await setup();
			const other = await createLoggedInUser();
			const foreign = await createSubject(other.accessToken, "Tuđi");

			const res = await patchTask(accessToken, task.id, { subjectId: foreign.id, title: "Promenjeno" });
			expectError(res, 404, "SUBJECT_NOT_FOUND");

			const row = await getTaskRow(task.id);
			assert.equal(row?.subject_id, subject.id);
			assert.equal(row?.title, "Original", "ni ostala polja se ne menjaju");
		});

		it("u nepostojeći predmet -> 404 SUBJECT_NOT_FOUND", async () => {
			const { accessToken, task } = await setup();
			expectError(await patchTask(accessToken, task.id, { subjectId: 4294967295 }), 404, "SUBJECT_NOT_FOUND");
		});
	});

	describe("status i completedAt", () => {
		it("todo -> done: completedAt se postavlja na sada", async () => {
			const { accessToken, task } = await setup();
			const res = await patchTask(accessToken, task.id, { status: "done" });

			assert.equal(res.status, 200, res.text);
			assert.equal(res.body.data.task.status, "done");
			assertRecent(res.body.data.task.completedAt);
		});

		it("done -> todo: completedAt se briše", async () => {
			const { accessToken, task } = await setup();
			await patchTask(accessToken, task.id, { status: "done" });

			const res = await patchTask(accessToken, task.id, { status: "todo" });
			assert.equal(res.body.data.task.status, "todo");
			assert.equal(res.body.data.task.completedAt, null);
		});

		it("done -> done: completedAt ostaje originalno vreme", async () => {
			const { accessToken, task } = await setup();
			await patchTask(accessToken, task.id, { status: "done" });
			await setTaskTimestamps(task.id, { completedAt: "2025-01-01 08:00:00" });

			const res = await patchTask(accessToken, task.id, { status: "done" });
			assert.equal(res.body.data.task.completedAt, new Date("2025-01-01T08:00:00Z").toISOString());
		});

		it("izmena drugih polja done taska ne dira completedAt", async () => {
			const { accessToken, task } = await setup();
			await patchTask(accessToken, task.id, { status: "done" });
			await setTaskTimestamps(task.id, { completedAt: "2025-01-01 08:00:00" });

			const res = await patchTask(accessToken, task.id, { title: "Novi" });
			assert.equal(res.body.data.task.status, "done");
			assert.equal(res.body.data.task.completedAt, new Date("2025-01-01T08:00:00Z").toISOString());
		});

		it("todo -> todo: completedAt ostaje null", async () => {
			const { accessToken, task } = await setup();
			const res = await patchTask(accessToken, task.id, { status: "todo" });
			assert.equal(res.body.data.task.completedAt, null);
		});

		it("done -> todo -> done: novo completedAt", async () => {
			const { accessToken, task } = await setup();
			await patchTask(accessToken, task.id, { status: "done" });
			await setTaskTimestamps(task.id, { completedAt: "2025-01-01 08:00:00" });
			await patchTask(accessToken, task.id, { status: "todo" });

			const res = await patchTask(accessToken, task.id, { status: "done" });
			assertRecent(res.body.data.task.completedAt);
		});

		it("done task sa rokom u prošlosti nije overdue, a posle reopen jeste", async () => {
			const { accessToken, task } = await setup();
			await patchTask(accessToken, task.id, { dueDate: daysFromToday(-1) });

			const done = await patchTask(accessToken, task.id, { status: "done" });
			assert.equal(done.body.data.task.isOverdue, false);
			const reopened = await patchTask(accessToken, task.id, { status: "todo" });
			assert.equal(reopened.body.data.task.isOverdue, true);
		});

		it("status menja brojač openTasks predmeta", async () => {
			const { accessToken, subject, task } = await setup();
			await patchTask(accessToken, task.id, { status: "done" });

			const res = await api("GET", `/subjects/${subject.id}`, { token: accessToken });
			assert.equal(res.body.data.subject.openTasks, 0);
			assert.equal(res.body.data.subject.totalTasks, 1);
		});
	});

	describe("vlasništvo i postojanje", () => {
		it("tuđi task -> 404 TASK_NOT_FOUND i ništa se ne menja", async () => {
			const { task } = await setup();
			const intruder = await createLoggedInUser();

			const res = await patchTask(intruder.accessToken, task.id, { title: "Hakovano", status: "done" });
			expectError(res, 404, "TASK_NOT_FOUND");
			const row = await getTaskRow(task.id);
			assert.equal(row?.title, "Original");
			assert.equal(row?.status, "todo");
		});

		it("tuđi task sa svojim predmetom -> 404 TASK_NOT_FOUND (task se ne može \"ukrasti\")", async () => {
			const { task, subject } = await setup();
			const intruder = await createLoggedInUser();
			const own = await createSubject(intruder.accessToken, "Moj");

			const res = await patchTask(intruder.accessToken, task.id, { subjectId: own.id });
			expectError(res, 404, "TASK_NOT_FOUND");
			assert.equal((await getTaskRow(task.id))?.subject_id, subject.id);
		});

		it("nepostojeći task -> 404 TASK_NOT_FOUND", async () => {
			const { accessToken } = await createLoggedInUser();
			expectError(await patchTask(accessToken, 4294967295, { title: "X" }), 404, "TASK_NOT_FOUND");
		});

		it("obrisan task -> 404", async () => {
			const { accessToken, task } = await setup();
			await api("DELETE", `/tasks/${task.id}`, { token: accessToken });
			expectError(await patchTask(accessToken, task.id, { title: "X" }), 404, "TASK_NOT_FOUND");
		});
	});

	describe("validacija -> 400 VALIDATION_ERROR", () => {
		const invalidBodies: Array<[string, unknown]> = [
			["prazno telo", {}],
			["title je prazan", { title: "" }],
			["title je null", { title: null }],
			["title ima 151 karakter", { title: "a".repeat(151) }],
			["description ima 1001 karakter", { description: "d".repeat(1001) }],
			["dueDate nevalidan", { dueDate: "2030-02-30" }],
			["dueDate je null", { dueDate: null }],
			["priority nepoznat", { priority: "urgent" }],
			["estimatedMinutes = 0", { estimatedMinutes: 0 }],
			["estimatedMinutes = 6001", { estimatedMinutes: 6001 }],
			["subjectId je null", { subjectId: null }],
			["subjectId je string", { subjectId: "1" }],
			["status nepoznat", { status: "in_progress" }],
			["status je null", { status: null }],
			["dodatno polje userId (mass assignment)", { title: "X", userId: 1 }],
			["dodatno polje completedAt", { completedAt: "2020-01-01T00:00:00Z" }],
			["dodatno polje isOverdue", { isOverdue: false }],
			["dodatno polje id", { id: 999 }],
			["telo je niz", [{ title: "X" }]],
		];

		for (const [label, body] of invalidBodies) {
			it(label, async () => {
				const { accessToken, task } = await setup();
				expectError(await patchTask(accessToken, task.id, body), 400, "VALIDATION_ERROR");

				const get = await api("GET", `/tasks/${task.id}`, { token: accessToken });
				assert.deepEqual(get.body.data.task, task, "task nije promenjen");
			});
		}

		for (const id of INVALID_IDS) {
			it(`neispravan id = "${id}"`, async () => {
				const { accessToken } = await createLoggedInUser();
				const res = await api("PATCH", `/tasks/${id}`, { token: accessToken, body: { title: "X" } });
				expectError(res, 400, "VALIDATION_ERROR");
			});
		}

		it("neispravan JSON -> 400 INVALID_JSON", async () => {
			const { accessToken, task } = await setup();
			const res = await api("PATCH", `/tasks/${task.id}`, { token: accessToken, rawBody: "{ nije" });
			expectError(res, 400, "INVALID_JSON");
		});
	});
});
