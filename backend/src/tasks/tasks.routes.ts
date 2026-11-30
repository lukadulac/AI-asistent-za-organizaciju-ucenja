import { Router } from "express";
import { validate } from "../middleware/validate.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { idParamSchema } from "../utils/schemas.js";
import { taskCreateSchema, taskListQuerySchema, taskUpdateSchema } from "./tasks.schemas.js";
import type { TaskListQuery } from "./tasks.schemas.js";
import { createTask, listTasks, getTask, updateTask, deleteTask } from "./tasks.service.js";

export const tasksRouter = Router();
tasksRouter.use(requireAuth);

tasksRouter.post("/", validate(taskCreateSchema), async (req, res) => {
	const task = await createTask(req.user!.userId, req.body);

	return res.status(201).json({
		success: true,
		data: { task },
	});
});

tasksRouter.get("/", validate(taskListQuerySchema, "query"), async (req, res) => {
	const query = req.validated!.query as TaskListQuery;
	const result = await listTasks(req.user!.userId, query);

	return res.json({
		success: true,
		data: result,
	});
});

tasksRouter.get("/:id", validate(idParamSchema, "params"), async (req, res) => {
	const { id } = req.validated!.params as { id: number };
	const task = await getTask(req.user!.userId, id);

	return res.json({
		success: true,
		data: { task },
	});
});

tasksRouter.patch("/:id", validate(idParamSchema, "params"), validate(taskUpdateSchema), async (req, res) => {
	const { id } = req.validated!.params as { id: number };
	const task = await updateTask(req.user!.userId, id, req.body);

	return res.json({
		success: true,
		data: { task },
	});
});

tasksRouter.delete("/:id", validate(idParamSchema, "params"), async (req, res) => {
	const { id } = req.validated!.params as { id: number };
	await deleteTask(req.user!.userId, id);

	return res.json({
		success: true,
		data: { message: "Zadatak je obrisan." },
	});
});
