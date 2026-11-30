import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { api, cleanup, createLoggedInUser, expectError } from "../helpers.js";
import {
	assertTaskShape,
	createSubject,
	createTask,
	daysFromToday,
	listTasks,
	patchTask,
	setTaskTimestamps,
	titles,
	type TaskDto,
} from "./helpers.js";

after(cleanup);

// Korisnik sa dva predmeta i 4 taska različitih rokova, prioriteta i statusa
async function seed() {
	const { accessToken } = await createLoggedInUser();
	const math = await createSubject(accessToken, "Matematika");
	const physics = await createSubject(accessToken, "Fizika");

	const a = await createTask(accessToken, math.id, { title: "A", dueDate: "2030-01-10", priority: "low" });
	const b = await createTask(accessToken, math.id, { title: "B", dueDate: "2030-01-05", priority: "high" });
	const c = await createTask(accessToken, physics.id, { title: "C", dueDate: "2030-01-20", priority: "medium" });
	const d = await createTask(accessToken, physics.id, { title: "D", dueDate: "2030-01-15", priority: "high" });
	await patchTask(accessToken, c.id, { status: "done" });

	return { accessToken, math, physics, tasks: { a, b, c, d } };
}

describe("GET /tasks", () => {
	describe("osnovno", () => {
		it("novi korisnik -> 200, prazna lista i podrazumevana paginacija", async () => {
			const { accessToken } = await createLoggedInUser();
			const res = await listTasks(accessToken);

			assert.equal(res.status, 200);
			assert.equal(res.body.success, true);
			assert.deepEqual(res.body.data, { tasks: [], pagination: { page: 1, pageSize: 20, total: 0 } });
		});

		it("vraća samo taskove ulogovanog korisnika", async () => {
			const a = await createLoggedInUser();
			const b = await createLoggedInUser();
			const subjectA = await createSubject(a.accessToken, "Matematika");
			const subjectB = await createSubject(b.accessToken, "Matematika");
			await createTask(a.accessToken, subjectA.id, { title: "Moj" });
			await createTask(b.accessToken, subjectB.id, { title: "Tuđi 1" });
			await createTask(b.accessToken, subjectB.id, { title: "Tuđi 2" });

			const res = await listTasks(a.accessToken);
			assert.deepEqual(titles(res), ["Moj"]);
			assert.equal(res.body.data.pagination.total, 1);
		});

		it("svaki task ima tačan oblik i ime predmeta", async () => {
			const { accessToken, math, physics } = await seed();
			const res = await listTasks(accessToken);

			const names = new Map([[math.id, "Matematika"], [physics.id, "Fizika"]]);
			for (const task of res.body.data.tasks as TaskDto[]) {
				assertTaskShape(task);
				assert.equal(task.subject.name, names.get(task.subject.id));
			}
			assert.ok(!/user_id|userId/.test(res.text));
		});

		it("nepoznati query parametri se ignorišu", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { foo: "bar", userId: 1 });
			assert.equal(res.status, 200);
			assert.equal(res.body.data.pagination.total, 4);
		});
	});

	describe("sortiranje", () => {
		it("podrazumevano po roku, rastuće", async () => {
			const { accessToken } = await seed();
			assert.deepEqual(titles(await listTasks(accessToken)), ["B", "A", "D", "C"]);
		});

		it("sort=dueDate&order=desc", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { sort: "dueDate", order: "desc" });
			assert.deepEqual(titles(res), ["C", "D", "A", "B"]);
		});

		it("sort=priority&order=desc -> high pa medium pa low (ne abecedno)", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { sort: "priority", order: "desc" });
			const priorities = res.body.data.tasks.map((t: TaskDto) => t.priority);
			assert.deepEqual(priorities, ["high", "high", "medium", "low"]);
		});

		it("sort=priority&order=asc -> low pa medium pa high", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { sort: "priority" });
			const priorities = res.body.data.tasks.map((t: TaskDto) => t.priority);
			assert.deepEqual(priorities, ["low", "medium", "high", "high"]);
		});

		it("sort=createdAt koristi vreme kreiranja, ne id", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const first = await createTask(accessToken, subject.id, { title: "Prvi" });
			const second = await createTask(accessToken, subject.id, { title: "Drugi" });
			const third = await createTask(accessToken, subject.id, { title: "Treći" });
			// Redosled vremena kreiranja suprotan od redosleda id-jeva
			await setTaskTimestamps(first.id, { createdAt: "2025-03-01 10:00:00" });
			await setTaskTimestamps(second.id, { createdAt: "2025-02-01 10:00:00" });
			await setTaskTimestamps(third.id, { createdAt: "2025-01-01 10:00:00" });

			const asc = await listTasks(accessToken, { sort: "createdAt", order: "asc" });
			assert.deepEqual(titles(asc), ["Treći", "Drugi", "Prvi"]);
			const desc = await listTasks(accessToken, { sort: "createdAt", order: "desc" });
			assert.deepEqual(titles(desc), ["Prvi", "Drugi", "Treći"]);
		});

		it("isti rok -> stabilan redosled (po id-u) i između stranica", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const ids: number[] = [];
			for (let i = 0; i < 5; i++) {
				ids.push((await createTask(accessToken, subject.id, { title: `T${i}`, dueDate: "2030-05-05" })).id);
			}

			const pages: number[] = [];
			for (const page of [1, 2, 3]) {
				const res = await listTasks(accessToken, { pageSize: 2, page });
				pages.push(...res.body.data.tasks.map((t: TaskDto) => t.id));
			}
			assert.deepEqual(pages, ids);
		});
	});

	describe("filteri", () => {
		it("status=todo", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { status: "todo" });
			assert.deepEqual(titles(res), ["B", "A", "D"]);
			assert.equal(res.body.data.pagination.total, 3);
		});

		it("status=done", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { status: "done" });
			assert.deepEqual(titles(res), ["C"]);
			assert.equal(res.body.data.pagination.total, 1);
		});

		it("subjectId", async () => {
			const { accessToken, physics } = await seed();
			const res = await listTasks(accessToken, { subjectId: physics.id });
			assert.deepEqual(titles(res), ["D", "C"]);
			assert.equal(res.body.data.pagination.total, 2);
		});

		it("subjectId tuđeg predmeta -> 200 i prazna lista (ne curi ništa)", async () => {
			const owner = await createLoggedInUser();
			const intruder = await createLoggedInUser();
			const subject = await createSubject(owner.accessToken, "Matematika");
			await createTask(owner.accessToken, subject.id);

			const res = await listTasks(intruder.accessToken, { subjectId: subject.id });
			assert.equal(res.status, 200);
			assert.deepEqual(res.body.data.tasks, []);
			assert.equal(res.body.data.pagination.total, 0);
		});

		it("priority", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { priority: "high" });
			assert.deepEqual(titles(res), ["B", "D"]);
		});

		it("dueFrom (uključivo)", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { dueFrom: "2030-01-10" });
			assert.deepEqual(titles(res), ["A", "D", "C"]);
		});

		it("dueTo (uključivo)", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { dueTo: "2030-01-10" });
			assert.deepEqual(titles(res), ["B", "A"]);
		});

		it("dueFrom + dueTo opseg", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { dueFrom: "2030-01-06", dueTo: "2030-01-15" });
			assert.deepEqual(titles(res), ["A", "D"]);
		});

		it("dueFrom = dueTo -> samo taj dan", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { dueFrom: "2030-01-15", dueTo: "2030-01-15" });
			assert.deepEqual(titles(res), ["D"]);
		});

		it("kombinacija filtera (status + subjectId + priority)", async () => {
			const { accessToken, math } = await seed();
			const res = await listTasks(accessToken, { status: "todo", subjectId: math.id, priority: "high" });
			assert.deepEqual(titles(res), ["B"]);
			assert.equal(res.body.data.pagination.total, 1);
		});

		it("filter bez pogodaka -> prazna lista, total 0", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { dueFrom: "2040-01-01" });
			assert.deepEqual(res.body.data.tasks, []);
			assert.equal(res.body.data.pagination.total, 0);
		});
	});

	describe("paginacija", () => {
		async function seedMany(count: number) {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			for (let i = 1; i <= count; i++) {
				await createTask(accessToken, subject.id, { title: `T${i}`, dueDate: `2030-01-${String(i).padStart(2, "0")}` });
			}
			return accessToken;
		}

		it("pageSize=2 -> stranice se ne preklapaju, total je ukupan broj", async () => {
			const accessToken = await seedMany(5);

			const p1 = await listTasks(accessToken, { pageSize: 2, page: 1 });
			const p2 = await listTasks(accessToken, { pageSize: 2, page: 2 });
			const p3 = await listTasks(accessToken, { pageSize: 2, page: 3 });

			assert.deepEqual(titles(p1), ["T1", "T2"]);
			assert.deepEqual(titles(p2), ["T3", "T4"]);
			assert.deepEqual(titles(p3), ["T5"]);
			for (const res of [p1, p2, p3]) assert.equal(res.body.data.pagination.total, 5);
			assert.deepEqual(p2.body.data.pagination, { page: 2, pageSize: 2, total: 5 });
		});

		it("stranica posle poslednje -> prazna lista, total i dalje tačan", async () => {
			const accessToken = await seedMany(3);
			const res = await listTasks(accessToken, { pageSize: 2, page: 10 });
			assert.equal(res.status, 200);
			assert.deepEqual(res.body.data.tasks, []);
			assert.equal(res.body.data.pagination.total, 3);
		});

		it("total poštuje filtere, ne samo stranicu", async () => {
			const { accessToken } = await seed();
			const res = await listTasks(accessToken, { status: "todo", pageSize: 1 });
			assert.equal(res.body.data.tasks.length, 1);
			assert.equal(res.body.data.pagination.total, 3);
		});

		it("page i pageSize se vraćaju kao brojevi", async () => {
			const { accessToken } = await createLoggedInUser();
			const res = await listTasks(accessToken, { page: "3", pageSize: "7" });
			assert.deepEqual(res.body.data.pagination, { page: 3, pageSize: 7, total: 0 });
		});

		it("pageSize=100 (granica) -> 200", async () => {
			const { accessToken } = await createLoggedInUser();
			const res = await listTasks(accessToken, { pageSize: 100 });
			assert.equal(res.status, 200);
			assert.equal(res.body.data.pagination.pageSize, 100);
		});

		it("podrazumevano najviše 20 po stranici", async () => {
			const accessToken = await seedMany(21);
			const res = await listTasks(accessToken);
			assert.equal(res.body.data.tasks.length, 20);
			assert.equal(res.body.data.pagination.total, 21);
		});
	});

	describe("isOverdue", () => {
		it("todo sa rokom u prošlosti -> true; danas i u budućnosti -> false", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			await createTask(accessToken, subject.id, { title: "Juče", dueDate: daysFromToday(-1) });
			await createTask(accessToken, subject.id, { title: "Danas", dueDate: daysFromToday(0) });
			await createTask(accessToken, subject.id, { title: "Sutra", dueDate: daysFromToday(1) });

			const res = await listTasks(accessToken);
			const byTitle = Object.fromEntries(res.body.data.tasks.map((t: TaskDto) => [t.title, t.isOverdue]));
			assert.deepEqual(byTitle, { Juče: true, Danas: false, Sutra: false });
		});

		it("done sa rokom u prošlosti -> false", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id, { dueDate: daysFromToday(-5) });
			await patchTask(accessToken, task.id, { status: "done" });

			const res = await listTasks(accessToken);
			assert.equal(res.body.data.tasks[0].isOverdue, false);
		});
	});

	describe("validacija query-ja -> 400 VALIDATION_ERROR", () => {
		const invalid: Array<[string, Record<string, string>]> = [
			["status nepoznat", { status: "in_progress" }],
			["priority nepoznat", { priority: "urgent" }],
			["subjectId nije broj", { subjectId: "abc" }],
			["subjectId = 0", { subjectId: "0" }],
			["subjectId negativan", { subjectId: "-1" }],
			["dueFrom nije datum", { dueFrom: "sutra" }],
			["dueTo nevalidan dan", { dueTo: "2030-02-30" }],
			["dueFrom posle dueTo", { dueFrom: "2030-02-01", dueTo: "2030-01-01" }],
			["sort nepoznat", { sort: "title" }],
			["sort SQL injection", { sort: "due_date; DROP TABLE tasks" }],
			["order nepoznat", { order: "up" }],
			["page = 0", { page: "0" }],
			["page negativan", { page: "-1" }],
			["page decimalan", { page: "1.5" }],
			["page nije broj", { page: "abc" }],
			["pageSize = 0", { pageSize: "0" }],
			["pageSize = 101", { pageSize: "101" }],
		];

		for (const [label, query] of invalid) {
			it(label, async () => {
				const { accessToken } = await createLoggedInUser();
				expectError(await listTasks(accessToken, query), 400, "VALIDATION_ERROR");
			});
		}

		it("dueFrom posle dueTo -> greška je na dueTo", async () => {
			const { accessToken } = await createLoggedInUser();
			const res = await listTasks(accessToken, { dueFrom: "2030-02-01", dueTo: "2030-01-01" });
			assert.ok(Array.isArray(res.body.error.details?.dueTo), res.text);
		});

		it("ponovljen parametar (status=todo&status=done) -> 400, ne 500", async () => {
			const { accessToken } = await createLoggedInUser();
			const res = await api("GET", "/tasks?status=todo&status=done", { token: accessToken });
			expectError(res, 400, "VALIDATION_ERROR");
		});
	});
});
