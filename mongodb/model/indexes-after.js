
import { MongoClient } from 'mongodb'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017'
const DB_NAME = process.env.MONGODB_DB ?? 'online_store_lab6'

const RUNS = 5

const RESULTS_DIRECTORY = join(
    dirname(fileURLToPath(import.meta.url)),
    'results'
)

function median(values) {
    const sorted = [...values].sort((a, b) => a - b)
    const middle = Math.floor(sorted.length / 2)

    if (sorted.length % 2 !== 0) {
        return sorted[middle]
    }

    return (sorted[middle - 1] + sorted[middle]) / 2
}

async function createIndexes(db) {
    const reviews = db.collection('product_reviews')
    const questions = db.collection('product_questions')

    await reviews.createIndex(
        {
            productId: 1,
            status: 1,
            createdAt: -1
        },
        {
            name: 'reviews_by_product_status_date'
        }
    )

    await questions.createIndex(
        {
            productId: 1,
            status: 1,
            createdAt: -1
        },
        {
            name: 'questions_by_product_status_date'
        }
    )

    console.log('[OK] Составные индексы созданы')
}

async function runExplain(collection, filter, label, limit) {
    const runs = []

    for (let i = 1; i <= RUNS; i++) {
        const result = await collection
            .find(filter)
            .sort({ createdAt: -1 })
            .limit(limit)
            .explain('executionStats')

        const stats = result.executionStats

        runs.push({
            run: i,
            executionTimeMillis: stats.executionTimeMillis,
            totalDocsExamined: stats.totalDocsExamined,
            totalKeysExamined: stats.totalKeysExamined,
            nReturned: stats.nReturned,
            winningPlan: result.queryPlanner.winningPlan
        })
    }

    const report = {
        query: {
            filter,
            sort: { createdAt: -1 },
            limit
        },
        index: {
            productId: 1,
            status: 1,
            createdAt: -1
        },
        runs,
        medianExecutionTimeMillis: median(
            runs.map(run => run.executionTimeMillis)
        )
    }

    await writeFile(
        join(RESULTS_DIRECTORY, `${label}_after.json`),
        JSON.stringify(report, null, 2)
    )

    console.log(`\n${label}`)
    console.log('Запуск | Время | Документы | Ключи | Возвращено')

    for (const run of runs) {
        console.log(
            `${run.run} | ${run.executionTimeMillis} ms | ` +
            `${run.totalDocsExamined} | ${run.totalKeysExamined} | ` +
            `${run.nReturned}`
        )
    }

    console.log(
        `Медианное время: ${report.medianExecutionTimeMillis} ms`
    )

    return report
}

async function main() {
    const client = new MongoClient(URI)

    try {
        await client.connect()

        const db = client.db(DB_NAME)

        const reviews = db.collection('product_reviews')
        const questions = db.collection('product_questions')

        const reviewsCount = await reviews.countDocuments()
        const questionsCount = await questions.countDocuments()

        if (reviewsCount !== 50000 || questionsCount !== 30000) {
            throw new Error(
                `Неожиданное количество документов: ` +
                `reviews=${reviewsCount}, questions=${questionsCount}. ` +
                `Ожидалось 50000 и 30000.`
            )
        }

        await mkdir(RESULTS_DIRECTORY, { recursive: true })

        console.log('База:', DB_NAME)
        console.log('Отзывов:', reviewsCount)
        console.log('Вопросов:', questionsCount)

        console.log('\n=== СОЗДАНИЕ ИНДЕКСОВ ===')

        await createIndexes(db)

        console.log('\n=== АНАЛИЗ ПОСЛЕ ОПТИМИЗАЦИИ ===')

        await runExplain(
            reviews,
            {
                productId: '900001',
                status: 'published'
            },
            'reviews',
            20
        )

        await runExplain(
            questions,
            {
                productId: '900001',
                status: 'pending'
            },
            'questions',
            50
        )

        console.log('\n[OK] Измерения завершены.')
        console.log('Результаты сохранены в:', RESULTS_DIRECTORY)

    } finally {
        await client.close()
    }
}

main().catch(error => {
    console.error('[ERROR]', error)
    process.exitCode = 1
})
