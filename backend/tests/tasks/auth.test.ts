import { describe, it, after } from "node:test";
import { api, cleanup, createLoggedInUser, expectError } from "../helpers.js";
import { createSubject, createTask } from "./helpers.js";

after(cleanup);

// Svaka ruta taskova je iza requireAuth
const ENDPOINTS: Array<{ method: string; path: string; body?: unknown }> = [
	{
		method: "POST",
		path: "/tasks",
		body: { subjectId: 1, title: "X", dueDate: "2030-01-01", priority: "low", estimatedMinutes: 30 },
	},
	{ method: "GET", path: "/tasks" },
	{ method: "GET", path: "/tasks/1" },
	{ method: "PATCH", path: "/tasks/1", body: { title: "Y" } },
	{ method: "DELETE", path: "/tasks/1" },
];

describe("Taskovi: autentifikacija", () => {
	for (const { method, path, body } of ENDPOINTS) {
		it(`${method} ${path} bez tokena -> 401 UNAUTHORIZED`, async () => {
			expectError(await api(method, path, { body }), 401, "UNAUTHORIZED");
		});

		it(`${method} ${path} sa neispravnim tokenom -> 401 INVALID_ACCESS_TOKEN`, async () => {
			expectError(await api(method, path, { body, token: "ovo.nije.jwt" }), 401, "INVALID_ACCESS_TOKEN");
		});
	}

	it("auth se proverava pre validacije (neispravan id bez tokena -> 401, ne 400)", async () => {
		expectError(await api("GET", "/tasks/abc"), 401, "UNAUTHORIZED");
	});

	it("auth se proverava pre validacije query-ja (GET /tasks?page=abc bez tokena -> 401)", async () => {
		expectError(await api("GET", "/tasks?page=abc"), 401, "UNAUTHORIZED");
	});

	it("auth se proverava pre postojanja resursa (postojeći task bez tokena -> 401)", async () => {
		const owner = await createLoggedInUser();
		const subject = await createSubject(owner.accessToken, "Matematika");
		const task = await createTask(owner.accessToken, subject.id);
		expectError(await api("GET", `/tasks/${task.id}`), 401, "UNAUTHORIZED");
	});
});
