
import { MongoClient } from 'mongodb'
import { mkdir, writeFile } from 'node:fs/promises'
import { COLLECTIONS } from '../operations/validation.js'

const URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017'
const DB_NAME = process.env.MONGODB_DB ?? 'online_store_lab6'

const PRODUCTS_COUNT = 1000
const REVIEWS_COUNT = 50000
const QUESTIONS_COUNT = 30000

const resultsDirectory = './results'

function median(values) {
	const sorted = [...values].sort((a, b) => a - b)
	return sorted[Math.floor(sorted.length / 2)]
}

async function insertInChunks(collection, documents) {
	for (let i = 0; i < documents.length; i += 5000) {
		await collection.insertMany(documents.slice(i, i + 5000))
	}
}

async function prepareCollection(db, definition) {
	const exists = await db.listCollections(
		{ name: definition.name },
		{ nameOnly: true }
	).hasNext()

	if (!exists) {
		await db.createCollection(definition.name, {
			validator: definition.validator,
			validationLevel: 'strict',
			validationAction: 'error'
		})
	}
}

function makeReviews() {
	const documents = []
	const start = Date.UTC(2025, 0, 1)

	for (let i = 0; i < REVIEWS_COUNT; i++) {
		const cycle = Math.floor(i / PRODUCTS_COUNT)
		let status = 'published'

		if (cycle % 10 === 8) status = 'pending'
		if (cycle % 10 === 9) status = 'rejected'

		const date = new Date(start + i * 60000)

		documents.push({
			productId: String(900001 + (i % PRODUCTS_COUNT)),
			customerId: String(910001 + i),
			rating: (i % 5) + 1,
			text: `Отзыв покупателя номер ${i}`,
			status,
			schemaVersion: 1,
			createdAt: date,
			updatedAt: date
		})
	}

	return documents
}

function makeQuestions() {
	const documents = []
	const start = Date.UTC(2025, 0, 1)

	for (let i = 0; i < QUESTIONS_COUNT; i++) {
		const cycle = Math.floor(i / PRODUCTS_COUNT)
		let status = 'pending'

		if (cycle % 10 >= 4 && cycle % 10 < 9) status = 'answered'
		if (cycle % 10 === 9) status = 'rejected'

		const date = new Date(start + i * 60000)

		documents.push({
			productId: String(900001 + (i % PRODUCTS_COUNT)),
			customerId: String(920001 + i),
			question: `Вопрос покупателя номер ${i}`,
			status,
			schemaVersion: 1,
			createdAt: date,
			updatedAt: date
		})
	}

	return documents
}

async function runExplain(collection, filter, label, limit) {
	const runs = []

	for (let i = 1; i <= 5; i++) {
		const result = await collection
			.find(filter)
			.sort({ createdAt: -1 })
			.limit(limit)
			.explain('executionStats')

		runs.push({
			run: i,
			executionTimeMillis: result.executionStats.executionTimeMillis,
			totalDocsExamined: result.executionStats.totalDocsExamined,
			totalKeysExamined: result.executionStats.totalKeysExamined,
			nReturned: result.executionStats.nReturned,
			winningPlan: result.queryPlanner.winningPlan
		})
	}

	const report = {
		query: { filter, sort: { createdAt: -1 }, limit },
		runs,
		medianExecutionTimeMillis: median(
			runs.map(run => run.executionTimeMillis)
		)
	}

	await writeFile(
		`${resultsDirectory}/${label}.json`,
		JSON.stringify(report, null, 2)
	)

	console.log(`\n${label}`)
	console.log('Запуск | Время | Документы | Ключи | Возвращено')

	for (const run of runs) {
		console.log(
			`${run.run} | ${run.executionTimeMillis} ms | ${run.totalDocsExamined} | ${run.totalKeysExamined} | ${run.nReturned}`
		)
	}

	console.log(
		`Медианное время: ${report.medianExecutionTimeMillis} ms`
	)
}

async function main() {
	const client = new MongoClient(URI)

	try {
		await client.connect()

		const db = client.db(DB_NAME)

		await prepareCollection(db, COLLECTIONS.productReviews)
		await prepareCollection(db, COLLECTIONS.productQuestions)

		const reviews = db.collection('product_reviews')
		const questions = db.collection('product_questions')

		if (await reviews.countDocuments() === 0) {
			console.log('Добавляем тестовые отзывы...')
			await insertInChunks(reviews, makeReviews())
		}

		if (await questions.countDocuments() === 0) {
			console.log('Добавляем тестовые вопросы...')
			await insertInChunks(questions, makeQuestions())
		}

		await mkdir(resultsDirectory, { recursive: true })

		console.log('\nБаза:', DB_NAME)
		console.log('Отзывов:', await reviews.countDocuments())
		console.log('Вопросов:', await questions.countDocuments())

		console.log('\nЗапускаем анализ запросов до оптимизации')

		await runExplain(
			reviews,
			{ productId: '900001', status: 'published' },
			'reviews_before',
			20
		)

		await runExplain(
			questions,
			{ productId: '900001', status: 'pending' },
			'questions_before',
			50
		)

		console.log('\nАнализ завершён. Результаты сохранены в results/')
	} finally {
		await client.close()
	}
}

main().catch(error => {
	console.error('[ERROR]', error)
	process.exitCode = 1
})
