import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { inTransaction, pool } from "../db/pool.js";
import { HttpError } from "../utils/HttpError.js";
import type { TaskCreateInput, TaskListQuery, TaskUpdateInput } from "./tasks.schemas.js";

const TASK_SELECT = `
	SELECT t.id, t.title, t.description, t.due_date AS dueDate, t.priority,
	       t.estimated_minutes AS estimatedMinutes, t.status,
	       t.completed_at AS completedAt, t.created_at AS createdAt, t.updated_at AS updatedAt,
	       s.id AS subjectId, s.name AS subjectName,
	       (t.status = 'todo' AND t.due_date < UTC_DATE()) AS isOverdue
	FROM tasks t
	JOIN subjects s ON s.id = t.subject_id`;

function toTask(row: RowDataPacket) {
	return {
		id: row.id as number,
		subject: { id: row.subjectId as number, name: row.subjectName as string },
		title: row.title as string,
		description: row.description as string | null,
		dueDate: row.dueDate as string,
		priority: row.priority as string,
		estimatedMinutes: row.estimatedMinutes as number,
		status: row.status as string,
		completedAt: row.completedAt as Date | null,
		isOverdue: row.isOverdue === 1,
		createdAt: row.createdAt as Date,
		updatedAt: row.updatedAt as Date,
	};
}

const subjectNotFound = () =>
	new HttpError(404, "SUBJECT_NOT_FOUND", "Predmet nije pronađen.");
const taskNotFound = () =>
	new HttpError(404, "TASK_NOT_FOUND", "Zadatak nije pronađen.");

async function assertSubjectOwned(
	db: PoolConnection | typeof pool,
	userId: number,
	subjectId: number,
) {
	const [rows] = await db.execute<RowDataPacket[]>(
		"SELECT id FROM subjects WHERE id = ? AND user_id = ?",
		[subjectId, userId],
	);
	if (rows.length === 0) {
		throw subjectNotFound();
	}
}

export async function getTask(userId: number, taskId: number) {
	const [rows] = await pool.execute<RowDataPacket[]>(
		`${TASK_SELECT} WHERE t.id = ? AND t.user_id = ?`,
		[taskId, userId],
	);
	if (rows.length === 0) {
		throw taskNotFound();
	}
	return toTask(rows[0]!);
}

export async function createTask(userId: number, input: TaskCreateInput) {
	await assertSubjectOwned(pool, userId, input.subjectId);

	let result: ResultSetHeader;
	try {
		[result] = await pool.execute<ResultSetHeader>(
			`INSERT INTO tasks (user_id, subject_id, title, description, due_date, priority, estimated_minutes)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			[
				userId,
				input.subjectId,
				input.title,
				input.description ?? null,
				input.dueDate,
				input.priority,
				input.estimatedMinutes,
			],
		);
	} catch (err) {
		if ((err as { code?: string }).code === "ER_NO_REFERENCED_ROW_2") {
			throw subjectNotFound();
		}
		throw err;
	}

	return getTask(userId, result.insertId);
}

const UPDATABLE_COLUMNS = {
	subjectId: "subject_id",
	title: "title",
	description: "description",
	dueDate: "due_date",
	priority: "priority",
	estimatedMinutes: "estimated_minutes",
	status: "status",
} as const;

export async function updateTask(userId: number, taskId: number, input: TaskUpdateInput) {
	await inTransaction(async (connection) => {
		const [tasks] = await connection.execute<RowDataPacket[]>(
			"SELECT status FROM tasks WHERE id = ? AND user_id = ? FOR UPDATE",
			[taskId, userId],
		);
		if (tasks.length === 0) {
			throw taskNotFound();
		}
		const currentStatus = tasks[0]!.status as string;

		if (input.subjectId !== undefined) {
			await assertSubjectOwned(connection, userId, input.subjectId);
		}

		const sets: string[] = [];
		const values: (string | number | null)[] = [];

		for (const [field, column] of Object.entries(UPDATABLE_COLUMNS)) {
			const value = input[field as keyof TaskUpdateInput];
			if (value !== undefined) {
				sets.push(`${column} = ?`);
				values.push(value);
			}
		}

		if (input.status === "done" && currentStatus === "todo") {
			sets.push("completed_at = UTC_TIMESTAMP()");
		} else if (input.status === "todo") {
			sets.push("completed_at = NULL");
		}

		await connection.execute(
			`UPDATE tasks SET ${sets.join(", ")} WHERE id = ?`,
			[...values, taskId],
		);
	});

	return getTask(userId, taskId);
}

export async function deleteTask(userId: number, taskId: number) {
	const [result] = await pool.execute<ResultSetHeader>(
		"DELETE FROM tasks WHERE id = ? AND user_id = ?",
		[taskId, userId],
	);
	if (result.affectedRows === 0) {
		throw taskNotFound();
	}
}

const SORT_COLUMNS = {
	dueDate: "t.due_date",
	priority: "t.priority",
	createdAt: "t.created_at",
} as const;

export async function listTasks(userId: number, query: TaskListQuery) {
	const conditions = ["t.user_id = ?"];
	const values: (string | number)[] = [userId];

	if (query.status !== undefined) {
		conditions.push("t.status = ?");
		values.push(query.status);
	}
	if (query.subjectId !== undefined) {
		conditions.push("t.subject_id = ?");
		values.push(query.subjectId);
	}
	if (query.priority !== undefined) {
		conditions.push("t.priority = ?");
		values.push(query.priority);
	}
	if (query.dueFrom !== undefined) {
		conditions.push("t.due_date >= ?");
		values.push(query.dueFrom);
	}
	if (query.dueTo !== undefined) {
		conditions.push("t.due_date <= ?");
		values.push(query.dueTo);
	}

	const where = `WHERE ${conditions.join(" AND ")}`;
	const direction = query.order === "desc" ? "DESC" : "ASC";
	const orderBy = `ORDER BY ${SORT_COLUMNS[query.sort]} ${direction}, t.id ${direction}`;
	const offset = (query.page - 1) * query.pageSize;

	const [rows] = await pool.execute<RowDataPacket[]>(
		`${TASK_SELECT} ${where} ${orderBy} LIMIT ${query.pageSize} OFFSET ${offset}`,
		values,
	);
	const [counts] = await pool.execute<RowDataPacket[]>(
		`SELECT COUNT(*) AS total FROM tasks t ${where}`,
		values,
	);

	return {
		tasks: rows.map(toTask),
		pagination: {
			page: query.page,
			pageSize: query.pageSize,
			total: counts[0]!.total as number,
		},
	};
}
