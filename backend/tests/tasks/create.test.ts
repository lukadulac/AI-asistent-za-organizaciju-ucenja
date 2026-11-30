import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { api, cleanup, createLoggedInUser, expectError } from "../helpers.js";
import {
	assertTaskShape,
	createSubject,
	createTask,
	daysFromToday,
	getTaskRow,
	listTasks,
	validTaskBody,
} from "./helpers.js";

after(cleanup);

describe("POST /tasks", () => {
	describe("uspešno kreiranje", () => {
		it("validno telo -> 201 i task sa svim poljima", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const body = validTaskBody(subject.id, {
				title: "Kolokvijum",
				description: "Integrali",
				dueDate: "2030-06-15",
				priority: "high",
				estimatedMinutes: 120,
			});

			const res = await api("POST", "/tasks", { token: accessToken, body });
			assert.equal(res.status, 201, res.text);
			assert.equal(res.body.success, true);

			const task = res.body.data.task;
			assertTaskShape(task);
			assert.deepEqual(task.subject, { id: subject.id, name: "Matematika" });
			assert.equal(task.title, "Kolokvijum");
			assert.equal(task.description, "Integrali");
			assert.equal(task.dueDate, "2030-06-15");
			assert.equal(task.priority, "high");
			assert.equal(task.estimatedMinutes, 120);
		});

		it("novi task je 'todo', bez completedAt, nije overdue", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id);

			assert.equal(task.status, "todo");
			assert.equal(task.completedAt, null);
			assert.equal(task.isOverdue, false);
		});

		it("task je u bazi vezan za ulogovanog korisnika i predmet", async () => {
			const { user, accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id, { title: "Zadaća" });

			const row = await getTaskRow(task.id);
			assert.ok(row, "red postoji u bazi");
			assert.equal(row.user_id, user.id);
			assert.equal(row.subject_id, subject.id);
			assert.equal(row.title, "Zadaća");
		});

		it("odgovor ne sadrži interna polja (user_id, subject_id)", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const res = await api("POST", "/tasks", { token: accessToken, body: validTaskBody(subject.id) });
			assert.ok(!/user_id|userId|subject_id/.test(res.text));
		});

		it("dueDate se vraća tačno kako je poslat (bez pomeranja zbog vremenske zone)", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			for (const dueDate of ["2030-01-01", "2030-12-31", "2028-02-29"]) {
				const task = await createTask(accessToken, subject.id, { dueDate });
				assert.equal(task.dueDate, dueDate);
			}
		});

		it("rok u prošlosti je dozvoljen i task je odmah overdue", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id, { dueDate: daysFromToday(-3) });
			assert.equal(task.isOverdue, true);
		});

		it("title i description se trim-uju", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			const task = await createTask(accessToken, subject.id, { title: "  Zadaća  ", description: "  Opis  " });
			assert.equal(task.title, "Zadaća");
			assert.equal(task.description, "Opis");
		});

		describe("description je opcion", () => {
			const cases: Array<[string, Partial<{ description: string | null }>]> = [
				["izostavljen -> null", {}],
				["null -> null", { description: null }],
				["prazan string -> null", { description: "" }],
				["samo razmaci -> null", { description: "    " }],
			];
			for (const [label, extra] of cases) {
				it(label, async () => {
					const { accessToken } = await createLoggedInUser();
					const subject = await createSubject(accessToken, "Matematika");
					const body = { ...validTaskBody(subject.id), ...extra };
					if (!("description" in extra)) delete body.description;

					const res = await api("POST", "/tasks", { token: accessToken, body });
					assert.equal(res.status, 201, res.text);
					assert.equal(res.body.data.task.description, null);
				});
			}
		});

		describe("granične vrednosti -> 201", () => {
			const cases: Array<[string, Record<string, unknown>]> = [
				["title od 1 karaktera", { title: "X" }],
				["title od 150 karaktera", { title: "a".repeat(150) }],
				["description od 1000 karaktera", { description: "d".repeat(1000) }],
				["estimatedMinutes = 1", { estimatedMinutes: 1 }],
				["estimatedMinutes = 6000", { estimatedMinutes: 6000 }],
				["priority low", { priority: "low" }],
				["priority high", { priority: "high" }],
			];
			for (const [label, extra] of cases) {
				it(label, async () => {
					const { accessToken } = await createLoggedInUser();
					const subject = await createSubject(accessToken, "Matematika");
					const res = await api("POST", "/tasks", {
						token: accessToken,
						body: { ...validTaskBody(subject.id), ...extra },
					});
					assert.equal(res.status, 201, res.text);
					for (const [key, value] of Object.entries(extra)) {
						assert.equal(res.body.data.task[key], value);
					}
				});
			}
		});

		it("ćirilica, dijakritici i XSS u naslovu se čuvaju kao običan tekst", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			for (const title of ["Задатак čćžšđ", "<script>alert(1)</script>"]) {
				const res = await api("POST", "/tasks", { token: accessToken, body: validTaskBody(subject.id, { title }) });
				assert.equal(res.status, 201);
				assert.match(res.headers.get("content-type") ?? "", /application\/json/);
				assert.equal(res.body.data.task.title, title);
			}
		});
	});

	describe("predmet -> 404 SUBJECT_NOT_FOUND", () => {
		it("tuđi predmet -> 404 i task se ne pravi", async () => {
			const owner = await createLoggedInUser();
			const intruder = await createLoggedInUser();
			const subject = await createSubject(owner.accessToken, "Matematika");

			const res = await api("POST", "/tasks", { token: intruder.accessToken, body: validTaskBody(subject.id) });
			expectError(res, 404, "SUBJECT_NOT_FOUND");

			const own = await listTasks(intruder.accessToken);
			const foreign = await listTasks(owner.accessToken);
			assert.equal(own.body.data.pagination.total, 0);
			assert.equal(foreign.body.data.pagination.total, 0);
		});

		it("nepostojeći predmet -> 404", async () => {
			const { accessToken } = await createLoggedInUser();
			const res = await api("POST", "/tasks", { token: accessToken, body: validTaskBody(4294967295) });
			expectError(res, 404, "SUBJECT_NOT_FOUND");
		});

		it("obrisan predmet -> 404", async () => {
			const { accessToken } = await createLoggedInUser();
			const subject = await createSubject(accessToken, "Matematika");
			await api("DELETE", `/subjects/${subject.id}`, { token: accessToken });

			const res = await api("POST", "/tasks", { token: accessToken, body: validTaskBody(subject.id) });
			expectError(res, 404, "SUBJECT_NOT_FOUND");
		});

		it("odgovor za tuđi i nepostojeći predmet je identičan", async () => {
			const owner = await createLoggedInUser();
			const intruder = await createLoggedInUser();
			const subject = await createSubject(owner.accessToken, "Matematika");

			const foreign = await api("POST", "/tasks", { token: intruder.accessToken, body: validTaskBody(subject.id) });
			const missing = await api("POST", "/tasks", { token: intruder.accessToken, body: validTaskBody(4294967295) });
			assert.equal(foreign.status, missing.status);
			assert.deepEqual(foreign.body, missing.body);
		});
	});

	describe("validacija -> 400 VALIDATION_ERROR", () => {
		// [opis, izmena tela, polje koje mora biti u details]
		const invalid: Array<[string, Record<string, unknown>, string]> = [
			["subjectId nedostaje", { subjectId: undefined }, "subjectId"],
			["subjectId je string", { subjectId: "1" }, "subjectId"],
			["subjectId je 0", { subjectId: 0 }, "subjectId"],
			["subjectId je negativan", { subjectId: -1 }, "subjectId"],
			["subjectId je decimalan", { subjectId: 1.5 }, "subjectId"],
			["subjectId je null", { subjectId: null }, "subjectId"],
			["title nedostaje", { title: undefined }, "title"],
			["title je prazan", { title: "" }, "title"],
			["title su samo razmaci", { title: "   " }, "title"],
			["title ima 151 karakter", { title: "a".repeat(151) }, "title"],
			["title je broj", { title: 123 }, "title"],
			["description ima 1001 karakter", { description: "d".repeat(1001) }, "description"],
			["description je broj", { description: 5 }, "description"],
			["dueDate nedostaje", { dueDate: undefined }, "dueDate"],
			["dueDate je nevalidan mesec", { dueDate: "2030-13-01" }, "dueDate"],
			["dueDate je nepostojeći dan", { dueDate: "2030-02-30" }, "dueDate"],
			["dueDate 29. feb. u neprestupnoj godini", { dueDate: "2030-02-29" }, "dueDate"],
			["dueDate u formatu DD.MM.GGGG", { dueDate: "15.06.2030" }, "dueDate"],
			["dueDate bez vodećih nula", { dueDate: "2030-6-5" }, "dueDate"],
			["dueDate sa vremenom", { dueDate: "2030-06-15T10:00:00Z" }, "dueDate"],
			["dueDate je broj", { dueDate: 20300615 }, "dueDate"],
			["priority nedostaje", { priority: undefined }, "priority"],
			["priority nepoznat", { priority: "urgent" }, "priority"],
			["priority velikim slovima", { priority: "HIGH" }, "priority"],
			["estimatedMinutes nedostaje", { estimatedMinutes: undefined }, "estimatedMinutes"],
			["estimatedMinutes = 0", { estimatedMinutes: 0 }, "estimatedMinutes"],
			["estimatedMinutes negativan", { estimatedMinutes: -5 }, "estimatedMinutes"],
			["estimatedMinutes = 6001", { estimatedMinutes: 6001 }, "estimatedMinutes"],
			["estimatedMinutes decimalan", { estimatedMinutes: 1.5 }, "estimatedMinutes"],
			["estimatedMinutes je string", { estimatedMinutes: "60" }, "estimatedMinutes"],
		];

		for (const [label, change, field] of invalid) {
			it(label, async () => {
				const { accessToken } = await createLoggedInUser();
				const subject = await createSubject(accessToken, "Matematika");
				const body: Record<string, unknown> = { ...validTaskBody(subject.id), ...change };
				for (const key of Object.keys(change)) if (change[key] === undefined) delete body[key];

				const res = await api("POST", "/tasks", { token: accessToken, body });
				expectError(res, 400, "VALIDATION_ERROR");
				assert.ok(Array.isArray(res.body.error.details?.[field]), `details.${field} postoji: ${res.text}`);
			});
		}

		it("prazno telo -> 400 sa greškom za svako obavezno polje", async () => {
			const { accessToken } = await createLoggedInUser();
			const res = await api("POST", "/tasks", { token: accessToken, body: {} });
			expectError(res, 400, "VALIDATION_ERROR");
			for (const field of ["subjectId", "title", "dueDate", "priority", "estimatedMinutes"]) {
				assert.ok(Array.isArray(res.body.error.details?.[field]), `details.${field} postoji`);
			}
		});

		it("telo je niz -> 400", async () => {
			const { accessToken } = await createLoggedInUser();
			const res = await api("POST", "/tasks", { token: accessToken, body: [validTaskBody(1)] });
			expectError(res, 400, "VALIDATION_ERROR");
		});

		it("neispravan JSON -> 400 INVALID_JSON", async () => {
			const { accessToken } = await createLoggedInUser();
			const res = await api("POST", "/tasks", { token: accessToken, rawBody: "{ nije json" });
			expectError(res, 400, "INVALID_JSON");
		});

		it("validacija ide pre provere predmeta (nevalidno telo sa tuđim predmetom -> 400, ne 404)", async () => {
			const owner = await createLoggedInUser();
			const intruder = await createLoggedInUser();
			const subject = await createSubject(owner.accessToken, "Matematika");
			const res = await api("POST", "/tasks", {
				token: intruder.accessToken,
				body: validTaskBody(subject.id, { estimatedMinutes: 0 }),
			});
			expectError(res, 400, "VALIDATION_ERROR");
		});
	});

	describe("mass assignment (strict šema) -> 400", () => {
		const extras: Array<Record<string, unknown>> = [
			{ userId: 1 },
			{ user_id: 1 },
			{ id: 999 },
			{ status: "done" },
			{ completedAt: "2030-01-01T00:00:00Z" },
			{ isOverdue: true },
			{ createdAt: "2020-01-01T00:00:00Z" },
		];

		for (const extra of extras) {
			it(`dodatno polje ${Object.keys(extra)[0]}`, async () => {
				const { accessToken } = await createLoggedInUser();
				const subject = await createSubject(accessToken, "Matematika");
				const res = await api("POST", "/tasks", {
					token: accessToken,
					body: { ...validTaskBody(subject.id), ...extra },
				});
				expectError(res, 400, "VALIDATION_ERROR");

				const list = await listTasks(accessToken);
				assert.equal(list.body.data.pagination.total, 0, "task nije napravljen");
			});
		}

		it("userId drugog korisnika ne podmeće task tom korisniku", async () => {
			const a = await createLoggedInUser();
			const b = await createLoggedInUser();
			const subject = await createSubject(a.accessToken, "Matematika");
			await api("POST", "/tasks", {
				token: a.accessToken,
				body: { ...validTaskBody(subject.id), userId: b.user.id },
			});

			const list = await listTasks(b.accessToken);
			assert.equal(list.body.data.pagination.total, 0);
		});
	});

	it("kreiranje taska povećava brojače predmeta", async () => {
		const { accessToken } = await createLoggedInUser();
		const subject = await createSubject(accessToken, "Matematika");
		await createTask(accessToken, subject.id);
		await createTask(accessToken, subject.id);

		const res = await api("GET", `/subjects/${subject.id}`, { token: accessToken });
		assert.equal(res.body.data.subject.openTasks, 2);
		assert.equal(res.body.data.subject.totalTasks, 2);
	});
});
