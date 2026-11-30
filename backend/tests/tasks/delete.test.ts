import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { api, cleanup, createLoggedInUser, expectError } from "../helpers.js";
import { createSubject, createTask, getTaskRow, INVALID_IDS, listTasks, titles } from "./helpers.js";

after(cleanup);

describe("DELETE /tasks/:id", () => {
	describe("uspešno brisanje", () => {
		it("svoj task -> 200 sa porukom", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id);

			const res = await api("DELETE", `/tasks/${task.id}`, { token: accessToken });
			assert.equal(res.status, 200);
			assert.equal(res.body.success, true);
			assert.equal(typeof res.body.data.message, "string");
		});

		it("task je uklonjen iz baze, GET -> 404 i nema ga u listi", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id, { title: "Brisanje" });
			await createTask(accessToken, subject.id, { title: "Ostaje" });

			await api("DELETE", `/tasks/${task.id}`, { token: accessToken });

			assert.equal(await getTaskRow(task.id), undefined);
			expectError(await api("GET", `/tasks/${task.id}`, { token: accessToken }), 404, "TASK_NOT_FOUND");
			assert.deepEqual(titles(await listTasks(accessToken)), ["Ostaje"]);
		});

		it("brisanje ne dira predmet, a brojači se smanjuju", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id);
			await createTask(accessToken, subject.id);

			await api("DELETE", `/tasks/${task.id}`, { token: accessToken });
			const res = await api("GET", `/subjects/${subject.id}`, { token: accessToken });
			assert.equal(res.status, 200);
			assert.equal(res.body.data.subject.totalTasks, 1);
		});

		it("done task se takođe briše", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id);
			await api("PATCH", `/tasks/${task.id}`, { token: accessToken, body: { status: "done" } });

			const res = await api("DELETE", `/tasks/${task.id}`, { token: accessToken });
			assert.equal(res.status, 200);
		});
	});

	describe("vlasništvo i postojanje", () => {
		it("tuđi task -> 404 i task ostaje u bazi", async () => {
			const owner = await createLoggedInUser();
			const intruder = await createLoggedInUser();
			const subject = await createSubject(owner.accessToken, "Matematika");
			const task = await createTask(owner.accessToken, subject.id);

			expectError(await api("DELETE", `/tasks/${task.id}`, { token: intruder.accessToken }), 404, "TASK_NOT_FOUND");
			assert.ok(await getTaskRow(task.id), "task nije obrisan");
		});

		it("odgovor za tuđi i nepostojeći task je identičan", async () => {
			const owner = await createLoggedInUser();
			const intruder = await createLoggedInUser();
			const subject = await createSubject(owner.accessToken, "Matematika");
			const task = await createTask(owner.accessToken, subject.id);

			const foreign = await api("DELETE", `/tasks/${task.id}`, { token: intruder.accessToken });
			const missing = await api("DELETE", "/tasks/4294967295", { token: intruder.accessToken });
			assert.equal(foreign.status, missing.status);
			assert.deepEqual(foreign.body, missing.body);
		});

		it("drugo brisanje istog taska -> 404", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id);

			assert.equal((await api("DELETE", `/tasks/${task.id}`, { token: accessToken })).status, 200);
			expectError(await api("DELETE", `/tasks/${task.id}`, { token: accessToken }), 404, "TASK_NOT_FOUND");
		});

		it("dva istovremena brisanja -> jedno 200, jedno 404", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id);

			const results = await Promise.all([
				api("DELETE", `/tasks/${task.id}`, { token: accessToken }),
				api("DELETE", `/tasks/${task.id}`, { token: accessToken }),
			]);
			assert.deepEqual(results.map((r) => r.status).sort(), [200, 404]);
		});
	});

	describe("brisanje predmeta briše i njegove taskove (kaskada)", () => {
		it("taskovi obrisanog predmeta -> 404 i nema ih u listi, ostali ostaju", async () => {
			const { accessToken } = await createLoggedInUser();
			const math = await createSubject(accessToken, "Matematika");
			const physics = await createSubject(accessToken, "Fizika");
			const t1 = await createTask(accessToken, math.id, { title: "M1" });
			const t2 = await createTask(accessToken, math.id, { title: "M2" });
			await createTask(accessToken, physics.id, { title: "F1" });

			const res = await api("DELETE", `/subjects/${math.id}`, { token: accessToken });
			assert.equal(res.body.data.deletedTasks, 2);

			for (const t of [t1, t2]) {
				expectError(await api("GET", `/tasks/${t.id}`, { token: accessToken }), 404, "TASK_NOT_FOUND");
			}
			assert.deepEqual(titles(await listTasks(accessToken)), ["F1"]);
		});
	});

	describe("neispravan id -> 400 VALIDATION_ERROR", () => {
		for (const id of INVALID_IDS) {
			it(`id = "${id}"`, async () => {
				const { accessToken } = await createLoggedInUser();
				expectError(await api("DELETE", `/tasks/${id}`, { token: accessToken }), 400, "VALIDATION_ERROR");
			});
		}
	});
});
