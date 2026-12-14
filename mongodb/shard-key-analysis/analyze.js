import { MongoClient } from 'mongodb';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const MONGODB_URI =
    process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017';

const DB_NAME =
    process.env.DB_NAME ?? 'online_store_lab6';

const COLLECTION_NAME =
    process.env.COLLECTION_NAME ?? 'product_reviews';

const OUTPUT_DIR = resolve(__dirname, 'results');

const EXPECTED_UNIQUE_INDEX = {
    name: 'uniq_review_per_customer_product',
    key: {
        productId: 1,
        customerId: 1
    }
};

const MAIN_QUERY = `db.product_reviews.find({
    productId: '900001',
    status: 'published'
}).sort({ createdAt: -1 }).limit(20)`;

const CANDIDATES = [
    {
        field: 'productId',
        name: 'Ranged productId',
        pattern: { productId: 1 },
        filterFit: 'Высокое: поле используется в основном запросе.',
        targetedQueries:
            'Запросы с точным значением productId и запросы с диапазоном productId могут направляться к соответствующему шарду или диапазону шардов.',
        scatterGatherQueries:
            'Запросы без productId, например фильтрация только по status.',
        hotShardRisk:
            'Средний: отдельный популярный товар может получать непропорционально много запросов и отзывов.',
        jumboChunkRisk:
            'Средний: большое количество отзывов одного товара может привести к крупному чанку. Документы с одинаковым значением productId нельзя разделить между чанками по этому ключу.',
        uniqueness:
            'Сам по себе productId не уникален. Составной уникальный индекс { productId: 1, customerId: 1 } совместим с ranged-ключом productId, поскольку shard key является его префиксом. Наличие индекса в текущей базе проверяется отдельно.',
        rangedBehavior:
            'Поддерживает точечные запросы и диапазоны по productId. Последовательного роста ключа в тестовых данных нет, значения повторяются группами.',
        hashedBehavior:
            'Хеширование распределяет разные productId по хешированным диапазонам. Точное равенство по productId остаётся адресуемым, но запросы по диапазонам productId теряют преимущество обычного ranged-ключа.',
        decision: 'Рекомендуется'
    },
    {
        field: 'customerId',
        name: 'Ranged customerId',
        pattern: { customerId: 1 },
        filterFit: 'Низкое: поле отсутствует в основном запросе.',
        targetedQueries:
            'Запросы с точным значением customerId и запросы с диапазоном customerId.',
        scatterGatherQueries:
            'Основной запрос с фильтром по productId, а также запросы без customerId.',
        hotShardRisk:
            'Высокий для ranged-варианта при последовательном поступлении новых customerId: новые значения могут концентрировать запись на последнем диапазоне.',
        jumboChunkRisk:
            'Низкий по текущему тестовому набору: каждое значение customerId встречается один раз. В реальной нагрузке риск зависит от количества документов с одинаковым customerId.',
        uniqueness:
            'В текущем наборе значения customerId уникальны, но это само по себе не гарантирует уникальность в будущем. Определённый составной индекс { productId: 1, customerId: 1 } не имеет customerId в качестве префикса и не обеспечивает уникальность одного customerId.',
        rangedBehavior:
            'Поддерживает запросы по точному значению и диапазону customerId. Последовательное увеличение значений может создавать горячий диапазон при вставках.',
        hashedBehavior:
            'Хеширование распределяет последовательные customerId по хешированным диапазонам и уменьшает концентрацию вставок в последнем диапазоне. Запросы по диапазонам customerId теряют преимущество ranged-ключа.',
        decision: 'Не рекомендуется'
    },
    {
        field: 'createdAt',
        name: 'Ranged createdAt',
        pattern: { createdAt: 1 },
        filterFit:
            'Среднее: поле используется для сортировки и может применяться в фильтрах по времени, но отсутствует в основном фильтре.',
        targetedQueries:
            'Запросы с условием по createdAt, включая временные диапазоны.',
        scatterGatherQueries:
            'Основной запрос с фильтром по productId без условия по createdAt, а также запросы без временного условия.',
        hotShardRisk:
            'Высокий для ranged-варианта при последовательном поступлении новых дат: новые документы могут направляться в последний диапазон.',
        jumboChunkRisk:
            'Зависит от количества документов с одинаковым временем. В тестовом наборе даты уникальны, но в реальной системе несколько отзывов могут иметь одинаковое createdAt.',
        uniqueness:
            'createdAt не гарантирует уникальность: несколько документов могут иметь одинаковое время создания. Текущий составной индекс { productId: 1, customerId: 1 } не обеспечивает уникальность createdAt.',
        rangedBehavior:
            'Хорошо подходит для временных диапазонов и сортировки по времени. При постоянно растущих датах существует риск концентрации новых вставок в последнем диапазоне.',
        hashedBehavior:
            'Хеширование распределяет последовательные даты по хешированным диапазонам. Точные значения времени остаются адресуемыми, но запросы по временным диапазонам теряют преимущество ranged-ключа.',
        decision: 'Не рекомендуется'
    }
];

function valueForComparison(value) {
    if (value instanceof Date) {
        return value.getTime();
    }

    if (
        typeof value === 'string' &&
        /^-?\d+$/.test(value)
    ) {
        try {
            return BigInt(value);
        } catch {
            return value;
        }
    }

    return value;
}

function compareValues(a, b) {
    const left = valueForComparison(a);
    const right = valueForComparison(b);

    if (typeof left === 'bigint' && typeof right === 'bigint') {
        return left < right ? -1 : left > right ? 1 : 0;
    }

    if (left instanceof Date && right instanceof Date) {
        return Math.sign(left.getTime() - right.getTime());
    }

    if (typeof left === 'number' && typeof right === 'number') {
        return Math.sign(left - right);
    }

    if (left < right) return -1;
    if (left > right) return 1;

    return 0;
}

function formatValue(value) {
    if (value === null || value === undefined) {
        return 'нет данных';
    }

    if (value instanceof Date) {
        return value.toISOString();
    }

    return String(value);
}

function getValueKey(value) {
    if (value instanceof Date) {
        return `date:${value.getTime()}`;
    }

    return `${typeof value}:${String(value)}`;
}

function calculateCoefficientOfVariation(counts) {
    if (counts.length === 0) {
        return null;
    }

    const average =
        counts.reduce((sum, value) => sum + value, 0) / counts.length;

    if (average === 0) {
        return 0;
    }

    const variance =
        counts.reduce(
            (sum, value) => sum + (value - average) ** 2,
            0
        ) / counts.length;

    return Math.sqrt(variance) / average;
}

function summarizeDistribution(values) {
    if (values.length === 0) {
        return {
            distinctValues: 0,
            minDocumentsPerValue: null,
            averageDocumentsPerValue: null,
            maxDocumentsPerValue: null,
            coefficientOfVariation: null,
            minimumValue: null,
            maximumValue: null
        };
    }

    const frequencies = new Map();

    for (const value of values) {
        const key = getValueKey(value);
        frequencies.set(key, (frequencies.get(key) ?? 0) + 1);
    }

    const counts = [...frequencies.values()];

    const sortedValues = [...values].sort(compareValues);

    return {
        distinctValues: frequencies.size,
        minDocumentsPerValue: Math.min(...counts),
        averageDocumentsPerValue:
            counts.reduce((sum, count) => sum + count, 0) / counts.length,
        maxDocumentsPerValue: Math.max(...counts),
        coefficientOfVariation:
            calculateCoefficientOfVariation(counts),
        minimumValue: sortedValues[0],
        maximumValue: sortedValues[sortedValues.length - 1]
    };
}

function summarizeMonotonicity(values) {
    if (values.length < 2) {
        return {
            checkedPairs: 0,
            nonDecreasingPairs: 0,
            decreasingPairs: 0,
            nonDecreasingPercent: null,
            strictlyIncreasing: null
        };
    }

    let nonDecreasingPairs = 0;
    let decreasingPairs = 0;
    let strictlyIncreasingPairs = 0;

    for (let i = 1; i < values.length; i++) {
        const comparison = compareValues(values[i], values[i - 1]);

        if (comparison >= 0) {
            nonDecreasingPairs++;
        }

        if (comparison > 0) {
            strictlyIncreasingPairs++;
        }

        if (comparison < 0) {
            decreasingPairs++;
        }
    }

    const checkedPairs = values.length - 1;

    return {
        checkedPairs,
        nonDecreasingPairs,
        decreasingPairs,
        nonDecreasingPercent:
            (nonDecreasingPairs / checkedPairs) * 100,
        strictlyIncreasing:
            strictlyIncreasingPairs === checkedPairs
    };
}

function round(value, digits = 2) {
    if (value === null || value === undefined || !Number.isFinite(value)) {
        return null;
    }

    return Number(value.toFixed(digits));
}

function formatMetric(value) {
    if (value === null || value === undefined) {
        return 'нет данных';
    }

    if (typeof value === 'number') {
        return Number.isInteger(value)
            ? String(value)
            : value.toFixed(2);
    }

    return formatValue(value);
}

function hasExpectedUniqueIndex(indexes) {
    return indexes.some((index) => {
        const keys = Object.entries(index.key ?? {});
        const expectedKeys = Object.entries(EXPECTED_UNIQUE_INDEX.key);

        return (
            index.unique === true &&
            index.name === EXPECTED_UNIQUE_INDEX.name &&
            JSON.stringify(keys) === JSON.stringify(expectedKeys)
        );
    });
}

function analyzeCandidate(candidate, documents) {
    const values = [];
    let missingValues = 0;

    for (const document of documents) {
        const value = document[candidate.field];

        if (value === null || value === undefined) {
            missingValues++;
        } else {
            values.push(value);
        }
    }

    const distribution = summarizeDistribution(values);
    const monotonicity = summarizeMonotonicity(values);

    return {
        field: candidate.field,
        name: candidate.name,
        pattern: candidate.pattern,
        decision: candidate.decision,
        measured: {
            documentsWithValue: values.length,
            missingValues,
            distinctValues: distribution.distinctValues,
            minDocumentsPerValue: distribution.minDocumentsPerValue,
            averageDocumentsPerValue:
                round(distribution.averageDocumentsPerValue),
            maxDocumentsPerValue: distribution.maxDocumentsPerValue,
            coefficientOfVariation:
                round(distribution.coefficientOfVariation, 4),
            minimumValue: distribution.minimumValue,
            maximumValue: distribution.maximumValue,
            monotonicity: {
                checkedPairs: monotonicity.checkedPairs,
                nonDecreasingPairs: monotonicity.nonDecreasingPairs,
                decreasingPairs: monotonicity.decreasingPairs,
                nonDecreasingPercent:
                    round(monotonicity.nonDecreasingPercent),
                strictlyIncreasing: monotonicity.strictlyIncreasing
            }
        },
        criteria: {
            fields: candidate.field,
            cardinality:
                `${distribution.distinctValues} уникальных значений в текущем наборе.`,
            repetitionFrequency:
                values.length === 0
                    ? 'Нет значений для оценки.'
                    : `На одно значение приходится от ${distribution.minDocumentsPerValue} до ${distribution.maxDocumentsPerValue} документов; среднее — ${formatMetric(round(distribution.averageDocumentsPerValue))}.`,
            monotonicity:
                monotonicity.checkedPairs === 0
                    ? 'Недостаточно значений для оценки.'
                    : `${formatMetric(round(monotonicity.nonDecreasingPercent))}% переходов не убывают при просмотре документов в порядке _id.`,
            distribution:
                values.length === 0
                    ? 'Нет значений для оценки.'
                    : `Коэффициент вариации количества документов на значение: ${formatMetric(round(distribution.coefficientOfVariation, 4))}. Это оценка повторяемости значений, а не фактического распределения чанков по шардам.`,
            filterFit: candidate.filterFit,
            targetedQueries: candidate.targetedQueries,
            scatterGatherQueries: candidate.scatterGatherQueries,
            hotShardRisk: candidate.hotShardRisk,
            jumboChunkRisk: candidate.jumboChunkRisk,
            uniqueness: candidate.uniqueness,
            rangedBehavior: candidate.rangedBehavior,
            hashedBehavior: candidate.hashedBehavior
        }
    };
}

function buildTextReport(report) {
    const lines = [];

    lines.push('АНАЛИЗ SHARD KEY');
    lines.push(`База данных: ${report.database}`);
    lines.push(`Коллекция: ${report.collection}`);
    lines.push(`Документов: ${report.documentCount}`);
    lines.push(`Дата анализа: ${report.generatedAt}`);
    lines.push('');

    lines.push('ТИПИЧНЫЙ ЗАПРОС');
    lines.push(MAIN_QUERY);
    lines.push('');

    lines.push('ФАКТИЧЕСКИЕ ХАРАКТЕРИСТИКИ ПОЛЕЙ');

    for (const candidate of report.candidates) {
        const measured = candidate.measured;

        lines.push('');
        lines.push(`${candidate.field}:`);
        lines.push(`  Документов с полем: ${measured.documentsWithValue}`);
        lines.push(`  Пропусков: ${measured.missingValues}`);
        lines.push(`  Уникальных значений: ${measured.distinctValues}`);
        lines.push(
            `  Документов на значение min/avg/max: ${formatMetric(measured.minDocumentsPerValue)} / ${formatMetric(measured.averageDocumentsPerValue)} / ${formatMetric(measured.maxDocumentsPerValue)}`
        );
        lines.push(
            `  Коэффициент вариации: ${formatMetric(measured.coefficientOfVariation)}`
        );
        lines.push(
            `  Неубывающих переходов: ${formatMetric(measured.monotonicity.nonDecreasingPercent)}%`
        );
        lines.push(
            `  Убывающих переходов: ${formatMetric(measured.monotonicity.decreasingPairs)}`
        );
        lines.push(
            `  Диапазон: ${formatMetric(measured.minimumValue)} .. ${formatMetric(measured.maximumValue)}`
        );
    }

    lines.push('');
    lines.push('СРАВНЕНИЕ КАНДИДАТОВ ПО 13 КРИТЕРИЯМ');
    lines.push('');

    const criteria = [
        ['1. Поля ключа', 'fields'],
        ['2. Кардинальность', 'cardinality'],
        ['3. Частота повторов значений', 'repetitionFrequency'],
        ['4. Монотонность', 'monotonicity'],
        ['5. Равномерность распределения', 'distribution'],
        ['6. Присутствие в типичных фильтрах', 'filterFit'],
        ['7. Targeted queries', 'targetedQueries'],
        ['8. Scatter-gather queries', 'scatterGatherQueries'],
        ['9. Риск горячего шарда', 'hotShardRisk'],
        ['10. Риск jumbo chunks', 'jumboChunkRisk'],
        ['11. Возможность уникальности', 'uniqueness'],
        ['12. Поведение ranged-варианта', 'rangedBehavior'],
        ['13. Поведение hashed-варианта', 'hashedBehavior']
    ];

    for (const [title, key] of criteria) {
        lines.push(title);

        for (const candidate of report.candidates) {
            lines.push(
                `  ${candidate.name}: ${candidate.criteria[key]}`
            );
        }

        lines.push('');
    }

    lines.push('ВЫБРАННЫЙ КЛЮЧ');
    lines.push(`Shard key: { productId: 1 }`);
    lines.push('Тип: ranged');
    lines.push(
        'Почему он соответствует типичным запросам: основной запрос фильтрует отзывы по productId. Равенство по этому полю позволяет адресовать запрос соответствующему диапазону шардов.'
    );
    lines.push(
        'Какие запросы останутся scatter-gather: запросы без условия по productId, например поиск только по status.'
    );
    lines.push(
        'Как снижается риск горячего шарда: в тестовом наборе значения productId распределены равномерно по количеству документов на товар и не образуют строго возрастающую последовательность. В реальной нагрузке необходимо учитывать популярность отдельных товаров.'
    );
    lines.push(
        'Какие ограничения решения принимаются: запросы без productId могут затрагивать несколько шардов; популярный товар может создавать перекос нагрузки; равномерность тестовых значений не гарантирует равномерность реального распределения чанков.'
    );

    lines.push('');
    lines.push('ПРОВЕРКА УНИКАЛЬНОГО ИНДЕКСА');
    lines.push(
        `Индекс ${EXPECTED_UNIQUE_INDEX.name}: ${report.expectedUniqueIndexExists ? 'присутствует' : 'не найден в текущей базе'}.`
    );
    lines.push(
        'Определение индекса в исходном коде и его фактическое наличие в базе — разные вещи.'
    );

    lines.push('');
    lines.push('СУЩЕСТВУЮЩИЕ ИНДЕКСЫ');

    for (const index of report.indexes) {
        lines.push(
            `${index.name}: ${JSON.stringify(index.key)}; unique=${index.unique === true}`
        );
    }

    lines.push('');
    lines.push(
        'Примечание: анализ выполнен по документам коллекции. Фактическое распределение чанков и нагрузку между шардами этот скрипт не измеряет.'
    );

    return lines.join('\n');
}

async function main() {
    const client = new MongoClient(MONGODB_URI);

    try {
        await client.connect();

        const database = client.db(DB_NAME);
        const collection = database.collection(COLLECTION_NAME);

        const documentCount = await collection.countDocuments();

        if (documentCount === 0) {
            throw new Error(
                `Коллекция ${COLLECTION_NAME} пуста. Сначала добавьте тестовые данные.`
            );
        }

        const documents = await collection
            .find(
                {},
                {
                    projection: {
                        _id: 1,
                        productId: 1,
                        customerId: 1,
                        createdAt: 1
                    }
                }
            )
            .sort({ _id: 1 })
            .toArray();

        const indexes = await collection.indexes();

        const candidates = CANDIDATES.map((candidate) =>
            analyzeCandidate(candidate, documents)
        );

        const report = {
            generatedAt: new Date().toISOString(),
            database: DB_NAME,
            collection: COLLECTION_NAME,
            documentCount,
            mainQuery: MAIN_QUERY,
            measurementMethod: {
                documentOrder:
                    'Документы анализируются в порядке _id.',
                monotonicity:
                    'Монотонность оценивается по соседним значениям поля в порядке _id.',
                distribution:
                    'Равномерность оценивается по количеству документов на уникальное значение поля. Это не измерение распределения чанков между шардами.'
            },
            candidates,
            recommendation: {
                shardKey: {
                    productId: 1
                },
                type: 'ranged',
                reason:
                    'productId используется в основном фильтре запросов, значения в тестовом наборе распределены равномерно по количеству документов на товар, поле не является строго монотонно возрастающим.',
                scatterGatherLimitation:
                    'Запросы без условия по productId могут обращаться к нескольким шардам.',
                hotShardLimitation:
                    'Популярные товары могут создавать неравномерную нагрузку.'
            },
            expectedUniqueIndex: EXPECTED_UNIQUE_INDEX,
            expectedUniqueIndexExists:
                hasExpectedUniqueIndex(indexes),
            indexes: indexes.map((index) => ({
                name: index.name,
                key: index.key,
                unique: index.unique === true
            }))
        };

        await mkdir(OUTPUT_DIR, { recursive: true });

        const jsonPath = resolve(
            OUTPUT_DIR,
            'shard-key-analysis.json'
        );

        const textPath = resolve(
            OUTPUT_DIR,
            'shard-key-analysis.txt'
        );

        await writeFile(
            jsonPath,
            JSON.stringify(report, null, 2),
            'utf8'
        );

        await writeFile(
            textPath,
            buildTextReport(report),
            'utf8'
        );

        console.log('АНАЛИЗ SHARD KEY ЗАВЕРШЁН');
        console.log(`База данных: ${DB_NAME}`);
        console.log(`Коллекция: ${COLLECTION_NAME}`);
        console.log(`Документов: ${documentCount}`);
        console.log('');

        for (const candidate of candidates) {
            const measured = candidate.measured;

            console.log(candidate.name);
            console.log(
                `  Уникальных значений: ${measured.distinctValues}`
            );
            console.log(
                `  Документов на значение min/avg/max: ${formatMetric(measured.minDocumentsPerValue)} / ${formatMetric(measured.averageDocumentsPerValue)} / ${formatMetric(measured.maxDocumentsPerValue)}`
            );
            console.log(
                `  Неубывающих переходов: ${formatMetric(measured.monotonicity.nonDecreasingPercent)}%`
            );
            console.log('');
        }

        console.log('РЕКОМЕНДАЦИЯ');
        console.log('Использовать ranged shard key { productId: 1 }.');
        console.log('');

        console.log('Файлы результатов:');
        console.log(jsonPath);
        console.log(textPath);
    } finally {
        await client.close();
    }
}

main().catch((error) => {
    console.error('Ошибка анализа:', error);
    process.exitCode = 1;
});