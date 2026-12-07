import { MongoClient } from 'mongodb'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { COLLECTIONS, ensureCollections } from './validation.js'

const URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017'
const DB_NAME = process.env.MONGODB_DB ?? 'online_store'

function makeReview(productId, customerId, text) {
	const now = new Date()
	return {
		productId,
		customerId,
		rating: 5,
		text,
		status: 'pending',
		schemaVersion: 1,
		createdAt: now,
		updatedAt: now
	}
}

function printBulkError(label, error) {
	console.log(`[${label}] Пакет завершился с ожидаемой частичной ошибкой.`)
	console.log(`  Код ошибки: ${error.code ?? 'не указан'}`)
	console.log(`  Успешно вставлено: ${error.result?.insertedCount ?? 0}`)
	console.log(`  Ошибок отдельных операций: ${error.writeErrors?.length ?? 0}`)

	for (const item of error.writeErrors ?? []) {
		console.log(
			`  Операция №${item.index + 1}: ${
				item.err?.errmsg ?? item.err?.message ?? 'ошибка записи'
			}`
		)
	}
}

async function runMixedBulk(db, runId) {
	const collection = db.collection(COLLECTIONS.productContent.name)
	const firstId = `${runId}1`
	const secondId = `${runId}2`

	console.log(
		'\n=== 1. Смешанный bulkWrite: insertOne + updateOne + deleteOne ==='
	)

	try {
		const result = await collection.bulkWrite(
			[
				{
					insertOne: {
						document: {
							productId: firstId,
							title: 'Bulk demo: исходная карточка',
							description: 'Документ для демонстрации пакетных операций',
							attributes: { material: 'cotton', demo: true },
							tags: ['bulk', 'demo'],
							schemaVersion: 1,
							createdAt: new Date(),
							updatedAt: new Date()
						}
					}
				},
				{
					insertOne: {
						document: {
							productId: secondId,
							title: 'Bulk demo: карточка для удаления',
							description: 'Временный документ',
							attributes: { demo: true },
							tags: ['bulk', 'temporary'],
							schemaVersion: 1,
							createdAt: new Date(),
							updatedAt: new Date()
						}
					}
				},
				{
					updateOne: {
						filter: { productId: firstId },
						update: {
							$set: {
								title: 'Bulk demo: карточка обновлена',
								updatedAt: new Date()
							}
						}
					}
				},
				{
					deleteOne: {
						filter: { productId: secondId }
					}
				}
			],
			{ ordered: true }
		)

		console.log('[OK] bulkWrite выполнен в режиме ordered: true')
		console.log(`  Вставлено: ${result.insertedCount}`)
		console.log(`  Обновлено: ${result.modifiedCount}`)
		console.log(`  Удалено: ${result.deletedCount}`)

		console.log(
			'  Итоговая карточка:',
			await collection.findOne({ productId: firstId })
		)

		console.log(
			'  Временная карточка удалена:',
			(await collection.findOne({ productId: secondId })) === null
		)
	} finally {
		await collection.deleteMany({
			productId: { $in: [firstId, secondId] }
		})
		console.log('[CLEANUP] Документы смешанного bulk-теста удалены')
	}
}

async function runPartialErrorDemo(db, runId, ordered) {
	const collection = db.collection(COLLECTIONS.productReviews.name)
	const productId = `${runId}${ordered ? '31' : '32'}`
	const customerA = `${runId}41`
	const customerB = `${runId}42`
	const mode = ordered ? 'ORDERED' : 'UNORDERED'

	console.log(`\n=== 2. Частичная ошибка: ${mode} (ordered: ${ordered}) ===`)

	const operations = [
		{
			insertOne: {
				document: makeReview(
					productId,
					customerA,
					`Первый корректный отзыв ${mode}`
				)
			}
		},
		{
			insertOne: {
				document: makeReview(productId, customerA, `Дубликат отзыва ${mode}`)
			}
		},
		{
			insertOne: {
				document: makeReview(
					productId,
					customerB,
					`Третий независимый отзыв ${mode}`
				)
			}
		}
	]

	try {
		const result = await collection.bulkWrite(operations, { ordered })
		console.log('[OK] Все операции неожиданно прошли:', result.insertedCount)
	} catch (error) {
		if (!error.writeErrors) throw error

		printBulkError(mode, error)

		const saved = await collection
			.find({ productId })
			.sort({ customerId: 1 })
			.toArray()

		console.log(`  Фактически сохранено документов: ${saved.length}`)
		console.log(
			`  Сохранённые customerId: ${saved.map(doc => doc.customerId).join(', ')}`
		)

		if (ordered && saved.length !== 1) {
			throw new Error(
				`Ожидалась 1 успешная запись в ordered-режиме, получено ${saved.length}`
			)
		}

		if (!ordered && saved.length !== 2) {
			throw new Error(
				`Ожидались 2 успешные записи в unordered-режиме, получено ${saved.length}`
			)
		}

		console.log(`[OK] Поведение ${mode} соответствует ожиданию`)
	} finally {
		await collection.deleteMany({ productId })
		console.log(`[CLEANUP] Отзывы теста ${mode} удалены`)
	}
}

async function main() {
	const client = new MongoClient(URI)
	const runId = `${Date.now()}`

	try {
		await client.connect()

		const db = client.db(DB_NAME)

		console.log(`Подключение к MongoDB: ${URI}`)
		console.log(`База данных: ${DB_NAME}`)

		await ensureCollections(db)

		await runMixedBulk(db, runId)
		await runPartialErrorDemo(db, runId, true)
		await runPartialErrorDemo(db, runId, false)

		console.log('\n=== ИТОГ ===')
		console.log(
			'[OK] Смешанный пакет выполнил insertOne, updateOne и deleteOne.'
		)
		console.log('[OK] ordered остановил пакет после первой ошибки записи.')
		console.log('[OK] unordered продолжил независимую операцию после ошибки.')
		console.log('[OK] Все временные документы удалены.')
	} finally {
		await client.close()
	}
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
	main().catch(error => {
		console.error('\n[ERROR] Bulk demo завершился с ошибкой:', error)
		process.exitCode = 1
	})
}
