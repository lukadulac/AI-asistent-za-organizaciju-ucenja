import { z } from "zod";

const subjectIdField = z
	.number({ error: "Predmet je obavezan." })
	.int("ID predmeta mora biti ceo broj.")
	.positive("ID predmeta mora biti pozitivan broj.");

const titleField = z
	.string({ error: "Naslov je obavezan." })
	.trim()
	.min(1, "Naslov je obavezan.")
	.max(150, "Naslov ne sme biti duži od 150 karaktera.");

const descriptionField = z
	.string({ error: "Opis mora biti tekst." })
	.trim()
	.max(1000, "Opis ne sme biti duži od 1000 karaktera.")
	.transform((s) => (s === "" ? null : s))
	.nullable();

const dueDateField = z.iso.date({ error: "Rok mora biti datum u formatu GGGG-MM-DD." });

const priorityField = z.enum(["low", "medium", "high"], {
	error: "Prioritet mora biti low, medium ili high.",
});

const estimatedMinutesField = z
	.number({ error: "Procenjeno vreme je obavezno." })
	.int("Procenjeno vreme mora biti ceo broj minuta.")
	.min(1, "Procenjeno vreme mora biti najmanje 1 minut.")
	.max(6000, "Procenjeno vreme ne sme biti veće od 6000 minuta.");

const statusField = z.enum(["todo", "done"], {
	error: "Status mora biti todo ili done.",
});

export const taskCreateSchema = z.strictObject({
	subjectId: subjectIdField,
	title: titleField,
	description: descriptionField.optional(),
	dueDate: dueDateField,
	priority: priorityField,
	estimatedMinutes: estimatedMinutesField,
});

export const taskUpdateSchema = taskCreateSchema
	.partial()
	.extend({ status: statusField.optional() })
	.refine((data) => Object.keys(data).length > 0, {
		message: "Pošaljite bar jedno polje za izmenu.",
	});

export type TaskCreateInput = z.infer<typeof taskCreateSchema>;
export type TaskUpdateInput = z.infer<typeof taskUpdateSchema>;

const queryIntField = (name: string) =>
	z.coerce
		.number({ error: `${name} mora biti broj.` })
		.int(`${name} mora biti ceo broj.`)
		.positive(`${name} mora biti pozitivan broj.`);

export const taskListQuerySchema = z
	.object({
		status: statusField.optional(),
		subjectId: queryIntField("ID predmeta").optional(),
		priority: priorityField.optional(),
		dueFrom: dueDateField.optional(),
		dueTo: dueDateField.optional(),
		sort: z
			.enum(["dueDate", "priority", "createdAt"], {
				error: "Sortiranje mora biti dueDate, priority ili createdAt.",
			})
			.default("dueDate"),
		order: z
			.enum(["asc", "desc"], { error: "Redosled mora biti asc ili desc." })
			.default("asc"),
		page: queryIntField("Stranica").default(1),
		pageSize: queryIntField("Veličina stranice")
			.max(100, "Veličina stranice ne sme biti veća od 100.")
			.default(20),
	})
	.refine((q) => !q.dueFrom || !q.dueTo || q.dueFrom <= q.dueTo, {
		message: "Datum od ne sme biti posle datuma do.",
		path: ["dueTo"],
	});

export type TaskListQuery = z.infer<typeof taskListQuerySchema>;
