import { Router } from "express";
import { validate } from "../middleware/validate.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { idParamSchema } from "../utils/schemas.js";
import { planCreateSchema } from "./plans.schemas.js";
import { createPlan, deletePlan, getPlan, listPlans } from "./plans.service.js";

export const plansRouter = Router();
plansRouter.use(requireAuth);

plansRouter.post("/", validate(planCreateSchema), async (req, res) => {
	const plan = await createPlan(req.user!.userId, req.body);

	return res.status(201).json({
		success: true,
		data: { plan },
	});
});

plansRouter.get("/", async (req, res) => {
	const plans = await listPlans(req.user!.userId);

	return res.json({
		success: true,
		data: { plans },
	});
});

plansRouter.get("/:id", validate(idParamSchema, "params"), async (req, res) => {
	const { id } = req.validated!.params as { id: number };
	const plan = await getPlan(req.user!.userId, id);

	return res.json({
		success: true,
		data: { plan },
	});
});

plansRouter.delete("/:id", validate(idParamSchema, "params"), async (req, res) => {
	const { id } = req.validated!.params as { id: number };
	await deletePlan(req.user!.userId, id);

	return res.json({
		success: true,
		data: { message: "Plan je obrisan." },
	});
});
