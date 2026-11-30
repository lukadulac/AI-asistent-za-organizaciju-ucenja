import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { api, cleanup, createLoggedInUser, expectError } from "../helpers.js";
import { assertTaskShape, createSubject, createTask, INVALID_IDS, listTasks } from "./helpers.js";

after(cleanup);

describe("GET /tasks/:id", () => {
	it("svoj task -> 200 i isti podaci kao pri kreiranju", async () => {
		const { accessToken } = await createLoggedInUser();
		const subject = await createSubject(accessToken, "Matematika");
		const created = await createTask(accessToken, subject.id, { description: "Opis" });

		const res = await api("GET", `/tasks/${created.id}`, { token: accessToken });
		assert.equal(res.status, 200);
		assert.equal(res.body.success, true);
		assertTaskShape(res.body.data.task);
		assert.deepEqual(res.body.data.task, created);
	});

	it("isti odgovor kao stavka iz liste", async () => {
		const { accessToken } = await createLoggedInUser();
		const subject = await createSubject(accessToken, "Matematika");
		const created = await createTask(accessToken, subject.id);

		const single = await api("GET", `/tasks/${created.id}`, { token: accessToken });
		const list = await listTasks(accessToken);
		assert.deepEqual(single.body.data.task, list.body.data.tasks[0]);
	});

	it("ime predmeta prati preimenovanje predmeta", async () => {
		const { accessToken } = await createLoggedInUser();
		const subject = await createSubject(accessToken, "Matematika");
		const task = await createTask(accessToken, subject.id);
		await api("PATCH", `/subjects/${subject.id}`, { token: accessToken, body: { name: "Analiza" } });

		const res = await api("GET", `/tasks/${task.id}`, { token: accessToken });
		assert.deepEqual(res.body.data.task.subject, { id: subject.id, name: "Analiza" });
	});

	it("nepostojeći task -> 404 TASK_NOT_FOUND", async () => {
		const { accessToken } = await createLoggedInUser();
		expectError(await api("GET", "/tasks/4294967295", { token: accessToken }), 404, "TASK_NOT_FOUND");
	});

	it("tuđi task -> 404 (ne 403) i ne odaje podatke", async () => {
		const owner = await createLoggedInUser();
		const intruder = await createLoggedInUser();
		const subject = await createSubject(owner.accessToken, "Tajni predmet");
		const task = await createTask(owner.accessToken, subject.id, { title: "Tajni task" });

		const res = await api("GET", `/tasks/${task.id}`, { token: intruder.accessToken });
		expectError(res, 404, "TASK_NOT_FOUND");
		assert.ok(!res.text.includes("Tajni"), "ništa se ne odaje");
	});

	it("odgovor za tuđi i nepostojeći task je identičan", async () => {
		const owner = await createLoggedInUser();
		const intruder = await createLoggedInUser();
		const subject = await createSubject(owner.accessToken, "Matematika");
		const task = await createTask(owner.accessToken, subject.id);

		const foreign = await api("GET", `/tasks/${task.id}`, { token: intruder.accessToken });
		const missing = await api("GET", "/tasks/4294967295", { token: intruder.accessToken });
		assert.equal(foreign.status, missing.status);
		assert.deepEqual(foreign.body, missing.body);
	});

	describe("neispravan id -> 400 VALIDATION_ERROR", () => {
		for (const id of INVALID_IDS) {
			it(`id = "${id}"`, async () => {
				const { accessToken } = await createLoggedInUser();
				expectError(await api("GET", `/tasks/${id}`, { token: accessToken }), 400, "VALIDATION_ERROR");
			});
		}
	});

	it("ogroman id -> nije 500", async () => {
		const { accessToken } = await createLoggedInUser();
		const res = await api("GET", `/tasks/${"9".repeat(30)}`, { token: accessToken });
		assert.ok(res.status === 400 || res.status === 404, `dobijeno ${res.status} ${res.text}`);
	});

	it("SQL injection u id -> 400", async () => {
		const { accessToken } = await createLoggedInUser();
		const res = await api("GET", `/tasks/${encodeURIComponent("1 OR 1=1")}`, { token: accessToken });
		expectError(res, 400, "VALIDATION_ERROR");
	});
});
